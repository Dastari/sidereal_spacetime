/**
 * Private server tables and filtered public projections for asteroid mining (#1180, #1045):
 * - `ship_mining_beam`: one row per active ship mining laser beam (zero rows/writes when idle).
 * - `ship_mining_notice`: throttled per-ship status notice (e.g. "Cargo full" on contact pickup).
 * - Public views never expose unrolled loot tables or private rock-state seeds.
 */
import { table, t } from "spacetimedb/server";

export const shipMiningBeam = table(
  {
    name: "ship_mining_beam",
    public: false,
    indexes: [
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
      { accessor: "by_rock", algorithm: "btree", columns: ["rockId"] },
    ],
  },
  {
    /** `${shipId}|${mountId}`: one active target per mining laser mount. */
    mountKey: t.string().primaryKey(),
    shipId: t.string(),
    mountId: t.string(),
    characterId: t.string(),
    systemId: t.string(),
    rockId: t.string(),
    fieldId: t.string(),
    cellX: t.i64(),
    cellY: t.i64(),
    veinIndex: t.u32(),
    materialId: t.string(),
    rockX: t.f64(),
    rockY: t.f64(),
    rockRadius: t.f64(),
    startMicros: t.u64(),
    nextChunkMicros: t.u64(),
    chunksCut: t.u32().default(0),
    /** Of a massive rock, which is carved: the cell under the laser, the point in the world that the way
     * leads to, and kilograms cut that nobody was paid for yet. */
    cell: t.i32().default(-1),
    aimX: t.f64().default(0),
    aimY: t.f64().default(0),
    owedKg: t.f64().default(0),
  },
);

export const shipMiningNotice = table(
  {
    name: "ship_mining_notice",
    public: false,
  },
  {
    shipId: t.string().primaryKey(),
    message: t.string(),
    updatedMicros: t.u64(),
    expiresMicros: t.u64(),
  },
);

export const visibleMiningBeamProjection = t.row("VisibleMiningBeamStatus", {
  mountKey: t.string().primaryKey(),
  shipId: t.string(),
  mountId: t.string(),
  rockId: t.string(),
  materialId: t.string(),
  rockX: t.f64(),
  rockY: t.f64(),
  startMicros: t.u64(),
  nextChunkMicros: t.u64(),
});

export const nearbyFieldRockVeinProjection = t.row(
  "NearbyFieldRockVeinStatus",
  {
    rockId: t.string().primaryKey(),
    systemId: t.string(),
    primaryMaterialId: t.string(),
    veinAppearance: t.string(),
    remainingUnits: t.u32(),
    totalUnits: t.u32(),
    hasFind: t.bool(),
    findKind: t.string(),
    findClaimed: t.bool(),
    /** The units above are those of the ore that this reader knows. False: they know of none. */
    known: t.bool(),
    selectedUnits: t.u32(),
  },
);

export const ownShipMiningNoticeProjection = t.row("ShipMiningNoticeStatus", {
  shipId: t.string().primaryKey(),
  message: t.string(),
  expiresMicros: t.u64(),
});
