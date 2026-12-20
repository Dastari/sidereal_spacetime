import { table, t } from "spacetimedb/server";

// The physical device UUID survives a recompile but never a replacement.
export const shipRepairBay = table(
  {
    name: "ship_repair_bay",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    deviceId: t.string().primaryKey(),
    shipId: t.string(),
    mountId: t.string(),
    enabled: t.bool(),
    revision: t.u64(),
    stateJson: t.string(),
  },
);
