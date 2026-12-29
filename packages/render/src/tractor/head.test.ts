import { expect, it } from "vitest";
import { turningHead } from "../prefab-ship/wayfarer-authored-study";

/** A box from `low` to `high`, each side with corners of its own as in the models. */
function box(low: number, high: number) {
  const positions: number[] = [],
    indices: number[] = [];
  const at = (i: number) => [i & 1, i & 2 ? high : low, i & 4 ? 1 : 0];
  for (const side of [
    [0, 1, 3, 2],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 3, 7, 5],
  ]) {
    const first = positions.length / 3;
    for (const i of side) positions.push(...at(i));
    indices.push(...[0, 1, 2, 0, 2, 3].map((i) => first + i));
  }
  return { positions, indices };
}
function part(name: string, ...boxes: ReturnType<typeof box>[]) {
  const data = { positions: [] as number[], indices: [] as number[] };
  for (const { positions, indices } of boxes) {
    const first = data.positions.length / 3;
    data.positions.push(...positions);
    data.indices.push(...indices.map((i) => first + i));
  }
  return { material: { name }, data };
}

it("turns the whole head of a projector and leaves its foot on the hull, without tearing a piece", () => {
  // A foot, a post that stands in it, a case above, and a lens that has its own joint.
  const parts = [
      part("primary", box(0, 0.8), box(1.2, 2.4)),
      part("dark", box(0.1, 1.5)),
      part("trim~projector", box(1, 2)),
    ] as unknown as Parameters<typeof turningHead>[0],
    out = turningHead(parts);
  expect(
    out.map(({ material, joint, data }) => [
      material.name,
      joint,
      data.indices.length,
    ]),
  ).toEqual([
    ["primary", undefined, 36],
    ["primary", "yaw", 36],
    ["dark", undefined, 36],
    ["trim~projector", undefined, 36],
  ]);
  // The same model again costs nothing.
  expect(turningHead(parts)).toBe(out);
});
