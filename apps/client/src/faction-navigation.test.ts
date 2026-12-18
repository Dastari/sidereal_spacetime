import { test, expect } from "vitest";
import { sentinelApproach } from "./faction-navigation";
test("range approach keeps 140 m separation even inside the firing zone", () => {
  const beacon = { beaconX: 850, beaconY: 0 };
  expect(sentinelApproach({ x: 0, y: 0 }, beacon)).toEqual({ x: 710, y: 0 });
  expect(sentinelApproach({ x: 850, y: 2 }, beacon)).toEqual({
    x: 850,
    y: 140,
  });
  expect(sentinelApproach({ x: 850, y: 0 }, beacon)).toEqual({ x: 990, y: 0 });
  expect(sentinelApproach({ x: NaN, y: 0 }, beacon)).toBeUndefined();
});
