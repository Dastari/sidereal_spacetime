import {
  asteroidMineral,
  hostRock,
  seams,
  type AsteroidMineral,
} from "../environment/asteroid-voxel";

type RGB = readonly [number, number, number];
/** The colours of the ore in a rock, a floating piece or a flying bit: the same everywhere. */
export interface OreLook {
  mineral: AsteroidMineral;
  rock: RGB;
  vein: RGB;
}
const looks = new Map<AsteroidMineral, OreLook>();
/** Unknown ore is plain stone with paler grains. */
export function oreLook(appearance?: string): OreLook {
  const mineral = asteroidMineral(appearance);
  let look = looks.get(mineral);
  if (!look) {
    const rock = hostRock(mineral, 4);
    look = {
      mineral,
      rock,
      vein:
        mineral === "none"
          ? [rock[0] * 1.9, rock[1] * 1.9, rock[2] * 1.8]
          : seams[mineral],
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
