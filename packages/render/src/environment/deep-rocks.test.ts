import { expect, it } from "vitest";
import { deepRockIn } from "./deep-rocks";

it("deep rocks lie well under every ship and are the same for everybody", () => {
  const rocks = Array.from({ length: 400 }, (_, i) =>
    deepRockIn((i % 20) - 10, Math.floor(i / 20) - 10, 0.6),
  ).filter((r) => !!r);
  expect(rocks.length).toBeGreaterThan(180);
  expect(rocks.length).toBeLessThan(300);
  expect(Math.max(...rocks.map((r) => r.radius - r.depth))).toBeLessThan(-40);
  expect(deepRockIn(3, -4, 0.6)).toEqual(deepRockIn(3, -4, 0.6));
  expect(deepRockIn(3, -4, 0)).toBeUndefined();
});
