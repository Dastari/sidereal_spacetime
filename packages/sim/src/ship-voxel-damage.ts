/**
 * Pure 1/16 m ship-lattice voxel structure damage and repair rules (issue #188).
 *
 * Contract (AGENTS.md):
 * - Hull, armor, exterior walls, partitions, floors and roofs are voxel-destructible ship
 *   structure sampled on the 1/16 m global ship lattice (`VOXEL_LATTICE_PER_METRE = 16`).
 * - Integrity is normalized in `[0, 1]`, where `0` = breached/destroyed and `1` = intact
 *   (intact cells are omitted from authoritative storage).
 * - Damage and repair pass strict server authority before clients rebuild chunks.
 */

export const VOXEL_LATTICE_PER_METRE = 16 as const;
export const VOXEL_SIZE_M = 1 / VOXEL_LATTICE_PER_METRE;
export const VOXEL_DECK_MIN = 0 as const;
export const VOXEL_DECK_MAX = 7 as const;
/** Horizontal ship-lattice bound: ±128 m * 16 voxels/m = ±2048. */
export const VOXEL_COORD_LIMIT = 2048 as const;
/** Vertical ship-lattice bound in 1/16 m texels (covers keel through 8 decks + roof). */
export const VOXEL_Z_MIN = -64 as const;
export const VOXEL_Z_MAX = 512 as const;
export const VOXEL_MAX_BLAST_RADIUS_M = 4.0 as const;
export const VOXEL_MAX_CELLS_PER_HIT = 256 as const;
export const VOXEL_MAX_DAMAGED_CELLS_PER_SHIP = 8192 as const;
export const VOXEL_REPAIR_REACH_M = 4.0 as const;
export const VOXEL_INTEGRITY_EPSILON = 1e-6 as const;

export interface VoxelCoord {
  deckIndex: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface VoxelImpact {
  deckIndex: number;
  /** Impact centre in ship-local metres (x starboard, y fore, z up). */
  x: number;
  y: number;
  z: number;
  /** Blast radius in metres: (0, VOXEL_MAX_BLAST_RADIUS_M]. */
  radiusM: number;
  /** Peak integrity damage at the impact centre: (0, 1]. */
  damage: number;
  /** Optional per-hit cell cap, bounded to [1, VOXEL_MAX_CELLS_PER_HIT]. */
  maxCells?: number;
}

export interface VoxelDamageCell extends VoxelCoord {
  cellKey: string;
  /** Integrity reduction in (0, 1] with deterministic radial falloff. */
  delta: number;
  /** Distance from impact centre to voxel centre (m). */
  distanceM: number;
}

export interface VoxelRepairResult {
  previousIntegrity: number;
  nextIntegrity: number;
  appliedDelta: number;
  /** True when integrity reaches 1.0 (row should be deleted from storage). */
  restoredIntact: boolean;
}

const CELL_KEY_RE = /^([0-7]):(-?\d+):(-?\d+):(-?\d+)$/;

function round6(v: number): number {
  return Math.round(v * 1e6) / 1e6 + 0;
}

/** Validate bounded integer 1/16 m ship-lattice coordinates. */
export function assertValidVoxelCoord(coord: VoxelCoord): VoxelCoord {
  if (
    !Number.isInteger(coord.deckIndex) ||
    coord.deckIndex < VOXEL_DECK_MIN ||
    coord.deckIndex > VOXEL_DECK_MAX
  )
    throw Error(
      `Invalid voxel deckIndex ${coord.deckIndex}: expected integer in [${VOXEL_DECK_MIN}, ${VOXEL_DECK_MAX}]`,
    );
  if (!Number.isInteger(coord.vx) || Math.abs(coord.vx) > VOXEL_COORD_LIMIT)
    throw Error(
      `Invalid voxel vx ${coord.vx}: expected integer in [-${VOXEL_COORD_LIMIT}, ${VOXEL_COORD_LIMIT}]`,
    );
  if (!Number.isInteger(coord.vy) || Math.abs(coord.vy) > VOXEL_COORD_LIMIT)
    throw Error(
      `Invalid voxel vy ${coord.vy}: expected integer in [-${VOXEL_COORD_LIMIT}, ${VOXEL_COORD_LIMIT}]`,
    );
  if (
    !Number.isInteger(coord.vz) ||
    coord.vz < VOXEL_Z_MIN ||
    coord.vz > VOXEL_Z_MAX
  )
    throw Error(
      `Invalid voxel vz ${coord.vz}: expected integer in [${VOXEL_Z_MIN}, ${VOXEL_Z_MAX}]`,
    );
  return {
    deckIndex: coord.deckIndex,
    vx: coord.vx,
    vy: coord.vy,
    vz: coord.vz,
  };
}

/** Deterministic cell key `deckIndex:vx:vy:vz`. */
export function voxelCellKey(coord: VoxelCoord): string {
  const c = assertValidVoxelCoord(coord);
  return `${c.deckIndex}:${c.vx}:${c.vy}:${c.vz}`;
}

/** Parse a deterministic `deckIndex:vx:vy:vz` cell key. */
export function parseVoxelCellKey(key: string): VoxelCoord {
  if (typeof key !== "string") throw Error("Invalid voxel cell key");
  const m = CELL_KEY_RE.exec(key);
  if (!m) throw Error(`Malformed voxel cell key: ${key}`);
  return assertValidVoxelCoord({
    deckIndex: Number(m[1]),
    vx: Number(m[2]),
    vy: Number(m[3]),
    vz: Number(m[4]),
  });
}

/** Deterministic primary key `${shipId}:${cellKey}` for `ship_voxel_damage`. */
export function shipVoxelDamageId(shipId: string, coord: VoxelCoord): string {
  if (typeof shipId !== "string" || !shipId.trim())
    throw Error("Ship ID is required");
  return `${shipId}:${voxelCellKey(coord)}`;
}

/** Convert ship-local metres to integer 1/16 m lattice index. */
export function metresToVoxel(metres: number): number {
  if (typeof metres !== "number" || !Number.isFinite(metres))
    throw Error("Expected finite metres coordinate");
  return Math.floor(metres * VOXEL_LATTICE_PER_METRE);
}

/** Voxel cell centre in ship-local metres `[x, y, z]`. */
export function voxelToMetresCenter(
  coord: Pick<VoxelCoord, "vx" | "vy" | "vz">,
): [number, number, number] {
  if (
    !Number.isInteger(coord.vx) ||
    !Number.isInteger(coord.vy) ||
    !Number.isInteger(coord.vz)
  )
    throw Error("Voxel coordinates must be integers");
  return [
    (coord.vx + 0.5) * VOXEL_SIZE_M,
    (coord.vy + 0.5) * VOXEL_SIZE_M,
    (coord.vz + 0.5) * VOXEL_SIZE_M,
  ];
}

/** Clamp integrity strictly to `[0, 1]` with deterministic snapping at boundaries. */
export function clampVoxelIntegrity(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw Error("Integrity must be finite");
  if (value <= VOXEL_INTEGRITY_EPSILON) return 0;
  if (value >= 1 - VOXEL_INTEGRITY_EPSILON) return 1;
  return round6(value);
}

export function isVoxelBreached(integrity: number): boolean {
  return clampVoxelIntegrity(integrity) === 0;
}

/**
 * Deterministic radial breach blast calculation on the 1/16 m ship lattice.
 *
 * Returns at most `maxCells` (default/capped at `VOXEL_MAX_CELLS_PER_HIT`) affected
 * voxels ordered by `(distanceM asc, vz asc, vy asc, vx asc)` so truncation under the
 * per-hit budget always preserves the core breach cells deterministically.
 */
export function computeVoxelDamageCells(
  impact: VoxelImpact,
): VoxelDamageCell[] {
  if (
    !Number.isInteger(impact.deckIndex) ||
    impact.deckIndex < VOXEL_DECK_MIN ||
    impact.deckIndex > VOXEL_DECK_MAX
  )
    throw Error("Invalid impact deckIndex");
  if (
    ![impact.x, impact.y, impact.z, impact.radiusM, impact.damage].every(
      (v) => typeof v === "number" && Number.isFinite(v),
    )
  )
    throw Error("Impact coordinates, radius and damage must be finite");
  if (
    Math.abs(impact.x) > VOXEL_COORD_LIMIT * VOXEL_SIZE_M ||
    Math.abs(impact.y) > VOXEL_COORD_LIMIT * VOXEL_SIZE_M ||
    impact.z < VOXEL_Z_MIN * VOXEL_SIZE_M ||
    impact.z > VOXEL_Z_MAX * VOXEL_SIZE_M
  )
    throw Error("Impact coordinates exceed ship lattice bounds");
  if (impact.radiusM <= 0 || impact.radiusM > VOXEL_MAX_BLAST_RADIUS_M)
    throw Error(`Impact radius must be in (0, ${VOXEL_MAX_BLAST_RADIUS_M}] m`);
  if (impact.damage <= 0 || impact.damage > 1)
    throw Error("Impact damage must be in (0, 1]");
  const cap =
    impact.maxCells === undefined
      ? VOXEL_MAX_CELLS_PER_HIT
      : Math.max(
          1,
          Math.min(Math.floor(impact.maxCells), VOXEL_MAX_CELLS_PER_HIT),
        );
  if (
    impact.maxCells !== undefined &&
    (!Number.isFinite(impact.maxCells) || impact.maxCells < 1)
  )
    throw Error("Impact maxCells must be a positive number");

  const minVx = Math.max(
    -VOXEL_COORD_LIMIT,
    Math.floor((impact.x - impact.radiusM) * VOXEL_LATTICE_PER_METRE),
  );
  const maxVx = Math.min(
    VOXEL_COORD_LIMIT,
    Math.floor((impact.x + impact.radiusM) * VOXEL_LATTICE_PER_METRE),
  );
  const minVy = Math.max(
    -VOXEL_COORD_LIMIT,
    Math.floor((impact.y - impact.radiusM) * VOXEL_LATTICE_PER_METRE),
  );
  const maxVy = Math.min(
    VOXEL_COORD_LIMIT,
    Math.floor((impact.y + impact.radiusM) * VOXEL_LATTICE_PER_METRE),
  );
  const minVz = Math.max(
    VOXEL_Z_MIN,
    Math.floor((impact.z - impact.radiusM) * VOXEL_LATTICE_PER_METRE),
  );
  const maxVz = Math.min(
    VOXEL_Z_MAX,
    Math.floor((impact.z + impact.radiusM) * VOXEL_LATTICE_PER_METRE),
  );

  const centerVx = Math.max(
    -VOXEL_COORD_LIMIT,
    Math.min(VOXEL_COORD_LIMIT, metresToVoxel(impact.x)),
  );
  const centerVy = Math.max(
    -VOXEL_COORD_LIMIT,
    Math.min(VOXEL_COORD_LIMIT, metresToVoxel(impact.y)),
  );
  const centerVz = Math.max(
    VOXEL_Z_MIN,
    Math.min(VOXEL_Z_MAX, metresToVoxel(impact.z)),
  );

  const cells: VoxelDamageCell[] = [];
  for (let vz = minVz; vz <= maxVz; vz++) {
    const cz = (vz + 0.5) * VOXEL_SIZE_M;
    const dz = cz - impact.z;
    for (let vy = minVy; vy <= maxVy; vy++) {
      const cy = (vy + 0.5) * VOXEL_SIZE_M;
      const dy = cy - impact.y;
      for (let vx = minVx; vx <= maxVx; vx++) {
        const cx = (vx + 0.5) * VOXEL_SIZE_M;
        const dx = cx - impact.x;
        const distM = Math.hypot(dx, dy, dz);
        const isCenter = vx === centerVx && vy === centerVy && vz === centerVz;
        if (distM > impact.radiusM && !isCenter) continue;
        const falloff = isCenter ? 1 : 1 - distM / impact.radiusM;
        const delta = clampVoxelIntegrity(impact.damage * falloff);
        if (delta <= 0) continue;
        const coord: VoxelCoord = {
          deckIndex: impact.deckIndex,
          vx,
          vy,
          vz,
        };
        cells.push({
          ...coord,
          cellKey: voxelCellKey(coord),
          delta,
          distanceM: round6(distM),
        });
      }
    }
  }

  cells.sort(
    (a, b) =>
      b.delta - a.delta ||
      a.distanceM - b.distanceM ||
      a.vz - b.vz ||
      a.vy - b.vy ||
      a.vx - b.vx,
  );
  return cells.slice(0, cap);
}

/** Apply a non-negative damage delta to a cell's integrity. */
export function applyVoxelDamageDelta(
  currentIntegrity: number,
  delta: number,
): number {
  const cur = clampVoxelIntegrity(currentIntegrity);
  if (typeof delta !== "number" || !Number.isFinite(delta) || delta < 0)
    throw Error("Damage delta must be a non-negative finite number");
  return clampVoxelIntegrity(cur - delta);
}

/** Compute deterministic repair delta and whether the cell is restored to intact (`1.0`). */
export function computeVoxelRepair(
  currentIntegrity: number,
  amount: number,
): VoxelRepairResult {
  const previousIntegrity = clampVoxelIntegrity(currentIntegrity);
  if (
    typeof amount !== "number" ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > 1
  )
    throw Error("Repair amount must be finite and in (0, 1]");
  if (previousIntegrity >= 1 - VOXEL_INTEGRITY_EPSILON)
    throw Error("Voxel cell is already intact");
  const nextIntegrity = clampVoxelIntegrity(previousIntegrity + amount);
  const restoredIntact = nextIntegrity >= 1 - VOXEL_INTEGRITY_EPSILON;
  const finalIntegrity = restoredIntact ? 1 : nextIntegrity;
  return {
    previousIntegrity,
    nextIntegrity: finalIntegrity,
    appliedDelta: round6(finalIntegrity - previousIntegrity),
    restoredIntact,
  };
}

/** Distance in metres from a ship-local actor position to a voxel cell centre. */
export function voxelRepairDistanceM(
  actorLocalX: number,
  actorLocalY: number,
  coord: Pick<VoxelCoord, "vx" | "vy" | "vz">,
  actorLocalZ?: number,
): number {
  if (!Number.isFinite(actorLocalX) || !Number.isFinite(actorLocalY))
    throw Error("Actor position must be finite");
  const [cx, cy, cz] = voxelToMetresCenter(coord);
  if (actorLocalZ !== undefined) {
    if (!Number.isFinite(actorLocalZ)) throw Error("Actor z must be finite");
    return Math.hypot(actorLocalX - cx, actorLocalY - cy, actorLocalZ - cz);
  }
  return Math.hypot(actorLocalX - cx, actorLocalY - cy);
}
