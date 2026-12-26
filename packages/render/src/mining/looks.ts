import type { AsteroidMineral } from "@sidereal/sim/rock-shape";
import { mineralOf } from "./look/models";
import { ORES, STONES } from "./look/rock";

type RGB = readonly [number, number, number];
/** The colours of the ore in a rock, a floating piece or a flying bit: the same everywhere. */
export interface OreLook {
  mineral: AsteroidMineral;
  rock: RGB;
  vein: RGB;
}
/** Bits and floating pieces are small and have no light of their own shader: brighter than the rock itself,
 * with the brightest part of the colour at `most`. */
function bright(colour: RGB, most: number, soft: number): RGB {
  const [r, g, b] = colour.map((c) => c ** soft) as [number, number, number],
    k = most / Math.max(r, g, b);
  return [r * k, g * k, b * k];
}
const looks = new Map<AsteroidMineral, OreLook>();
/** Unknown ore is plain stone with paler grains. */
export function oreLook(appearance?: string): OreLook {
  const mineral = mineralOf(appearance);
  let look = looks.get(mineral);
  if (!look) {
    const { fresh } = STONES[mineral];
    look = {
      mineral,
      rock: bright(fresh, 0.95 * Math.sqrt(Math.max(...fresh)), 0.8),
      vein: bright(ORES[mineral].colour, mineral === "none" ? 0.8 : 1.4, 0.8),
    };
    looks.set(mineral, look);
  }
  return look;
}
/** Always the same number from 0 to 1 for a name. */
export function chance(name: string, salt = 0) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < name.length; i++)
    h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
