import { it, expect } from "vitest";
import { frameCost, motionCost } from "./prefab-render-harness/fog-cost-stats";

it("includes the 30 Hz update in every sample and drops incomplete or disjoint timing batches", () => {
  expect(frameCost([1, 3, 3, 1, 1, 99], 6)).toBe(2);
  expect(frameCost([1, 3], 4)).toBeNaN();
  expect(frameCost([1, 0], 2)).toBeNaN();
});

it("pairs adjacent GPU rounds before taking the median, even with a lost sample and a clock change", () => {
  const result = motionCost([5, NaN, 2, 6, 4], [5.4, 12, 2.5, 6.3, 40]);
  expect(result.pairs).toBe(4);
  expect(result.by).toBeCloseTo(0.45);
  expect(result.spread).toBeCloseTo(0.1);
});
