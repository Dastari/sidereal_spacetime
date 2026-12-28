import { table, t } from "spacetimedb/server";

export const shipMountActivation = table(
  {
    name: "ship_mount_activation",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    key: t.string().primaryKey(),
    shipId: t.string(),
    mountId: t.string(),
    sequence: t.u64(),
    activatedMicros: t.u64(),
    recentRequests: t.array(t.string()),
  },
);

// Keep the existing replicated activation row stable across an additive publish.
export const traceFields = {
  key: t.string().primaryKey(),
  shipId: t.string(),
  mountId: t.string(),
  sequence: t.u64(),
  activatedMicros: t.u64(),
  localHeading: t.f64(),
  distanceM: t.f64(),
  hit: t.bool(),
};
export const shipMountTrace = table(
  {
    name: "ship_mount_trace",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  traceFields,
);
export const mountTraceProjection = t.row("ShipMountTraceStatus", traceFields);
/** A shot of the own ship with the barrel it came from. */
export const ownShotProjection = t.row("OwnShipShot", {
  ...traceFields,
  component: t.string(),
  barrelMask: t.u8(),
});
export const shipDefense = table(
  {
    name: "ship_defense",
    indexes: [
      { accessor: "by_due", algorithm: "btree", columns: ["dueMicros"] },
    ],
  },
  {
    shipId: t.string().primaryKey(),
    pilotId: t.string(),
    connection: t.string(),
    dueMicros: t.u64(),
    attacker: t.string(),
    untilMicros: t.u64(),
    updatedMicros: t.u64(),
    heading: t.f64(),
    status: t.string(),
    lastDamage: t.u32(),
    shotsLeft: t.i32(),
  },
);
/** What the last shot of a ship did. Not in `ship_defense`: every list that asks who attacks this ship
 * reads that one, and ran again with each shot. */
export const shipLastShot = table(
  { name: "ship_last_shot" },
  {
    shipId: t.string().primaryKey(),
    lastDamage: t.u32(),
    shotsLeft: t.i32(),
  },
);
export const shipReserve = table(
  { name: "ship_reserve" },
  { key: t.string().primaryKey(), spentGrams: t.u64() },
);
export const shipDefenseProjection = t.row("ShipDefenseStatus", {
  shipId: t.string().primaryKey(),
  enabled: t.bool(),
  status: t.string(),
  lastDamage: t.u32(),
  shotsLeft: t.i32(),
});
