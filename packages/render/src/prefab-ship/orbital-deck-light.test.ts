import { expect, it } from "vitest";
import { cornerFeet } from "./orbital-deck-light";

it("a corner sofa darkens no floor in its free corner, whichever way it is turned", () => {
  const box = { x0: 0, x1: 2.5, z0: 0, z1: 2, top: 1, wall: false };
  for (const [px, pz, free] of [
    // The long side along the far edge, the seat at the right, then its three turns.
    [2, 0.5, [0.7, 0.4]],
    [0.5, 0.5, [1.8, 0.4]],
    [2, 1.5, [0.7, 1.6]],
    [0.5, 1.5, [1.8, 1.6]],
  ] as const) {
    const back = free[1] < 1 ? 1.5 : 0.5,
      points = [0.1, back, 1.2, back, 2.4, back, px, pz, px, back],
      parts = cornerFeet(box, points),
      in_ = ([x, z]: readonly [number, number]) =>
        parts.some((s) => x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1);
    expect(parts).toHaveLength(2);
    expect(in_(free)).toBe(false);
    expect(in_([px, pz])).toBe(true);
    expect(in_([1.25, back])).toBe(true);
  }
});
