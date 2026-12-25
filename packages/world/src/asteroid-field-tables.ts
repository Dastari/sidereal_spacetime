import { table, t } from "spacetimedb/server";

/**
 * Sparse private table storing state ONLY for touched procedural field rocks (#1180).
 * Untouched rocks come deterministically from (field + seed + spatial cell) with zero rows
 * and zero DB writes while nothing happens.
 */
export const asteroidRockState = table(
  {
    name: "asteroid_rock_state",
    indexes: [
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
      {
        accessor: "by_field",
        algorithm: "btree",
        columns: ["systemId", "fieldId"],
      },
      {
        accessor: "by_cell",
        algorithm: "btree",
        columns: ["systemId", "cellX", "cellY"],
      },
    ],
  },
  {
    rockId: t.string().primaryKey(),
    systemId: t.string(),
    fieldId: t.string(),
    cellX: t.i64(),
    cellY: t.i64(),
    /** JSON array of cut/remaining vein state for partially mined rocks. */
    veinsJson: t.string(),
    /** True while emptied; hides the rock in nearby views and physics until respawned. */
    depleted: t.bool(),
    /** Epoch microseconds when an emptied rock respawns (~3 days). 0 while active. */
    depletedUntilMicros: t.u64(),
    /** Incremented each time a depleted rock respawns at a new deterministic spot in the field. */
    respawnCount: t.u32(),
    /** True once any find attached to this rock site has been claimed or spawned. */
    findClaimed: t.bool(),
    updatedMicros: t.u64(),
  },
);
