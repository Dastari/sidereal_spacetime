/**
 * Which ships are in which small cell, for the views that many players share (#1787).
 *
 * Written only while area passes are on, by the functions of ship-place.ts that keep `ship_cell`. A row
 * changes when its ship crosses a border, not at every step. Like the other places it is a remembered
 * answer for views: no reducer decides by it.
 */
import type { Infer, InferSchema, ReducerCtx } from "spacetimedb/server";
import { spatialCell, type SpatialCell } from "@sidereal/sim/spatial-cells";
import type world from "./index";
import type * as tables from "./area-pass-tables";
import { transactionMicros } from "./access-marks";
import { allShipMotions, shipsBelow, type ShipMotionRow } from "./ship-motion";
import { placeAtGiants } from "./giant-asteroids";
import { STEP_MICROS } from "./world-clock";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
/** Small databases of older tests have none of these tables. */
type AreaDb = Partial<
  Pick<
    Db,
    | "areaPassSwitch"
    | "areaReady"
    | "shipArea"
    | "shipTransit"
    | "shipWorldMotion"
  >
>;
export type AreaRow = Infer<typeof tables.shipArea.rowType>;

/** Width of a cell that one pass opens. Only for area passes: everything else keeps 400 m. */
export const AREA_CELL_M = 200;
export const areaCellOf = (point: { x: number; y: number }): SpatialCell =>
  spatialCell(point, AREA_CELL_M);

/** In supercruise a ship is in another cell at every step, and its crew looks for itself as before. So does
 * the crew of a ship beside a giant asteroid, for passes know nothing of its walls. */
const IN_FIELD = 18446744073709551615n;
/** After supercruise two seconds without passes, so that they do not come and go with it. */
const NO_PASS_TICKS = 2_000_000n / STEP_MICROS;

export const areasOn = (db: object) =>
  !!(db as AreaDb).areaPassSwitch?.id.find(0)?.on;

/** The cell of something that flies by itself, as text. Empty while passes are off, and inside of a giant
 * asteroid, whose walls no pass knows. */
export function areaOf(
  db: object,
  systemId: string,
  at: { x: number; y: number },
): string {
  if (!areasOn(db) || placeAtGiants(db, systemId, at, false) === "inside")
    return "";
  try {
    const { cellX, cellY } = areaCellOf(at);
    return areaText({ systemId, cellX, cellY });
  } catch {
    return "";
  }
}
export const areaText = (cell: {
  systemId: string;
  cellX: number | bigint;
  cellY: number | bigint;
}) => `${cell.systemId}/${cell.cellX}/${cell.cellY}`;

/** Never the same twice for one ship. */
const nextSince = (old?: AreaRow | null) => {
  const now = transactionMicros();
  return old && now <= old.since ? old.since + 1n : now;
};
/** Whether the areas around the new cell are other ones than before, not just some of them. */
const jumped = (old: AreaRow, systemId: string, cell: SpatialCell) =>
  old.systemId !== systemId ||
  Math.abs(Number(old.cellX) - cell.cellX) > 1 ||
  Math.abs(Number(old.cellY) - cell.cellY) > 1;
function noPassUntil(old: AreaRow | null | undefined, inField: boolean) {
  if (inField) return IN_FIELD;
  // By the clock, like `endNoPass`, which takes it away: the tick of a ship at rest stands still.
  if (old?.noPassUntilTick === IN_FIELD)
    return transactionMicros() / STEP_MICROS + NO_PASS_TICKS;
  return old?.noPassUntilTick ?? 0n;
}
/** Those who left supercruise two seconds before `tick` get passes again. */
export function endNoPass(database: object, tick: bigint) {
  const { shipArea } = database as AreaDb;
  for (const row of [...(shipArea?.iter() ?? [])])
    if (row.noPassUntilTick && row.noPassUntilTick <= tick)
      shipArea!.shipId.update({
        ...row,
        noPassUntilTick: 0n,
        since: nextSince(row),
      });
}
/** Somebody leaves the inside of their ship: later their page has to wait for its areas again. */
export function endAreaReady(database: object, characterId: string) {
  const { areaReady } = database as AreaDb;
  for (const row of [...(areaReady?.by_character.filter(characterId) ?? [])])
    areaReady!.connectionId.delete(row.connectionId);
}
function write(
  db: AreaDb,
  row: ShipMotionRow,
  old: AreaRow | null | undefined,
  below: boolean,
  inField: boolean,
) {
  const { shipId, systemId } = row,
    giant = placeAtGiants(
      db as object,
      systemId,
      row,
      old?.noPassUntilTick === IN_FIELD,
    );
  let cell: SpatialCell | undefined;
  try {
    cell = below || giant === "inside" ? undefined : areaCellOf(row);
  } catch {
    // No valid point: nobody sees such a ship.
  }
  if (!cell) {
    if (old) db.shipArea!.shipId.delete(shipId);
    return;
  }
  const next = {
    shipId,
    systemId,
    cellX: BigInt(cell.cellX),
    cellY: BigInt(cell.cellY),
    noPassUntilTick: noPassUntil(old, inField || giant === "near"),
    since: old && !jumped(old, systemId, cell) ? old.since : nextSince(old),
  };
  if (!old) db.shipArea!.insert(next);
  else if (
    old.systemId !== systemId ||
    old.cellX !== next.cellX ||
    old.cellY !== next.cellY ||
    old.noPassUntilTick !== next.noPassUntilTick
  )
    db.shipArea!.shipId.update(next);
}

/** After one ship was put somewhere, went down into a hangar or came up. */
export function saveShipArea(database: object, row: ShipMotionRow) {
  const db = database as AreaDb;
  if (!db.shipArea || !areasOn(db)) return;
  write(
    db,
    row,
    db.shipArea.shipId.find(row.shipId),
    shipsBelow(db).has(row.shipId),
    db.shipTransit?.shipId.find(row.shipId)?.reason === "",
  );
}
/** All ships at once, at the end of a world step and when passes are turned on. */
export function saveShipAreas(
  database: object,
  rows: Iterable<ShipMotionRow> = allShipMotions(
    database as Parameters<typeof allShipMotions<ShipMotionRow>>[0],
  ),
  below = shipsBelow(database),
) {
  const db = database as AreaDb;
  if (!db.shipArea || !areasOn(db)) return;
  const old = new Map([...db.shipArea.iter()].map((r) => [r.shipId, r])),
    inField = new Set<string>();
  for (const { shipId, reason } of db.shipTransit?.iter() ?? [])
    if (!reason) inField.add(shipId);
  for (const row of rows) {
    const { shipId } = row;
    write(db, row, old.get(shipId), below.has(shipId), inField.has(shipId));
    old.delete(shipId);
  }
  for (const shipId of old.keys()) db.shipArea.shipId.delete(shipId);
}
export function dropShipArea(database: object, shipId: string) {
  const { shipArea } = database as AreaDb;
  if (shipArea?.shipId.find(shipId)) shipArea.shipId.delete(shipId);
}
export function clearShipAreas(database: object) {
  const { shipArea, areaReady } = database as AreaDb;
  for (const { shipId } of [...(shipArea?.iter() ?? [])])
    shipArea!.shipId.delete(shipId);
  for (const { connectionId } of [...(areaReady?.iter() ?? [])])
    areaReady!.connectionId.delete(connectionId);
}
