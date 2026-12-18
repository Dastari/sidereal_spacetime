import { Color3 } from "@babylonjs/core/Maths/math.color";

const blue = new Color3(0.045, 0.39, 1);
const red = new Color3(1, 0.065, 0.022);

/** A reversible 360 ms transition shared by the nozzle lamps, live jets and preview. */
export function advanceIonHeat(heat: number, redline: boolean, dt: number) {
  const step = Math.max(0, dt) / 0.36;
  return redline ? Math.min(1, heat + step) : Math.max(0, heat - step);
}

export function ionColour(out: Color3, heat: number, base = blue) {
  const blend = heat * heat * (3 - 2 * heat);
  Color3.LerpToRef(base, red, blend, out);
  // A violet midpoint retains luminous intensity as the blue channel fades.
  const gain = 1 + blend * (1 - blend);
  return out.scaleInPlace(gain);
}
