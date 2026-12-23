/** Name, number and emblem of a ship on structure built from layers (issue #509). */
import type { DecalPlacement } from "@sidereal/sim/ship-dresser";

/** Decals that lie flat go on the plates of the roof; the others get a plate of
 * their own on the side of the hull. */
export const flatDecal = ({ normal }: Pick<DecalPlacement, "normal">) =>
  normal[2] > 0.9;
/** The plates of the new roof are a texel higher than the old ones. */
export const FLAT_DECAL_LIFT_M = 1 / 16;
export function structureMarks(decals: readonly DecalPlacement[]) {
  return decals
    .filter((d) => !flatDecal(d))
    .map(({ corners }) => {
      const xs = corners.map((c) => c[0]),
        ys = corners.map((c) => c[1]),
        [x0, x1] = [Math.min(...xs), Math.max(...xs)],
        [y0, y1] = [Math.min(...ys), Math.max(...ys)];
      return {
        at: [(x0 + x1) / 2, (y0 + y1) / 2] as [number, number],
        metres: Math.max(x1 - x0, y1 - y0),
      };
    });
}
