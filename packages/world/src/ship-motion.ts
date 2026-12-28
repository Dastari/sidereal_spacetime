/**
 * Where a ship is and how it moves (#558).
 *
 * A flying ship moves at every step, and SpacetimeDB logs the whole old and the whole new row of
 * every write. So the figures of a step are in the small private row `ship_motion`. The wide row
 * `ship_world_motion` says which system and cell the ship is in, and `motionId` names its small row.
 * The small row is the authority. With `motionId` 0 the wide row counts, as it did before #558.
 *
 * The wide row is written again when the cell or system changes and once a second, so it is never far
 * from the truth. An operator who changes a position with SQL must also set `motion_id = 0`.
 *
 * Read ships only through this file. Outside physics, write them with `saveShipMotion` and
 * `addShipMotion` (ship-place.ts), which also look after the remembered places.
 */
import type { Infer } from "spacetimedb/server";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import { inOwnHangar } from "@sidereal/sim/station-pad";
import type * as tables from "./shared-world-tables";
import { forgetRowsOfStep, rowsOfStep } from "./step-memory";
import { noteChange, sharedRows } from "./view-marks";

type WideRow = Infer<typeof tables.shipWorldMotion.rowType>;
type SmallRow = Infer<typeof tables.shipMotion.rowType>;
/** A ship's exact motion, whichever rows it is stored in. */
export type ShipMotionRow = Omit<WideRow, "motionId">;

/** The wide row may be this many ticks old; `ship_motion` holds every step durably (#558). */
const WIDE_TICKS = 100n;

type Finds<R> = { find(id: string): R | null | undefined };
type Cell = readonly [string, bigint, bigint];
interface MotionDb {
  shipWorldMotion: {
    iter(): Iterable<WideRow>;
    insert(row: WideRow): unknown;
    shipId: Finds<WideRow> & { update(row: WideRow): unknown };
  };
  /** Small databases of older tests have only the wide table. */
  shipMotion?: {
    iter(): Iterable<SmallRow>;
    insert(row: SmallRow): unknown;
    id: {
      find(id: number): SmallRow | null | undefined;
      update(row: SmallRow): unknown;
      delete(id: number): unknown;
    };
  };
}

const plain = (wide: WideRow, moving: Omit<SmallRow, "id">): ShipMotionRow => {
  const { x, y, vx, vy, heading, omega, serverTick } = moving;
  const { shipId, systemId, cellX, cellY } = wide;
  return {
    ...{ shipId, systemId, x, y, vx, vy, heading, omega, serverTick },
    ...{ cellX, cellY },
  };
};

/**
 * The ships' rows during one world step (#616): the first question reads both tables in one go. Every
 * write goes through this file and is noted here, so an answer is always what the database holds.
 */
type Known = { wide: WideRow; small: boolean; motion: ShipMotionRow };
const SHIPS = Symbol("ship motions");
const CROSSED = Symbol("ship cell crossings");
/** Only meaningful inside one world step. Outside it, check all places. */
export const changedShipCells = (db: object) =>
  rowsOfStep(db, CROSSED, () => new Set<string>());
/** One row serves many readers, so nobody may write into it. */
const known = (wide: WideRow, small?: Omit<SmallRow, "id">): Known => ({
  wide,
  small: !!small,
  motion: Object.freeze(plain(wide, small ?? wide)),
});
function readShips({ shipWorldMotion, shipMotion }: MotionDb) {
  const small = new Map<number, SmallRow>(),
    ships = new Map<string, Known>();
  for (const row of shipMotion?.iter() ?? []) small.set(row.id, row);
  for (const wide of shipWorldMotion?.iter() ?? [])
    ships.set(wide.shipId, known(wide, small.get(wide.motionId)));
  return ships;
}
const knownShips = (db: object) =>
  rowsOfStep(db, SHIPS, () => readShips(db as MotionDb));
function* motionsWhere<R extends object>(
  ships: ReadonlyMap<string, Known>,
  test: (wide: WideRow) => boolean,
) {
  // As from the database, somebody may write while they go through the rows.
  for (const { wide, motion } of [...ships.values()])
    if (test(wide)) yield motion as unknown as Omit<R, "motionId">;
}

function exact<R extends object>(db: object, row: R): Omit<R, "motionId"> {
  const wide = row as unknown as WideRow,
    small = wide.motionId
      ? (db as MotionDb).shipMotion?.id.find(wide.motionId)
      : undefined;
  return small ? (plain(wide, small) as unknown as Omit<R, "motionId">) : row;
}
function* exactRows<R extends object>(db: object, rows: Iterable<R>) {
  for (const row of rows) yield exact(db, row);
}

/**
 * Only the system a ship is in. The wide row always has it right, and a view that asks this isn't run
 * again at every step, as it would be with the ship's exact motion.
 */
export const shipSystemOf = (
  db: { shipWorldMotion: { shipId: Finds<{ systemId: string }> } },
  shipId: string,
): string | undefined => db.shipWorldMotion.shipId.find(shipId)?.systemId;

export function shipMotionOf<R extends object>(
  db: { shipWorldMotion?: { shipId?: Finds<R> } },
  shipId: string,
) {
  const ships = knownShips(db);
  if (ships)
    return ships.get(shipId)?.motion as unknown as
      Omit<R, "motionId"> | undefined;
  const row = db.shipWorldMotion?.shipId?.find(shipId);
  return row ? exact(db, row) : undefined;
}
/** Ships that are down in their own hangar of a station: they are nowhere in space. Asked anew each
 * time, because the step that brings a ship down or up goes on afterwards. */
export function shipsBelow(db: object): ReadonlySet<string> {
  const claims = (
    db as {
      stationBerthClaim?: {
        iter?(): Iterable<{ shipId: string; kind: string; phase: string }>;
      };
    }
  ).stationBerthClaim;
  let below: Set<string> | undefined;
  for (const { shipId, kind, phase } of claims?.iter?.() ?? [])
    if (inOwnHangar(kind, phase)) (below ??= new Set()).add(shipId);
  return below ?? NOBODY;
}
const NOBODY: ReadonlySet<string> = new Set();
function* inSpace<R extends object>(db: object, rows: Iterable<R>) {
  const below = shipsBelow(db);
  for (const row of rows)
    if (!below.has((row as unknown as ShipMotionRow).shipId)) yield row;
}
/** The ships that fly or lie in the space of a system. Not those down in a hangar: for them ask
 * `everyShipIn`, which nothing that a player sees, hits or scans may use. */
export const shipMotionsIn = <R extends object>(
  db: Parameters<typeof everyShipIn<R>>[0],
  systemId: string,
) => inSpace(db, everyShipIn<R>(db, systemId));
export const everyShipIn = <R extends object>(
  db: {
    shipWorldMotion: { by_system: { filter(id: string): Iterable<R> } };
  },
  systemId: string,
) => {
  const ships = knownShips(db);
  return ships
    ? motionsWhere<R>(ships, (r) => r.systemId === systemId)
    : exactRows(db, db.shipWorldMotion.by_system.filter(systemId));
};
export const shipMotionsAt = <R extends object>(
  db: { shipWorldMotion: { by_cell: { filter(cell: Cell): Iterable<R> } } },
  cell: Cell,
) => {
  const ships = knownShips(db),
    [systemId, x, y] = cell;
  return inSpace(
    db,
    ships
      ? motionsWhere<R>(
          ships,
          (r) => r.cellX === x && r.cellY === y && r.systemId === systemId,
        )
      : exactRows(db, db.shipWorldMotion.by_cell.filter(cell)),
  );
};
/** Every ship, also those down in a hangar. */
export const allShipMotions = <R extends object>(db: {
  shipWorldMotion: { iter(): Iterable<R> };
}) => {
  const ships = knownShips(db);
  return ships
    ? motionsWhere<R>(ships, () => true)
    : exactRows(db, db.shipWorldMotion.iter());
};
/** Ships that take one of the places of a star system. One that is away in another system keeps its
 * place in the first one, so that it can always come home (#248). */
export function shipPlacesIn(
  db: Parameters<typeof shipMotionsIn>[0] & {
    shipWorldMotion: { iter(): Iterable<object> };
  },
  systemId: string,
) {
  const rows =
    systemId === HOME_SYSTEM
      ? db.shipWorldMotion.iter()
      : db.shipWorldMotion.by_system.filter(systemId);
  let count = 0;
  for (const _ of rows) count++;
  return count;
}

const topicOf = (systemId: string) => "motion/" + systemId;
function moved(db: object, systemId: string, from = systemId) {
  noteChange(db, topicOf(systemId));
  if (from !== systemId) noteChange(db, topicOf(from));
}
/** A ship has gone down into a hangar or come up: who looks at its system reads again. */
export function noteShipBelow(db: object, shipId: string) {
  const ship = shipMotionOf(
    db as Parameters<typeof shipMotionOf<ShipMotionRow>>[0],
    shipId,
  );
  if (ship) moved(db, ship.systemId);
  return ship;
}
/** Where the ships of each system were when this module last looked, as one number. */
const lastSeen = new Map<string, number>();
/** Once a second: rows that were written past this file, by an operator's SQL or by the name of their
 * table, reach the views too. Returns the systems in which anything moved. */
export function noticeForeignMotions(db: Parameters<typeof allShipMotions>[0]) {
  const now = new Map<string, number>();
  for (const row of allShipMotions(db)) {
    const m = row as unknown as ShipMotionRow;
    let sum = now.get(m.systemId) ?? 0;
    for (const v of [1, m.x, m.y, m.vx, m.vy, m.heading, m.omega])
      sum = sum * 1.0000001 + v;
    now.set(m.systemId, sum);
  }
  const changed = new Set<string>();
  for (const id of new Set([...now.keys(), ...lastSeen.keys()]))
    if (!Object.is(now.get(id), lastSeen.get(id))) changed.add(id);
  for (const id of changed) noteChange(db, topicOf(id));
  lastSeen.clear();
  for (const [id, sum] of now) lastSeen.set(id, sum);
  return changed;
}
/** For views: the ships of a system, read once for everybody who looks. */
export function shipsForViews<R extends object>(
  db: Parameters<typeof shipMotionsIn<R>>[0],
  systemId: string,
) {
  return sharedRows(db, topicOf(systemId), () => {
    const cells = new Map<string, Omit<R, "motionId">[]>(),
      ships = new Map<string, Omit<R, "motionId">>();
    for (const ship of shipMotionsIn<R>(db, systemId)) {
      const { cellX, cellY, shipId } = ship as unknown as ShipMotionRow,
        key = cellX + "/" + cellY,
        list = cells.get(key);
      ships.set(shipId, ship);
      if (list) list.push(ship);
      else cells.set(key, [ship]);
    }
    return {
      at: (cellX: number, cellY: number) =>
        cells.get(cellX + "/" + cellY) ?? [],
      of: (shipId: string) => ships.get(shipId),
    };
  });
}

/** A free number, after the rows that no ship names any more are gone. */
function freeNumber(db: MotionDb) {
  const named = new Set([...db.shipWorldMotion.iter()].map((r) => r.motionId));
  let highest = 0;
  for (const { id } of [...db.shipMotion!.iter()])
    if (named.has(id)) highest = Math.max(highest, id);
    else db.shipMotion!.id.delete(id);
  return highest + 1;
}
/** Stores the motion. `every` writes the wide row as well, whether or not it is due. */
export function writeShipMotion(db: object, row: ShipMotionRow, every = false) {
  const at = db as MotionDb,
    { shipWorldMotion, shipMotion } = at,
    ships = knownShips(db),
    before = ships?.get(row.shipId),
    wide = ships ? before?.wide : shipWorldMotion.shipId.find(row.shipId);
  const crossed =
    !wide ||
    wide.systemId !== row.systemId ||
    wide.cellX !== row.cellX ||
    wide.cellY !== row.cellY;
  if (crossed) changedShipCells(db)?.add(row.shipId);
  if (!wide || !shipMotion) {
    const next = { ...row, motionId: 0 };
    moved(db, row.systemId, wide?.systemId);
    shipWorldMotion.shipId.update(next);
    ships?.set(row.shipId, known(next));
    return;
  }
  const old = before
    ? before.small
    : !!(wide.motionId && shipMotion.id.find(wide.motionId));
  const { x, y, vx, vy, heading, omega, serverTick } = row,
    id = old ? wide.motionId : freeNumber(at),
    small = { id, x, y, vx, vy, heading, omega, serverTick };
  moved(db, row.systemId, wide.systemId);
  if (old) shipMotion.id.update(small);
  else shipMotion.insert(small);
  const age = serverTick - wide.serverTick;
  let next = wide;
  if (every || !old || crossed || age < 0n || age >= WIDE_TICKS)
    shipWorldMotion.shipId.update((next = { ...row, motionId: id }));
  ships?.set(row.shipId, known(next, small));
}
export function insertShipMotion(db: object, row: ShipMotionRow) {
  const wide = { ...row, motionId: 0 },
    ships = knownShips(db);
  moved(db, row.systemId);
  (db as MotionDb).shipWorldMotion.insert(wide);
  changedShipCells(db)?.add(row.shipId);
  ships?.set(row.shipId, known(wide));
}
/** Before the wide row is archived or removed: it holds everything again, the small row is gone. */
export function settleShipMotion(db: object, shipId: string) {
  forgetRowsOfStep(db);
  const at = db as MotionDb,
    wide = at.shipWorldMotion.shipId.find(shipId);
  if (wide) moved(db, wide.systemId);
  if (!wide?.motionId) return;
  at.shipWorldMotion.shipId.update({ ...exact(db, wide), motionId: 0 });
  at.shipMotion?.id.delete(wide.motionId);
}
