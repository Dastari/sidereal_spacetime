/**
 * May a roof gun shoot past its own vessel? The one rule for ships and stations
 * (#761): it fires over every roof that lies below its line of fire, and never
 * through a part that stands higher. Roof equipment counts as such a part from
 * the size XXL on, which no ship can carry; smaller parts never do (#815). Pure.
 */
import type { MountTileKind } from "@sidereal/content/construction-grammar";
import { mountTileHeightTexels } from "@sidereal/content/ship-mount-tiles";
import type { PrefabMountArc } from "@sidereal/content/ship-prefab";

/** Barrels over the foot of a gun, by its size, metres: the lowest of its kind. */
export const BARREL_M = { SM: 0.6, MD: 1.1, LG: 1.4, XL: 1.8 } as const;
/** What a gun aims at: the top of a ship, over the plane all of them fly in. */
export const AIM_M = 2.7;

/** Barrels of a gun over the roof that its mount stands on. */
export const barrelHeight = (component: string, kind: MountTileKind) =>
  mountTileHeightTexels(kind) / 16 +
  (BARREL_M[
    component.split(".").at(-1)!.toUpperCase() as keyof typeof BARREL_M
  ] ?? BARREL_M.SM);

type P2 = readonly [number, number];
export type OwnHull = NonNullable<PrefabMountArc["own"]>["hull"];

/** Is the line from the barrels to a ship `distanceM` away clear of the vessel's
 * own hull? `from` and `towards`, a unit vector, are in the vessel's frame. */
export function clearsOwnHull(
  hull: OwnHull,
  from: P2,
  heightM: number,
  towards: P2,
  distanceM: number,
): boolean {
  const fall = (AIM_M - heightM) / distanceM;
  return !hull.some(({ outline: { outer, holes }, roofM }) => {
    if (roofM <= Math.min(heightM, AIM_M)) return false;
    // Where the line goes into this part and out of it, by turns.
    const at: number[] = [];
    let inside = false;
    for (const loop of [outer, ...holes])
      loop.forEach(([ax, ay], i) => {
        const [bx, by] = loop[(i + 1) % loop.length]!,
          // Along the line, and to its left.
          a = [
            (ax - from[0]) * towards[0] + (ay - from[1]) * towards[1],
            (ay - from[1]) * towards[0] - (ax - from[0]) * towards[1],
          ] as const,
          b = [
            (bx - from[0]) * towards[0] + (by - from[1]) * towards[1],
            (by - from[1]) * towards[0] - (bx - from[0]) * towards[1],
          ] as const;
        if (a[1] >= 0 === b[1] >= 0) return;
        const t = a[0] + ((b[0] - a[0]) * a[1]) / (a[1] - b[1]);
        if (t < 0) inside = !inside;
        else if (t < distanceM) at.push(t);
      });
    at.sort((a, b) => a - b);
    if (inside) at.unshift(0);
    if (at.length % 2) at.push(distanceM);
    // The line is straight, so it is lowest at one of the two ends.
    return at.some((t) => heightM + fall * t < roofM - 1e-6);
  });
}
