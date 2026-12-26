import { it, expect } from "vitest";
import { pinchStep } from "./pinch";
it("zooms around the midpoint without moving on initial contact", () => {
  const a = { x: 10, y: 30 },
    start = pinchStep(0, a, { x: 40, y: 70 });
  expect(start.ratio).toBe(1);
  expect(pinchStep(start.distance, a, { x: 70, y: 110 })).toEqual({
    ratio: 0.5,
    at: { x: 40, y: 70 },
    distance: 100,
  });
});
