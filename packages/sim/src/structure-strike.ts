import {
  voxelCellKey,
  type VoxelCoord,
  voxelToMetresCenter,
} from "./ship-voxel-damage";
import type { Bill } from "@sidereal/content/manufacturing";

// Test-range tuning per struck structural cell. An impact must first be
// resolved to an occupied cell by the collision authority.
export const ARMOUR_HP = { hull: 180, roof: 120, deck: 90, bulkhead: 100 };
export type Layer = keyof typeof ARMOUR_HP;
export interface Fracture {
  cell: VoxelCoord;
  layer: Layer;
  hp: number;
  revision: number;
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
