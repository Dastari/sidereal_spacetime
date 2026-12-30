import { table, t } from "spacetimedb/server";

// One order book per ship. Keep completed IDs until the last order finishes so
// overlapping gestures cannot re-enqueue an earlier, partially collected pile.
export const shipPickupQueue = table(
  {
    name: "ship_pickup_queue",
    indexes: [
      { accessor: "by_active", algorithm: "btree", columns: ["active"] },
    ],
  },
  {
    shipId: t.string().primaryKey(),
    characterId: t.string(),
    connectionId: t.string(),
    seatRevision: t.u64(),
    systemId: t.string(),
    active: t.bool(),
    ids: t.array(t.string()),
    drones: t.array(t.string()),
    pending: t.array(t.string()),
    inFlight: t.array(t.string()),
    sinceMicros: t.u64(),
    retryMicros: t.u64(),
    skipped: t.u32(),
    reason: t.string(),
    status: t.string(),
  },
);

export const pickupQueueProjection = t.row("ShipPickupReading", {
  shipId: t.string().primaryKey(),
  remaining: t.array(t.string()),
  total: t.u32(),
  skipped: t.u32(),
  reason: t.string(),
  status: t.string(),
});
