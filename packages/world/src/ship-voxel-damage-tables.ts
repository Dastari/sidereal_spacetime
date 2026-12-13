import { table, t } from "spacetimedb/server";

/**
 * Private: authoritative 1/16 m ship-lattice voxel structure damage rows (issue #188).
 * Intact cells (`integrity === 1`) have no row. Projected ONLY to ship owners and current
 * occupants through the filtered public view `own_ship_voxel_damage`.
 */
export const shipVoxelDamage = table(
  {
    name: "ship_voxel_damage",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    /** `${shipId}:${deckIndex}:${vx}:${vy}:${vz}` */
    id: t.string().primaryKey(),
    shipId: t.string(),
    deckIndex: t.u8(),
    vx: t.i32(),
    vy: t.i32(),
    vz: t.i32(),
    /** Normalized integrity in `[0, 1)`; `0` = breached/destroyed. */
    integrity: t.f64(),
    revision: t.u64(),
    updatedMicros: t.u64(),
  },
);

/**
 * Private permanent idempotency ledger for `repair_ship_voxel` operations.
 * Keyed by `${principalHex}:${operationId}` so replays are no-ops even after a full
 * repair deletes the damaged voxel row, and principals cannot collide on operation IDs.
 */
export const shipVoxelRepairReceipt = table(
  {
    name: "ship_voxel_repair_receipt",
    indexes: [
      { accessor: "by_principal", algorithm: "btree", columns: ["principal"] },
    ],
  },
  {
    operationId: t.string().primaryKey(),
    principal: t.identity(),
    request: t.string(),
    shipId: t.string(),
    cellKey: t.string(),
    revision: t.u64(),
    createdMicros: t.u64(),
  },
);
