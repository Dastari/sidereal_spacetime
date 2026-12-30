/**
 * Hauling sealed crates between two stations (#1438). The freight counter gives out a real crate with
 * real goods off its shelves, for a deposit, and puts it on the cargo grid of the docked ship. At the
 * freight counter of the other station the goods go on the shelf there, and the deposit comes back with
 * the fee.
 *
 * - The crate is a container of the ship like any other: it weighs, it takes room, it ends up in a
 *   wreck. Only opening it is refused, for the player and for everything aboard (`cargo-in-beam.ts`).
 * - Whoever gives it up on the way keeps the goods, as if they had bought them, and never cheaper than
 *   at the counter. At the station it came from it can be handed back for the whole deposit.
 * - Money and goods only move through `moveStock` and `changeMoney`, together or not at all.
 */
import { SenderError } from "spacetimedb/server";
import {
  cargoContainerSpec,
  findStackedCargoAbove,
} from "@sidereal/sim/cargo-containers";
import { ROUTE_SAFETY } from "@sidereal/content/shop-economy";
import { canStartTalk, npcPlaces } from "@sidereal/sim/npc-places";
import { routeOf } from "@sidereal/sim/station-economy";
import { routeDanger } from "@sidereal/sim/route-danger";
import { CREDITS } from "@sidereal/content/currencies";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { npcId } from "@sidereal/content/npcs";
import {
  HAUL_QUEST,
  STATION_HAULS as RULES,
} from "@sidereal/content/station-hauls";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import { FREIGHT_SHOP_ID, stationShop } from "@sidereal/content/station-shops";
import { RULE_LIMITS } from "@sidereal/scripting/rules";
import {
  giverShelf,
  haulCrate,
  haulOffers,
  takerShelf,
} from "@sidereal/sim/station-hauls";
import { SHOP_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import { activeCharacterFor } from "./active-character";
import { knowsStation } from "./rules/work-visibility";
import { knownStars } from "./star-chart";
import { crateInStationBeam } from "./cargo-in-beam";
import { clearCarriedLoad } from "./crew-carry";
import { stationPlaceOf, upOnGantryM } from "./station-visit";
import { isStunned } from "./combat";
import { connectedActor } from "./cargo-containers";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { cratesOnGrid } from "./grid-storage";
import { itemDefinitions } from "./item-definitions";
import { spendItemUnit } from "./medkit-use";
import { openWork } from "./open-work";
import { payHaul } from "./progression";
import { refreshWorkAt } from "./rules/work";
import { insertShipStock } from "./ship-cargo-operator";
import { ownShipsHere } from "./ship-cargo-sale";
import { crateOnGrid, hasCrateSpace } from "./ship-stores-fit";
import {
  deliveryId,
  moveStock,
  shopPurse,
  stockedShelves,
  tradingStations,
  type StockMove,
} from "./station-economy";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import {
  requireOpen,
  servedAt,
  shopsInView,
  type Context,
  type ReadContext,
} from "./station-shops";
import { changeMoney } from "./wallet";
import { periodStarts } from "./world-clock";

type Haul = NonNullable<ReturnType<Context["db"]["stationHaul"]["id"]["find"]>>;
type Db = Pick<ReadContext, "db">;
type Actor = ReturnType<typeof connectedActor>;
const SECOND = 1_000_000n,
  HOUR = 3_600n * SECOND;

function fail(message: string): never {
  throw new SenderError(message);
}
const nowOf = (ctx: Context) => ctx.timestamp.microsSinceUnixEpoch;
export type HaulOffers = Map<string, Haul[]>;
const knowsRoute = (
  ctx: Db,
  owner: Actor["owner"],
  haul: Pick<Haul, "fromStation" | "toStation">,
) =>
  knowsStation(ctx, owner, haul.fromStation) &&
  knowsStation(ctx, owner, haul.toStation);
const planOf = (ctx: Db, stationId: string) =>
  ctx.db.stationPlanHost.stationId.find(stationId)?.planId ??
  stationId.replace(/^test:/, "");
const placeName = (ctx: Db, stationId: string) => {
  const plan = planOf(ctx, stationId);
  return STATION_PLANS.find(({ id }) => id === plan)?.name ?? "the station";
};
const clerkOf = (ctx: Db, stationId: string) =>
  npcId(planOf(ctx, stationId), FREIGHT_SHOP_ID);
const goodsName = ({ definitionId }: Pick<Haul, "definitionId">) =>
  inventoryDefinition(definitionId).name.toLowerCase();
/** Where to comes first: a small screen cuts the end. */
const haulName = (ctx: Db, haul: Haul) =>
  `Crate for ${placeName(ctx, haul.toStation)}: ${haul.quantity} kg of ${goodsName(haul)}`;
const crateOf = (haul: Pick<Haul, "definitionId" | "quantity">) =>
  haulCrate(inventoryDefinition(haul.definitionId), haul.quantity)!;
const haulsOf = ({ db }: Db, characterId: string) => [
  ...(db.stationHaul?.by_character.filter(characterId) ?? []),
];
const underWay = ({ db }: Db) => [...db.stationHaul.by_state.filter("taken")];

/** The active haul seals its container. Accept only the contracted goods and exact quantity. */
function intactCrate({ db }: Db, haul: Haul) {
  const crate =
    haul.containerId && db.shipCargoContainer.id.find(haul.containerId);
  if (!crate) return undefined;
  const items = [...db.inventoryItem.by_container.filter(crate.id)];
  return items.every((item) => item.definitionId === haul.definitionId) &&
    items.reduce((sum, { quantity }) => sum + (quantity ?? 1), 0) ===
      haul.quantity
    ? { crate, items }
    : undefined;
}
/** It stands on the cargo grid of one of these ships. */
const standsReady = (ctx: Db, haul: Haul, ships: readonly string[]) => {
  const found = intactCrate(ctx, haul);
  return found &&
    ships.includes(found.crate.shipId) &&
    !crateInStationBeam(ctx.db, found.crate.id) &&
    cratesOnGrid(ctx.db, found.crate.shipId).some(
      (g) => g.crate.id === found.crate.id,
    )
    ? found
    : undefined;
};

/** A station crossing detaches the storage from the ship. Only the private carry
 * row locates it until the carrier puts it down or hands it over. */
function carriedHere(ctx: Db, haul: Haul) {
  const { db } = ctx,
    arms = db.crewCarry?.characterId.find(haul.characterId);
  if (
    arms?.kind !== "crate" ||
    arms.subjectId !== haul.containerId ||
    arms.shipId !== haul.toStation
  )
    return;
  const place = stationPlaceOf(ctx, haul.characterId),
    last = db.crewCarryStep.characterId.find(haul.characterId);
  if (
    !place ||
    place.stationId !== haul.toStation ||
    place.hangarId ||
    last?.shipId !== place.stationId ||
    last.deckId !== place.deckId ||
    db.stationCargoRelease.containerId.find(haul.containerId) ||
    db.stationCrate.containerId.find(haul.containerId) ||
    db.stationBeamJob.containerId.find(haul.containerId) ||
    db.shipHoldCrane.containerId.find(haul.containerId)
  )
    return;
  const found = intactCrate(ctx, haul);
  if (!found || found.crate.shipId || found.crate.deckId) return;
  const scope = db.inventoryContainerScope.containerId.find(haul.containerId);
  if (
    scope?.lifecycle !== "stored" ||
    scope.instanceId ||
    scope.rootContainerId !== haul.containerId ||
    db.inventoryContainer.id.find(haul.containerId)?.shipId !== "" ||
    !found.items.every(({ id }) => {
      const link = db.inventoryItemMembership.itemId.find(id);
      return (
        link?.containerId === haul.containerId &&
        link.rootContainerId === haul.containerId
      );
    })
  )
    return;
  return found;
}

/** Check the keeper as well as the shop. A distant end of a long desk isn't enough. */
function besideClerk(ctx: Db, haul: Haul) {
  const place = stationPlaceOf(ctx, haul.characterId);
  if (!place || place.stationId !== haul.toStation || upOnGantryM(place))
    return false;
  const npc = npcPlaces(place.station).get(clerkOf(ctx, haul.toStation));
  return (
    !!npc &&
    Math.hypot(place.x - npc.x, place.y - npc.y) <= 3.5 &&
    canStartTalk(npc, place)
  );
}

function goodsMove(
  ctx: Context,
  stationId: string,
  { definitionId }: Haul,
  change: number,
): StockMove {
  const shelves = stockedShelves(ctx, stationId, planOf(ctx, stationId)),
    shelf = (change < 0 ? giverShelf : takerShelf)(shelves, definitionId);
  return {
    shop: shelf?.shop ?? stationShop(FREIGHT_SHOP_ID, planOf(ctx, stationId))!,
    offer: shelf?.offer,
    ware: { definitionId, quality: "common" },
    change,
  };
}

// ----------------------------------------------------------------- the offers

const offersNow = (ctx: Context) => {
  const now = nowOf(ctx),
    taken = underWay(ctx);
  return haulOffers(
    [...tradingStations(ctx)].flatMap(({ stationId, planId }) =>
      stationShop(FREIGHT_SHOP_ID, planId) &&
      ctx.db.stationEconomy.stationId.find(stationId)
        ? [
            {
              stationId,
              shelves: stockedShelves(ctx, stationId, planId),
              purse: Number(shopPurse(ctx, stationId, now)),
            },
          ]
        : [],
    ),
    (stationId, definitionId) =>
      taken.reduce(
        (sum, h) =>
          h.toStation === stationId && h.definitionId === definitionId
            ? sum + h.quantity
            : sum,
        0,
      ),
  ).flatMap((offer) => {
    const route = routeOf({}, offer);
    const delivery = ctx.db.stationDelivery.id.find(
      deliveryId(offer.toStation, route),
    );
    const credits =
      delivery && routeDanger(delivery, now) === "Dangerous"
        ? Math.floor(offer.credits * (1 + ROUTE_SAFETY.premium))
        : offer.credits;
    if (BigInt(credits) > shopPurse(ctx, offer.toStation, now)) return [];
    return [
      {
        ...offer,
        credits,
        id: JSON.stringify([
          offer.fromStation,
          offer.toStation,
          offer.definitionId,
          offer.quantity,
        ]),
      },
    ];
  });
};
/** What waits at the counters now. Writes only what is different. */
function setOffers(ctx: Context) {
  const { stationHaul } = ctx.db,
    offers = new Map(offersNow(ctx).map((o) => [o.id, o])),
    changed = new Set<string>();
  for (const row of [...stationHaul.by_state.filter("open")]) {
    const offer = offers.get(row.id);
    if (
      offer &&
      BigInt(offer.credits) === row.credits &&
      BigInt(offer.deposit) === row.deposit
    )
      offers.delete(row.id);
    else {
      stationHaul.id.delete(row.id);
      changed.add(row.fromStation);
    }
  }
  for (const offer of offers.values()) {
    stationHaul.insert({
      ...offer,
      credits: BigInt(offer.credits),
      deposit: BigInt(offer.deposit),
      state: "open",
      characterId: "",
      containerId: "",
      takenMicros: 0n,
      endsMicros: 0n,
    });
    changed.add(offer.fromStation);
  }
  return changed;
}
/** What waits, and the marks over the heads of the clerks. */
function refresh(ctx: Context, ...stations: string[]) {
  for (const stationId of new Set([...setOffers(ctx), ...stations]))
    refreshWorkAt(ctx, stationId);
}

/** Every ten seconds what is too late or lost, once a minute what waits. */
let looked = false;
export function stepStationHauls(ctx: Context, previous: bigint | undefined) {
  const now = nowOf(ctx),
    { stationHaul } = ctx.db;
  if (!stationHaul || !periodStarts(previous, now, 10n * SECOND)) return;
  for (const haul of underWay(ctx))
    if (haul.endsMicros <= now) endHaul(ctx, haul, "time");
    else if (
      !intactCrate(ctx, haul) ||
      !ctx.db.character.id.find(haul.characterId)
    )
      endHaul(ctx, haul, "lost");
  if (looked && !periodStarts(previous, now, 60n * SECOND)) return;
  looked = true;
  for (const state of ["time", "lost"])
    for (const haul of [...stationHaul.by_state.filter(state)])
      if (now - haul.takenMicros > BigInt(RULES.lateHours) * HOUR)
        stationHaul.id.delete(haul.id);
  refresh(ctx);
}

// ------------------------------------------------------------------ the crate

/** Remove the crate and its contents from the cargo grid or the hauler’s hands. */
function takeCrateOut(
  ctx: Context,
  actor: Actor,
  { crate, items }: NonNullable<ReturnType<typeof intactCrate>>,
  causationId: string,
) {
  const { db } = ctx;
  if (
    crate.shipId &&
    findStackedCargoAbove(crate.id, [
      ...db.shipCargoContainer.by_ship.filter(crate.shipId),
    ]).length
  )
    fail("Another crate stands on it. Move that one first");
  for (const item of items) {
    db.inventoryItemMembership.itemId.delete(item.id);
    spendItemUnit(
      ctx,
      item,
      { causationId, actorId: actor.id },
      "hauled",
      item.quantity ?? 1,
    );
  }
  db.stationCargoRelease?.containerId.delete(crate.id);
  db.inventoryContainerScope.containerId.delete(crate.id);
  db.inventoryContainer.id.delete(crate.id);
  db.shipCargoContainer.id.delete(crate.id);
  if (crate.shipId) markShipFlightDirty(ctx, crate.shipId);
  else clearCarriedLoad(ctx, actor.id);
}
/** Without its seal it is a crate like any other. */
function openSeal({ db }: Context, containerId: string) {
  const crate = db.shipCargoContainer.id.find(containerId),
    box = db.inventoryContainer.id.find(containerId),
    label = crate && cargoContainerSpec(crate.sizeClass)?.displayName;
  if (!label) return;
  db.shipCargoContainer.id.update({
    ...crate,
    label,
    revision: crate.revision + 1n,
  });
  if (box) db.inventoryContainer.id.update({ ...box, name: label });
}

/** It does not arrive. The deposit pays for the goods, and the fee goes back to the shops over there. */
function endHaul(ctx: Context, haul: Haul, why: "time" | "lost" | "opened") {
  const { stationHaul, stationEconomy } = ctx.db,
    event = { actorId: haul.characterId, ref: haul.id, moves: [] };
  // A station that is gone has no purse.
  if (stationEconomy.stationId.find(haul.fromStation))
    moveStock(ctx, haul.fromStation, {
      ...event,
      kind: "haul-kept",
      spent: haul.deposit,
    });
  if (stationEconomy.stationId.find(haul.toStation))
    moveStock(ctx, haul.toStation, {
      ...event,
      kind: "haul-missed",
      back: haul.credits,
    });
  openSeal(ctx, haul.containerId);
  if (why === "opened") stationHaul.id.delete(haul.id);
  else
    stationHaul.id.update({
      ...haul,
      state: why,
      containerId: "",
      takenMicros: nowOf(ctx),
      endsMicros: 0n,
    });
  refresh(ctx, haul.fromStation, haul.toStation);
}

// ---------------------------------------------------------------- the reducers

interface Request {
  haulId: string;
  operationId: string;
}
/** The customer at the freight counter of this station. */
function atCounter(ctx: Context, actor: Actor, stationId: string, hand?: Haul) {
  // A clerk can accept a hand delivery beside the desk as well as across it.
  const near = hand && besideClerk(ctx, hand);
  const { place, shop } = servedAt(
    ctx,
    actor,
    FREIGHT_SHOP_ID,
    undefined,
    () => !!near,
  );
  if (place.stationId !== stationId) fail("Go to the right station first");
  requireOpen(ctx, place, shop);
  if (hand && !near)
    fail("Stand beside the freight clerk to hand over the crate");
}
export function takeStationHaul(
  ctx: Context,
  { haulId, operationId: request }: Request,
) {
  const { db } = ctx,
    actor = connectedActor(ctx),
    operationId = `haul-take:${request}`,
    receipt = checkStationReceipt(ctx, actor.id, operationId, haulId);
  if (receipt.replay) return;
  const offer = offersNow(ctx).find(({ id }) => id === haulId);
  if (!offer || !knowsRoute(ctx, actor.owner, offer))
    return fail("This crate is not waiting any more");
  atCounter(ctx, actor, offer.fromStation);
  const own = haulsOf(ctx, actor.id);
  if (own.filter(({ state }) => state === "taken").length >= RULES.most)
    fail(`You have ${RULES.most} crates on the way. Deliver one first`);
  const open = openWork(ctx, actor.id);
  if (open >= RULE_LIMITS.quests)
    fail(`You have ${open} quests. Finish one, or give one up first`);
  const ships = ownShipsHere(ctx, actor, offer.fromStation);
  if (!ships.length) fail("Dock your ship here first");
  for (const { id, state } of own)
    if (state !== "taken") db.stationHaul.id.delete(id);

  const now = nowOf(ctx),
    { sizeClass, stacks } = crateOf(offer),
    spec = cargoContainerSpec(sizeClass)!,
    // Cargo can change hands. Only the owner's work log names the route.
    label = "Sealed freight crate";
  let containerId: string | undefined;
  // On top of the ship's own crate when that one fills the grid, as in every small ship.
  for (const onCrates of [false, true])
    for (const shipId of ships)
      containerId ??= crateOnGrid(
        ctx,
        shipId,
        [{ sizeClass, label }],
        onCrates,
      );
  if (!containerId)
    return fail(
      `No free place on the cargo grid of your ship for a crate of ${spec.footprintCellsX} × ${spec.footprintCellsY} m, ${spec.heightM} m high`,
    );
  insertShipStock(
    ctx,
    itemDefinitions(ctx),
    db.inventoryContainer.id.find(containerId)!,
    db.inventoryContainerScope.containerId.find(containerId)!,
    stacks.map((stack) => ({ ...stack, definitionId: offer.definitionId })),
    // Not the work of whoever hauls it.
    SHOP_ITEM_SOURCE,
  );
  const haul = {
      ...offer,
      id: ctx.newUuidV4().toString(),
      credits: BigInt(offer.credits),
      deposit: BigInt(offer.deposit),
      state: "taken",
      characterId: actor.id,
      containerId,
      takenMicros: now,
      endsMicros: now + BigInt(RULES.hours) * HOUR,
    },
    event = { actorId: actor.id, ref: haul.id };
  db.stationHaul.insert(haul);
  moveStock(ctx, haul.fromStation, {
    ...event,
    kind: "haul-sent",
    moves: [goodsMove(ctx, haul.fromStation, haul, -haul.quantity)],
  });
  // Set aside, so that nobody hauls for nothing.
  moveStock(ctx, haul.toStation, {
    ...event,
    kind: "haul-held",
    moves: [],
    paid: haul.credits,
  });
  const money = changeMoney(ctx, actor, {
    currency: CREDITS,
    delta: -haul.deposit,
    reason: "haul-deposit",
    operationId,
    ref: haul.definitionId,
  });
  refresh(ctx, haul.fromStation);
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId: haul.fromStation,
    operationId,
    kind: "haul-take",
    request: haulId,
    targetId: haul.id,
    creditsDelta: -haul.deposit,
    resultingRevision: money.revision,
  });
}
export function deliverStationHaul(ctx: Context, request: Request) {
  settleHaul(ctx, request, "grid");
}
export function handOverStationHaul(ctx: Context, request: Request) {
  settleHaul(ctx, request, "hand");
}
function settleHaul(
  ctx: Context,
  { haulId, operationId: request }: Request,
  method: "grid" | "hand",
) {
  const actor = connectedActor(ctx),
    operationId = `haul-deliver:${request}`,
    intent = method === "hand" ? `hand:${haulId}` : haulId,
    receipt = checkStationReceipt(ctx, actor.id, operationId, intent);
  if (receipt.replay) return;
  const haul = ctx.db.stationHaul.id.find(haulId);
  if (
    haul?.characterId !== actor.id ||
    haul.state !== "taken" ||
    !knowsRoute(ctx, actor.owner, haul)
  )
    return fail("You have no such crate");
  if (haul.endsMicros <= nowOf(ctx)) fail("It is too late for this crate");
  atCounter(ctx, actor, haul.toStation, method === "hand" ? haul : undefined);
  if (method === "hand" && isStunned(ctx, actor.id, nowOf(ctx)))
    fail("Wait until the stun wears off");
  const found =
    method === "hand"
      ? carriedHere(ctx, haul)
      : standsReady(ctx, haul, ownShipsHere(ctx, actor, haul.toStation));
  if (!found)
    return fail(
      method === "hand"
        ? "Carry this sealed crate to the clerk"
        : "The crate is not on the cargo grid of your docked ship",
    );
  takeCrateOut(ctx, actor, found, receipt.id);
  ctx.db.stationHaul.id.delete(haul.id);
  // There is always room for it, also when others have filled the shelf since.
  moveStock(ctx, haul.toStation, {
    kind: "haul-delivered",
    actorId: actor.id,
    ref: haul.id,
    moves: [goodsMove(ctx, haul.toStation, haul, haul.quantity)],
  });
  payBack(ctx, actor, haul, operationId);
  const paid = changeMoney(ctx, actor, {
    currency: CREDITS,
    delta: haul.credits,
    reason: "haul",
    operationId,
    ref: haul.definitionId,
  });
  payHaul(ctx, actor.id, "Freight delivered", haul.credits);
  refresh(ctx, haul.toStation);
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId: haul.toStation,
    operationId,
    kind: "haul-deliver",
    request: intent,
    targetId: haulId,
    creditsDelta: haul.deposit + haul.credits,
    resultingRevision: paid.revision,
  });
}
const payBack = (ctx: Context, actor: Actor, haul: Haul, operationId: string) =>
  changeMoney(ctx, actor, {
    currency: CREDITS,
    delta: haul.deposit,
    reason: "haul-back",
    operationId,
    ref: haul.definitionId,
  });
/** Give it up. Docked where it came from, it goes back on the shelf and the deposit is returned.
 * Anywhere else the seal opens: the goods are theirs and the deposit is gone. */
export function dropStationHaul(
  ctx: Context,
  characterId: string,
  haulId: string,
) {
  const { db } = ctx,
    haul = db.stationHaul.id.find(haulId);
  if (!haul || haul.characterId !== characterId)
    return fail("You have no such crate");
  if (haul.state !== "taken") return void db.stationHaul.id.delete(haulId);
  const actor = db.character.id.find(characterId)!,
    crate = db.shipCargoContainer.id.find(haul.containerId);
  if (crate && !crate.shipId) {
    if (db.crewCarry.subjectId.find(crate.id))
      fail("Put this crate aboard your ship first");
    if (!db.stationCrate.containerId.find(crate.id))
      fail("Catch the floating crate and bring it aboard first");
  }
  if (crate && !db.ship.id.find(crate.shipId))
    fail("The station has this crate. Load it into your ship first");
  const back = standsReady(
    ctx,
    haul,
    ownShipsHere(ctx, actor, haul.fromStation),
  );
  if (!back) return endHaul(ctx, haul, "opened");
  takeCrateOut(ctx, actor, back, haulId);
  db.stationHaul.id.delete(haulId);
  const event = { actorId: characterId, ref: haulId };
  const move = goodsMove(ctx, haul.fromStation, haul, -haul.quantity);
  moveStock(ctx, haul.fromStation, {
    ...event,
    kind: "haul-returned",
    moves: [{ ...move, change: haul.quantity }],
  });
  if (db.stationEconomy.stationId.find(haul.toStation))
    moveStock(ctx, haul.toStation, {
      ...event,
      kind: "haul-missed",
      moves: [],
      back: haul.credits,
    });
  payBack(ctx, actor, haul, `haul-return:${haulId}`);
  refresh(ctx, haul.fromStation);
}

// ----------------------------------------------------------------- the people

/** The freight clerk of this station has a crate for this player, or waits for one of theirs. */
export function haulPeople(
  ctx: Context,
  characterId: string,
  stationId: string,
  offers?: HaulOffers,
) {
  if (!ctx.db.stationHaul) return [];
  const actor = ctx.db.character.id.find(characterId);
  if (!actor) return [];
  const own = haulsOf(ctx, characterId).filter((h) => h.state === "taken"),
    ships = own.length ? ownShipsHere(ctx, actor, stationId) : [],
    done = own.find(
      (h) =>
        h.toStation === stationId &&
        knowsRoute(ctx, actor.owner, h) &&
        h.endsMicros > nowOf(ctx) &&
        (carriedHere(ctx, h) || standsReady(ctx, h, ships)),
    );
  if (done)
    return [
      {
        npcId: clerkOf(ctx, stationId),
        name: haulName(ctx, done),
        ready: true,
      },
    ];
  if (own.length >= RULES.most) return [];
  // One pass over open stock per station. The choice, even the first
  // matching destination, belongs to the visitor, never to the station.
  let rows = offers?.get(stationId);
  if (!rows) {
    rows = [...ctx.db.stationHaul.by_state.filter("open")].filter(
      (h) => h.fromStation === stationId,
    );
    offers?.set(stationId, rows);
  }
  const open = rows.find((h) => knowsRoute(ctx, actor.owner, h));
  return open
    ? [
        {
          npcId: clerkOf(ctx, stationId),
          name: haulName(ctx, open),
          ready: false,
        },
      ]
    : [];
}

// ----------------------------------------------------------------------- views

export function visibleStationHauls(ctx: ReadContext) {
  const seen = shopsInView(ctx),
    actor = seen && activeCharacterFor(ctx.db, ctx.sender);
  if (!actor || !seen.shops.some(({ id }) => id === FREIGHT_SHOP_ID)) return [];
  const { stationId } = seen.place,
    ships = ownShipsHere(ctx, actor, stationId);
  const checked = new Map<string, string>();
  // Station names identify plans, not hosts. Never reveal an uncharted system through a job.
  let chart: ReturnType<typeof knownStars> | undefined;
  function destination(station: string) {
    const system = ctx.db.stationPlanHost.stationId.find(station)?.systemId;
    return system && (chart ??= knownStars(ctx)).systems.has(system)
      ? system
      : "";
  }
  function refusal(size: ReturnType<typeof crateOf>["sizeClass"]) {
    if (!ships.length) return "Dock your ship here first";
    const prior = checked.get(size);
    if (prior !== undefined) return prior;
    const reason = ships.some((id) => hasCrateSpace(ctx, id, size))
      ? ""
      : "No room on your cargo grid";
    checked.set(size, reason);
    return reason;
  }
  return [
    ...haulsOf(ctx, actor.id).filter(({ state }) => state === "taken"),
    ...[...ctx.db.stationHaul.by_state.filter("open")].filter(
      (h) => h.fromStation === stationId,
    ),
  ]
    .filter((h) => knowsRoute(ctx, actor.owner, h))
    .map((haul) => {
      const held =
        haul.state === "taken" &&
        haul.toStation === stationId &&
        !!carriedHere(ctx, haul);
      return {
        id: haul.id,
        fromName: placeName(ctx, haul.fromStation),
        toName: placeName(ctx, haul.toStation),
        toSystemId: destination(haul.toStation),
        definitionId: haul.definitionId,
        quantity: haul.quantity,
        credits: haul.credits,
        deposit: haul.deposit,
        sizeClass: crateOf(haul).sizeClass,
        refusal:
          haul.state === "open"
            ? refusal(crateOf(haul).sizeClass)
            : held && !besideClerk(ctx, haul)
              ? "Move closer to the clerk"
              : "",
        state:
          haul.state === "open"
            ? "open"
            : haul.toStation === stationId
              ? held
                ? "carried"
                : "here"
              : "away",
        aboard:
          !held && haul.state === "taken" && !!standsReady(ctx, haul, ships),
        endsMicros: haul.endsMicros,
      };
    });
}
/** The crates of a player as rows of the quest log. */
export function haulQuests(ctx: Pick<ReadContext, "db" | "sender">) {
  const own = activeCharacterFor(ctx.db, ctx.sender);
  if (!own) return [];
  const visible = haulsOf(ctx, own.id).filter(
    (h) => h.state === "taken" || knowsRoute(ctx, own.owner, h),
  );
  return visible.map((haul) => {
    // A sealed crate is still the player's responsibility if access changes.
    // Keep the existing Give up action and refund path without naming the route.
    if (haul.state === "taken" && !knowsRoute(ctx, own.owner, haul)) {
      const origin = knowsStation(ctx, own.owner, haul.fromStation);
      return {
        questId: HAUL_QUEST + haul.id,
        name: "Sealed freight crate",
        summary:
          "This route is unavailable. Giving up away from the pickup station opens the crate. You keep the goods and lose the deposit.",
        giver: origin ? clerkOf(ctx, haul.fromStation) : "",
        level: 1,
        reward: { credits: 0, chitsOf: "", chits: 0, experience: 0, items: [] },
        state: "active",
        steps: [
          {
            text: origin
              ? `Dock at ${placeName(ctx, haul.fromStation)} with the sealed crate on your cargo grid, then choose Give up to recover your ${haul.deposit} cr deposit.`
              : "Wait for the route to reopen or give up the haul.",
            done: false,
            have: 0,
            of: 0,
          },
        ],
        leadsTo: "",
        music: "",
        startedMicros: haul.takenMicros,
        endsMicros: haul.endsMicros,
        failed: "",
      };
    }
    const taken = haul.state === "taken",
      to = placeName(ctx, haul.toStation),
      shop = stationShop(FREIGHT_SHOP_ID, planOf(ctx, haul.toStation)),
      there =
        taken &&
        !!(
          carriedHere(ctx, haul) ||
          standsReady(ctx, haul, ownShipsHere(ctx, own, haul.toStation))
        );
    return {
      questId: HAUL_QUEST + haul.id,
      name: haulName(ctx, haul),
      summary: taken
        ? `Deliver the sealed crate at ${shop?.name ?? "the freight counter"} on ${to}. Carry it to the clerk or leave it on your docked ship’s cargo grid. You earn ${haul.credits} cr and get your ${haul.deposit} cr deposit back. Giving up forfeits the deposit unless you return the crate on your cargo grid at ${placeName(ctx, haul.fromStation)}.`
        : `The crate did not get to ${to}${haul.state === "time" ? " in time. The seal is open and the goods are yours" : ""}. Your deposit of ${haul.deposit.toLocaleString("en-US")} cr has paid for the goods. The freight counter has other crates.`,
      // Whoever it is handed to, once it is there.
      giver: clerkOf(ctx, there ? haul.toStation : haul.fromStation),
      level: 1,
      reward: {
        credits: Number(haul.credits),
        chitsOf: "",
        chits: 0,
        experience: 0,
        items: [],
      },
      state: !taken ? "failed" : there ? "ready" : "active",
      steps: [
        {
          text: `Bring the sealed crate to ${to} by hand or on your cargo grid`,
          done: there,
          have: 0,
          of: 0,
        },
        ...(there
          ? [
              {
                text: "Hand it over at the freight counter",
                done: false,
                have: 0,
                of: 0,
              },
            ]
          : []),
      ],
      leadsTo: taken ? `person:${clerkOf(ctx, haul.toStation)}` : "",
      music: "",
      startedMicros: haul.takenMicros,
      endsMicros: haul.endsMicros,
      failed: taken ? "" : haul.state,
    };
  });
}
