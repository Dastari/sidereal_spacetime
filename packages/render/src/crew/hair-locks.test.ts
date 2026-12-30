import { expect, it } from "vitest";
import { shadeHairLocks } from "./hair-locks";

/** A side of a block, its corners not shared with the other sides. */
const side = (x: number, y: number) => [
  ...[x, y, 0, x + 1, y, 0, x + 1, y + 1, 0, x, y + 1, 0],
];
it("gives every block its own shade in one colour, darker at its lower end", () => {
  const blocks = [side(0, 0), side(3, 0), side(6, 0)],
    points = blocks.flat(),
    count = points.length / 3,
    colors = Array.from({ length: count * 4 }, (_, i) =>
      i % 4 === 3 ? 1 : 0.5,
    ),
    indices = blocks.flatMap((_, b) =>
      [0, 1, 2, 0, 2, 3].map((corner) => b * 4 + corner),
    );
  shadeHairLocks(points, indices, colors, 4);
  const at = (corner: number) => colors.slice(corner * 4, corner * 4 + 4);
  for (let i = 0; i < count; i++) {
    const [r, g, b, a] = at(i);
    expect([g, b, a]).toEqual([r, r, 1]);
    expect(r).toBeGreaterThan(0.15);
    expect(r).toBeLessThan(1);
  }
  const tops = blocks.map((_, b) => at(b * 4 + 2)[0]);
  expect(new Set(tops.map((v) => v.toFixed(3))).size).toBe(3);
  blocks.forEach((_, b) => {
    expect(at(b * 4)[0]).toBeLessThan(tops[b]);
    // Both upper corners belong to one block.
    expect(at(b * 4 + 3)[0]).toBeCloseTo(tops[b]);
  });
});
