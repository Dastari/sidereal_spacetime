import { table, t } from "spacetimedb/server";

const attackQueueFields = {
  shipId: t.string().primaryKey(),
  activeTargetId: t.string(),
  targetIds: t.array(t.string()),
  assignedMounts: t.array(t.string()),
  status: t.string(),
  lastNote: t.string(),
  updatedMicros: t.u64(),
};

export const shipAttackQueueProjection = t.row(
  "ShipAttackQueueStatus",
  attackQueueFields,
);

export const shipAttackQueue = table(
  {
    name: "ship_attack_queue",
    indexes: [
      { accessor: "by_due", algorithm: "btree", columns: ["dueMicros"] },
    ],
  },
  {
    ...attackQueueFields,
    pilotId: t.string(),
    connection: t.string(),
    headingsJson: t.string(),
    dueMicros: t.u64(),
    recentRequests: t.array(t.string()),
  },
);
