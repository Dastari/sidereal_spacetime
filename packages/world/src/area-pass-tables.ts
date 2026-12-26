/** Private rows behind the area passes (area-passes.ts). No pass is stored anywhere. */
import { table, t } from "spacetimedb/server";

/** Whether passes are given, and which count now. One row with the id 0; no row: off. */
export const areaPassSwitch = table(
  { name: "area_pass_switch" },
  { id: t.u8().primaryKey(), on: t.bool(), period: t.u64() },
);
/** In which cell of `AREA_CELL_M` a ship in space is. Written with `ship_cell` (ship-place.ts), and
 * only while passes are on. A ship down in its own hangar has no row. */
export const shipArea = table(
  {
    name: "ship_area",
    indexes: [
      {
        accessor: "by_cell",
        algorithm: "btree",
        columns: ["systemId", "cellX", "cellY"],
      },
    ],
  },
  {
    shipId: t.string().primaryKey(),
    systemId: t.string(),
    cellX: t.i64(),
    cellY: t.i64(),
    /** Nobody aboard gets passes before this tick of the world. 0: they do. */
    noPassUntilTick: t.u64(),
    /** When the passes of this ship began: another value after everything but flying over a border. */
    since: t.u64(),
  },
);
/** A page that said that all its areas have answered. While that counts, `near_*` give it nothing. */
export const areaReady = table(
  {
    name: "area_ready",
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    connectionId: t.string().primaryKey(),
    characterId: t.string(),
    shipId: t.string(),
    /** The revision of the admission, which is another one after every way aboard. */
    admission: t.u64(),
    /** `ship_area.since` of that ship at that time. 0: the page took it back. */
    since: t.u64(),
    /** The middle of those areas: it counts only next to this cell. */
    cellX: t.i64(),
    cellY: t.i64(),
    /** When it was said last. */
    saidMicros: t.u64(),
  },
);
