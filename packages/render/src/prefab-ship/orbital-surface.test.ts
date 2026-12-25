import { expect, it } from "vitest";
import { calmFittings } from "./orbital-surface";

it("takes the grain out of the field that fittings are stretched over, and only there", () => {
  const plane = new Uint8Array(512 * 512 * 4).map((_, i) =>
      (i >> 2) % 2 ? 160 : 80,
    ),
    calm = calmFittings(plane),
    at = (x: number, y: number) => calm[(y * 512 + x) * 4]!;
  // The same middle value, much less between a dull and a shiny spot.
  expect((at(64, 64) + at(65, 64)) / 2).toBe(120);
  expect(Math.abs(at(64, 64) - at(65, 64))).toBeLessThanOrEqual(20);
  // The edge of the plate and the next plates keep theirs.
  for (const [x, y] of [
    [4, 64],
    [192, 64],
    [64, 448],
  ] as const)
    expect(Math.abs(at(x, y) - at(x + 1, y))).toBe(80);
});
