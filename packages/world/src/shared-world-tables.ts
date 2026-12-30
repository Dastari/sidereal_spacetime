import { table, t } from "spacetimedb/server";
/** All authoritative/shared candidate rows remain private. Client SQL is not admission. */
export const worldSystem = table(
  { name: "world_system" },
  {
    id: t.string().primaryKey(),
    seedRevision: t.u64(),
    seedSha256: t.string(),
    migrationRevision: t.u64(),
    lastSimulationTick: t.u64().default(0n),
    /** Who keeps order there: "watch", "wild", or "" as the content says (#3145, `lawOf`). */
    law: t.string().default(""),
  },
);
const motion = {
  systemId: t.string(),
  x: t.f64(),
  y: t.f64(),
  vx: t.f64(),
  vy: t.f64(),
  heading: t.f64(),
  omega: t.f64(),
  serverTick: t.u64(),
  cellX: t.i64(),
  cellY: t.i64(),
};
const motionIndexes = [
  {
    accessor: "by_system" as const,
    algorithm: "btree" as const,
    columns: ["systemId"] as ["systemId"],
  },
  {
    accessor: "by_cell" as const,
    algorithm: "btree" as const,
    columns: ["systemId", "cellX", "cellY"] as ["systemId", "cellX", "cellY"],
  },
];
export const shipWorldMotion = table(
  { name: "ship_world_motion", indexes: motionIndexes },
  {
    shipId: t.string().primaryKey(),
    ...motion,
    /** Row of `ship_motion` that holds this ship's exact motion. 0: this row does. */
    motionId: t.u32().default(0),
  },
);
/** The motion of a flying ship as of the last step, in a row as small as it can be (#558). Read and
 * written only by ship-motion.ts. */
export const shipMotion = table(
  { name: "ship_motion" },
  {
    id: t.u32().primaryKey(),
    x: t.f64(),
    y: t.f64(),
    vx: t.f64(),
    vy: t.f64(),
    heading: t.f64(),
    omega: t.f64(),
    serverTick: t.u64(),
  },
);
export const systemBody = table(
  {
    name: "system_body",
    indexes: [
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    systemId: t.string(),
    authoredKey: t.string(),
    kind: t.string(),
    appearance: t.string(),
    seed: t.u32(),
    radius: t.f64(),
    height: t.f64(),
    massKg: t.f64(),
    charted: t.bool(),
    name: t.string().default(""),
    /** What a star has of its own, `StarTraits` as text; empty when it is like most of its kind (#1716). */
    starJson: t.string().default(""),
  },
);
export const bodyWorldMotion = table(
  { name: "body_world_motion", indexes: motionIndexes },
  { bodyId: t.string().primaryKey(), ...motion },
);
export const worldAdmission = table(
  {
    name: "world_admission",
    indexes: [
      { accessor: "by_owner", algorithm: "btree", columns: ["owner"] },
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
    ],
  },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    shipId: t.string(),
    systemId: t.string(),
    revision: t.u64(),
  },
);
export const worldJoinReceipt = table(
  {
    name: "world_join_receipt",
    indexes: [{ accessor: "by_owner", algorithm: "btree", columns: ["owner"] }],
  },
  {
    id: t.string().primaryKey(),
    owner: t.identity(),
    characterId: t.string(),
    shipId: t.string(),
    systemId: t.string(),
    requestJson: t.string(),
    revision: t.u64(),
    oldMotionJson: t.string(),
    newMotionJson: t.string(),
    createdMicros: t.u64(),
  },
);
export const legacyBodyAlias = table(
  {
    name: "legacy_body_alias",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    legacyBodyId: t.string().primaryKey(),
    owner: t.identity(),
    shipId: t.string(),
    canonicalBodyId: t.string(),
    systemId: t.string(),
    legacySnapshotJson: t.string(),
  },
);

/** Private migration recovery evidence; never exposed through gameplay views. */
export const celestialMigrationReceipt = table(
  { name: "celestial_migration_receipt" },
  {
    id: t.string().primaryKey(),
    status: t.string(),
    reason: t.string(),
    beforeJson: t.string(),
    afterSha256: t.string(),
    createdMicros: t.u64(),
  },
);

/** Local motion never stores field velocity. Only project the onboard readout. */
export const shipTransit = table(
  { name: "ship_transit" },
  {
    shipId: t.string().primaryKey(),
    systemId: t.string(),
    characterId: t.string(),
    connectionId: t.string(),
    initialHeading: t.f64(),
    goalX: t.option(t.f64()),
    goalY: t.option(t.f64()),
    speed: t.f64(),
    reason: t.string(),
    holdTicks: t.u32().default(0),
    /** Why the field is running down. Empty while it is held. `reason` says it when the field is gone. */
    ending: t.string().default(""),
  },
);

/** Held burner request, and what the engines did. One row per ship that has run its engines. Their
 * temperature now is in `ship_running`: read it with `burnerOf` (#558). `own_afterburner` projects
 * the readout to those aboard. */
export const shipAfterburner = table(
  { name: "ship_afterburner" },
  {
    shipId: t.string().primaryKey(),
    characterId: t.string(),
    connectionId: t.string(),
    requested: t.bool(),
    /** "" | burn | brake: what the engines did on the latest tick. */
    mode: t.string(),
    heat: t.f64(),
    locked: t.bool(),
    /** "" | brake | emergency: active Space brake or Shift+Space emergency stop. */
    brakeMode: t.string().default(""),
  },
);
