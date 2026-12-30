/**
 * Where ships are, for views that do not need the exact position (#512).
 *
 * A flying ship writes its `ship_world_motion` row at every step, and SpacetimeDB runs a view again
 * when any row it read has changed. Most views read that row only to learn the ship's system, and
 * others only to learn who is in range. Both change seldom. `ship_place`, `ship_cell`,
 * `system_place` and `space_contacts` hold those answers.
 *
 * They are remembered answers, never an authority. Reducers do not read them. Views get them through
 * `auth.gameView`: `ctx.db.shipWorldMotion` answers the system from the place row and reads the real
 * row when a view uses a position, and `rememberedContacts` gives the ids in range. Without a row a
 * view measures as before.
 *
 * Contacts are written at the end of the world step, in the transaction that moved the ships. Every
 * other write of a motion goes through `saveShipMotion` or `addShipMotion`, which drop all contacts
 * until the next step (ship-place.test.ts looks for writes that do not).
 */
import type { Infer, InferSchema, ReducerCtx } from "spacetimedb/server";
import { sightPastGiants } from "./giant-asteroids";
import { spatialCell, withinSpaceDiscovery } from "@sidereal/sim/spatial-cells";
import type world from "./index";
import type * as tables from "./ship-place-tables";
import type { BodyMotionRow, SystemRow } from "./shared-world";
import {
  noteShipBelow,
  shipsBelow,
  allShipMotions,
  changedShipCells,
  insertShipMotion,
  shipMotionOf,
  shipMotionsAt,
  shipMotionsIn,
  writeShipMotion,
  type ShipMotionRow,
} from "./ship-motion";
import { sightFromStation } from "./space-sight";
import { signalsChanged } from "./scanner-signals";
import { wakeShipFlight } from "./ship-rest";
import { rowMemory } from "./access-marks";
import { oncePerRun } from "./view-run";
import { dropShipArea, saveShipArea, saveShipAreas } from "./ship-area";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type PlaceTables =
  | "shipPlace"
  | "shipCell"
  | "systemPlace"
  | "spaceContacts"
  | "scannerSight"
  | "shipVicinity";
/** Small databases of older tests have none of the place tables. */
type PlaceDb = Pick<Db, "shipWorldMotion"> & Partial<Pick<Db, PlaceTables>>;
type StepDb = PlaceDb &
  Pick<Db, "worldSystem" | "systemBody" | "bodyWorldMotion"> &
  Partial<
    Pick<
      Db,
      | "worldAdmission"
      | "stationVisit"
      | "stationPlanHost"
      | "stationOutlook"
      | "stationBerthClaim"
    >
  >;
type Contacts = Infer<typeof tables.spaceContacts.rowType>;

/** Private inputs to the immediately following scanner pass. Never retained across steps. */
export type ScannerFrame = {
  motionsById: ReadonlyMap<string, ShipMotionRow>;
  contacts: readonly Pick<
    Contacts,
    "observerId" | "shipsJson" | "bodiesJson"
  >[];
  bodiesById: ReadonlyMap<string, Pick<BodyMotionRow, "systemId" | "x" | "y">>;
};

/** Detailed hatch state of other ships is public this far, less than discovery. */
export const HATCH_RANGE_M = 250;

type Cell = Infer<typeof tables.shipCell.rowType>;
type Place = Infer<typeof tables.shipPlace.rowType>;
/** `place` and `cell` are the stored rows, when the caller has them already. */
function syncShipPlace(
  db: PlaceDb,
  row: ShipMotionRow,
  place = db.shipPlace?.shipId.find(row.shipId),
  old = db.shipCell?.shipId.find(row.shipId),
) {
  const { shipPlace, shipCell } = db;
  if (!shipPlace || !shipCell) return;
  const { shipId, systemId } = row;
  let cell;
  try {
    cell = spatialCell(row);
  } catch {
    // No valid point: views look at the row itself.
    return dropShipPlace(db, shipId);
  }
  if (!place) shipPlace.insert({ shipId, systemId });
  else if (place.systemId !== systemId)
    shipPlace.shipId.update({ shipId, systemId });
  const next = {
    shipId,
    cellX: BigInt(cell.cellX),
    cellY: BigInt(cell.cellY),
  };
  if (!old) shipCell.insert(next);
  else if (old.cellX !== next.cellX || old.cellY !== next.cellY)
    shipCell.shipId.update(next);
}
function dropShipPlace(db: PlaceDb, shipId: string) {
  const { shipPlace, shipCell } = db;
  dropShipArea(db, shipId);
  if (shipPlace?.shipId.find(shipId)) shipPlace.shipId.delete(shipId);
  if (shipCell?.shipId.find(shipId)) shipCell.shipId.delete(shipId);
}
/** A rock at the edge of discovery (400 m) shows up at most this many metres late. */
export const VICINITY_STEP_M = 16;
/** Moves the remembered places of the ships people look from, only once they are far enough behind. */
function syncVicinity(
  { shipVicinity }: PlaceDb,
  lookouts: ReadonlySet<string>,
  ships: ReadonlyMap<string, ShipMotionRow>,
) {
  if (!shipVicinity) return;
  const old = new Map([...shipVicinity.iter()].map(keyed));
  for (const shipId of lookouts) {
    const ship = ships.get(shipId),
      before = old.get(shipId);
    if (!ship) continue;
    old.delete(shipId);
    const { systemId, x, y } = ship,
      next = { shipId, systemId, x, y };
    if (!before) shipVicinity.insert(next);
    else if (
      before.systemId !== systemId ||
      !(Math.hypot(before.x - x, before.y - y) <= VICINITY_STEP_M)
    )
      shipVicinity.shipId.update(next);
  }
  for (const shipId of old.keys()) shipVicinity.shipId.delete(shipId);
}
/** Where to measure from to show rocks around a ship. */
export function vicinityOf<
  T extends { shipId: string; systemId: string; x: number; y: number },
>(db: object, ship: T): T | { x: number; y: number } {
  const row =
    remembers(db) && (db as PlaceDb).shipVicinity?.shipId.find(ship.shipId);
  return row && row.systemId === ship.systemId ? { x: row.x, y: row.y } : ship;
}
/** Last synced `spaceContacts` observer IDs per table instance so quiet steps skip scanning `space_contacts`. */
const syncedSpaceObservers = new WeakMap<object, Set<string>>();

/** Views measure for themselves until the next world step. */
function forgetContacts(
  db: Partial<Pick<Db, "spaceContacts" | "scannerSight">>,
) {
  if (db.spaceContacts) syncedSpaceObservers.delete(db.spaceContacts);
  for (const table of [db.spaceContacts, db.scannerSight])
    for (const { observerId } of [...(table?.iter() ?? [])])
      table!.observerId.delete(observerId);
}
/** The one way to change where a ship is, outside the physics of the world step. */
export function saveShipMotion(db: object, row: ShipMotionRow) {
  const at = db as PlaceDb;
  writeShipMotion(at, row, true);
  syncShipPlace(at, row);
  saveShipArea(at, row);
  if (at.shipVicinity?.shipId.find(row.shipId))
    at.shipVicinity.shipId.delete(row.shipId);
  forgetContacts(at);
  signalsChanged(at, row.systemId);
  wakeShipFlight(at, row.shipId);
}
/** The one way to add a ship to a system. */
export function addShipMotion(db: object, row: ShipMotionRow) {
  const at = db as PlaceDb;
  insertShipMotion(at, row);
  syncShipPlace(at, row);
  saveShipArea(at, row);
  forgetContacts(at);
  signalsChanged(at, row.systemId);
  wakeShipFlight(at, row.shipId);
}
/** After a ship went down into a hangar or came up: everybody around measures anew. */
export function shipBelowChanged(db: object, shipId: string) {
  const at = db as PlaceDb,
    ship = noteShipBelow(at, shipId);
  forgetContacts(at);
  if (ship) {
    signalsChanged(at, ship.systemId);
    saveShipArea(at, ship);
  }
  wakeShipFlight(at, shipId);
}
/** After bodies were added, removed or moved outside the world step. */
export const bodiesChanged = (db: object) => forgetContacts(db as PlaceDb);

const sorted = (ids: string[]) =>
  JSON.stringify(ids.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
type Observer = {
  id: string;
  systemId: string;
  x: number;
  y: number;
  /** The station of somebody who looks from inside it: they see only what their rooms show. */
  host?: Parameters<typeof sightFromStation>[1];
};
/** Exactly the ships and bodies that `shipContacts` and `bodyContacts` measure. */
function contactsOf(
  db: StepDb,
  observer: Observer,
  ships: readonly ShipMotionRow[],
  bodies: readonly (BodyMotionRow & { radius: number })[],
): Contacts | undefined {
  try {
    const cell = spatialCell(observer),
      { x, y, systemId } = observer,
      cx = cell.cellX,
      cy = cell.cellY;
    const sight =
        observer.host && sightFromStation(db, observer.host, observer.id),
      past = sightPastGiants(db as object, systemId, () => observer);
    const shipIds: string[] = [];
    const nearIds: string[] = [];
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i]!;
      if (s.shipId === observer.id) {
        shipIds.push(s.shipId);
        if (Math.hypot(s.x - x, s.y - y) <= HATCH_RANGE_M)
          nearIds.push(s.shipId);
        continue;
      }
      if (
        s.systemId === systemId &&
        Math.abs(Number(s.cellX) - cx) <= 1 &&
        Math.abs(Number(s.cellY) - cy) <= 1 &&
        withinSpaceDiscovery(observer, s) &&
        (!sight || sight.ship(s)) &&
        (!past || past(s))
      ) {
        shipIds.push(s.shipId);
        if (Math.hypot(s.x - x, s.y - y) <= HATCH_RANGE_M)
          nearIds.push(s.shipId);
      }
    }
    const bodyIds: string[] = [];
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i]!;
      if (
        b.systemId === systemId &&
        Math.abs(Number(b.cellX) - cx) <= 1 &&
        Math.abs(Number(b.cellY) - cy) <= 1 &&
        withinSpaceDiscovery(observer, b) &&
        (!sight || sight.thing(b, b.radius)) &&
        (!past || past(b))
      )
        bodyIds.push(b.bodyId);
    }
    return {
      observerId: observer.id,
      systemId,
      shipsJson: sorted(shipIds),
      nearJson: sorted(nearIds),
      bodiesJson: sorted(bodyIds),
    };
  } catch {
    return undefined;
  }
}
/**
 * End of the world step, after everything that moves a ship. `connected` are the characters in the
 * game. `moved` says that physics changed a position, that somebody on a station sees more or less, or
 * that it is time to look at everything again, which covers rows an operator changed with SQL.
 * Otherwise only missing rows are filled in: after an upgrade, a login, or a write that dropped the
 * contacts. When refreshed, hand the same rows to the scanner pass.
 */
export function syncShipPlacesWithMotions(
  db: StepDb,
  connected: readonly { id: string }[],
  moved: boolean,
  sweep = true,
): { changed: false } | ({ changed: true } & ScannerFrame) {
  const { shipPlace, shipCell, systemPlace, spaceContacts } = db;
  if (!shipPlace || !shipCell || !systemPlace || !spaceContacts)
    return { changed: false };
  if (systemPlace.count() !== db.worldSystem.count()) {
    for (const { id } of [...systemPlace.iter()])
      if (!db.worldSystem.id.find(id)) systemPlace.id.delete(id);
    for (const { id } of db.worldSystem.iter())
      if (!systemPlace.id.find(id)) systemPlace.insert({ id });
  }

  // Where connected players look from: the ship they are admitted with, or their rooms on a station.
  const lookouts = new Set<string>(),
    visitors = new Map<string, Observer>();
  for (const { id } of connected) {
    const admission = db.worldAdmission?.characterId.find(id);
    if (admission) lookouts.add(admission.shipId);
    const visit = db.stationVisit?.characterId.find(id);
    const host = visit && db.stationPlanHost?.stationId.find(visit.stationId);
    if (host) visitors.set(id, { ...host, id, host });
  }
  const ships = db.shipWorldMotion.count(),
    complete = shipPlace.count() === ships && shipCell.count() === ships,
    crossed = !sweep && complete ? changedShipCells(db) : undefined;
  const remembered = !sweep
    ? syncedSpaceObservers.get(spaceContacts)
    : undefined;
  if (
    !moved &&
    !crossed?.size &&
    complete &&
    remembered &&
    typeof spaceContacts.count === "function" &&
    spaceContacts.count() === BigInt(remembered.size) &&
    remembered.size === lookouts.size + visitors.size &&
    [...lookouts, ...visitors.keys()].every((id) => remembered.has(id))
  )
    return { changed: false };
  const old = new Map([...spaceContacts.iter()].map((c) => [c.observerId, c]));
  if (
    !moved &&
    !crossed?.size &&
    complete &&
    old.size === lookouts.size + visitors.size &&
    [...lookouts, ...visitors.keys()].every((id) => old.has(id))
  ) {
    syncedSpaceObservers.set(spaceContacts, new Set(old.keys()));
    return { changed: false };
  }

  const rows = [...allShipMotions(db)],
    byId = new Map(rows.map((row) => [row.shipId, row]));
  // A flight inside a cell cannot change either index. Still check the full
  // fleet once a second for SQL changes, and immediately after a count mismatch.
  if (crossed) {
    for (const id of crossed) {
      const row = byId.get(id);
      if (row) syncShipPlace(db, row);
      else dropShipPlace(db, id);
    }
  } else {
    const places = new Map<string, Place>([...shipPlace.iter()].map(keyed)),
      cells = new Map<string, Cell>([...shipCell.iter()].map(keyed));
    for (const row of rows)
      syncShipPlace(db, row, places.get(row.shipId), cells.get(row.shipId));
    for (const id of new Set([...places.keys(), ...cells.keys()]))
      if (!byId.has(id)) dropShipPlace(db, id);
  }

  syncVicinity(db, lookouts, byId);

  // Down in its hangar a ship is not in space, and shows its crew nothing of it.
  const below = shipsBelow(db);
  saveShipAreas(db, rows, below);

  const contacts: Contacts[] = [];
  const observers: Observer[] = [];
  for (const id of lookouts) {
    const ship = byId.get(id);
    if (ship) observers.push({ ...ship, id });
  }
  observers.push(...visitors.values());
  const bodies = observers.length ? unchartedBodies(db) : [],
    flying = below.size ? rows.filter((r) => !below.has(r.shipId)) : rows;
  const synced = new Set<string>();
  for (const observer of observers) {
    const before = old.get(observer.id),
      next = below.has(observer.id)
        ? contactsOf(db, observer, [byId.get(observer.id)!], [])
        : contactsOf(db, observer, flying, bodies);
    if (!next) continue;
    synced.add(observer.id);
    old.delete(observer.id);
    if (!before) spaceContacts.insert(next);
    else if (
      (Object.keys(next) as (keyof Contacts)[]).some(
        (key) => next[key] !== before[key],
      )
    )
      spaceContacts.observerId.update(next);
    if (byId.has(observer.id)) contacts.push(next);
  }
  for (const id of old.keys()) spaceContacts.observerId.delete(id);
  syncedSpaceObservers.set(spaceContacts, synced);
  return {
    changed: true,
    motionsById: byId,
    contacts,
    bodiesById: new Map(bodies.map((row) => [row.bodyId, row])),
  };
}
export function syncShipPlaces(
  db: StepDb,
  connected: readonly { id: string }[],
  moved: boolean,
) {
  return syncShipPlacesWithMotions(db, connected, moved).changed;
}
const keyed = <T extends { shipId: string }>(row: T) =>
  [row.shipId, row] as const;
/** Charted bodies are always shown, so only the others are measured. */
function unchartedBodies(db: StepDb) {
  const rows: (BodyMotionRow & { radius: number })[] = [];
  for (const body of db.systemBody.iter()) {
    if (body.charted) continue;
    const motion = db.bodyWorldMotion.bodyId.find(body.id);
    if (motion && motion.systemId === body.systemId)
      rows.push({ ...motion, radius: body.radius });
  }
  return rows;
}

/** A motion row whose position is read only when somebody asks for it. */
type PlacedMotion = ShipMotionRow & {
  /** The cell of the position, without reading it. The position is then a valid point. */
  placedCell?: () => { cellX: number; cellY: number };
};
function placedMotion(db: PlaceDb, place: Place): PlacedMotion {
  let row: ShipMotionRow | null | undefined,
    at: { cellX: number; cellY: number } | undefined;
  const exact = () => (row ??= shipMotionOf(db, place.shipId))!;
  const cellOf = () => {
    const cell = db.shipCell?.shipId.find(place.shipId);
    return cell
      ? { cellX: Number(cell.cellX), cellY: Number(cell.cellY) }
      : spatialCell(exact());
  };
  return Object.defineProperty(
    {
      shipId: place.shipId,
      systemId: place.systemId,
      // Enumerable on purpose: a view that copies the row gets a true copy.
      get x() {
        return exact().x;
      },
      get y() {
        return exact().y;
      },
      get vx() {
        return exact().vx;
      },
      get vy() {
        return exact().vy;
      },
      get heading() {
        return exact().heading;
      },
      get omega() {
        return exact().omega;
      },
      get serverTick() {
        return exact().serverTick;
      },
      get cellX() {
        return exact().cellX;
      },
      get cellY() {
        return exact().cellY;
      },
    },
    "placedCell",
    {
      value: () => (at ??= cellOf()),
      enumerable: false,
    },
  );
}
/** Asks for the cell, or undefined for a plain motion row. */
export const placedCellOf = (row: object) => (row as PlacedMotion).placedCell;

const REMEMBERS = Symbol("view that may use remembered answers");
/** True in the context `auth.gameView` makes. Inside a reducer the answers may be old. */
export const remembers = (db: object) =>
  (db as { [REMEMBERS]?: boolean })[REMEMBERS] === true;
/** Who and what is in range of a ship, or in sight of somebody on a station, by the id of the ship or
 * person. Undefined: measure it. */
export function rememberedContacts(
  db: object,
  observerId: string,
  systemId: string,
) {
  if (!remembers(db)) return undefined;
  const row = (db as PlaceDb).spaceContacts?.observerId.find(observerId);
  if (row?.systemId !== systemId) return undefined;
  const ids = (json: string) => JSON.parse(json) as string[];
  return {
    ships: () => ids(row.shipsJson),
    near: () => ids(row.nearJson),
    bodies: () => ids(row.bodiesJson),
  };
}
/** The tables a view sees instead of the fast ones. Part of `viewContext` (auth.ts). */
export function placedShips(db: PlaceDb & Partial<Pick<Db, "worldSystem">>) {
  const out: PropertyDescriptorMap = { [REMEMBERS]: { value: true } };
  const places = db.shipPlace,
    motions = db.shipWorldMotion,
    memory = rowMemory(db);
  if (places && motions)
    out.shipWorldMotion = {
      enumerable: true,
      value: {
        shipId: {
          find: oncePerRun((id: string) => {
            const place = memory
              ? memory.ofShip("shipPlace", id, (from) =>
                  from.shipPlace.shipId.find(id),
                )
              : places.shipId.find(id);
            return place ? placedMotion(db, place) : shipMotionOf(db, id);
          }),
        },
        by_system: { filter: (id: string) => shipMotionsIn(db, id) },
        by_cell: {
          filter: (cell: Parameters<typeof shipMotionsAt>[1]) =>
            shipMotionsAt(db, cell),
        },
        iter: () => allShipMotions(db),
        count: () => motions.count(),
      },
    };
  const systems = db.worldSystem,
    known = db.systemPlace;
  if (systems && known)
    out.worldSystem = {
      enumerable: true,
      value: {
        id: {
          find: oncePerRun((id: string) => {
            if (!known.id.find(id)) return systems.id.find(id);
            let row: SystemRow | null | undefined;
            const exact = () => (row ??= systems.id.find(id))!;
            return {
              id,
              get seedRevision() {
                return exact().seedRevision;
              },
              get seedSha256() {
                return exact().seedSha256;
              },
              get migrationRevision() {
                return exact().migrationRevision;
              },
              get lastSimulationTick() {
                return exact().lastSimulationTick;
              },
            };
          }),
        },
        iter: () => systems.iter(),
        count: () => systems.count(),
      },
    };
  return out;
}
