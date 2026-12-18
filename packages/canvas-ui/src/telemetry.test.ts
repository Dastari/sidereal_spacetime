import { expect, test } from "vitest";
import { traceCeiling } from "./telemetry";
test("plot scale includes every channel and stays finite for empty and invalid samples", () => {
  const series = (...ys: number[]) => ({
    label: "",
    color: "",
    points: ys.map((y, x) => ({ x, y })),
  });
  expect(traceCeiling([])).toBe(1);
  expect(traceCeiling([series(0, NaN)])).toBe(1);
  expect(traceCeiling([series(0.041), series(0.086)])).toBeCloseTo(0.09);
  expect(traceCeiling([series(110, 121), series(8)])).toBe(150);
});
