import { expect, it } from "vitest";
import { wholePieces } from "./whole-pieces";

/** A standing strip of boards, each of two triangles, along x at one z. */
const strip = (x: number, boards: number, z: number) =>
  Array.from({ length: boards }, (_, i) => {
    const [a, b] = [x + i, x + i + 1];
    return [a, 0, z, b, 0, z, b, 1, z, a, 0, z, b, 1, z, a, 1, z];
  }).flat();

it("takes a wall whole, and nothing of a long wall that only reaches in", () => {
  const positions = [...strip(0, 5, 0), ...strip(4, 20, 0.1)],
    soup = { positions, indices: positions.slice(0, -1).map((_, i) => i) };
  soup.indices.length = positions.length / 3;
  const middle = (t: number) =>
      (positions[t * 9]! + positions[t * 9 + 3]! + positions[t * 9 + 6]!) / 3,
    inside = (from: number, to: number) => (t: number) =>
      middle(t) > from && middle(t) < to;
  // The place of the first wall begins one board later than what is drawn of it.
  expect(wholePieces(soup, inside(1, 6))).toEqual(
    Array.from({ length: 10 }, (_, i) => i),
  );
  expect(wholePieces(soup, inside(30, 40))).toEqual([]);
});
