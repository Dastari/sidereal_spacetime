/** The ships that bring goods, as they stand at a station (#999). Three writes for a visit: the berth
 * is kept, the berth is free again, the crates are cleared away. */
import { table, t } from "spacetimedb/server";

const columns = {
  /** JSON [stationId, route]. */
  id: t.string().primaryKey(),
  stationId: t.string(),
  route: t.string(),
  /** Empty when no berth was free, and after the ship left. */
  berthId: t.string(),
  /** Where it rests, in the station frame. */
  x: t.f64(),
  y: t.f64(),
  heading: t.f64(),
  collarM: t.f64(),
  shiftM: t.f64(),
  arrivesMicros: t.i64(),
  /** JSON of `DeliveryCrates`, or empty. */
  crates: t.string(),
  /** Server time of this row, for the clock of whoever sees it. */
  sentMicros: t.i64(),
};
export const stationDeliveryShip = table(
  {
    name: "station_delivery_ship",
    public: false,
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  columns,
);
export const visibleDeliveryShipProjection = t.row(
  "DeliveryShipStatus",
  columns,
);
