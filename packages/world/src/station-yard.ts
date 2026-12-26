/**
 * The yard of a station on the server (#1036, #434): once an hour it works material from the shelves
 * into a small ship, and at the counter of the Ship Hall players buy the finished ones. The ship is
 * then theirs, moored at a free berth; the one they came with stays where it is.
 */
import { SenderError } from "spacetimedb/server";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { CREDITS } from "@sidereal/content/currencies";
import { SHARED_SYSTEM_MAX_TOTAL_SHIPS } from "@sidereal/content/shared-system";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { YARD, YARD_SHIPS } from "@sidereal/content/yard-ships";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import { SHOP_REFUSAL_TEXT } from "@sidereal/sim/station-shops";
import {
  kilograms,
  yardRound,
  yardShip,
  type YardState,
} from "@sidereal/sim/station-yard";
import { connectedActor } from "./cargo-containers";
import { isOwnStation } from "./own-station";
import type world from "./index";
import { prefabShipSpawner } from "./ship-assign";
import { shipPlacesIn } from "./ship-motion";
import { moorShip } from "./station-docking";
import { moveStock, stockedShelves } from "./station-economy";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import {
  requireOpen,
  requireShelves,
  servedAt,
  stationOfShopInView,
  type ReadContext,
} from "./station-shops";
import { changeMoney } from "./wallet";

type Context = ReducerCtx<InferSchema<typeof world>>;
type YardRow = NonNullable<
  ReturnType<Context["db"]["stationYard"]["id"]["find"]>
>;

function fail(message: string): never {
  throw new SenderError(message);
}
const idOf = (stationId: string, prefabId: string) =>
  JSON.stringify([stationId, prefabId]);
const stateOf = (row: YardRow): YardState => ({
  prefabId: row.prefabId,
  stock: row.stock,
  done: JSON.parse(row.doneJson),
  waitsFor: JSON.parse(row.waitsForJson),
  sinceMicros: row.sinceMicros,
});
const put = (ctx: Context, stationId: string, state: YardState) =>
  ctx.db.stationYard.id.update({
    ...{ id: idOf(stationId, state.prefabId), stationId },
    ...{ prefabId: state.prefabId, stock: state.stock },
    doneJson: JSON.stringify(state.done),
    waitsForJson: JSON.stringify(state.waitsFor),
    sinceMicros: state.sinceMicros,
  });

/** On the first day the first design stands ready, like the goods on the shelves, and the others are
 * still to be built. */
const rowOf = (
  db: ReadContext["db"],
  stationId: string,
  prefabId: string,
): YardRow =>
  db.stationYard.id.find(idOf(stationId, prefabId)) ?? {
    ...{ id: idOf(stationId, prefabId), stationId, prefabId },
    ...{ stock: prefabId === YARD_SHIPS[0] ? 1 : 0 },
    ...{ doneJson: "{}", waitsForJson: "[]", sinceMicros: 0n },
  };

/** The designs of this yard. */
function yardOf(ctx: Context, stationId: string): YardState[] {
  return YARD_SHIPS.map((prefabId) => {
    const row = rowOf(ctx.db, stationId, prefabId);
    if (!ctx.db.stationYard.id.find(row.id)) ctx.db.stationYard.insert(row);
    return stateOf(row);
  });
}

/** An hour of work, with material from the shelves. */
export function stepYard(ctx: Context, stationId: string, planId: string) {
  if (
    !ctx.db.stationYard ||
    !STATION_SHOPS.some(
      (s) => s.planId === planId && s.id === SHIP_BUILD_SHOP_ID && !s.closed,
    )
  )
    return;
  const round = yardRound(
    yardOf(ctx, stationId),
    stockedShelves(ctx, stationId, planId),
    ctx.timestamp.microsSinceUnixEpoch,
  );
  if (!round) return;
  if (round.taken.length)
    moveStock(ctx, stationId, {
      kind: "yard",
      ref: round.state.prefabId,
      moves: round.taken.map(({ shelf: { shop, offer }, units }) => ({
        ...{ shop, offer, ware: offer },
        change: -units,
      })),
    });
  put(ctx, stationId, round.state);
}

export function visibleYardShips(ctx: ReadContext) {
  const stationId = stationOfShopInView(ctx, SHIP_BUILD_SHOP_ID);
  return stationId === undefined
    ? []
    : YARD_SHIPS.map((prefabId) => rowOf(ctx.db, stationId, prefabId)).map(
        (row) => ({
          ...{ id: row.id, prefabId: row.prefabId, stock: row.stock },
          doneKg: kilograms(stateOf(row).done),
          waitsForJson: row.waitsForJson,
        }),
      );
}

/** Ships of one character: those that fly, and those that drones still build (#1491). */
export const fleetOf = (
  db: ReadContext["db"],
  actor: Pick<ReturnType<typeof connectedActor>, "id" | "owner">,
) => ({
  owned: [...db.gameShipAccess.by_owner.filter(actor.owner)].filter(
    ({ shipId, characterId, lifecycle }) =>
      characterId === actor.id &&
      lifecycle === "active" &&
      // A station of one's own is counted beside the ships.
      !isOwnStation(db, shipId),
  ).length,
  building: [
    ...(db.shipBuildQueue?.by_character.filter(actor.id) ?? []),
  ].filter((q) => q.newShipJson).length,
  most: YARD.shipsOfOne,
});
export function requirePlaceForShip(
  { db }: Context,
  actor: ReturnType<typeof connectedActor>,
) {
  const { owned, building: coming, most } = fleetOf(db, actor);
  if (owned + coming >= most)
    fail(
      coming
        ? `With the one that is being built you own ${owned + coming} ships, and that is the most`
        : `You own ${owned} ships already, and that is the most`,
    );
}
export const SYSTEM_FULL =
  "There is no room for another ship in this star system now";
export const hasPlaceForShip = (
  { db }: { db: Parameters<typeof shipPlacesIn>[0] },
  systemId: string,
) => shipPlacesIn(db, systemId) < SHARED_SYSTEM_MAX_TOTAL_SHIPS - 6;

export function buyYardShip(
  ctx: Context,
  args: { prefabId: string; expectedCredits: bigint; operationId: string },
) {
  const { db } = ctx;
  const { prefabId, expectedCredits } = args;
  const actor = connectedActor(ctx);
  const operationId = `ship-buy:${args.operationId}`;
  const request = JSON.stringify([prefabId, expectedCredits.toString()]);
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  const { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID);
  const { stationId } = place;
  requireOpen(ctx, place, shop);
  const design = yardShip(prefabId),
    spawner = prefabShipSpawner(prefabId);
  if (!design || !spawner) fail("The yard does not build that ship");
  requireShelves(ctx, place);
  const yard = yardOf(ctx, stationId).find((y) => y.prefabId === prefabId)!;
  if (!yard.stock) fail("The yard has none of these ready now");
  const price = BigInt(design.price);
  if (price !== expectedCredits) fail(SHOP_REFUSAL_TEXT["price-changed"]);
  requirePlaceForShip(ctx, actor);
  const host = db.stationPlanHost.stationId.find(stationId);
  if (!host) fail("This station has no berths");
  if (!hasPlaceForShip(ctx, host.systemId)) fail(SYSTEM_FULL);

  // Money first: without it nothing is built. Everything here goes back together if a step fails.
  const paid = changeMoney(ctx, actor, {
    currency: CREDITS,
    delta: -price,
    reason: "ship-buy",
    operationId,
    ref: prefabId,
  });
  const { shipId } = spawner.spawn(ctx, actor, {
    name: "",
    boardActor: false,
    pose: {
      ...{ kind: "at", systemId: host.systemId },
      ...{ x: host.x, y: host.y, heading: host.heading },
    },
  });
  if (!moorShip(ctx, host, shipId, actor.id))
    fail("No free berth fits this ship now. Come back when one is free");
  put(ctx, stationId, {
    ...yard,
    stock: yard.stock - 1,
    sinceMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  moveStock(ctx, stationId, {
    kind: "ship-buy",
    actorId: actor.id,
    ref: receipt.id,
    moves: [],
    spent: price,
  });
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId,
    operationId,
    kind: "ship-buy",
    request,
    targetId: shipId,
    creditsDelta: -price,
    resultingRevision: paid.revision,
  });
}
