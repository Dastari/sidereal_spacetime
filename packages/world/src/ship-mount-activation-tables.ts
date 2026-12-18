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

export const shipMountActivationProjection = t.row(
  "ShipMountActivationStatus",
  {
    key: t.string().primaryKey(),
    shipId: t.string(),
    mountId: t.string(),
    sequence: t.u64(),
    activatedMicros: t.u64(),
  },
);
