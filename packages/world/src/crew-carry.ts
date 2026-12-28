/**
 * A load in the arms: a small crate, a missile, a part of a ship. Lifting moves nothing. The load
 * keeps its own rows, and `crew_carry` keeps everybody else away from it (`cargo-in-beam.ts`). One
 * transaction then puts it down on a grid, a floor or into a storage. When the carrier is hit hard,
 * stunned, runs, sits down, leaves or dies, it falls where they stood last.
 */
import {
  SenderError,
  t,
  type Infer,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  cargoContainerSpec,
  findStackedCargoAbove,
  projectCargoFootprintToShipLocal,
  validateCargoGridPlacement,
} from "@sidereal/sim/cargo-containers";
import {
  CARRY,
  CARRY_REACH_M,
  crateFitsArms,
  isBulky,
  loadOf,
  loadedWalk,
  type Load,
} from "@sidereal/sim/carry-load";
import { canReachOnDeck } from "@sidereal/sim/construction-collision";
import { writeGroundPlacement } from "@sidereal/sim/ground-placement";
import {
  checkDefinitionCompatibleWithSlot,
  fitDefinitionInSlot,
} from "@sidereal/sim/inventory-slot-policy";
import { itemSize } from "@sidereal/sim/inventory";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { activeCharacterFor } from "./active-character";
import {
  MAX_CONTAINERS_PER_SHIP,
  assertPhysicalContainerReachable,
  canAccessShipCargo,
  canCharacterAccessShipCargo,
  deckCargoGridBounds,
  deckClearHeightM,
  effectiveCargoRevision,
  resolveShipLocalCargoPlacement,
  standingCrates,
} from "./cargo-containers";
import {
  CRATE_IN_BEAM,
  crateInStationBeam,
  placeKeptForBeam,
} from "./cargo-in-beam";
import { clearAim } from "./combat";
import { isDead } from "./combat-damage";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { visibleBodiesToDraw } from "./construction-passenger-views";
import { beginCrewWork, placeAtStorage, type LoadWork } from "./crew-work";
import { waysAround } from "./crate-ways";
import { createConstructionStandingSupport } from "./construction-standing-support";
import { groundWrapper } from "./inventory-ground";
import { groundItemsInSight } from "./inventory-operations";
import { bindPickedUp, requireBoundMove, requireUnbound } from "./item-binding";
import { itemDefinitions } from "./item-definitions";
import { resolveCargoAccess } from "./scoped-inventory";
import {
  legacyInventorySnapshot,
  moveScopedCargo,
  readCargo,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";
import { shipPrefabBinding } from "./ship-logic";
import { placeCrate } from "./station-cargo";
import { ownLocationOnStation, stationPlace } from "./station-visit";
import { containerContentsMassKg } from "./tractor-beam";
import type { crewCarry } from "./crew-carry-tables";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Row = Infer<typeof crewCarry.rowType>;
type Actor = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;
/** Part of the database: some callers and tests describe only the tables they use. */
type CarryDb = Partial<Pick<Context["db"], "crewCarry">>;
/** Where a body or a load is: metres on a deck of a ship or a station. */
type Place = {
  shipId: string;
  deckId: string;
  x: number;
  y: number;
  elevationM: number;
};

const NO_HANDS = "Your arms are full. Put the load down first";
/** A load that finds no free floor within this of the body looks further, metres. */
const FALLS_WITHIN_M = 3;
/** The carrier's last place is written about once a metre. */
const STEP_M = 1;
const standingSupport = createConstructionStandingSupport();
function fail(message: string): never {
  throw new SenderError(message);
}

/** Why somebody cannot use a gun, a tool or both hands for something else now. */
export function armsFull(
  db: CarryDb,
  characterId: string,
  twoHanded = false,
): string | undefined {
  const arms = db.crewCarry?.characterId.find(characterId)?.arms;
  return arms === 2 || (arms && twoHanded) ? NO_HANDS : undefined;
}
export function requireFreeArms(db: CarryDb, characterId: string, both = true) {
  const full = armsFull(db, characterId, both);
  if (full) fail(full);
}
/** The walk of somebody with a load. */
export function walkLoaded<
  T extends { dx: number; dy: number; sprint: boolean },
>(db: CarryDb, characterId: string, command: T): T {
  const pace = db.crewCarry?.characterId.find(characterId)?.pace;
  return pace ? loadedWalk(command, pace) : command;
}

/** In a seat, at the helm or outside: nobody holds a load there. */
const seated = ({ db }: Pick<Context, "db">, { id, shipId }: Actor) =>
  !!db.couchSeat.characterId.find(id) ||
  !!db.constructionPilotSeat.characterId.find(id) ||
  db.station.shipId.find(shipId)?.occupantId === id ||
  !!db.evaBody.characterId.find(id);

/** The floor under somebody. Reads no right: a load falls also where its carrier is only a guest. */
function floorUnder(ctx: Pick<Context, "db">, actor: Actor): Place | undefined {
  if (!actor.shipId || ctx.db.evaBody.characterId.find(actor.id)) return;
  const { localX: x, localY: y } = actor,
    station = stationPlace(ctx, actor);
  if (station) {
    const { instanceId: shipId, deckId } = ownLocationOnStation(station);
    return { shipId, deckId, x, y, elevationM: station.floorM };
  }
  const location = ctx.db.constructionLocation.characterId.find(actor.id),
    instance = ctx.db.constructionInstance.id.find(actor.shipId),
    deck = location && ctx.db.constructionDeck.id.find(location.deckId);
  if (!location || !instance || !deck) return;
  try {
    const elevationM = standingSupport({ actor, location, instance, deck });
    return { shipId: instance.id, deckId: deck.id, x, y, elevationM };
  } catch {
    return;
  }
}
const counters = ({ db }: Pick<Context, "db">, id: string) => ({
  hits: db.characterVitals.characterId.find(id)?.hitSequence ?? 0n,
  stuns: db.combatAction.characterId.find(id)?.stunSequence ?? 0n,
});

function carrier(ctx: Context) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Enter the lab first");
  return actor;
}
function takeUp(
  ctx: Context,
  actor: Actor,
  load: Load,
  what: Pick<
    Row,
    "kind" | "subjectId" | "look" | "grade" | "quantity" | "massKg"
  >,
) {
  const at = floorUnder(ctx, actor);
  if (!at) fail("Stand on a deck first");
  clearAim(ctx, actor.id);
  ctx.db.crewCarry.insert({
    ...what,
    ...load,
    characterId: actor.id,
    shipId: at.shipId,
    startedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  const step = { ...at, characterId: actor.id, ...counters(ctx, actor.id) };
  if (ctx.db.crewCarryStep.characterId.find(actor.id))
    ctx.db.crewCarryStep.characterId.update(step);
  else ctx.db.crewCarryStep.insert(step);
  return at;
}
function forget(ctx: Context, characterId: string) {
  ctx.db.crewCarry.characterId.delete(characterId);
  ctx.db.crewCarryStep.characterId.delete(characterId);
}
function weigh(massKg: number, bulky: boolean) {
  const load = loadOf(massKg, bulky);
  return typeof load === "string" ? fail(load) : load;
}
const massIn = (ctx: Context, containerId: string) => {
  const contents = containerContentsMassKg(ctx, containerId);
  return contents.ok ? contents.massKg : fail(contents.reason);
};

// ------------------------------------------------------------------ up

/** Takes a crate, goods on the floor or goods out of a storage into the arms. */
export function liftLoad(
  ctx: Context,
  { kind, id }: { kind: string; id: string },
) {
  const actor = carrier(ctx);
  if (ctx.db.crewCarry.characterId.find(actor.id))
    fail("Put down what you carry first");
  if (seated(ctx, actor)) fail("Stand on a deck first");
  if (actor.sprinting) fail("Stand still to lift it");
  if (kind === "crate") liftCrate(ctx, actor, id);
  else if (kind === "item") liftGoods(ctx, actor, id);
  else fail("Invalid input");
}

const crateAccess = (
  ctx: Context,
  crate: NonNullable<
    ReturnType<Context["db"]["shipCargoContainer"]["id"]["find"]>
  >,
) => ({
  kind: "cargo" as const,
  container: ctx.db.inventoryContainer.id.find(crate.id)!,
  shipId: crate.shipId,
  ownerCharacterId: "",
  carried: false,
  revision: crate.revision,
  cargoRow: crate,
});

function liftCrate(ctx: Context, actor: Actor, id: string) {
  const crate = ctx.db.shipCargoContainer.id.find(id);
  if (!crate || crate.shipId !== actor.shipId)
    fail("Cargo container not found");
  if (
    !canAccessShipCargo(
      ctx,
      crate.shipId,
      actor,
      ctx.timestamp.microsSinceUnixEpoch,
    )
  )
    fail("Ship cargo access denied");
  if (crateInStationBeam(ctx.db, id)) fail(CRATE_IN_BEAM);
  if (!crateFitsArms(crate.sizeClass))
    fail(
      "Too large for two arms. Use a tractor beam, a drone or a crane to move it",
    );
  if (findStackedCargoAbove(id, standingCrates(ctx, crate.shipId)).length)
    fail("Something stands on it");
  assertPhysicalContainerReachable(ctx, actor, crateAccess(ctx, crate));
  const spec = cargoContainerSpec(crate.sizeClass)!,
    massKg = spec.tareMassKg + massIn(ctx, id);
  takeUp(
    ctx,
    actor,
    weigh(massKg, Math.max(spec.footprintCellsX, spec.footprintCellsY) > 0.5),
    {
      kind: "crate",
      subjectId: id,
      look: crate.sizeClass,
      grade: 1,
      quantity: 1,
      massKg,
    },
  );
}

type Item = NonNullable<
  ReturnType<Context["db"]["inventoryItem"]["id"]["find"]>
>;
function liftGoods(ctx: Context, actor: Actor, id: string) {
  const item = ctx.db.inventoryItem.id.find(id),
    definition = item && itemDefinitions(ctx).item(item);
  if (!item || !definition) fail("Item is out of reach");
  if (!isBulky(definition)) fail("This fits into a bag");
  requireBoundMove(ctx, actor.id, id, "");
  requireUnbound(ctx, id);
  const quantity = item.quantity ?? 1,
    one = loadOf(definition.massKg),
    all = loadOf(definition.massKg * quantity);
  if (typeof all === "string" && typeof one !== "string" && quantity > 1)
    fail("Too heavy to carry all of them. Split the stack first");
  weigh(definition.massKg * quantity, false);
  const lying = groundItemsInSight(ctx).find((g) => g.id === id);
  let wrapperId: string, from: string | undefined;
  if (lying) {
    if (!lying.reachable()) fail("Item is out of reach");
    wrapperId = lying.containerId;
    if (item.characterId !== actor.id) takeOver(ctx, actor, item, wrapperId);
  } else {
    from = readCargo(ctx).rootForContainer(item.containerId);
    wrapperId = outOfStorage(ctx, actor, item);
  }
  const [held] = ctx.db.inventoryItem.by_container.filter(wrapperId);
  if (!held) fail("Item is out of reach");
  bindPickedUp(ctx, actor.id, held.id);
  if (from) showAtStorage(ctx, actor, "fetch", from);
  const massKg = massIn(ctx, wrapperId);
  const at = takeUp(ctx, actor, weigh(massKg, false), {
    kind: "item",
    subjectId: wrapperId,
    look: held.definitionId,
    grade: held.grade ?? 1,
    quantity: held.quantity ?? 1,
    massKg,
  });
  lay(ctx, wrapperId, at);
}

/** Goods that somebody else let lie: the carrier's from now on, with everything inside. */
function takeOver(ctx: Context, actor: Actor, item: Item, wrapperId: string) {
  const { db } = ctx,
    from = item.characterId,
    old = from ? legacyInventorySnapshot(ctx, from) : undefined,
    own = legacyInventorySnapshot(ctx, actor.id),
    characterId = actor.id,
    moved = new Set<string>(),
    boxes = [wrapperId];
  for (let n = 0; n < boxes.length; n++) {
    if (n > 64) fail("Container cycle or nesting limit");
    const box = db.inventoryContainer.id.find(boxes[n]!)!;
    db.inventoryContainer.id.update({ ...box, characterId });
    for (const row of [...db.inventoryItem.by_container.filter(box.id)]) {
      if (moved.has(row.id)) fail("Container cycle or nesting limit");
      moved.add(row.id);
      db.inventoryItem.id.update({ ...row, characterId });
      for (const c of db.inventoryContainer.by_character.filter(from))
        if (c.parentItemId === row.id) boxes.push(c.id);
    }
  }
  const binding = db.storageBinding.containerId.find(wrapperId)!;
  db.storageBinding.id.delete(binding.id);
  db.storageBinding.insert({
    ...binding,
    id: `${characterId}:ground:${wrapperId}`,
    characterId,
  });
  if (old) {
    for (const h of [...db.inventoryHotbar.by_character.filter(from)])
      if (moved.has(h.itemId))
        db.inventoryHotbar.id.update({ ...h, itemId: "" });
    synchronizeLegacyInventory(ctx, from, old);
  }
  synchronizeLegacyInventory(ctx, characterId, own);
  for (const id of [from, characterId]) {
    const state = db.inventoryState.characterId.find(id);
    if (state)
      db.inventoryState.characterId.update({
        ...state,
        revision: state.revision + 1n,
      });
  }
}

/** As a move reads it: a crate that was dragged or carried counts its own moves too. */
function revisionOf(ctx: Context, containerId: string) {
  const reader = readCargo(ctx),
    root = reader.rootForContainer(containerId);
  for (const c of root ? reader.containersForRoot(root) : [])
    if (c.id === containerId) return c.revision;
  return fail("Container unavailable");
}
/** The small storage of goods on a floor counts as the carrier's own only while goods are moved. */
function ownScope(ctx: Context, wrapperId: string, own: boolean) {
  for (const row of [
    ...ctx.db.inventoryContainerScope.by_root.filter(wrapperId),
  ])
    ctx.db.inventoryContainerScope.containerId.update({
      ...row,
      rootKind: own ? "character" : "legacy-private",
    });
}
/** One move under the rules of every move between storages, with the newest revisions. */
function move(
  ctx: Context,
  characterId: string,
  itemId: string,
  from: string,
  to: string,
  at: { x: number; y: number; rotated: boolean },
) {
  const wrappers = [from, to].filter((id) =>
    ctx.db.storageBinding.containerId
      .find(id)
      ?.placementId.startsWith("ground:"),
  );
  for (const id of wrappers) ownScope(ctx, id, true);
  moveScopedCargo(ctx, {
    ...at,
    operationId: `carry-${ctx.newUuidV4()}`,
    itemId,
    expectedItemRevision:
      ctx.db.inventoryItemMembership.itemId.find(itemId)?.revision ??
      fail("Item is out of reach"),
    sourceContainerId: from,
    expectedSourceRevision: revisionOf(ctx, from),
    destinationContainerId: to,
    expectedDestinationRevision: revisionOf(ctx, to),
    expectedCharacterRevision:
      ctx.db.inventoryState.characterId.find(characterId)?.revision ?? 0n,
  });
  for (const id of wrappers) ownScope(ctx, id, false);
}
/** Out of a rack, a shelf or a crate, into a small storage of its own as on a floor. */
function outOfStorage(ctx: Context, actor: Actor, item: Item) {
  const pockets = [
      ...ctx.db.inventoryContainer.by_character.filter(actor.id),
    ].find((c) => c.carried && !c.parentItemId && c.kind === "grid"),
    at = floorUnder(ctx, actor);
  if (!pockets || !at || item.equipmentSlot || item.characterId === actor.id)
    fail("Item is out of reach");
  const before = legacyInventorySnapshot(ctx, actor.id),
    { container, binding } = groundWrapper(
      ctx,
      pockets,
      itemDefinitions(ctx).item(item),
      actor,
      placementOf(item.id, at),
    );
  ctx.db.inventoryContainer.insert(container);
  ctx.db.storageBinding.insert(binding);
  synchronizeLegacyInventory(ctx, actor.id, before);
  move(ctx, actor.id, item.id, item.containerId, container.id, {
    x: 0,
    y: 0,
    rotated: false,
  });
  return container.id;
}

// ------------------------------------------------------------------ down

/**
 * Down again. A crate: `x`, `y` are the half metres of the ship's plan, as for a crate that is
 * dragged. Goods: metres on the deck, or `containerId` for a storage.
 */
export function putLoadDown(
  ctx: Context,
  args: { x: number; y: number; quarterTurns: number; containerId: string },
) {
  const actor = carrier(ctx),
    row = ctx.db.crewCarry.characterId.find(actor.id);
  if (!row) fail("You carry nothing");
  const at = floorUnder(ctx, actor);
  if (!at) return letGo(ctx, actor.id);
  if (row.kind === "crate") {
    if (args.containerId) fail("A crate stands on a floor");
    const now = ctx.timestamp.microsSinceUnixEpoch;
    if (!canAccessShipCargo(ctx, at.shipId, actor, now))
      fail(
        ctx.db.stationVisit?.characterId.find(actor.id)
          ? "Loose crates may not stand here. Carry it back to your ship"
          : "Ship cargo access denied",
      );
    forget(ctx, actor.id);
    standCrate(ctx, row.subjectId, { ...at, ...args });
    // Out of reach: the whole step is taken back, and the load is still in the arms.
    assertPhysicalContainerReachable(
      ctx,
      actor,
      crateAccess(ctx, ctx.db.shipCargoContainer.id.find(row.subjectId)!),
    );
  } else if (args.containerId) store(ctx, actor, row, args.containerId);
  else {
    const reader = readCargo(ctx, ctx.timestamp.microsSinceUnixEpoch),
      access = resolveCargoAccess(reader),
      floor =
        "ok" in access ? undefined : reader.geometry(at.shipId, at.deckId);
    // A guest without a right to the cargo puts it at the feet.
    if (floor?.supportHeightAt) {
      const body = { shipId: at.shipId, deckId: at.deckId };
      if (
        !canReachOnDeck(
          floor.frame,
          { ...body, position: [at.x, at.y] },
          { ...body, position: [args.x, args.y] },
          CARRY_REACH_M,
        )
      )
        fail("Out of reach");
      const elevationM = floor.supportHeightAt(args.x, args.y);
      if (!Number.isFinite(elevationM)) fail("No free floor there");
      Object.assign(at, { x: args.x, y: args.y, elevationM });
    }
    forget(ctx, actor.id);
    lay(ctx, row.subjectId, at);
  }
}

const placementOf = (itemId: string, { shipId, ...at }: Place) =>
  writeGroundPlacement({
    version: 2,
    itemId,
    instanceId: shipId,
    deckId: at.deckId,
    elevationM: at.elevationM,
  });
/** Goods and their small storage lie here now. */
function lay(ctx: Context, wrapperId: string, at: Place) {
  const container = ctx.db.inventoryContainer.id.find(wrapperId),
    binding = ctx.db.storageBinding.containerId.find(wrapperId),
    [item] = ctx.db.inventoryItem.by_container.filter(wrapperId);
  if (!container || !binding || !item) return;
  ctx.db.inventoryContainer.id.update({
    ...container,
    shipId: at.shipId,
    localX: at.x,
    localY: at.y,
  });
  ctx.db.storageBinding.id.update({
    ...binding,
    placementId: placementOf(item.id, at),
  });
  for (const id of new Set([container.shipId, at.shipId]))
    if (ctx.db.ship.id.find(id)) markShipFlightDirty(ctx, id);
}

/** For everybody's eyes: the body turns to the storage and the load goes over its edge. */
function showAtStorage(
  ctx: Context,
  actor: Actor,
  kind: LoadWork,
  storageId: string,
) {
  const place = placeAtStorage(ctx, actor, storageId);
  if (place) beginCrewWork(ctx, actor, kind, place.at, place.heightM);
}

/** Goods into a storage: onto the same goods first, then into a free place. What finds no room
 * stays in the arms. */
function store(ctx: Context, actor: Actor, row: Row, containerId: string) {
  const [item] = ctx.db.inventoryItem.by_container.filter(row.subjectId);
  if (!item) fail("You carry nothing");
  const defs = itemDefinitions(ctx),
    d = defs.item(item),
    reader = readCargo(ctx, ctx.timestamp.microsSinceUnixEpoch),
    root = reader.rootForContainer(containerId),
    box =
      root &&
      [...reader.containersForRoot(root)].find((c) => c.id === containerId);
  if (!box || box.kind !== "grid" || root === row.subjectId)
    fail("Destination is unavailable");
  const there = [...ctx.db.inventoryItem.by_container.filter(containerId)].map(
      (i) => ({ i, ...itemSize(i, defs.item(i)) }),
    ),
    same = there.find(
      ({ i }) =>
        i.definitionId === item.definitionId &&
        (i.grade ?? 1) === (item.grade ?? 1) &&
        (i.quantity ?? 1) < (d.maxStack ?? 1),
    );
  const free = (x: number, y: number, rotated: boolean) => {
    const w = rotated ? d.height : d.width,
      h = rotated ? d.width : d.height;
    return (
      x + w <= box.width &&
      y + h <= box.height &&
      !there.some(
        ({ i, width, height }) =>
          x < i.x + width && x + w > i.x && y < i.y + height && y + h > i.y,
      )
    );
  };
  const spot = () => {
    if (box.slotPolicy) {
      let refusal = "";
      for (const slot of box.slotPolicy.slots) {
        if (slot.takeOnly) continue;
        const fits = checkDefinitionCompatibleWithSlot(box.slotPolicy, slot, d),
          turned = fitDefinitionInSlot(slot, d);
        if (!fits.ok) refusal ||= fits.message;
        else if (turned && free(slot.x, slot.y, turned.rotated))
          return { x: slot.x, y: slot.y, ...turned };
      }
      return fail(refusal || "No room or payload capacity in the destination");
    }
    for (const rotated of [false, true])
      for (let y = 0; y < box.height; y++)
        for (let x = 0; x < box.width; x++)
          if (free(x, y, rotated)) return { x, y, rotated };
    return fail("No room or payload capacity in the destination");
  };
  // While it is in the arms nobody can move it, this step neither.
  ctx.db.crewCarry.characterId.delete(actor.id);
  move(
    ctx,
    actor.id,
    item.id,
    row.subjectId,
    containerId,
    same ? { x: same.i.x, y: same.i.y, rotated: same.i.rotated } : spot(),
  );
  showAtStorage(ctx, actor, "stow", root);
  const [left] = ctx.db.inventoryItem.by_container.filter(row.subjectId);
  if (left) {
    const massKg = massIn(ctx, row.subjectId);
    ctx.db.crewCarry.insert({
      ...row,
      ...weigh(massKg, false),
      massKg,
      quantity: left.quantity ?? 1,
    });
    return;
  }
  ctx.db.crewCarryStep.characterId.delete(actor.id);
  const binding = ctx.db.storageBinding.containerId.find(row.subjectId);
  if (binding) ctx.db.storageBinding.id.delete(binding.id);
  ctx.db.inventoryContainerScope.containerId.delete(row.subjectId);
  ctx.db.inventoryContainer.id.delete(row.subjectId);
}

/** Stands a crate on this place of the plan, on this ship or another. Throws when it does not fit. */
function standCrate(
  ctx: Context,
  id: string,
  to: Pick<Place, "shipId" | "deckId" | "x" | "y"> & { quarterTurns: number },
  floorOnly = false,
  /** What nobody chose the place for may not close a way. */
  open?: ReturnType<typeof waysAround>,
) {
  const crate = ctx.db.shipCargoContainer.id.find(id);
  if (!crate) fail("Cargo container not found");
  const { shipId, deckId, quarterTurns } = to,
    existing = standingCrates(ctx, shipId);
  if (shipId !== crate.shipId && existing.length >= MAX_CONTAINERS_PER_SHIP)
    fail("Ship cargo container capacity reached");
  const check = validateCargoGridPlacement({
    deckId,
    quarterTurns,
    x: to.x,
    y: to.y,
    containerId: id,
    sizeClass: crate.sizeClass,
    bounds: deckCargoGridBounds(ctx, shipId, deckId),
    existing,
    deckClearHeightM: deckClearHeightM(ctx, deckId),
  });
  if (!check.ok) return fail(check.message);
  if (floorOnly && check.baseZM) fail("No free floor there");
  if (placeKeptForBeam(ctx.db, shipId, deckId, check.footprint))
    fail(CRATE_IN_BEAM);
  if (open) {
    const binding = shipPrefabBinding(ctx.db, shipId),
      { polygonM } = projectCargoFootprintToShipLocal({
        ...check.footprint,
        quarterTurns,
        prefabOriginM: binding ? prefabOrigin(binding.doc) : undefined,
      });
    if (!open(polygonM)) fail("It would block the way");
  }
  const { centreM, accessPointM } = resolveShipLocalCargoPlacement(ctx, {
    ...check.footprint,
    containerId: id,
    shipId,
    deckId,
    quarterTurns,
    baseZM: check.baseZM,
    heightM: check.spec.heightM,
    existingOnDeck: existing.filter((c) => c.deckId === deckId),
  });
  placeCrate(
    ctx,
    { ...crate, revision: effectiveCargoRevision(ctx, id, crate.revision) },
    {
      shipId,
      deckId,
      quarterTurns,
      x: check.footprint.x,
      y: check.footprint.y,
      baseZM: check.baseZM,
      centre: centreM,
      access: accessPointM,
      open: true,
    },
  );
  markShipFlightDirty(ctx, shipId);
}

/** To the nearest free floor around this place where it closes no way. False: there is none. When
 * nobody can hold it any longer it then goes back where it stood, or wherever the deck has room. */
function dropCrate(
  ctx: Context,
  id: string,
  at: Place | undefined,
  held: boolean,
): boolean {
  const crate = ctx.db.shipCargoContainer.id.find(id);
  if (!crate) return true;
  if (!at) {
    if (held) return false;
    if (tryCrate(ctx, id, crate, false)) return true;
    const from = ctx.db.inventoryContainer.id.find(id);
    if (!from) return false;
    at = {
      ...{ shipId: crate.shipId, deckId: crate.deckId, elevationM: 0 },
      ...{ x: from.localX, y: from.localY },
    };
  }
  const instance = ctx.db.constructionInstance.id.find(at.shipId),
    open = instance ? waysAround(ctx, instance, at.deckId, id) : undefined,
    binding = shipPrefabBinding(ctx.db, at.shipId),
    metres = (x: number, y: number) =>
      projectCargoFootprintToShipLocal({
        x,
        y,
        width: 0,
        height: 0,
        quarterTurns: 0,
        prefabOriginM: binding ? prefabOrigin(binding.doc) : undefined,
      }).centreM,
    spec = cargoContainerSpec(crate.sizeClass)!,
    bounds = deckCargoGridBounds(ctx, at.shipId, at.deckId),
    near: { x: number; y: number; m: number }[] = [];
  for (let x = bounds.minX; x < bounds.maxX; x += 0.5)
    for (let y = bounds.minY; y < bounds.maxY; y += 0.5) {
      const [mx, my] = metres(
        x + spec.footprintCellsX / 2,
        y + spec.footprintCellsY / 2,
      );
      near.push({ x, y, m: Math.hypot(mx - at.x, my - at.y) });
    }
  near.sort((a, b) => a.m - b.m);
  const around = (from: number, to: number) =>
    near.some(
      ({ x, y, m }) =>
        m >= from &&
        m < to &&
        tryCrate(
          ctx,
          id,
          { shipId: at.shipId, deckId: at.deckId, x, y, quarterTurns: 0 },
          true,
          open,
        ),
    );
  return (
    around(0, FALLS_WITHIN_M) ||
    (!held &&
      (tryCrate(ctx, id, crate, false) || around(FALLS_WITHIN_M, Infinity)))
  );
}
function tryCrate(...args: Parameters<typeof standCrate>): boolean {
  try {
    standCrate(...args);
    return true;
  } catch (error) {
    if (error instanceof SenderError) return false;
    throw error;
  }
}

/** The load falls. It is there for everybody again, at the feet of the carrier or, when the body is
 * gone from the deck, where it stood last. With `held` a crate that finds no place near stays in the
 * arms. */
export function letGo(
  ctx: Context,
  characterId: string,
  row = ctx.db.crewCarry?.characterId.find(characterId) ?? undefined,
  held = false,
): boolean {
  if (!row) return true;
  const actor = ctx.db.character.id.find(characterId),
    step = ctx.db.crewCarryStep.characterId.find(characterId),
    under = actor && floorUnder(ctx, actor),
    // Somebody who kept it in the arms may stand where no crate can.
    last =
      step &&
      row.kind === "crate" &&
      !(actor && mayStand(ctx, actor, step.shipId))
        ? undefined
        : (step ?? undefined);
  forget(ctx, characterId);
  const at =
    under && (row.kind === "item" || mayStand(ctx, actor, under.shipId))
      ? under
      : last;
  if (row.kind === "crate") {
    if (!dropCrate(ctx, row.subjectId, at, held) && held && step) {
      ctx.db.crewCarry.insert(row);
      ctx.db.crewCarryStep.insert(step);
      return false;
    }
  } else if (at) lay(ctx, row.subjectId, at);
  return true;
}
/** Crates stand on ships whose cargo the carrier may use. On a station its beams and lifts carry
 * them. */
const mayStand = (ctx: Context, actor: Actor, shipId: string) =>
  canCharacterAccessShipCargo(
    ctx,
    shipId,
    actor,
    ctx.timestamp.microsSinceUnixEpoch,
  );

/** Everything that is carried on this ship, or belongs to its hold, comes down first. */
export function letGoAboard(ctx: Context, shipId: string) {
  for (const row of [...(ctx.db.crewCarry?.iter() ?? [])])
    if (
      row.shipId === shipId ||
      (row.kind === "crate" &&
        ctx.db.shipCargoContainer.id.find(row.subjectId)?.shipId === shipId)
    )
      letGo(ctx, row.characterId, row);
}

/** Where somebody found no floor for a crate: it is tried again a step further on. */
const noFloorAt = new Map<string, { x: number; y: number }>();

/** Once a world step. */
export function stepCarried(ctx: Context) {
  for (const row of [...ctx.db.crewCarry.iter()]) {
    const { characterId: id } = row,
      there =
        row.kind === "crate"
          ? ctx.db.shipCargoContainer.id.find(row.subjectId)
          : ctx.db.inventoryContainer.id.find(row.subjectId),
      actor = ctx.db.character.id.find(id),
      last = ctx.db.crewCarryStep.characterId.find(id);
    if (!there) {
      forget(ctx, id);
      continue;
    }
    const now = counters(ctx, id),
      at = actor && last && floorUnder(ctx, actor);
    if (!at || !actor.connected || isDead(ctx, id) || seated(ctx, actor)) {
      letGo(ctx, id, row);
      continue;
    }
    const tried = noFloorAt.get(id);
    if (
      (row.arms === 2 &&
        actor.sprinting &&
        !(tried && Math.hypot(at.x - tried.x, at.y - tried.y) < STEP_M)) ||
      now.stuns > last.stuns ||
      (now.hits > last.hits &&
        ctx.db.characterVitals.characterId.find(id)!.lastHitDamage >=
          CARRY.hitDamage) ||
      (at.shipId !== last.shipId &&
        row.kind === "crate" &&
        !mayStand(ctx, actor, at.shipId))
    ) {
      noFloorAt.delete(id);
      if (letGo(ctx, id, row, true)) continue;
      if (noFloorAt.size > 256) noFloorAt.clear();
      noFloorAt.set(id, at);
    }
    if (
      at.shipId !== last.shipId ||
      at.deckId !== last.deckId ||
      now.hits !== last.hits ||
      now.stuns !== last.stuns ||
      Math.hypot(at.x - last.x, at.y - last.y) >= STEP_M
    )
      ctx.db.crewCarryStep.characterId.update({ ...last, ...at, ...now });
    if (at.shipId !== row.shipId) {
      ctx.db.crewCarry.characterId.update({ ...row, shipId: at.shipId });
      // Goods belong to the ship they are on: it may leave with them, or without them.
      if (row.kind === "item") lay(ctx, row.subjectId, at);
    }
  }
}

// ------------------------------------------------------------------ what people see

export const crewCarryProjection = t.row("CrewCarryReading", {
  characterId: t.string().primaryKey(),
  kind: t.string(),
  look: t.string(),
  grade: t.u8(),
  quantity: t.u32(),
  arms: t.u8(),
  startedMicros: t.u64(),
  /** Only in the caller's own row: which load it is, its weight and the pace that is left. */
  subjectId: t.string(),
  massKg: t.f32(),
  pace: t.f32(),
});
/** The own load and those of the people the caller sees. Reads nobody's position while nobody else
 * there carries anything. */
export function visibleCrewCarry(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const at = new Map(
      [...ctx.db.crewCarry.by_ship.filter(actor.shipId)].map((row) => [
        row.characterId,
        row,
      ]),
    ),
    own = ctx.db.crewCarry.characterId.find(actor.id),
    rows = own ? [own] : [];
  at.delete(actor.id);
  if (at.size)
    for (const { body } of visibleBodiesToDraw(ctx)?.bodies ?? []) {
      const row = at.get(body.id);
      // What it weighs would tell how full it is.
      if (row) rows.push({ ...row, subjectId: "", massKg: 0, pace: 0 });
    }
  return rows.map(({ shipId: _, ...row }) => row);
}
