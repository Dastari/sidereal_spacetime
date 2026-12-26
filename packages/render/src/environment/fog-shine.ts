/**
 * What shines into the fog of an area: engines, shots and blasts say where they are in each picture, and the
 * fog of the next picture is lit by the eight strongest. Without fog nobody is asked and nothing is kept.
 */
import type { Scene } from "@babylonjs/core/scene";
import { FOG_LIGHTS, type FogLight } from "./area-fog";

type Lamp = { -readonly [K in keyof FogLight]: FogLight[K] } & {
  strength: number;
};
export interface FogShine {
  /** There is fog: say what shines. */
  readonly on: boolean;
  /** Scene metres, how far it reaches, colour 0 to 1 and how bright it is. */
  add(
    x: number,
    y: number,
    z: number,
    reach: number,
    color: readonly [number, number, number],
    bright: number,
  ): void;
  /** What was said since the last time. */
  take(on: boolean): readonly FogLight[];
}
/** The brightest light of all together stays below what would hide a ship. */
const MOST = 1.5;
/** Lights this near to each other, in shares of their reach, are one: a volley is not eight lamps. */
const ONE = 0.3;

function create(): FogShine {
  let on = false,
    lamps: Lamp[] = [];
  return {
    get on() {
      return on;
    },
    add(x, y, z, reach, [r, g, b], bright) {
      if (!on || !(bright > 0.01) || !(reach > 1)) return;
      const light = Math.min(MOST, bright),
        color = [r * light, g * light, b * light] as const,
        strength = light * reach;
      const near = lamps.find(
        (l) => Math.hypot(l.x - x, l.y - y, l.z - z) < l.reach * ONE,
      );
      if (near) {
        if (near.strength < strength)
          Object.assign(near, { x, y, z, reach, color, strength });
        return;
      }
      if (lamps.length >= FOG_LIGHTS) {
        const least = lamps.reduce((a, b) => (b.strength < a.strength ? b : a));
        if (least.strength < strength)
          Object.assign(least, { x, y, z, reach, color, strength });
        return;
      }
      lamps.push({ x, y, z, reach, color, strength });
    },
    take(next) {
      const said = lamps;
      on = next;
      lamps = [];
      return said;
    },
  };
}
const all = new WeakMap<Scene, FogShine>();
export function fogShine(scene: Scene): FogShine {
  let shine = all.get(scene);
  if (!shine) all.set(scene, (shine = create()));
  return shine;
}
