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
    /** Which cells the lasers have left (`packCells`); "" while the rock is whole. */
    cellsLeft: t.string().default(""),
  },
);

/**
 * What remains of a rock that broke. A real rock with its own ore, which can break again. Written when
 * it breaks off, when a laser has cut a chunk from it, and when it goes; it never moves in between.
 */
export const asteroidRockPiece = table(
  {
    name: "asteroid_rock_piece",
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
    /** That of the rock it broke off from, then `~` or `.` and a number. */
    id: t.string().primaryKey(),
    systemId: t.string(),
    fieldId: t.string(),
    cellX: t.i64(),
    cellY: t.i64(),
    /** Middle and radius of the circle that stops ships and shots. */
    x: t.f64(),
    y: t.f64(),
    height: t.f64(),
    radius: t.f64(),
    /** The whole rock that it is a part of, and where the middle of that rock's grid is for this
     * piece: now, and before it broke off. */
    seed: t.u32(),
    rockRadius: t.f64(),
    frameX: t.f64(),
    frameY: t.f64(),
    fromX: t.f64(),
    fromY: t.f64(),
    cellsLeft: t.string(),
    /** What it held when it broke off, and what of that is left. */
    veinsJson: t.string(),
    /** It goes then, unless somebody goes on cutting it. Never later than `lastMicros`. */
    expiresMicros: t.u64(),
    lastMicros: t.u64(),
  },
);

/** The form of the rocks near a ship that are no longer whole. */
export const nearbyRockShapeProjection = t.row("NearbyRockShape", {
  rockId: t.string().primaryKey(),
  systemId: t.string(),
  seed: t.u32(),
  rockRadius: t.f64(),
  frameX: t.f64(),
  frameY: t.f64(),
  fromX: t.f64(),
  fromY: t.f64(),
  cellsLeft: t.string(),
  /** For a rock that is carved: what its veins look like, in their order, with commas between. Nothing
   * stands there for one that nobody has seen yet. */
  minerals: t.string(),
  /** Where its first ore comes up to the skin (`packSkin`), and which ore lies in and round the cells
   * that were cut (`packOre`). */
  skin: t.string(),
  ore: t.string(),
});
