/**
 * What the shots of a ship do to a rock (#1180). They chip cells out where they hit. Most of the ore
 * goes to dust, so a mining laser stays the tool for it. Figures are a proposal, not owner-approved.
 */
import { CARVING, type RockInside } from "./rock-carving";
import { cellAt } from "./rock-pieces";
import { rockHash } from "./rock-shape";

export const ROCK_SHOTS = {
  /** Damage that a square metre of rock takes, seen from above. */
  hpPerM2: 25,
  /** One unit of ore in so many is left as a loose lump. */
  oneIn: 4,
  /** A warhead works on far more rock than a round. */
  explosive: 3,
  /** Hits are gathered, and a rock changes at most this often. */
  gatherMicros: 200_000n,
  /** Damage that is not enough for a cell counts so long for the next shot. */
  forgetMicros: 20_000_000n,
} as const;

/** What a hit is worth against stone. */
export const rockDamage = (damage: number, kind: string) =>
  kind === "emp"
    ? 0
    : damage * (kind === "explosive" ? ROCK_SHOTS.explosive : 1);

/** Damage until all of a rock that breaks is gone. */
export const rockHp = (radiusM: number) =>
  ROCK_SHOTS.hpPerM2 * Math.PI * radiusM ** 2;

/** Of ore that shots break out, the part that floats free. Counted from all that is cut, so that single
 * units are not lost to rounding. */
export const looseUnits = (cutBefore: number, units: number) =>
  Math.floor((cutBefore + units) / ROCK_SHOTS.oneIn) -
  Math.floor(cutBefore / ROCK_SHOTS.oneIn);

/** The cells of a massive rock that so much damage breaks out around the one that was hit, and the
 * damage that is left. The core is harder, as it is for a laser. */
export function crater(
  { grid: { n }, depth }: RockInside,
  left: Uint8Array,
  hit: number,
  damage: number,
) {
  const at = cellAt(hit, n),
    cellHp = (k: number) =>
      ROCK_SHOTS.hpPerM2 *
      CARVING.cellM ** 2 *
      (1 + (CARVING.coreHardness - 1) * depth[k]!),
    cells: number[] = [];
  if (damage < cellHp(hit)) return { cells, damage };
  const near: { k: number; apart: number }[] = [];
  for (let k = 0; k < left.length; k++)
    if (left[k]) {
      const { x, y } = cellAt(k, n);
      near.push({
        k,
        apart:
          k === hit
            ? -1
            : Math.hypot(x - at.x, y - at.y) +
              (1.2 / n) * rockHash(n, k % n, k),
      });
    }
  near.sort((a, b) => a.apart - b.apart);
  for (const { k } of near) {
    if (damage < cellHp(k)) break;
    damage -= cellHp(k);
    cells.push(k);
  }
  return { cells, damage };
}
