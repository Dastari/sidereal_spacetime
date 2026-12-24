import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";

const blue = new Color3(0.045, 0.39, 1);
const red = new Color3(1, 0.065, 0.022);

/** A reversible 360 ms transition shared by the nozzle lamps, live jets and preview. */
export function advanceIonHeat(heat: number, redline: boolean, dt: number) {
  const step = Math.max(0, dt) / 0.36;
  return redline ? Math.min(1, heat + step) : Math.max(0, heat - step);
}

/** The light of the engines of a faction, strong enough for a flame. Ships in the
 * look built from layers burn in it; the others burn blue. */
export const driveColour = (theme: ShipThemeId) => {
  const [r, g, b] = SHIP_THEMES[theme].plume;
  return new Color3(r * r, g * g, b * b);
};
export function ionColour(out: Color3, heat: number, base = blue) {
  const blend = heat * heat * (3 - 2 * heat);
  Color3.LerpToRef(base, red, blend, out);
  // A violet midpoint retains luminous intensity as the blue channel fades.
  const gain = 1 + blend * (1 - blend);
  return out.scaleInPlace(gain);
}
