/**
 * Where a shot meets the hull (#422), and what it leaves there.
 *
 * - Hits close together wear the same place down, so a hull that is hit again and again breaks
 *   there instead of collecting scratches.
 * - A broken cell stands for a hole a quarter of a metre wide. Shots that meet a hole go straight
 *   through to what is behind it.
 * - A heavy hit tears more than one hole.
 */
import type { EvaShipModel } from "./eva";
import {
  applyVoxelDamageDelta,
  isVoxelBreached,
  voxelToMetresCenter,
  type VoxelCoord,
} from "./ship-voxel-damage";
import {
  ARMOUR_HP,
  structuralAbsorption,
  surfaceStrikeCell,
} from "./structure-strike";

/** Width of hull that one broken cell stands for (m). */
export const HOLE_WIDTH_M = 0.25;
export const HOLES_PER_METRE = 4;
/** A hit this close to a damaged, still closed place lands on it (m). */
export const GATHER_M = HOLE_WIDTH_M;
/** One hit never opens more holes than this. */
export const MAX_HOLES_PER_HIT = HOLES_PER_METRE;

type DamagedCell = Readonly<VoxelCoord> & { readonly integrity: number };

/** Cells with the same mark are one hole. */
export const holeMark = ({ deckIndex, vx, vy }: VoxelCoord) => {
  const [x, y] = voxelToMetresCenter({ vx, vy, vz: 0 });
  return `${deckIndex}:${Math.floor(x / HOLE_WIDTH_M)}:${Math.floor(y / HOLE_WIDTH_M)}`;
};

/** One broken cell for each hole: cells side by side in the same quarter metre are one hole. */
export function hullHoles<T extends DamagedCell>(cells: Iterable<T>): T[] {
  const holes = new Map<string, T>();
  for (const cell of cells) {
    if (!isVoxelBreached(cell.integrity)) continue;
    const key = holeMark(cell);
    if (!holes.has(key)) holes.set(key, cell);
  }
  return [...holes.values()];
}

export interface HullHit {
  /** The place that took the hit. */
  cell: VoxelCoord;
  centre: [number, number, number];
  absorbed: number;
  /** What goes on to the machines behind the hull. */
  penetration: number;
  /** This hit opened the place it struck. */
  broke: boolean;
  /** Loss of integrity for each cell; empty when the shot went through a hole. */
  losses: { cell: VoxelCoord; loss: number }[];
}

const plainCell = ({ deckIndex, vx, vy, vz }: VoxelCoord): VoxelCoord => ({
  deckIndex,
  vx,
  vy,
  vz,
});

/**
 * Settle one hit of `physical` damage at the ship-local contact `local`, on a hull that already has
 * `damaged`. `outward` is the way the shot came from. Nothing when the contact is off the hull.
 */
export function settleHullHit(
  model: EvaShipModel,
  local: readonly [number, number],
  physical: number,
  damaged: Iterable<DamagedCell>,
  outward: readonly [number, number] = local,
  widen = false,
): HullHit | undefined {
  let hole: DamagedCell | undefined,
    worn: DamagedCell | undefined,
    holeM = HOLE_WIDTH_M,
    wornM = GATHER_M;
  const open: (readonly [number, number])[] = [];
  const cells =
    widen && !Array.isArray(damaged) ? Array.from(damaged) : damaged;
  for (const cell of cells) {
    const [x, y] = voxelToMetresCenter(cell),
      d = Math.hypot(x - local[0], y - local[1]);
    if (d > 2) continue;
    if (isVoxelBreached(cell.integrity)) {
      open.push([x, y]);
      if (d <= holeM) [hole, holeM] = [cell, d];
    } else if (d <= wornM) [worn, wornM] = [cell, d];
  }
  // Continued aimed fire tears a metre-wide gap quarter by quarter.
  // Once open, subsequent hits go through to the equipment behind it.
  if (
    hole &&
    widen &&
    open.filter(([x, y]) => Math.hypot(x - local[0], y - local[1]) <= 1)
      .length < HOLES_PER_METRE
  ) {
    const d = Math.hypot(...outward) || 1;

    for (const step of [1, -1, 2, -2]) {
      const shift = step * (HOLE_WIDTH_M + 1 / 16);
      const p = [
        local[0] - (outward[1] * shift) / d,
        local[1] + (outward[0] * shift) / d,
      ] as const;
      const next = settleHullHit(model, p, physical, cells, outward);
      if (next?.losses.length) return next;
    }
  }
  if (hole)
    return {
      cell: plainCell(hole),
      centre: voxelToMetresCenter(hole),
      absorbed: 0,
      penetration: physical,
      broke: false,
      losses: [],
    };
  const cell = worn ? plainCell(worn) : surfaceStrikeCell(model, local)?.cell;
  if (!cell) return undefined;
  const centre = voxelToMetresCenter(cell),
    { absorbed, penetration, delta } = structuralAbsorption(
      worn?.integrity,
      physical,
    ),
    losses = delta > 0 ? [{ cell, loss: Math.min(1, delta) }] : [],
    broke =
      delta > 0 &&
      isVoxelBreached(applyVoxelDamageDelta(worn?.integrity ?? 1, delta));
  let more = broke
    ? Math.min(MAX_HOLES_PER_HIT - 1, Math.floor(penetration / ARMOUR_HP.hull))
    : 0;
  if (more > 0) {
    open.push([centre[0], centre[1]]);
    const length = Math.hypot(...outward) || 1,
      along = [-outward[1] / length, outward[0] / length];
    for (const step of [1, -1, 2, -2, 3, -3]) {
      if (more <= 0) break;
      const torn = surfaceStrikeCell(model, [
        centre[0] + along[0]! * step * HOLE_WIDTH_M,
        centre[1] + along[1]! * step * HOLE_WIDTH_M,
      ]);
      if (
        !torn ||
        open.some(
          ([x, y]) =>
            Math.hypot(x - torn.centre[0], y - torn.centre[1]) <
            HOLE_WIDTH_M * 0.75,
        )
      )
        continue;
      open.push([torn.centre[0], torn.centre[1]]);
      losses.push({ cell: torn.cell, loss: 1 });
      more--;
    }
  }
  return { cell, centre, absorbed, penetration, broke, losses };
}
