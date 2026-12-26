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
    /** Nobody aboard gets passes before the ship has flown up to this tick. 0: they do. */
    noPassUntilTick: t.u64(),
  },
);
