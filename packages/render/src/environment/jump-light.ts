import type { Light } from "@babylonjs/core/Lights/light";
import type { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Color3 } from "@babylonjs/core/Maths/math.color";

/** The walls of hyperspace light the ship: their colour, and how much of it there is, 0 to 1. */
export interface WallLight {
  readonly colour: Color3;
  readonly amount: number;
}
/** Brightness of all round light between the walls. A hull follows it much more than the star, which lies
 * in its own shadow for most of what is seen from above. */
const ROUND = 0.8;

/**
 * The lamps outside a ship take the colour of the walls for the time of a jump (#1073). No lamp is added,
 * and hull materials stay frozen: they read the colour of a lamp from a buffer that all of them share.
 */
export function createWallLight() {
  let lamps: readonly Light[] = [],
    own: { diffuse: Color3; ground?: Color3; intensity: number }[] | undefined;
  const round = (lamp: Light) =>
    "groundColor" in lamp ? (lamp as HemisphericLight) : undefined;
  return {
    set(next: readonly Light[]) {
      lamps = next;
    },
    update(walls?: WallLight) {
      const amount = walls?.amount ?? 0;
      if (!own && !amount) return;
      own ??= lamps.map((lamp) => ({
        diffuse: lamp.diffuse.clone(),
        ground: round(lamp)?.groundColor.clone(),
        intensity: lamp.intensity,
      }));
      lamps.forEach((lamp, i) => {
        const { diffuse, ground, intensity } = own![i]!,
          colour = walls?.colour ?? diffuse,
          dome = round(lamp);
        Color3.LerpToRef(diffuse, colour, amount, lamp.diffuse);
        if (!dome || !ground) return;
        Color3.LerpToRef(ground, colour, amount * 0.5, dome.groundColor);
        dome.intensity = intensity + (ROUND - intensity) * amount;
      });
      if (!amount) own = undefined;
    },
  };
}
