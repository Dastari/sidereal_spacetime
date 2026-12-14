import type { FaceNormal, Pt } from "@sidereal/content/construction-grammar";
import {
  fixtureSize,
  type PrefabFixture,
  type PrefabFixtureDesign,
} from "@sidereal/content/ship-prefab";

export type FixtureLayout = "Single" | "L" | "H" | "Fine";
type Rect = [number, number, number, number];
const patterns = {
  Single: [[0, 0]],
  L: [
    [0, 0],
    [0, 1],
    [1, 0],
  ],
  H: [
    [0, 0],
    [1, 0],
    [2, 0],
    [1, 1],
    [0, 2],
    [1, 2],
    [2, 2],
  ],
};
const turn = { fore: 0, port: 1, aft: 2, starboard: 3 };

/** SCU measures floor area. Half-metre squares reserve ¼ SCU each. The
 * underlying fixture position remains serializable on the 5 cm lattice. */
export function fixtureLayout(
  design: PrefabFixtureDesign,
  facing: FaceNormal,
  layout: Exclude<FixtureLayout, "Fine">,
  cursor: Pt,
) {
  const [w, d] = fixtureSize({ design, facing });
  const [width, depth] = scuSize([w, d]);
  const indices = patterns[layout].map(([i, j]) => {
    let x = i,
      y = j;
    for (let n = 0; n < turn[facing]; n++) [x, y] = [-y, x];
    return [x, y];
  });
  const axis = (k: number, step: number) => {
    const a = indices.map((v) => v[k]),
      min = Math.min(...a),
      max = Math.max(...a);
    return Math.round(2 * cursor[k] - (max - min + 1) * step) / 2 - min * step;
  };
  const x = axis(0, width),
    y = axis(1, depth);
  const rects: Rect[] = indices.map(([i, j]) => [
    x + i * width,
    y + j * depth,
    x + (i + 1) * width,
    y + (j + 1) * depth,
  ]);
  const fixtures: Omit<PrefabFixture, "id">[] = rects.map(([a, b]) => ({
    design,
    facing,
    at: [
      a + Math.floor((width - w) * 10) / 20,
      b + Math.floor((depth - d) * 10) / 20,
    ].map((v) => Math.round(v * 20) / 20) as [number, number],
  }));
  return { rects, fixtures, width, depth, area: width * depth * rects.length };
}

/** Convert a legacy size to the smallest enclosing rectangle of ¼ SCU cells. */
export function scuSize([width, depth]: Pt): [number, number] {
  return [Math.ceil(width * 2) / 2, Math.ceil(depth * 2) / 2];
}

/** Rotation swaps the dimensions of the reservation. Snap the minimum
 * corner first so odd half-cell counts produce quarter-metre centres. */
export function scuCentre(at: Pt, size: Pt, yaw: number): [number, number] {
  const [a, b] = size;
  const [w, d] = Math.round(yaw / (Math.PI / 2)) % 2 ? [b, a] : [a, b];
  return [
    (Math.round(2 * at[0] - w) + w) / 2,
    (Math.round(2 * at[1] - d) + d) / 2,
  ];
}
