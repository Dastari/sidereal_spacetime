/** Private tables of the cranes of a station (#1823). People get `visible_station_cranes`. */
import { table, t } from "spacetimedb/server";

const runColumns = {
  /** `<stationId>/<craneId>`. */
  id: t.string().primaryKey(),
  stationId: t.string(),
  craneId: t.string(),
  /** A `CraneStage`; "" while it has nothing to do. */
  stage: t.string(),
  /** The way of its hook, in metres of the wing: where it hung, the crate it takes from, the crate it brings to. */
  restX: t.f64(),
  restY: t.f64(),
  fromX: t.f64(),
  fromY: t.f64(),
  toX: t.f64(),
  toY: t.f64(),
  startMicros: t.u64(),
  /** Since when it waits in the middle of a trip, or 0. */
  pausedMicros: t.u64(),
  /** Why: people, power or full. */
  note: t.string(),
};
/** One row for each crane that ever moved. What hangs from it is in this row and nowhere else. */
export const stationCrane = table(
  {
    name: "station_crane",
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    ...runColumns,
    /** The next thing it does by itself, or 0. Nothing else is looked at before that. */
    nextMicros: t.u64(),
    /** Containers of the trip. */
    fromId: t.string(),
    toId: t.string(),
    /** Only this product, or "". */
    goods: t.string(),
    /** `CraneLoad[]`: the goods in the air. */
    loadJson: t.string(),
    /** Which order comes first next time, so that each has its turn. */
    turn: t.u32(),
    revision: t.u64(),
  },
);
/** What somebody at its desk decided. Without a row the plan of the station says it. */
export const stationCraneOrders = table(
  { name: "station_crane_orders" },
  {
    id: t.string().primaryKey(),
    stationId: t.string(),
    on: t.bool(),
    /** `CraneOrder[]`. */
    ordersJson: t.string(),
    revision: t.u64(),
  },
);
export const visibleStationCraneProjection = t.row("StationCraneStatus", {
  ...runColumns,
  on: t.bool(),
  powered: t.bool(),
  /** The viewer may give it orders; only then `ordersJson` says them. */
  mayOrder: t.bool(),
  ordersJson: t.string(),
});
