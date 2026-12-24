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
import type * as tables from "./shared-world-tables";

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

function exact<R extends object>(db: object, row: R): Omit<R, "motionId"> {
  const wide = row as unknown as WideRow,
    small = wide.motionId
      ? (db as MotionDb).shipMotion?.id.find(wide.motionId)
      : undefined;
  if (!small) return row;
  const { x, y, vx, vy, heading, omega, serverTick } = small;
  const { shipId, systemId, cellX, cellY } = wide;
  return {
    ...{ shipId, systemId, x, y, vx, vy, heading, omega, serverTick },
    ...{ cellX, cellY },
  } as unknown as Omit<R, "motionId">;
}
function* exactRows<R extends object>(db: object, rows: Iterable<R>) {
  for (const row of rows) yield exact(db, row);
}

export function shipMotionOf<R extends object>(
  db: { shipWorldMotion?: { shipId?: Finds<R> } },
  shipId: string,
) {
  const row = db.shipWorldMotion?.shipId?.find(shipId);
  return row ? exact(db, row) : undefined;
}
export const shipMotionsIn = <R extends object>(
  db: {
    shipWorldMotion: { by_system: { filter(id: string): Iterable<R> } };
  },
  systemId: string,
) => exactRows(db, db.shipWorldMotion.by_system.filter(systemId));
export const shipMotionsAt = <R extends object>(
  db: { shipWorldMotion: { by_cell: { filter(cell: Cell): Iterable<R> } } },
  cell: Cell,
) => exactRows(db, db.shipWorldMotion.by_cell.filter(cell));
export const allShipMotions = <R extends object>(db: {
  shipWorldMotion: { iter(): Iterable<R> };
}) => exactRows(db, db.shipWorldMotion.iter());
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
    wide = shipWorldMotion.shipId.find(row.shipId);
  if (!wide || !shipMotion) {
    shipWorldMotion.shipId.update({ ...row, motionId: 0 });
    return;
  }
  const old = wide.motionId ? shipMotion.id.find(wide.motionId) : undefined;
  const { x, y, vx, vy, heading, omega, serverTick } = row,
    id = old ? wide.motionId : freeNumber(at),
    small = { id, x, y, vx, vy, heading, omega, serverTick };
  if (old) shipMotion.id.update(small);
  else shipMotion.insert(small);
  const age = serverTick - wide.serverTick;
  if (
    every ||
    !old ||
    wide.systemId !== row.systemId ||
    wide.cellX !== row.cellX ||
    wide.cellY !== row.cellY ||
    age < 0n ||
    age >= WIDE_TICKS
  )
    shipWorldMotion.shipId.update({ ...row, motionId: id });
}
export function insertShipMotion(db: object, row: ShipMotionRow) {
  (db as MotionDb).shipWorldMotion.insert({ ...row, motionId: 0 });
}
/** Before the wide row is archived or removed: it holds everything again, the small row is gone. */
export function settleShipMotion(db: object, shipId: string) {
  const at = db as MotionDb,
    wide = at.shipWorldMotion.shipId.find(shipId);
  if (!wide?.motionId) return;
  at.shipWorldMotion.shipId.update({ ...exact(db, wide), motionId: 0 });
  at.shipMotion?.id.delete(wide.motionId);
}
