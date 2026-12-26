import { itemKey, stockId, stockGrade } from "@sidereal/content/material-stock";
/**
 * A player buys their own station at the counter of the yard, and the yard takes it back. Tugs bring the
 * finished station to the place that the player chose on the map. What is in it when it is sold waits
 * at the Freight exchange.
 */
import { SenderError } from "spacetimedb/server";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { CREDITS } from "@sidereal/content/currencies";
import { OWN_STATION } from "@sidereal/content/own-station";
import { prefabById } from "@sidereal/content/prefabs";
import { SHIP_MATERIALS_REVISION } from "@sidereal/content/ship-materials";
import { HULL_NAME, type ShipThemeId } from "@sidereal/content/ship-prefab";
import { firstCrate } from "@sidereal/sim/first-crate";
import {
  roundStationPlace,
  stationPlaceProblem,
  type StationBlock,
} from "@sidereal/sim/own-station";
import { shipBuildCatalogFor } from "@sidereal/sim/prefab-catalog";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import { lookProblem, shipLookOf, withLook } from "@sidereal/sim/ship-look";
import { gateRadiusM } from "@sidereal/sim/jump-gate";
import { stationHullModel } from "@sidereal/sim/station-hull";
import {
  CRAFTED_ITEM_SOURCE,
  SHOP_REFUSAL_TEXT,
} from "@sidereal/sim/station-shops";
import { yardIntake } from "@sidereal/sim/station-yard";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { activeCharacterFor } from "./active-character";
import { rockInCircle } from "./asteroid-fields";
import { crateSealed } from "./cargo-in-beam";
import { connectedActor } from "./cargo-containers";
import { builtShipCatalog, currentComponentCatalog } from "./component-catalog";
import { forgetMoments, shipRows, takeRows } from "./developer-rows";
import { shipsDockedTo } from "./eva-docking";
import { LINE_ABOARD } from "./factory-floor-space";
import { containerName, gridStorageOf, otherStorageOf } from "./grid-storage";
import { shipSizeProblem } from "./hull-plans";
import type world from "./index";
import {
  ownStationKnownTo,
  ownStationOf,
  ownStationRadiusM,
  ownStationsIn,
} from "./own-station";
import {
  installPrefabShip,
  trustedPrefabTemplateFor,
} from "./prefab-ship-authority";
import { ammoBoxes, removeItem } from "./ship-ammo-stores";
import { keepFromShip, publishExterior } from "./ship-build";
import { issueMissingStorage } from "./ship-cargo-operator";
import { shipBuildId } from "./ship-feature-qualification";
import { shipMotionsIn } from "./ship-motion";
import { issueCargoCrate } from "./ship-stores-fit";
import { keepFreight } from "./station-freight";
import { moveStock, shopPurse, stockedShelves } from "./station-economy";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import { stationKnownTo } from "./station-plan-host";
import { stationStructureFor } from "./station-plans";
import {
  requireOpen,
  requireShelves,
  servedAt,
  stationOfShopInView,
  type ReadContext,
} from "./station-shops";
import { hasPlaceForShip, SYSTEM_FULL } from "./station-yard";
import { gateKnownTo, lookOf } from "./transit-gate";
import { changeMoney } from "./wallet";
import { ownGoodsOn, used, wipeMounts } from "./yard-sale";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ReadContext, "db">;
type Actor = ReturnType<typeof connectedActor>;

function fail(message: string): never {
  throw new SenderError(message);
}

/** The design that is sold. */
const plan = prefabById(OWN_STATION.prefabId)!;
/** The farthest point of its hull from its middle, rounded up (m). */
const HALF_M = 18;

/** A gun platform so near a station guards it (m). */
const GUARD_M = 5_000;
/** What a station of one's own keeps away from. `secret`: things that this player does not know of. */
function blocksAround(
  { db }: Reader,
  systemId: string,
  owner: ReadContext["sender"],
): { blocks: StationBlock[]; secret: StationBlock[] } {
  const blocks: StationBlock[] = [],
    secret: StationBlock[] = [];
  const add = (
    known: boolean,
    name: string,
    { x, y }: { x: number; y: number },
    radiusM: number,
  ) =>
    (known ? blocks : secret).push({
      ...{ name: known ? name : "something there", x, y },
      radiusM: Math.ceil(radiusM + OWN_STATION.clearM + HALF_M),
    });
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    const station = host.stage !== "off" && stationStructureFor(db, host);
    if (station)
      add(
        stationKnownTo(db, host, owner),
        host.name || "a station",
        host,
        stationHullModel(station).radiusM,
      );
  }
  for (const gate of db.transitGateStructure.by_system.filter(systemId))
    add(
      gateKnownTo(db, gate, lookOf(gate), owner),
      gate.name || "a jump gate",
      gate,
      gateRadiusM(lookOf(gate)),
    );
  for (const { shipId, motion } of ownStationsIn(db, systemId))
    add(
      ownStationKnownTo(db, shipId, owner),
      db.ship.id.find(shipId)?.name ?? "another station",
      motion,
      ownStationRadiusM(db, shipId),
    );
  // The guards of a station that they know, and no others.
  const guarded = blocks.map(({ x, y }) => ({ x, y }));
  for (const { shipId, x, y } of db.defensePlatformBerth.iter())
    if (db.shipPlace?.shipId.find(shipId)?.systemId === systemId)
      add(
        guarded.some((at) => Math.hypot(at.x - x, at.y - y) < GUARD_M),
        db.ship.id.find(shipId)?.name ?? "a gun platform",
        { x, y },
        20,
      );
  return { blocks, secret };
}

const PLACE_SHIP_CLEAR_M = 60;
/** Why it cannot stand there now, with everything that the server knows. */
function placeProblem(
  ctx: Context,
  host: { systemId: string; x: number; y: number },
  at: { x: number; y: number },
): string | undefined {
  const { db } = ctx,
    { blocks, secret } = blocksAround(ctx, host.systemId, ctx.sender),
    problem = stationPlaceProblem(at, host, blocks);
  if (problem) return problem;
  if (stationPlaceProblem(at, host, secret))
    return "The tugs cannot reach that place. Choose another one";
  for (const ship of shipMotionsIn(db, host.systemId))
    if (Math.hypot(ship.x - at.x, ship.y - at.y) < HALF_M + PLACE_SHIP_CLEAR_M)
      return "A ship is in the way there now";
  if (rockInCircle(db, host.systemId, at, HALF_M + 40))
    return "Rocks are in the way there";
  return undefined;
}

const NAME_TEXT = "2 to 16 letters, digits, spaces, dots or dashes";
function purchaseProblem(
  ctx: Context | ReadContext,
  actor: { id: string },
  systemId: string,
) {
  if (ownStationOf(ctx.db, actor.id)) return "You have a station already";
  if (shipSizeProblem(ctx, actor.id, undefined, plan.sizeClass))
    return `It needs hull plan ${plan.sizeClass}. The Plans page here shows how to earn it`;
  return hasPlaceForShip(ctx, systemId) ? undefined : SYSTEM_FULL;
}

export function buyOwnStation(
  ctx: Context,
  args: {
    x: number;
    y: number;
    name: string;
    theme: string;
    expectedCredits: bigint;
    operationId: string;
  },
) {
  const { db } = ctx,
    actor = connectedActor(ctx),
    { x, y, theme, expectedCredits } = args,
    name = args.name.trim();
  const operationId = `own-station-buy:${args.operationId}`,
    request = JSON.stringify([x, y, name, theme, expectedCredits.toString()]),
    receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  const { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID),
    { stationId } = place;
  requireOpen(ctx, place, shop);
  requireShelves(ctx, place);
  const price = BigInt(OWN_STATION.credits);
  if (price !== expectedCredits) fail(SHOP_REFUSAL_TEXT["price-changed"]);
  const lettering = name.toUpperCase();
  if (name.length < 2 || !HULL_NAME.test(lettering))
    fail(`A station needs a name of ${NAME_TEXT}`);
  if (!OWN_STATION.themes.includes(theme))
    fail("These colours are not for sale");
  const host = db.stationPlanHost.stationId.find(stationId);
  if (!host) fail("This station has no tugs");
  const refusal = purchaseProblem(ctx, actor, host.systemId);
  if (refusal) fail(refusal);
  const at = roundStationPlace({ x, y }),
    wrong = placeProblem(ctx, host, at);
  if (wrong) fail(wrong);

  const pin = currentComponentCatalog(ctx).revision,
    look = {
      ...shipLookOf(plan),
      ...{ theme: theme as ShipThemeId, name: lettering },
    },
    ugly = lookProblem(plan, look, shipBuildCatalogFor(pin));
  if (ugly) fail(ugly);
  const design = withLook(plan, look);

  // Money first: without it nothing is built. Everything here goes back together if a step fails.
  const paid = changeMoney(ctx, actor, {
    ...{ currency: CREDITS, delta: -price, reason: "own-station-buy" },
    ...{ operationId, ref: plan.id },
  });
  const { shipId } = installPrefabShip(
    ctx,
    actor,
    {
      ...{ prefabId: plan.id, name },
      pose: { kind: "at", systemId: host.systemId, ...at, heading: 0 },
    },
    {
      template: trustedPrefabTemplateFor(
        design,
        builtShipCatalog(ctx, pin, design),
      ),
      boardActor: false,
    },
  );
  const now = ctx.timestamp.microsSinceUnixEpoch,
    instance = db.constructionInstance.id.find(shipId)!;
  // The server has built it itself: that is what docking and passes ask for (`shipFeatureQualified`).
  db.shipBuild.insert({
    id: shipBuildId(shipId, instance.revision),
    ...{ shipId, blueprintSha256: instance.blueprintSha256, stationId },
    ...{ characterId: actor.id, operationId, commands: "[]" },
    parts: JSON.stringify({ own: {}, bought: [], back: {} }),
    materialsRevision: SHIP_MATERIALS_REVISION,
    ...{ credits: price, createdMicros: now },
  });
  db.ownStation.insert({
    ...{ shipId, characterId: actor.id, ownerName: actor.name },
    ...{ soldBy: stationId, createdMicros: now },
  });
  issueMissingStorage(ctx, shipId, true);
  if (firstCrate(design)) issueCargoCrate(ctx, shipId);
  publishExterior(ctx, shipId, design);

  moveStock(ctx, stationId, {
    ...{ kind: "own-station-buy", actorId: actor.id, ref: receipt.id },
    ...{ moves: [], spent: price },
  });
  writeStationReceipt(ctx, {
    ...{ id: receipt.id, actorId: actor.id, stationId, operationId },
    ...{ kind: "own-station-buy", request, targetId: shipId },
    ...{ creditsDelta: -price, resultingRevision: paid.revision },
  });
}

// -------------------------------------------------------------------------- sale

/** Every storage aboard but the rounds in guns and magazines, which `ownGoodsOn` counts. */
export function storagesOn({ db }: Reader, shipId: string) {
  const rounds = new Set(ammoBoxes(db, shipId).values());
  const boxes = new Map(
    [
      ...gridStorageOf(db, shipId).map(({ container }) => container),
      ...otherStorageOf(db, shipId),
      ...[...db.inventoryContainer.by_ship.filter(shipId)].filter(
        ({ carried, parentItemId }) => !carried && !parentItemId,
      ),
    ].map((box) => [box.id, box]),
  );
  return [...boxes.values()].filter(({ id }) => !rounds.has(id));
}
/** Goods are alike and can wait at the Freight exchange. Something that is one of a kind cannot: gear
 * with a roll of its own, what is bound to somebody or lent, and a bag with things in it. */
function oneOfAKind(
  { db }: Reader,
  item: { id: string; definitionId: string },
): boolean {
  return (
    !!db.itemRoll?.itemId.find(item.id) ||
    !!db.itemBinding?.itemId.find(item.id) ||
    !!db.armouryCopy?.itemId.find(item.id) ||
    !!db.inventoryItemPin.itemId.find(item.id)?.source.startsWith("lent:") ||
    [...db.inventoryContainer.by_parent_item.filter(item.id)].some(
      (bag) => [...db.inventoryItem.by_container.filter(bag.id)].length > 0,
    )
  );
}

/** Why the yard does not take the station back now. Undefined: it does. */
function saleProblem(ctx: Reader, shipId: string): string | undefined {
  const { db } = ctx;
  if (
    [...db.character.by_ship.filter(shipId)].length ||
    [...db.constructionLocation.by_instance.filter(shipId)].length ||
    db.station.shipId.find(shipId)?.occupantId ||
    [...db.evaBody.by_anchor.filter(shipId)].length ||
    [...db.evaAirlockCycle.by_ship.filter(shipId)].length ||
    [...db.constructionPassengerVisit.by_ship.filter(shipId)].length
  )
    return "Somebody is still in your station";
  if (
    [...db.shipCargoContainer.by_ship.filter(shipId)].some(({ id }) =>
      crateSealed(db, id),
    )
  )
    return "A sealed crate that belongs to somebody else is still in it. Deliver it first";
  if (shipsDockedTo(db, shipId)) return "A ship is still docked to it";
  if (db.shipBuildQueue?.shipId.find(shipId))
    return "Drones are at work on it. Wait, or stop them first";
  if ([...db.factoryLine.by_instance.filter(shipId)].length)
    return LINE_ABOARD[0]!.toUpperCase() + LINE_ABOARD.slice(1);
  const own = storagesOn(ctx, shipId).flatMap((box) => {
    if (box.amountLitres > 0) return [`liquid in ${containerName(db, box)}`];
    return [...db.inventoryItem.by_container.filter(box.id)]
      .filter((item) => oneOfAKind(ctx, item))
      .map(
        ({ definitionId }) =>
          `${inventoryDefinition(definitionId).name} in ${containerName(db, box)}`,
      );
  });
  if (own.length)
    return `Take along what cannot wait at the Freight exchange: ${own.slice(0, 4).join(", ")}${own.length > 4 ? ` and ${own.length - 4} more` : ""}`;
  return undefined;
}

export function sellOwnStation(
  ctx: Context,
  args: { expectedCredits: bigint; operationId: string },
) {
  const { db } = ctx,
    actor = connectedActor(ctx),
    own = ownStationOf(db, actor.id),
    operationId = `own-station-sell:${args.operationId}`,
    request = JSON.stringify([args.expectedCredits.toString()]),
    receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  if (!own) fail("You have no station of your own");
  const { shipId } = own,
    { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID),
    { stationId } = place;
  requireOpen(ctx, place, shop);
  requireShelves(ctx, place);
  const problem = saleProblem(ctx, shipId);
  if (problem) fail(problem);
  const its = used(ctx, shipId);
  if (!its) fail("The yard cannot take this station apart");
  const { binding, ship } = its,
    credits = pays(ctx, stationId, ship.credits);
  if (credits < args.expectedCredits) fail(SHOP_REFUSAL_TEXT["price-changed"]);
  if (credits < 1n) fail(SHOP_REFUSAL_TEXT["no-purse"]);

  const { goods, crafted } = ownGoodsOn(ctx, shipId, binding);
  keepFromShip(ctx, actor, stationId, goods, [...crafted]);
  keepContents(ctx, actor, stationId, shipId);
  const { rows } = shipRows(ctx, shipId);
  forgetMoments(ctx, shipId);
  takeRows(ctx, `own-station-sell:${shipId}`, rows);
  wipeMounts(ctx, shipId, binding);
  // `shipRows` has taken it as well; a row left here would keep the owner from ever buying another.
  if (db.ownStation.shipId.find(shipId)) db.ownStation.shipId.delete(shipId);
  for (const { key } of [...db.stationFound.by_station.filter(shipId)])
    db.stationFound.key.delete(key);

  moveStock(ctx, stationId, {
    ...{ kind: "own-station-sell", actorId: actor.id, ref: receipt.id },
    moves: yardIntake(ship, stockedShelves(ctx, stationId, place.plan.id)).map(
      ({ definitionId, units, shelf }) => ({
        ...{ shop: shelf?.shop ?? shop, offer: shelf?.offer, change: units },
        ware: { definitionId, quality: "common" },
      }),
    ),
    paid: credits,
  });
  const paid = changeMoney(ctx, actor, {
    ...{ currency: CREDITS, delta: credits, reason: "own-station-sell" },
    ...{ operationId, ref: shipId },
  });
  writeStationReceipt(ctx, {
    ...{ id: receipt.id, actorId: actor.id, stationId, operationId },
    ...{ kind: "own-station-sell", request, targetId: shipId },
    ...{ creditsDelta: credits, resultingRevision: paid.revision },
  });
}
/** As much as the shops have: the player sees the sum before they agree. */
function pays(ctx: Context | ReadContext, stationId: string, worth: number) {
  const purse = purseOf(ctx, stationId);
  return purse < BigInt(worth) ? purse : BigInt(worth);
}
const purseOf = (ctx: Context | ReadContext, stationId: string) =>
  "timestamp" in ctx
    ? shopPurse(ctx, stationId, ctx.timestamp.microsSinceUnixEpoch)
    : (ctx.db.stationEconomy.stationId.find(stationId)?.purse ?? 0n);

/** Everything in its lockers, racks and crates waits at the Freight exchange, however much it is. */
function keepContents(
  ctx: Context,
  actor: Actor,
  stationId: string,
  shipId: string,
) {
  const { db } = ctx,
    waiting = new Map<string, { id: string; crafted: boolean; n: number }>();
  for (const box of storagesOn(ctx, shipId))
    for (const item of [...db.inventoryItem.by_container.filter(box.id)]) {
      const crafted =
          db.inventoryItemPin.itemId.find(item.id)?.source ===
          CRAFTED_ITEM_SOURCE,
        kind = waiting.get(itemKey(item)) ?? {
          ...{ id: itemKey(item), crafted: false, n: 0 },
        };
      waiting.set(itemKey(item), {
        ...{ id: kind.id, crafted: kind.crafted || crafted },
        n: kind.n + (item.quantity ?? 1),
      });
      for (const bag of [
        ...db.inventoryContainer.by_parent_item.filter(item.id),
      ])
        db.inventoryContainer.id.delete(bag.id);
      removeItem(ctx, item.id);
    }
  for (const { id, crafted, n } of waiting.values())
    keepFreight(
      ...([ctx, actor, stationId, stockId(id), "common", n, Infinity] as const),
      crafted ? CRAFTED_ITEM_SOURCE : undefined,
      stockGrade(id),
    );
}

// -------------------------------------------------------------------------- view

/** What the counter of the yard says, for whoever stands there. */
export function ownStationOffers(ctx: ReadContext) {
  const { db } = ctx,
    stationId = stationOfShopInView(ctx, SHIP_BUILD_SHOP_ID),
    actor = stationId && activeCharacterFor(db, ctx.sender),
    host = stationId && db.stationPlanHost.stationId.find(stationId);
  if (!stationId || !actor || !host) return [];
  const own = ownStationOf(db, actor.id),
    its = own && used(ctx, own.shipId);
  return [
    {
      ...{ stationId, systemId: host.systemId, x: host.x, y: host.y },
      blocksJson: JSON.stringify(
        blocksAround(ctx, host.systemId, ctx.sender).blocks,
      ),
      refusal: purchaseProblem(ctx, actor, host.systemId) ?? "",
      ownId: own?.shipId ?? "",
      pays: its ? pays(ctx, stationId, its.ship.credits) : 0n,
      saleRefusal: (own && saleProblem(ctx, own.shipId)) ?? "",
    },
  ];
}
