import { tunedRow } from "@sidereal/content/economy-factors";
import {
  VOXEL_LATTICE_PER_METRE,
  VOXEL_Z_MAX,
  clampVoxelIntegrity,
  metresToVoxel,
  voxelCellKey,
  type VoxelCoord,
  voxelToMetresCenter,
} from "./ship-voxel-damage";
import { hullSurfaceAt, type EvaShipModel } from "./eva";
import type { Bill } from "@sidereal/content/manufacturing";

// Test-range tuning per struck structural cell. An impact must first be
// resolved to an occupied cell by the collision authority.
export const ARMOUR_HP = tunedRow(
  "armour",
  "Space defences",
  { hull: 300, roof: 120, deck: 90, bulkhead: 100 },
  { hull: ["Hull plate", "HP", 50, 5000] },
);
export type Layer = keyof typeof ARMOUR_HP;
export interface Fracture {
  cell: VoxelCoord;
  layer: Layer;
  hp: number;
  revision: number;
  /** Optional explicit patch-kit cost for non-voxel repair targets (mounts, ship machines). */
  kits?: number;
}
export interface Fragment {
  id: string;
  position: [number, number, number];
  velocity: [number, number, number];
  scrapKg: number;
}
export type Structure = {
  damage: Record<string, Fracture>;
  fragments: Record<string, Fragment>;
  sequence: number;
};
export const emptyStructure = (): Structure => ({
  damage: {},
  fragments: {},
  sequence: 0,
});
export const condition = (f: Fracture) =>
  f.hp === 0
    ? "detached"
    : f.hp <= ARMOUR_HP[f.layer] * 0.35
      ? "fractured"
      : "scorched";
export function strikeStructure(
  state: Structure,
  cell: VoxelCoord,
  layer: Layer,
  physical: number,
  normal: readonly [number, number, number],
) {
  const id = voxelCellKey(cell);
  const prev = state.damage[id];
  if (prev && prev.layer !== layer) throw Error("Structure layer changed");
  const len = Math.hypot(...normal);
  if (
    !(len > 0) ||
    !Number.isFinite(len) ||
    physical < 0 ||
    !Number.isFinite(physical)
  )
    throw Error("Invalid impact");
  const hp = prev?.hp ?? ARMOUR_HP[layer];
  const absorbed = Math.min(hp, physical);
  if (absorbed === 0) return { absorbed, penetration: physical };
  const revision = ++state.sequence;
  const next = (state.damage[id] = {
    cell: { ...cell },
    layer,
    hp: hp - absorbed,
    revision,
  });
  if (!next.hp) {
    const key = id + "@" + revision;
    // A detached piece is no longer welded to the ship. The caller maps this
    // local ejection impulse and position through the strike-time ship pose.
    state.fragments[key] = {
      id: key,
      position: voxelToMetresCenter(cell),
      velocity: [
        (normal[0] * 2) / len,
        (normal[1] * 2) / len,
        (normal[2] * 2) / len,
      ],
      scrapKg: 1,
    };
  }
  return { absorbed, penetration: physical - absorbed };
}
export function salvageFragment(
  state: Structure,
  id: string,
  stock: Bill,
  distanceM: number,
  reachM: number,
) {
  if (!Object.hasOwn(state.fragments, id)) return false;
  const piece = state.fragments[id];
  if (
    !piece ||
    !(distanceM >= 0 && distanceM <= reachM) ||
    !Number.isFinite(reachM)
  )
    return false;
  stock["raw-scrap"] = (stock["raw-scrap"] ?? 0) + piece.scrapKg;
  delete state.fragments[id];
  return true;
}

/** Lattice search radius (cells) when snapping a beam contact onto the hull. */
export const STRIKE_SURFACE_SEARCH_CELLS = 6;

export interface SurfaceStrikeCell {
  cell: VoxelCoord;
  /** Struck cell centre in ship-local metres (x starboard, y fore, z up). */
  centre: [number, number, number];
  /** Planar distance from the contact to the chosen cell centre (m). */
  snapM: number;
}

/**
 * Resolve a ship-local hull contact (beam/edge point) to the occupied 1/16 m
 * structural cell it struck. A contact sits on the outline, so plain floor
 * rounding lands outside the silhouette for roughly half of all bearings; this
 * picks the nearest lattice centre that lies inside the hull instead, with a
 * deterministic scan-order tie break. Height is the wall mid-plane of the
 * tallest part covering that cell. Returns undefined off the hull.
 */
export function surfaceStrikeCell(
  model: EvaShipModel,
  local: readonly [number, number],
  searchCells: number = STRIKE_SURFACE_SEARCH_CELLS,
): SurfaceStrikeCell | undefined {
  const [x, y] = local;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  const ix = metresToVoxel(x),
    iy = metresToVoxel(y);
  let best: SurfaceStrikeCell | undefined;
  for (let dx = -searchCells; dx <= searchCells; dx++)
    for (let dy = -searchCells; dy <= searchCells; dy++) {
      const vx = ix + dx,
        vy = iy + dy;
      const cx = (vx + 0.5) / VOXEL_LATTICE_PER_METRE,
        cy = (vy + 0.5) / VOXEL_LATTICE_PER_METRE;
      const d = Math.hypot(cx - x, cy - y);
      if (best && d >= best.snapM) continue;
      const roofM = hullSurfaceAt(model, [cx, cy]);
      if (roofM === undefined) continue;
      const vz = Math.max(0, Math.min(VOXEL_Z_MAX, metresToVoxel(roofM / 2)));
      const cell = { deckIndex: 0, vx, vy, vz };
      best = { cell, centre: voxelToMetresCenter(cell), snapM: d };
    }
  return best;
}

/**
 * Post-shield structural absorption at one struck cell, using the hull layer
 * tuning. `integrity` is the persisted normalized value (absent = intact).
 * The cell absorbs what it can; the rest penetrates to whatever is behind it.
 */
export function structuralAbsorption(
  integrity: number | undefined,
  physical: number,
) {
  if (!(physical >= 0) || !Number.isFinite(physical))
    throw Error("Invalid impact");
  const hp = clampVoxelIntegrity(integrity ?? 1) * ARMOUR_HP.hull;
  const absorbed = Math.min(hp, physical);
  return {
    absorbed,
    penetration: physical - absorbed,
    /** Integrity removed from the struck cell, in (0, 1] when absorbed > 0. */
    delta: absorbed / ARMOUR_HP.hull,
  };
}
