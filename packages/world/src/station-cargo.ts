import { gridChanged } from "./factory-batch-events";
/**
 * Large cargo bays (issue #490): the station's tractor beams carry crates between a ship held at the
 * bay and the marked landing zone, and the bay's cargo lifts carry them to and from the store. The
 * pull, its limits and its sight checks are those of the personal tractor beam; the rules of the way
 * are pure, in `@sidereal/sim/station-cargo`.
 *
 * What keeps a crate from being lost or doubled:
 * - The crate is one row in `ship_cargo_container`. While it flies that row stays where it was, and its
 *   place is kept. It changes hands in one transaction, when the crate rests in its new place.
 * - A job is keyed by the crate and unique by emitter. Without its station it just ends: the crate is
 *   where its row says.
 * - A crate in a beam cannot be opened, moved, taken by another beam or salvaged (`cargo-in-beam.ts`).
 */
import { SenderError } from "spacetimedb/server";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import type {
  StationCargoBay,
  StationPlan,
} from "@sidereal/content/station-plan";
import { CRANE_LOAD_KG } from "@sidereal/content/gantry";
import { planDeckOf, standsOnCargoGrid } from "@sidereal/sim/grid-storage";
import { prefabOrigin, prefabCargoGrids } from "@sidereal/content/ship-prefab";
import {
  CARGO_STANDING_OFFSET_M,
  cargoContainerSpec,
  cargoFootprintForRotation,
  findStackedCargoAbove,
  findStackedCargoBelow,
  projectCargoFootprintToShipLocal,
  validateCargoDeckPlacement,
  validateCargoGridPlacement,
} from "@sidereal/sim/cargo-containers";
import {
  deckLineOfSight,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import { deliveryFloor } from "@sidereal/sim/station-delivery-ship";
import { shipToStation } from "@sidereal/sim/station-berth-floor";
import {
  STATION_CARGO,
  cargoAt,
  dockCrane,
  dockTrip,
  dockApproachM,
  cargoHeading,
  cargoPath,
  chooseEmitter,
  crateCentre,
  freeFloorSpot,
  type CargoFlight,
  type CargoWait,
  type FloorCrate,
  type DockTarget,
} from "@sidereal/sim/station-cargo";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { stationToWorld } from "@sidereal/sim/station-docking";
import {
  stationDeckElevation,
  stationDeckId,
  stationDockDeck,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import {
  MAX_CONTAINERS_PER_SHIP,
  deckCargoGridBounds,
  deckClearHeightM,
} from "./cargo-containers";
import { crateInStationBeam, placeKeptForBeam } from "./cargo-in-beam";
import {
  constructionCollision,
  constructionProtectedOpenings,
} from "./construction-doors";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { checkReceipt, writeReceipt } from "./eva-docking";
import { recordLifecycleEvent } from "./lifecycle";
import { spaceObserver } from "./shared-world-views";
import {
  logicDoorOpen,
  shipPrefabBinding,
  type ShipPrefabBinding,
} from "./ship-logic";
import { berthClaimOf, type BerthClaim } from "./station-berths";
import {
  stationPowered,
  stationPower,
  changeStationLoad,
} from "./station-power";
import { stationKnownTo } from "./station-plan-host";
import { stationStructureFor } from "./station-plans";
import { stationPeople, stationPlace, stationSight } from "./station-visit";
import {
  openGoodsLift,
  sendGoods,
  stationLiftStateOf,
  stepStationWaysFor,
} from "./station-ways";
import {
  containerContentsMassKg,
  deckCollisionWithoutCrates,
} from "./tractor-beam";
import { shipMotionOf } from "./ship-motion";
import { stepStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
type Release = NonNullable<
  ReturnType<Db["stationCargoRelease"]["containerId"]["find"]>
>;
type Job = NonNullable<ReturnType<Db["stationBeamJob"]["containerId"]["find"]>>;
type Stored = NonNullable<
  ReturnType<Db["stationCrate"]["containerId"]["find"]>
>;
type Crate = NonNullable<ReturnType<Db["shipCargoContainer"]["id"]["find"]>>;

const ROWS_PER_STEP = 512;
const fail = (message: string): never => {
  throw new SenderError(message);
};
const now = (ctx: Context) => ctx.timestamp.microsSinceUnixEpoch;
function take<T>(rows: Iterable<T>, most = ROWS_PER_STEP): T[] {
  const out: T[] = [];
  for (const row of rows) {
    if (out.length >= most) break;
    out.push(row);
  }
  return out;
}

// ------------------------------------------------------------------ the bay and the ship at it

/** A cargo bay of a station that stands in the world. */
function bayOf(db: unknown, stationId: string, bayId: string) {
  const host = (db as Db).stationPlanHost.stationId.find(stationId),
    station = host && stationStructureFor(db, host),
    bay = station?.plan.cargoBays?.find(({ id }) => id === bayId);
  return host && station && bay
    ? { host, station, plan: station.plan, bay }
    : undefined;
}
type Bay = NonNullable<ReturnType<typeof bayOf>>;

/** The visit of a ship that the bay holds still. */
function claimAt(
  db: Db,
  stationId: string,
  bay: StationCargoBay,
  shipId: string,
): BerthClaim | undefined {
  const claim = berthClaimOf(db, shipId);
  return claim?.stationId === stationId &&
    claim.berthId === bay.berth &&
    (claim.phase === "docked" || claim.phase === "releasing") &&
    shipMotionOf(db, shipId)
    ? claim
    : undefined;
}
const doorOf = (binding: ShipPrefabBinding, claim: BerthClaim) =>
  binding.eva.entries.find(({ id }) => id === claim.entryId);
const poseOf = (claim: BerthClaim) => ({
  x: claim.toX,
  y: claim.toY,
  heading: claim.toHeading,
});

interface HoldPlace {
  deckId: string;
  x: number;
  y: number;
  baseZM: number;
  quarterTurns: number;
}
const slotOf = (job: Job): FloorCrate => ({
  sizeClass: job.sizeClass,
  x: job.slotX,
  y: job.slotY,
  quarterTurns: job.slotTurns,
});
const landingPose = (slot: FloorCrate) => {
  const [x, y] = crateCentre(slot);
  return { x, y, z: 0, turn: (slot.quarterTurns * Math.PI) / 2 };
};
const flightOf = (plan: StationPlan, job: Job): CargoFlight => ({
  berthId: plan.cargoBays!.find(({ id }) => id === job.bayId)!.berth,
  hold: { x: job.holdX, y: job.holdY, z: job.holdZ, turn: job.holdTurn },
  landing: landingPose(slotOf(job)),
  doorX: job.doorX,
  doorY: job.doorY,
});

const projected = (
  binding: ShipPrefabBinding,
  sizeClass: string,
  at: Pick<HoldPlace, "x" | "y" | "quarterTurns">,
) => {
  const spec = cargoContainerSpec(sizeClass),
    size = spec && cargoFootprintForRotation(spec, at.quarterTurns);
  return size
    ? projectCargoFootprintToShipLocal({
        x: at.x,
        y: at.y,
        width: size.width,
        height: size.height,
        quarterTurns: at.quarterTurns,
        prefabOriginM: prefabOrigin(binding.doc),
      })
    : undefined;
};
/** Where a place in the hold is, in the station frame. */
function holdPose(
  ctx: Context,
  binding: ShipPrefabBinding,
  claim: BerthClaim,
  sizeClass: string,
  at: HoldPlace,
) {
  const p = projected(binding, sizeClass, at)!;
  const [x, y] = shipToStation(poseOf(claim), p.centreM);
  return {
    x,
    y,
    z: (ctx.db.constructionDeck.id.find(at.deckId)?.elevation ?? 0) + at.baseZM,
    // The ship's plan has its bow along +X; the game has it along +Y.
    turn: claim.toHeading + ((at.quarterTurns + 1) * Math.PI) / 2,
  };
}

/** Nothing solid between a place on the ship's deck and the inside of its cargo door. */
const clearToDoor = (
  frame: DeckCollisionFrame,
  door: { inside: readonly [number, number] },
  from: readonly [number, number],
) => {
  const at = ([x, y]: readonly [number, number]) => ({
    shipId: frame.shipId,
    deckId: frame.deckId,
    position: [x, y] as [number, number],
  });
  return deckLineOfSight(frame, at(from), at(door.inside));
};

/** Check the body of the crate along both legs. The last approach runs
 * perpendicular to the door, without turning the crate inside the ship. */
function clearForCrane(
  frame: DeckCollisionFrame,
  door: NonNullable<ReturnType<typeof doorOf>>,
  p: NonNullable<ReturnType<typeof projected>>,
  sizeClass: string,
) {
  const [cx, cy] = p.centreM;
  const depth = dockApproachM(sizeClass);
  const along =
    (cx - door.hatch[0]) * door.along[0] + (cy - door.hatch[1]) * door.along[1];
  const [ax, ay] = [
    door.hatch[0] - door.normal[0] * depth,
    door.hatch[1] - door.normal[1] * depth,
  ];
  const bx = ax + along * door.along[0],
    by = ay + along * door.along[1];
  if (
    !clearToDoor(frame, { inside: [bx, by] }, p.centreM) ||
    !clearToDoor(frame, { inside: [ax, ay] }, [bx, by])
  )
    return false;
  return p.polygonM.every(([x, y]) => {
    const dx = x - cx,
      dy = y - cy;
    const across = dx * door.along[0] + dy * door.along[1];
    if (door.clearHalfM !== undefined && Math.abs(across) > door.clearHalfM)
      return false;
    const corner = [ax + dx, ay + dy] as const;
    return (
      clearToDoor(frame, { inside: [bx + dx, by + dy] }, [x, y]) &&
      clearToDoor(frame, { inside: corner }, [bx + dx, by + dy]) &&
      clearToDoor(
        frame,
        {
          inside: [
            door.inside[0] + across * door.along[0],
            door.inside[1] + across * door.along[1],
          ],
        },
        corner,
      )
    );
  });
}

/** A free place in the room behind the cargo door, far from the door first; or only `prefer`. */
function holdSpot(
  ctx: Context,
  binding: ShipPrefabBinding,
  claim: BerthClaim,
  crate: Crate,
  prefer?: HoldPlace,
  reserved: Crate[] = [],
  crane = false,
): { place: HoldPlace; access: readonly [number, number, number] } | undefined {
  const { shipId } = binding,
    door = doorOf(binding, claim),
    room = binding.doc.rooms.find(({ id }) => id === door?.room),
    instance = ctx.db.constructionInstance.id.find(shipId),
    spec = cargoContainerSpec(crate.sizeClass);
  if (!door || !room || !instance || !spec) return;
  const deck = [...ctx.db.constructionDeck.by_instance.filter(shipId)].find(
    ({ elevation }) => Math.max(0, Math.round(elevation / 3)) === room.deck,
  );
  const existing = [
    ...ctx.db.shipCargoContainer.by_ship.filter(shipId),
    ...reserved,
  ];
  if (!deck || existing.length >= MAX_CONTAINERS_PER_SHIP) return;
  const frame = constructionCollision(ctx, instance, deck.id),
    protectedSegments = constructionProtectedOpenings(instance, deck.id),
    bounds = deckCargoGridBounds(ctx, shipId, deck.id),
    deckClear = deckClearHeightM(ctx, deck.id),
    crewPositionsM = [...ctx.db.character.by_ship.filter(shipId)].flatMap(
      (c) =>
        ctx.db.constructionLocation.characterId.find(c.id)?.deckId === deck.id
          ? [[c.localX, c.localY] as const]
          : [],
    );
  const [x0, y0, x1, y1] = room.rect;
  const spots: { x: number; y: number; quarterTurns: number; d: number }[] = [];
  for (const quarterTurns of prefer ? [] : [0, 1]) {
    const size = cargoFootprintForRotation(spec, quarterTurns)!;
    if (quarterTurns && size.width === size.height) break;
    for (let x = Math.ceil(x0 * 2) / 2; x + size.width <= x1; x += 0.5)
      for (let y = Math.ceil(y0 * 2) / 2; y + size.height <= y1; y += 0.5) {
        const [cx, cy] = projected(binding, crate.sizeClass, {
          x,
          y,
          quarterTurns,
        })!.centreM;
        spots.push({
          x,
          y,
          quarterTurns,
          d: Math.hypot(cx - door.inside[0], cy - door.inside[1]),
        });
      }
  }
  spots.sort(
    (a, b) =>
      b.d - a.d || a.x - b.x || a.y - b.y || a.quarterTurns - b.quarterTurns,
  );
  if (prefer?.deckId === deck.id) spots.push({ ...prefer, d: 0 });
  for (const { x, y, quarterTurns } of spots) {
    if (
      !standsOnCargoGrid(binding.doc, room.deck, {
        sizeClass: crate.sizeClass,
        x,
        y,
        quarterTurns,
      })
    )
      continue;
    const grid = validateCargoGridPlacement({
      deckId: deck.id,
      sizeClass: crate.sizeClass,
      x,
      y,
      quarterTurns,
      bounds,
      existing,
      deckClearHeightM: deckClear,
    });
    // On the floor only: a beam does not stack.
    if (!grid.ok || grid.baseZM !== 0) continue;
    const { width, height } = grid.footprint;
    if (
      !prefer &&
      placeKeptForBeam(ctx.db, shipId, deck.id, { x, y, width, height })
    )
      continue;
    const p = projected(binding, crate.sizeClass, { x, y, quarterTurns })!;
    const fits = validateCargoDeckPlacement({
      cellPolygonM: p.cellPolygonM,
      polygonM: p.polygonM,
      approachesM: p.approachesM,
      frame,
      supportHeightM: deck.elevation + CARGO_STANDING_OFFSET_M,
      crewPositionsM,
      protectedSegments,
    });
    if (
      fits.ok &&
      (crane
        ? clearForCrane(frame, door, p, crate.sizeClass)
        : clearToDoor(frame, door, p.centreM))
    )
      return {
        place: { deckId: deck.id, x, y, baseZM: 0, quarterTurns },
        access: fits.accessPointM,
      };
  }
  return;
}

// ------------------------------------------------------------------ a crate changes its place

/** The one way a crate changes hands: its row, its container and its scope together. */
export function placeCrate(
  ctx: Context,
  crate: Crate,
  to: {
    shipId: string;
    deckId: string;
    x: number;
    y: number;
    baseZM: number;
    quarterTurns: number;
    centre: readonly [number, number];
    access: readonly [number, number, number];
    /** Open to people. A crate at the station is closed. */
    open: boolean;
  },
) {
  const { db } = ctx,
    from = crate.shipId;
  db.shipCargoContainer.id.update({
    ...crate,
    shipId: to.shipId,
    deckId: to.deckId,
    x: to.x,
    y: to.y,
    baseZM: to.baseZM,
    quarterTurns: to.quarterTurns,
    revision: crate.revision + 1n,
    updatedMicros: now(ctx),
  });
  const container = db.inventoryContainer.id.find(crate.id);
  if (container)
    db.inventoryContainer.id.update({
      ...container,
      shipId: to.shipId,
      localX: to.centre[0],
      localY: to.centre[1],
    });
  const scope = db.inventoryContainerScope.containerId.find(crate.id);
  if (scope)
    db.inventoryContainerScope.containerId.update({
      ...scope,
      instanceId: to.shipId,
      deckId: to.deckId,
      instanceRevision:
        db.constructionInstance.id.find(to.shipId)?.revision ?? 0n,
      accessX: to.access[0],
      accessY: to.access[1],
      accessZ: to.access[2],
      lifecycle: to.open ? "active" : "stored",
      revision: scope.revision + 1n,
    });
  if (from !== to.shipId && scope) {
    // A stored crate and all its contents must also follow it back aboard.
    const root = db.inventoryContainerScope.containerId.find(crate.id)!;
    for (const child of [
      ...(db.inventoryContainerScope.by_root?.filter(crate.id) ?? []),
    ]) {
      if (child.containerId !== crate.id) {
        const nested = db.inventoryContainer.id.find(child.containerId);
        if (nested)
          db.inventoryContainer.id.update({ ...nested, shipId: to.shipId });
        db.inventoryContainerScope.containerId.update({
          ...root,
          containerId: child.containerId,
          revision: child.revision + 1n,
        });
      }
      const policy = db.inventoryContainerSlotPolicy?.containerId.find(
        child.containerId,
      );
      if (policy)
        db.inventoryContainerSlotPolicy.containerId.update({
          ...policy,
          instanceId: to.shipId,
        });
    }
  }
  if (from !== to.shipId)
    for (const shipId of [from, to.shipId])
      if (db.ship.id.find(shipId)) markShipFlightDirty(ctx, shipId);
}
export function placeAtStation(
  ctx: Context,
  stationId: string,
  crate: Crate,
  deck: number,
  slot: FloorCrate,
) {
  const centre = crateCentre(slot);
  placeCrate(ctx, crate, {
    shipId: stationId,
    deckId: stationDeckId(stationId, deck),
    x: slot.x,
    y: slot.y,
    baseZM: 0,
    quarterTurns: slot.quarterTurns,
    centre,
    access: [centre[0], centre[1], 0],
    open: false,
  });
}
const note = (ctx: Context, crateId: string, action: string, job: Job) =>
  recordLifecycleEvent(
    ctx,
    { objectId: job.shipId, objectKind: "ship" },
    "object.updated",
    { causationId: `station-cargo:${crateId}:${job.startedMicros}` },
    { action, stationId: job.stationId, bayId: job.bayId, crateId },
  );

/** Crates that stand on a floor of the station, and places kept for those on their way to it. */
export function floorCrates(
  ctx: Context,
  stationId: string,
  plan: StationPlan,
  deck: number,
): FloorCrate[] {
  const deckId = stationDeckId(stationId, deck),
    rows: FloorCrate[] = take(
      ctx.db.shipCargoContainer.by_ship.filter(stationId),
      2048,
    ).filter((row) => row.deckId === deckId);
  if (deck === stationDockDeck(plan))
    for (const job of ctx.db.stationBeamJob.by_station.filter(stationId))
      if (!job.load) rows.push(slotOf(job));
  if (deck === stationDockDeck(plan))
    for (const { crates } of ctx.db.stationDeliveryShip?.by_station.filter(
      stationId,
    ) ?? [])
      if (crates) rows.push(...deliveryFloor(JSON.parse(crates)));
  return rows;
}

// ------------------------------------------------------------------ reducers

/** The owner of ship and crates, standing on either side of the door. */
function ownerAtBay(ctx: Context, args: { stationId: string; bayId: string }) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  const at = bayOf(ctx.db, args.stationId, args.bayId);
  if (!at || !stationKnownTo(ctx.db, at.host, ctx.sender))
    throw new SenderError("No such cargo bay");
  return { actor, ...at };
}

interface Transfer {
  stationId: string;
  bayId: string;
  shipId: string;
  containerIds: string[];
  load: boolean;
}
interface CraneRequest extends Transfer {
  speed: number;
}
type Destination = Omit<DockTarget, "grid" | "reason">;
const sourceOf = (crate: Crate) =>
  JSON.stringify([
    crate.deckId,
    crate.x,
    crate.y,
    crate.baseZM,
    crate.quarterTurns,
    crate.revision.toString(),
  ]);

function stationGrid(at: Bay, crate: Crate, stored: Stored, crane = false) {
  const deck = stationDockDeck(at.plan);
  const rect =
    stored.place === "store"
      ? at.bay.store.rect
      : crane
        ? dockCrane(at.plan, at.bay)?.grid
        : at.bay.landing;
  if (!rect) return false;
  const spec = cargoContainerSpec(crate.sizeClass);
  const size =
    spec?.mountKind === "floor" &&
    cargoFootprintForRotation(spec, crate.quarterTurns);
  return (
    !!size &&
    crate.deckId ===
      stationDeckId(
        stored.stationId,
        stored.place === "store" ? liftDecks(at, true).toDeck : deck,
      ) &&
    crate.x >= rect[0] &&
    crate.y >= rect[1] &&
    crate.x + size.width <= rect[2] &&
    crate.y + size.height <= rect[3]
  );
}
/** A crate resting in the owner's bay store. Never a released crate, the public
 * landing, the quay, a crate on a lift, or one that overhangs the grid. */
export function storedAtStation(
  ctx: ReadContext,
  stationId: string,
  owner = ctx.sender,
) {
  const { db } = ctx;
  return [...db.stationCrate.by_owner.filter(owner)].flatMap((stored) => {
    if (
      stored.stationId !== stationId ||
      stored.place !== "store" ||
      db.stationCargoRelease.containerId.find(stored.containerId)
    )
      return [];
    const at = bayOf(db, stationId, stored.bayId),
      crate = db.shipCargoContainer.id.find(stored.containerId);
    return at &&
      crate &&
      crate.shipId === stationId &&
      stationGrid(at, crate, stored)
      ? [crate]
      : [];
  });
}
function checkRelease(
  ctx: Context,
  args: Transfer,
  at: ReturnType<typeof ownerAtBay>,
) {
  const { actor, bay, host } = at;
  const { db } = ctx,
    ship = db.ship.id.find(args.shipId);
  if (!ship?.owner.isEqual(ctx.sender))
    throw new SenderError("Only the ship's owner can release its cargo");
  if (actor.shipId !== ship.id && actor.shipId !== host.stationId)
    fail("Be on your ship or on the station to release cargo");
  if (claimAt(db, host.stationId, bay, ship.id)?.phase !== "docked")
    fail("Your ship is not held at the cargo bay");
  if (
    !args.containerIds.length ||
    args.containerIds.length > STATION_CARGO.releaseLimit
  )
    fail("Choose the crates to release");
  let queued = now(ctx);
  const added: Release[] = [];
  for (const containerId of new Set(args.containerIds)) {
    const crate = db.shipCargoContainer.id.find(containerId),
      stored = db.stationCrate.containerId.find(containerId);
    if (
      !crate ||
      (args.load
        ? crate.shipId !== host.stationId ||
          stored?.bayId !== bay.id ||
          !stored.owner.isEqual(ctx.sender)
        : crate.shipId !== ship.id)
    )
      throw new SenderError(
        args.load ? "That crate is not yours to load" : "No such crate aboard",
      );
    if (!args.load) {
      const binding = shipPrefabBinding(db, ship.id);
      if (
        !binding ||
        !standsOnCargoGrid(
          binding.doc,
          planDeckOf(db.constructionDeck.id.find(crate.deckId)?.elevation),
          crate,
        )
      )
        fail("Put the crate on the ship cargo grid first");
    } else if (
      !stored ||
      stored.place === "lift" ||
      !stationGrid(at, crate, stored)
    )
      fail("Wait for the crate to stand on the station grid");
    const old = db.stationCargoRelease.containerId.find(containerId);
    if (old) {
      // The same wish again. A crate cannot be released both ways: its row is on one side.
      if (old.shipId === ship.id && old.load === args.load) continue;
      fail("This crate is already released");
    }
    if (crateInStationBeam(db, containerId))
      fail("The crate is already moving");
    if (heldByPerson(db, containerId))
      fail("Someone holds this crate with a tractor beam");
    added.push({
      containerId,
      stationId: host.stationId,
      bayId: bay.id,
      shipId: ship.id,
      owner: ctx.sender,
      load: args.load,
      note: "",
      queuedMicros: queued++,
      destination: "",
      craneSpeed: 0,
      revision: 1n,
    });
  }
  const here = (rows: Iterable<{ stationId: string }>) =>
    take(rows, 4096).filter(({ stationId }) => stationId === host.stationId)
      .length;
  const releases = here(db.stationCargoRelease.by_owner.filter(ctx.sender));
  if (releases + added.length > STATION_CARGO.releaseLimit)
    fail("Too many crates at once. Wait for the beams");
  if (
    !args.load &&
    here(db.stationCrate.by_owner.filter(ctx.sender)) +
      releases +
      added.length >
      STATION_CARGO.storeLimit
  )
    fail("Your store at this station is full");
  return added;
}

export function releaseStationCargo(
  ctx: Context,
  args: Transfer & { operationId: string },
) {
  const at = ownerAtBay(ctx, args);
  const request = JSON.stringify({ kind: "station_cargo_release", ...args });
  if (checkReceipt(ctx, at.actor.id, args.operationId, request)) return;
  for (const row of checkRelease(ctx, args, at))
    ctx.db.stationCargoRelease.insert(row);
  writeReceipt(ctx, at.actor.id, args.operationId, request, args.shipId, 1n);
}

const targetOf = (r: Release): Destination => JSON.parse(r.destination);
/** A rotated quay footprint must keep the same working aisle at preview,
 * confirmation and collection. Never search for a substitute at commit. */
function quaySlot(target: FloorCrate, floor: FloorCrate[]) {
  const spec = cargoContainerSpec(target.sizeClass);
  const size = spec && cargoFootprintForRotation(spec, target.quarterTurns);
  if (!size) return;
  return freeFloorSpot(
    [target.x, target.y, target.x + size.width, target.y + size.height],
    floor,
    target.sizeClass,
    STATION_CARGO.landingGapM,
    [target.x, target.y],
    target.quarterTurns,
  );
}
function requestedSlots(preview: string, count: number): FloorCrate[] {
  let slots;
  try {
    slots = JSON.parse(preview);
  } catch {
    return fail("Cargo changed. Check the places again");
  }
  if (
    !Array.isArray(slots) ||
    slots.length !== count ||
    slots.some(
      (slot) =>
        !slot ||
        typeof slot.x !== "number" ||
        typeof slot.y !== "number" ||
        !Number.isSafeInteger(slot.x * 2) ||
        !Number.isSafeInteger(slot.y * 2) ||
        !Number.isInteger(slot.quarterTurns) ||
        slot.quarterTurns < 0 ||
        slot.quarterTurns > 3,
    )
  )
    fail("Choose snapped places on the cargo grid");
  return slots;
}
function dockPlan(
  ctx: Context,
  args: CraneRequest,
  at: ReturnType<typeof ownerAtBay>,
  confirmed?: string,
) {
  const { db } = ctx,
    { stationId, shipId, speed, load } = args;
  const dock = dockCrane(at.plan, at.bay);
  if (!dock || ![0.5, 1, 1.5].includes(speed))
    return fail("No such crane or speed");
  const releases = checkRelease(ctx, args, at);
  if (releases.length !== args.containerIds.length)
    fail("Choose each free crate once");
  const claim = berthClaimOf(db, shipId)!,
    binding = shipPrefabBinding(db, shipId);
  if (!binding) return fail("No cargo hold here");
  const deck = stationDockDeck(at.plan),
    floor = floorCrates(ctx, stationId, at.plan, deck),
    reserved: Crate[] = [];
  const reserve = (slot: Destination) => {
    if (load)
      reserved.push({
        ...db.shipCargoContainer.id.find(slot.id)!,
        ...slot,
        baseZM: 0,
        shipId,
      });
    else floor.push(slot);
  };
  for (const r of db.stationCargoRelease.by_station.filter(stationId))
    if (
      r.destination &&
      r.load === load &&
      r.shipId === shipId &&
      !crateInStationBeam(db, r.containerId)
    )
      reserve(targetOf(r));
  const entry = doorOf(binding, claim);
  const room = load && binding.doc.rooms.find((r) => r.id === entry?.room);
  const grid = room
    ? prefabCargoGrids(binding.doc, room.deck).find((g) => g.room === room.id)
        ?.rect
    : load
      ? undefined
      : dock.grid;
  if (!grid) return fail("No cargo grid at this door");
  const deckId = room
    ? [...db.constructionDeck.by_instance.filter(shipId)].find(
        (d) => planDeckOf(d.elevation) === room.deck,
      )?.id
    : stationDeckId(stationId, deck);
  if (!deckId) return fail("No deck at this cargo door");
  const picks =
    confirmed === undefined
      ? undefined
      : requestedSlots(confirmed, releases.length);
  const targets = releases.map((r, i): DockTarget => {
    const crate = db.shipCargoContainer.id.find(r.containerId)!;
    const spec = cargoContainerSpec(crate.sizeClass)!;
    const pick = picks?.[i];
    const target: DockTarget = {
      id: crate.id,
      source: sourceOf(crate),
      sizeClass: crate.sizeClass,
      deckId,
      grid,
      x: pick?.x ?? grid[0],
      y: pick?.y ?? grid[1],
      quarterTurns: pick?.quarterTurns ?? 0,
    };
    const reject = (reason: string) => {
      if (picks) fail("Crate " + (i + 1) + " · " + reason);
      return { ...target, reason };
    };
    if (
      load &&
      !stationGrid(at, crate, db.stationCrate.containerId.find(crate.id)!, true)
    )
      return reject("Beyond the rails. Wait for the lift or use the beam");
    const mass = containerContentsMassKg(ctx, crate.id);
    if (!mass.ok || mass.massKg + spec.tareMassKg > CRANE_LOAD_KG.dock)
      return reject("Over the crane limit of 2,000 kg");
    const size = cargoFootprintForRotation(spec, target.quarterTurns)!;
    if (
      pick &&
      (target.x < grid[0] ||
        target.y < grid[1] ||
        target.x + size.width > grid[2] ||
        target.y + size.height > grid[3])
    )
      return reject("Outside the cargo grid");
    if (
      pick &&
      load &&
      placeKeptForBeam(db, shipId, deckId, {
        x: target.x,
        y: target.y,
        ...size,
      })
    )
      return reject("Another crate is on its way here");
    const spot = load
      ? holdSpot(
          ctx,
          binding,
          claim,
          crate,
          pick && { ...target, baseZM: 0 },
          reserved,
          true,
        )?.place
      : pick
        ? quaySlot(target, floor)
        : freeFloorSpot(
            dock.grid,
            floor,
            crate.sizeClass,
            STATION_CARGO.landingGapM,
            [34, 142],
          );
    if (!spot)
      return reject(
        load
          ? "No clear place or route to the ship grid"
          : pick
            ? "Keep a metre clear around the crate"
            : "The crane grid is full",
      );
    target.x = spot.x;
    target.y = spot.y;
    target.quarterTurns = spot.quarterTurns;
    reserve(target);
    r.destination = JSON.stringify(target);
    r.craneSpeed = speed;
    return target;
  });
  return { releases, preview: JSON.stringify(targets) };
}

/** No reservations or writes on preview. Confirmation recomputes every slot in one transaction. */
export function previewDockCrane(ctx: Context, args: CraneRequest) {
  return dockPlan(ctx, args, ownerAtBay(ctx, args)).preview;
}
export function orderDockCrane(
  ctx: Context,
  args: CraneRequest & { preview: string; operationId: string },
) {
  const at = ownerAtBay(ctx, args),
    request = JSON.stringify({ kind: "dock_crane", ...args });
  if (checkReceipt(ctx, at.actor.id, args.operationId, request)) return;
  const { releases, preview } = dockPlan(ctx, args, at, args.preview);
  if (preview !== args.preview)
    fail("Cargo changed. Check the new places before confirming");
  for (const row of releases) ctx.db.stationCargoRelease.insert(row);
  writeReceipt(ctx, at.actor.id, args.operationId, request, args.shipId, 1n);
}

/** Take crates back. One that is in the air returns to where it came from. */
export function withdrawStationCargo(
  ctx: Context,
  args: { containerIds: string[]; operationId: string },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  const request = JSON.stringify({ kind: "station_cargo_withdraw", ...args });
  if (checkReceipt(ctx, actor.id, args.operationId, request)) return;
  if (args.containerIds.length > STATION_CARGO.releaseLimit)
    fail("Too many crates at once");
  for (const containerId of new Set(args.containerIds)) {
    const release = ctx.db.stationCargoRelease.containerId.find(containerId);
    if (!release) continue;
    if (!release.owner.isEqual(ctx.sender)) fail("Not your crate");
    ctx.db.stationCargoRelease.containerId.delete(containerId);
  }
  writeReceipt(ctx, actor.id, args.operationId, request, "", 1n);
}

const heldByPerson = (db: Db, containerId: string) =>
  take(
    db.tractorBeamLink.by_target.filter(["cargo_crate", containerId]),
    16,
  ).some(({ active }) => active);

/**
 * Before a ship leaves the bay. It waits for a crate that flies, but not for one that hangs, or a station
 * without power would keep it: a crate that hangs inside the hold is put down where its row says, and
 * one that hangs outside lands when it can.
 */
export function shipMayLeaveCargoBay(ctx: Context, shipId: string): boolean {
  const jobs = [...ctx.db.stationBeamJob.by_ship.filter(shipId)];
  if (jobs.some(({ heading, craneSpeed }) => craneSpeed || heading !== 0))
    return false;
  for (const job of jobs) {
    const at = bayOf(ctx.db, job.stationId, job.bayId);
    if (
      !at ||
      job.atSeconds <= cargoPath(at.plan, flightOf(at.plan, job)).doorSeconds
    )
      endJob(ctx, job);
  }
  return true;
}

// ------------------------------------------------------------------ world step

/** After the berths: crates in the air, active cargo lifts, then lifts and new crates twice a second. */
export function stepStationCargo(ctx: Context) {
  if (!ctx.db.stationBeamJob) return;
  for (const job of take(ctx.db.stationBeamJob.iter())) stepJob(ctx, job);
  // Keep cargo lift cabins moving even when nobody stands on foot on the station (#588).
  if (ctx.db.stationLiftState) {
    const activeLifts = new Set<string>();
    for (const row of ctx.db.stationLiftState.iter())
      if (row.phase !== "idle" || row.calls !== 0)
        activeLifts.add(row.stationId);
    for (const stationId of activeLifts) stepStationWaysFor(ctx, stationId);
  }
  if (!stepStarts(now(ctx), 500_000n)) return;
  const releases = take(ctx.db.stationCargoRelease.iter());
  for (const place of ["lift", "landing"])
    for (const crate of take(ctx.db.stationCrate.by_place.filter(place)))
      stepLift(ctx, crate);
  const bays = new Map<string, Release[]>();
  for (const release of releases) {
    const key = JSON.stringify([release.stationId, release.bayId]);
    bays.set(key, [...(bays.get(key) ?? []), release]);
  }
  for (const rows of bays.values()) serveBay(ctx, rows);
}

/** `releaseToo` is false for a crate that came back: a release that is there now is a new wish. */
function endJob(ctx: Context, job: Job, releaseToo = true) {
  const remove = () =>
    ctx.db.stationBeamJob.containerId.delete(job.containerId);
  if (job.craneSpeed) changeStationLoad(ctx, job.stationId, remove);
  else remove();
  if (releaseToo)
    ctx.db.stationCargoRelease.containerId.delete(job.containerId);
}

function stepJob(ctx: Context, job: Job) {
  const { db } = ctx,
    at = bayOf(db, job.stationId, job.bayId),
    crate = db.shipCargoContainer.id.find(job.containerId);
  // Without the station, or the crate itself, there is nothing to carry: the row says where it is.
  if (!at || !crate) return endJob(ctx, job);
  const path = job.craneSpeed
      ? dockTrip(job)
      : cargoPath(at.plan, flightOf(at.plan, job)),
    atSeconds = cargoAt(job, path.seconds, now(ctx)),
    claim = claimAt(db, job.stationId, at.bay, job.shipId),
    binding = claim && shipPrefabBinding(db, job.shipId),
    release = db.stationCargoRelease.containerId.find(job.containerId);
  if (job.craneSpeed && "frame" in path) {
    const dock = dockCrane(at.plan, at.bay);
    if (!dock) return endJob(ctx, job);
    const shipHere =
      !!claim &&
      !!binding &&
      !!db.ship.id.find(job.shipId)?.owner.isEqual(job.owner);
    // Once the jaws have opened, only the empty hook goes back to park.
    const settled = !job.load && crate.shipId === job.stationId;
    const heading = settled || !shipHere || !!release !== job.load ? 1 : -1;
    const fault = db.stationPowerFault?.id.find(
      job.stationId + "/broken/" + dock.id,
    );
    const power =
      stationPower(ctx, job.stationId).room(dock.room).level === "mains" &&
      stationPowered(ctx, job.stationId, { kind: "beam", id: job.emitterId });
    const block = !power
      ? "power"
      : fault
        ? "broken"
        : shipHere &&
            atSeconds <= path.reach &&
            !logicDoorOpen(db, binding!, claim!.entryId)
          ? "door"
          : dockBlocked(ctx, job, claim, at.plan, path.frame(atSeconds))
            ? "people"
            : "";
    const direction = block ? 0 : heading;
    if (release && block !== release.note)
      db.stationCargoRelease.containerId.update({
        ...release,
        note: block,
        revision: release.revision + 1n,
      });
    if (direction !== job.heading) {
      db.stationBeamJob.containerId.update({
        ...job,
        heading: direction,
        atSeconds,
        markMicros: now(ctx),
        revision: job.revision + 1n,
      });
      return;
    }
    if (!direction) return;
    if (settled) {
      if (atSeconds >= path.seconds) endJob(ctx, job);
      return;
    }
    if (direction > 0 && !job.load && atSeconds >= path.free)
      return land(ctx, at, job, crate);
  }
  if (job.heading > 0 && atSeconds >= path.seconds)
    return land(ctx, at, job, crate);
  if (job.heading < 0 && atSeconds <= 0 && claim && binding) {
    if (!job.load) {
      note(ctx, crate.id, "cargo.returned-to-hold", job);
      return endJob(ctx, job, false);
    }
    const spot = holdSpot(
      ctx,
      binding,
      claim,
      crate,
      {
        deckId: job.deckId,
        x: job.deckX,
        y: job.deckY,
        baseZM: 0,
        quarterTurns: job.deckTurns,
      },
      [],
      !!job.craneSpeed,
    );
    if (spot) {
      placeCrate(ctx, crate, {
        ...spot.place,
        shipId: job.shipId,
        centre: projected(binding, crate.sizeClass, spot.place)!.centreM,
        access: spot.access,
        open: true,
      });
      db.stationCrate.containerId.delete(crate.id);
      note(ctx, crate.id, "cargo.loaded", job);
      return endJob(ctx, job);
    }
    // Its place was taken while it flew: back to the landing zone, where it can be released again.
    db.stationCargoRelease.containerId.delete(crate.id);
  }
  if ("frame" in path) return;
  const heading = cargoHeading({
    load: job.load,
    released:
      !!db.stationCargoRelease.containerId.find(job.containerId) &&
      release?.load === job.load,
    shipHere: !!claim,
    powered: stationPowered(ctx, job.stationId, {
      kind: "beam",
      id: job.emitterId,
    }),
    doorOpen: !!binding && !!logicDoorOpen(db, binding, claim!.entryId),
    slotClear:
      atSeconds < path.lowerSeconds - 1 || slotClear(ctx, at.plan, job),
    atSeconds,
    path,
  });
  if (heading !== job.heading)
    db.stationBeamJob.containerId.update({
      ...job,
      heading,
      atSeconds,
      markMicros: now(ctx),
      revision: job.revision + 1n,
    });
}
function dockBlocked(
  ctx: Context,
  job: Job,
  claim: BerthClaim | undefined,
  plan: StationPlan,
  { pose, hook }: ReturnType<ReturnType<typeof dockTrip>["frame"]>,
) {
  const spec = cargoContainerSpec(job.sizeClass)!,
    radius = Math.hypot(spec.footprintCellsX, spec.footprintCellsY) / 2 + 0.65;
  const near = (x: number, y: number) =>
    Math.hypot(x - pose.x, y - pose.y) < radius;
  for (const p of stationPeople(ctx, job.stationId)) {
    if (p.deck !== stationDockDeck(plan)) continue;
    if (
      near(p.x, p.y) ||
      (Math.abs(p.x - hook[0]) < 2.25 &&
        (Math.abs(p.y - 139.5) < 0.95 || Math.abs(p.y - 136.5) < 0.95))
    )
      return true;
  }
  if (claim)
    for (const c of ctx.db.character.by_ship.filter(job.shipId)) {
      if (
        ctx.db.constructionLocation.characterId.find(c.id)?.deckId ===
          job.deckId &&
        near(...shipToStation(poseOf(claim), [c.localX, c.localY]))
      )
        return true;
    }
  return false;
}
function slotClear(ctx: Context, plan: StationPlan, job: Job) {
  const spec = cargoContainerSpec(job.sizeClass),
    size = spec && cargoFootprintForRotation(spec, job.slotTurns),
    deck = stationDockDeck(plan),
    room = 0.4;
  if (!size) return true;
  for (const p of stationPeople(ctx, job.stationId))
    if (
      p.deck === deck &&
      p.x > job.slotX - room &&
      p.x < job.slotX + size.width + room &&
      p.y > job.slotY - room &&
      p.y < job.slotY + size.height + room
    )
      return false;
  return true;
}

/** The crate rests on the landing zone. */
function land(ctx: Context, at: Bay, job: Job, crate: Crate) {
  const { db } = ctx,
    readyMicros = now(ctx) + STATION_CARGO.restMicros;
  if (job.load) {
    // It never left: its row still stands here.
    const stored = db.stationCrate.containerId.find(crate.id);
    if (stored)
      db.stationCrate.containerId.update({
        ...stored,
        readyMicros,
        revision: stored.revision + 1n,
      });
    note(ctx, crate.id, "cargo.returned-to-bay", job);
    return endJob(ctx, job, false);
  }
  placeAtStation(
    ctx,
    job.stationId,
    crate,
    stationDockDeck(at.plan),
    slotOf(job),
  );
  const row: Stored = {
    containerId: crate.id,
    stationId: job.stationId,
    bayId: job.bayId,
    owner: job.owner,
    place: job.craneSpeed ? "quay" : "landing",
    liftId: "",
    down: false,
    readyMicros,
    revision: 1n,
  };
  if (db.stationCrate.containerId.find(crate.id))
    db.stationCrate.containerId.update(row);
  else db.stationCrate.insert(row);
  note(ctx, crate.id, "cargo.unloaded", job);
  if (job.craneSpeed) db.stationCargoRelease.containerId.delete(crate.id);
  else endJob(ctx, job);
}

// ------------------------------------------------------------------ lifts

/** Decks a cargo bay's lift travels between for `down` (landing -> store) or up (store -> landing). */
function liftDecks(at: Bay, down: boolean) {
  const store = at.plan.rooms.find(({ id }) => id === at.bay.store.room)!,
    dock = stationDockDeck(at.plan);
  return {
    fromDeck: down ? dock : store.deck,
    toDeck: down ? store.deck : dock,
  };
}
/** A lift of the bay that is free and powered now, preferring one already at `fromDeck`. */
function freeLift(
  ctx: Context,
  stationId: string,
  bay: StationCargoBay,
  fromDeck: number,
) {
  const busy = new Set<string>();
  for (const { place, liftId } of ctx.db.stationCrate.by_station.filter(
    stationId,
  ))
    if (place === "lift") busy.add(liftId);
  const candidates = bay.lifts.filter(
    (id) =>
      !busy.has(id) && stationPowered(ctx, stationId, { kind: "lift", id }),
  );
  if (!candidates.length) return undefined;
  const atFrom = candidates.find((id) => {
    const state = stationLiftStateOf(ctx, stationId, id);
    return state && state.phase !== "moving" && state.to === fromDeck;
  });
  if (atFrom) return atFrom;
  const coming = candidates.find((id) => {
    const state = stationLiftStateOf(ctx, stationId, id);
    return (
      state && (state.to === fromDeck || !!(state.calls & (1 << fromDeck)))
    );
  });
  return coming ?? candidates[0];
}
/**
 * Put a crate on a cargo lift, up or down (#588). If the cabin is not open at `fromDeck` yet, summon or
 * open it first while keeping the crate in place; once the cabin doors are open at `fromDeck`, move the
 * crate's single row to its destination slot on `toDeck` and dispatch the cabin with `sendGoods`.
 */
function takeLift(
  ctx: Context,
  at: Bay,
  stored: Stored,
  crate: Crate,
  down: boolean,
): CargoWait {
  const { bay, plan } = at,
    { stationId } = stored,
    { fromDeck, toDeck } = liftDecks(at, down),
    liftId = freeLift(ctx, stationId, bay, fromDeck);
  if (!liftId) return "store";
  const lift = ctx.db.stationLiftState
    ? stationLiftStateOf(ctx, stationId, liftId)
    : undefined;
  if (lift) {
    if (lift.phase === "moving" || lift.to !== fromDeck) {
      sendGoods(ctx, stationId, liftId, fromDeck, toDeck);
      return "store";
    }
    if (lift.phase !== "open") {
      if (lift.phase === "idle" || lift.phase === "closing")
        openGoodsLift(ctx, stationId, liftId, fromDeck);
      return "store";
    }
  }
  const release = ctx.db.stationCargoRelease.containerId.find(crate.id);
  const rect = down
    ? bay.store.rect
    : (release?.craneSpeed && dockCrane(plan, bay)?.grid) || bay.landing;
  const slot = freeFloorSpot(
    rect,
    floorCrates(ctx, stationId, plan, toDeck),
    crate.sizeClass,
    down ? STATION_CARGO.storeGapM : STATION_CARGO.landingGapM,
    [(rect[0] + rect[2]) / 2, rect[3]],
  );
  if (!slot) return "full";
  placeAtStation(ctx, stationId, crate, toDeck, {
    sizeClass: crate.sizeClass,
    ...slot,
  });
  if (lift) sendGoods(ctx, stationId, liftId, fromDeck, toDeck);
  ctx.db.stationCrate.containerId.update({
    ...stored,
    place: "lift",
    liftId,
    down,
    readyMicros: lift ? now(ctx) : now(ctx) + STATION_CARGO.liftMicros,
    revision: stored.revision + 1n,
  });
  return "store";
}
function stepLift(ctx: Context, stored: Stored) {
  const { db } = ctx,
    crate = db.shipCargoContainer.id.find(stored.containerId);
  // The crate was taken away with the station's or its owner's things.
  if (!crate || crate.shipId !== stored.stationId) {
    db.stationCrate.containerId.delete(stored.containerId);
    return;
  }
  if (stored.place === "lift") {
    const at = bayOf(db, stored.stationId, stored.bayId);
    const lift =
      at && ctx.db.stationLiftState
        ? stationLiftStateOf(ctx, stored.stationId, stored.liftId)
        : undefined;
    if (!lift || !at) {
      if (now(ctx) < stored.readyMicros) return;
      db.stationCrate.containerId.update({
        ...stored,
        place: stored.down ? "store" : "landing",
        liftId: "",
        readyMicros: now(ctx) + STATION_CARGO.restMicros,
        revision: stored.revision + 1n,
      });
      if (stored.down) gridChanged(ctx, stored.stationId);
      return;
    }
    const { toDeck } = liftDecks(at, stored.down);
    if (
      lift.phase !== "moving" &&
      lift.phase !== "opening" &&
      lift.to === toDeck
    ) {
      db.stationCrate.containerId.update({
        ...stored,
        place: stored.down ? "store" : "landing",
        liftId: "",
        readyMicros: now(ctx) + STATION_CARGO.restMicros,
        revision: stored.revision + 1n,
      });
      if (stored.down) gridChanged(ctx, stored.stationId);
      return;
    }
    // Re-request `toDeck` if power came back after an outage cleared lift calls, or if a passenger diverted it.
    if (
      stationPowered(ctx, stored.stationId, {
        kind: "lift",
        id: stored.liftId,
      }) &&
      lift.to !== toDeck &&
      !(lift.calls & (1 << toDeck))
    )
      sendGoods(
        ctx,
        stored.stationId,
        stored.liftId,
        lift.phase === "moving" ? lift.to : lift.from,
        toDeck,
      );
    return;
  }
  if (now(ctx) < stored.readyMicros) return;
  if (
    crateInStationBeam(db, crate.id) ||
    db.stationCargoRelease.containerId.find(crate.id)
  )
    return;
  const at = bayOf(db, stored.stationId, stored.bayId);
  if (at) takeLift(ctx, at, stored, crate, true);
}

// ------------------------------------------------------------------ the next crate

/** Start at most one crate at a bay, and say why the others wait. */
function serveBay(ctx: Context, releases: Release[]) {
  const { db } = ctx,
    { stationId, bayId } = releases[0]!,
    at = bayOf(db, stationId, bayId);
  const waiting: Release[] = [];
  for (const release of releases) {
    if (crateInStationBeam(db, release.containerId)) continue;
    // The ship left, or the crate is no longer where it was released.
    const claim = at && claimAt(db, stationId, at.bay, release.shipId),
      crate = db.shipCargoContainer.id.find(release.containerId);
    if (
      claim?.phase !== "docked" ||
      !db.ship.id.find(release.shipId)?.owner.isEqual(release.owner) ||
      (release.load &&
        !db.stationCrate.containerId
          .find(release.containerId)
          ?.owner.isEqual(release.owner)) ||
      (crate &&
        release.destination &&
        !release.load &&
        targetOf(release).source !== sourceOf(crate)) ||
      crate?.shipId !== (release.load ? stationId : release.shipId)
    )
      db.stationCargoRelease.containerId.delete(release.containerId);
    else waiting.push(release);
  }
  if (!at || !waiting.length) return;
  waiting.sort((a, b) =>
    a.queuedMicros === b.queuedMicros
      ? a.containerId < b.containerId
        ? -1
        : 1
      : a.queuedMicros < b.queuedMicros
        ? -1
        : 1,
  );
  const jobs = [...db.stationBeamJob.by_station.filter(stationId)].filter(
    (job) => job.bayId === bayId,
  );
  let mayStart = jobs.every(
    (job) =>
      now(ctx) >= job.startedMicros + STATION_CARGO.startGapMicros &&
      // A crate that comes back has the way for itself.
      job.heading === (job.load ? -1 : 1),
  );
  // One way at a time: crates never meet in the door.
  const way = jobs[0]?.load ?? waiting[0]!.load;
  for (const release of waiting) {
    let why: CargoWait = "busy";
    if (
      release.load === way &&
      !jobs.some((j) => j.craneSpeed) &&
      (!release.craneSpeed || (!jobs.length && release === waiting[0]))
    ) {
      const started = tryStart(ctx, at, release, mayStart);
      if (started === true) {
        mayStart = false;
        why = "";
      } else why = started;
    }
    if (
      !why &&
      release.craneSpeed &&
      db.stationBeamJob.containerId.find(release.containerId)?.heading === 0
    )
      continue;
    if (why !== release.note)
      db.stationCargoRelease.containerId.update({
        ...release,
        note: why,
        revision: release.revision + 1n,
      });
  }
}

/** Start this crate, or say why not. Without `may` only the cheap reasons are looked for. */
function tryStart(
  ctx: Context,
  at: Bay,
  release: Release,
  may: boolean,
): true | CargoWait {
  const { db } = ctx,
    { bay, plan } = at,
    { stationId, shipId, containerId } = release;
  const crate = db.shipCargoContainer.id.find(containerId)!,
    claim = berthClaimOf(db, shipId)!,
    binding = shipPrefabBinding(db, shipId),
    door = binding && doorOf(binding, claim),
    spec = cargoContainerSpec(crate.sizeClass);
  if (!binding || !door || !spec) return "blocked";
  if (
    !release.load &&
    !standsOnCargoGrid(
      binding.doc,
      planDeckOf(db.constructionDeck.id.find(crate.deckId)?.elevation),
      crate,
    )
  )
    return "blocked";
  const target = release.destination ? targetOf(release) : undefined;
  const dock = target && dockCrane(plan, bay);
  if (target && !dock) return "blocked";
  if (!logicDoorOpen(db, binding, claim.entryId)) return "door";
  if (heldByPerson(db, containerId)) return "in-use";
  const stored = release.load
    ? db.stationCrate.containerId.find(containerId)
    : undefined;
  if (release.load) {
    if (!stored) return "blocked";
    if (stored.place === "lift") return "store";
    if (!stationGrid(at, crate, stored, !!dock)) return "blocked";
    if (stored.place === "store")
      return may ? takeLift(ctx, at, stored, crate, false) : "store";
  }
  const busy = new Set(
    bay.emitters
      .map(({ id }) => id)
      .filter((id) => !stationPowered(ctx, stationId, { kind: "beam", id })),
  );
  if (busy.size === bay.emitters.length) return "power";
  for (const { emitterId } of db.stationBeamJob.by_station.filter(stationId))
    busy.add(emitterId);
  if (!may || busy.size >= bay.emitters.length) return "busy";

  let place: HoldPlace, slot: FloorCrate;
  if (release.load) {
    const spot = holdSpot(
      ctx,
      binding,
      claim,
      crate,
      target && { ...target, baseZM: 0 },
      [],
      !!dock,
    );
    if (!spot) return "no-room";
    place = spot.place;
    slot = crate;
  } else {
    const aboard = [...db.shipCargoContainer.by_ship.filter(shipId)],
      // Those that already fly are out of the way, though their places are kept.
      frame = deckCollisionWithoutCrates(ctx, shipId, crate.deckId, [
        containerId,
        // The crates it stands on are below it, not in its way.
        ...findStackedCargoBelow(containerId, aboard),
        ...[...db.stationBeamJob.by_ship.filter(shipId)].map(
          (job) => job.containerId,
        ),
      ]);
    if (
      findStackedCargoAbove(containerId, aboard).length ||
      !frame ||
      !(dock
        ? clearForCrane(
            frame,
            door,
            projected(binding, crate.sizeClass, crate)!,
            crate.sizeClass,
          )
        : clearToDoor(
            frame,
            door,
            projected(binding, crate.sizeClass, crate)!.centreM,
          ))
    )
      return "blocked";
    const deck = stationDockDeck(plan),
      [doorX, doorY] = shipToStation(poseOf(claim), door.hatch);
    const floor = floorCrates(ctx, stationId, plan, deck);
    const spot = target
      ? quaySlot(target, floor)
      : freeFloorSpot(
          bay.landing,
          floor,
          crate.sizeClass,
          STATION_CARGO.landingGapM,
          [doorX, doorY],
        );
    if (!spot) return "full";
    place = crate;
    slot = { sizeClass: crate.sizeClass, ...spot };
  }
  const mass = containerContentsMassKg(ctx, containerId);
  if (!mass.ok || (dock && spec.tareMassKg + mass.massKg > CRANE_LOAD_KG.dock))
    return "too-heavy";
  const hold = holdPose(ctx, binding, claim, crate.sizeClass, place),
    landing = landingPose(slot),
    beam = chooseEmitter(
      bay,
      busy,
      { hold, landing },
      spec.tareMassKg + mass.massKg,
    );
  if (!beam.ok) return beam.code;
  const [doorX, doorY] = shipToStation(poseOf(claim), door.hatch);
  const job: Job = {
    containerId,
    emitterKey: `${stationId}/${beam.emitterId}`,
    stationId,
    bayId: bay.id,
    emitterId: beam.emitterId,
    shipId,
    owner: release.owner,
    load: release.load,
    sizeClass: crate.sizeClass,
    atSeconds: 0,
    markMicros: now(ctx),
    heading: release.load ? -1 : 1,
    startedMicros: now(ctx),
    holdX: hold.x,
    holdY: hold.y,
    holdZ: hold.z,
    holdTurn: hold.turn,
    doorX,
    doorY,
    deckId: place.deckId,
    deckX: place.x,
    deckY: place.y,
    deckTurns: place.quarterTurns,
    slotX: slot.x,
    slotY: slot.y,
    slotTurns: slot.quarterTurns,
    craneSpeed: release.craneSpeed,
    revision: 1n,
  };
  if (release.load)
    job.atSeconds = dock
      ? dockTrip(job).seconds
      : cargoPath(plan, flightOf(plan, job)).seconds;
  if (dock) {
    changeStationLoad(ctx, stationId, () => db.stationBeamJob.insert(job));
    stepJob(ctx, job);
  } else db.stationBeamJob.insert(job);
  return true;
}

// ------------------------------------------------------------------ views

/** Crates in the beams and on the landing zone, for people in the bay and ships near its open side. */
export function visibleStationCargo(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    admission = actor && ctx.db.worldAdmission.characterId.find(actor.id);
  if (!admission) return [];
  const rows = [];
  const place = stationPlace(ctx, actor),
    sight = place && stationSight(ctx, place),
    cells = place ? undefined : spaceObserver(ctx)?.cells;
  for (const host of ctx.db.stationPlanHost.by_system.filter(
    admission.systemId,
  )) {
    if (!stationKnownTo(ctx.db, host, ctx.sender)) continue;
    const plan = stationStructureFor(ctx.db, host)?.plan;
    for (const bay of plan?.cargoBays ?? []) {
      const dockDeck = stationDockDeck(plan!),
        middle = {
          deck: dockDeck,
          x: (bay.landing[0] + bay.landing[2]) / 2,
          y: (bay.landing[1] + bay.landing[3]) / 2,
        };
      const seesLanding = sight
        ? place.stationId === host.stationId && sight.sees(middle)
        : (() => {
            // By map cell, never by the exact position: that would run this view at every step of a flight.
            const [x, y] = stationToWorld(host, [middle.x, middle.y]),
              at = spatialCell({ x, y });
            return !!cells?.some(
              (c) => c.cellX === at.cellX && c.cellY === at.cellY,
            );
          })();
      const liftCentre = (liftId: string) => {
        const link = plan!.links.find(({ id }) => id === liftId);
        if (!link) return undefined;
        const mid: [number, number] = [
          (link.rect[0] + link.rect[2]) / 2,
          (link.rect[1] + link.rect[3]) / 2,
        ];
        const wing = plan!.wings.find(({ id }) => id === link.wing);
        return {
          link,
          at: wing ? wingToStation(wing, mid) : mid,
        };
      };
      const seesLift = (liftId: string) => {
        if (!sight) return seesLanding;
        if (place.stationId !== host.stationId) return false;
        if (place.visit.linkId === liftId) return true;
        if (seesLanding) return true;
        const found = liftCentre(liftId);
        if (!found) return false;
        const [cx, cy] = found.at;
        return found.link.stops.some(({ deck }) =>
          sight.sees({ deck, x: cx, y: cy }),
        );
      };
      const flying = new Set<string>();
      if (seesLanding)
        for (const job of ctx.db.stationBeamJob.by_station.filter(
          host.stationId,
        )) {
          if (job.bayId !== bay.id) continue;
          flying.add(job.containerId);
          rows.push({
            containerId: job.containerId,
            stationId: job.stationId,
            bayId: job.bayId,
            sizeClass: job.sizeClass,
            place: "beam",
            slotX: job.slotX,
            slotY: job.slotY,
            slotTurns: job.slotTurns,
            emitterId: job.emitterId,
            holdX: job.holdX,
            holdY: job.holdY,
            holdZ: job.holdZ,
            holdTurn: job.holdTurn,
            doorX: job.doorX,
            doorY: job.doorY,
            atSeconds: job.atSeconds,
            markMicros: job.markMicros,
            heading: job.heading,
            craneSpeed: job.craneSpeed,
            revision: job.revision,
          });
        }
      for (const stored of ctx.db.stationCrate.by_station.filter(
        host.stationId,
      )) {
        if (stored.bayId !== bay.id || flying.has(stored.containerId)) continue;
        if (stored.place === "landing" || stored.place === "quay") {
          if (!seesLanding) continue;
          const crate = ctx.db.shipCargoContainer.id.find(stored.containerId);
          if (crate)
            rows.push({
              containerId: crate.id,
              stationId: host.stationId,
              bayId: bay.id,
              sizeClass: crate.sizeClass,
              place: stored.place,
              slotX: crate.x,
              slotY: crate.y,
              slotTurns: crate.quarterTurns,
              emitterId: "",
              craneSpeed: 0,
              holdX: 0,
              holdY: 0,
              holdZ: 0,
              holdTurn: 0,
              doorX: 0,
              doorY: 0,
              atSeconds: 0,
              markMicros: 0n,
              heading: 0,
              revision: stored.revision,
            });
        } else if (stored.place === "lift" && seesLift(stored.liftId)) {
          const crate = ctx.db.shipCargoContainer.id.find(stored.containerId),
            found = liftCentre(stored.liftId);
          if (!crate || !found) continue;
          const [cx, cy] = found.at,
            lift = stationLiftStateOf(ctx, host.stationId, stored.liftId);
          rows.push({
            containerId: crate.id,
            stationId: host.stationId,
            bayId: bay.id,
            sizeClass: crate.sizeClass,
            place: "lift",
            slotX: crate.x,
            slotY: crate.y,
            slotTurns: crate.quarterTurns,
            emitterId: stored.liftId,
            craneSpeed: 0,
            holdX: cx,
            holdY: cy,
            holdZ: stationDeckElevation(plan!, lift?.to ?? dockDeck),
            holdTurn: 0,
            doorX: lift?.from ?? dockDeck,
            doorY: lift?.to ?? dockDeck,
            atSeconds: 0,
            markMicros: lift?.since ?? 0n,
            heading: lift?.phase === "moving" ? 1 : 0,
            revision: stored.revision,
          });
        }
      }
    }
  }
  return rows;
}

/** The viewer's crates that are released, in a beam, or at a station. */
export function ownStationCargo(ctx: ReadContext) {
  const { stationCargoRelease, stationCrate, stationBeamJob } = ctx.db;
  type Row = {
    containerId: string;
    stationId: string;
    bayId: string;
    revision: bigint;
  };
  const mine = new Map<string, Row & { place: string }>();
  // A later one says more about the same crate.
  for (const row of stationCargoRelease.by_owner.filter(ctx.sender))
    mine.set(row.containerId, { ...row, place: "ship" });
  for (const row of stationCrate.by_owner.filter(ctx.sender))
    mine.set(row.containerId, row);
  for (const row of stationBeamJob.by_owner.filter(ctx.sender))
    mine.set(row.containerId, {
      ...row,
      place:
        row.craneSpeed &&
        !row.load &&
        mine.get(row.containerId)?.place === "quay"
          ? "stowing"
          : "beam",
    });
  return [...mine.values()].flatMap((row) => {
    const crate = ctx.db.shipCargoContainer.id.find(row.containerId),
      release = stationCargoRelease.containerId.find(row.containerId);
    return crate
      ? [
          {
            containerId: row.containerId,
            stationId: row.stationId,
            bayId: row.bayId,
            label: crate.label,
            sizeClass: crate.sizeClass,
            place: row.place,
            released: !!release,
            load: release?.load ?? false,
            note: release?.note ?? "",
            queuedMicros: release?.queuedMicros ?? 0n,
            revision: row.revision,
          },
        ]
      : [];
  });
}
