/** Name, number and emblem of a ship on structure built from layers (issue #509). */
import type { DecalPlacement } from "@sidereal/sim/ship-dresser";
import { NAME, type BuiltStructure } from "@sidereal/sim/structure/build";
import { TEXELS } from "@sidereal/sim/structure/layers";

/** Marks on the side of the hull get a plate of their own; those on the old roof
 * give way to the sign on the deck. */
export const flatDecal = ({ normal }: Pick<DecalPlacement, "normal">) =>
  normal[2] > 0.9;
/** The marks of a ship built from layers: those on its sides lie on the plate made
 * for them, and the sign on the roof lies on its quiet field, the bow upwards. */
export function structureDecals(
  decals: readonly DecalPlacement[],
  { signs, names }: Pick<BuiltStructure, "signs" | "names">,
): DecalPlacement[] {
  // The dresser puts them on plates of two texels.
  const by = (NAME - 2) / TEXELS,
    out = decals
      .filter((d) => !flatDecal(d))
      .map((d) => ({
        ...d,
        corners: d.corners.map((c) =>
          c.map((v, k) => v + d.normal[k]! * by),
        ) as DecalPlacement["corners"],
      }));
  for (const {
    at: [x, y],
    z,
    turn,
    w,
    h,
  } of names) {
    // Seen from outside a side runs from left to right, counter-clockwise.
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    out.push({
      kind: "name",
      view: "both",
      normal: [s, -c, 0],
      corners: (
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ] as const
      ).map(([u, v]) => [
        x + (c * u * w) / 2 + s * 0.004,
        y + (s * u * w) / 2 - c * 0.004,
        z + (v * h) / 2,
      ]) as DecalPlacement["corners"],
    });
  }
  for (const {
    at: [x, y],
    z,
    w,
    d,
  } of signs) {
    const size = Math.min(2.6, d * 0.5, w * 0.58),
      flat = (
        kind: DecalPlacement["kind"],
        up: number,
        wide: number,
        high: number,
      ): DecalPlacement => ({
        kind,
        view: "flight",
        normal: [0, 0, 1],
        corners: (
          [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ] as const
        ).map(([u, v]) => [
          x + up + (v * high) / 2,
          y - (u * wide) / 2,
          z + 0.004,
        ]) as DecalPlacement["corners"],
      });
    out.push(
      flat("emblem", size * 0.22, size, size),
      flat("number", -size * 0.52, size * 0.9, size * 0.27),
    );
  }
  return out;
}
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
