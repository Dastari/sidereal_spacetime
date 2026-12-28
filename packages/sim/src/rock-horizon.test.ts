import { expect, test } from "vitest";
import { rockShare, rockSightM } from "./rock-horizon";

test("the near surface comes out of the mist by distance, while the far helm corners are clear in open space", () => {
  const fog = { density: 1, clearM: 50, reachM: 250 };
  expect(rockSightM(10)).toBe(400);
  expect(rockShare(380, 8)).toBeLessThan(0.01);
  expect(rockShare(245, 8)).toBeGreaterThan(rockShare(330, 8));
  expect(rockShare(2000, 40)).toBe(1);
  expect(rockShare(rockSightM(40) - 16, 40)).toBe(0);
  expect(rockShare(310, 40, fog)).toBe(0);
  expect(rockShare(180, 40, fog)).toBeGreaterThan(rockShare(240, 40, fog));
  expect(rockShare(90, 40, fog)).toBe(1);
  expect(rockSightM(40, 0.05)).toBeGreaterThan(rockSightM(40, 0.1));
  expect(rockSightM(111, 1)).toBe(400);
});
