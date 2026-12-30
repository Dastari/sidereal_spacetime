import { table, t } from "spacetimedb/server";

const wave = {
  id: t.string(),
  systemId: t.string(),
  x: t.f64(),
  y: t.f64(),
  startMicros: t.u64(),
  rangeM: t.f64(),
  speedMs: t.f64(),
  holdSeconds: t.f64(),
};
export const shipSensorPing = table(
  {
    name: "ship_sensor_ping",
    indexes: [
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
      { accessor: "by_due", algorithm: "btree", columns: ["dueMicros"] },
    ],
  },
  {
    shipId: t.string().primaryKey(),
    ...wave,
    loudRangeM: t.f64(),
    readyMicros: t.u64(),
    active: t.bool(),
    dueMicros: t.u64(),
  },
);
/** A frozen picture. Neither the contact keys nor the exact distances are public. */
export const shipSensorReturns = table(
  { name: "ship_sensor_returns" },
  {
    shipId: t.string().primaryKey(),
    hits: t.array(
      t.object("SensorReturn", {
        key: t.string(),
        channel: t.string(),
        x: t.f64(),
        y: t.f64(),
        distance: t.f64(),
      }),
    ),
  },
);
/** Only the cursor moves as the front passes a return and as its light fades. */
export const shipSensorWindow = table(
  {
    name: "ship_sensor_window",
    indexes: [
      { accessor: "by_due", algorithm: "btree", columns: ["nextMicros"] },
    ],
  },
  {
    shipId: t.string().primaryKey(),
    first: t.u32(),
    end: t.u32(),
    nextMicros: t.u64(),
  },
);
export const visiblePing = t.row("VisibleSensorPing", {
  ...wave,
  shipId: t.string().primaryKey(),
});
export const ownPing = t.row("OwnSensorPingStatus", {
  shipId: t.string().primaryKey(),
  startMicros: t.u64(),
  readyMicros: t.u64(),
  reason: t.string(),
});
