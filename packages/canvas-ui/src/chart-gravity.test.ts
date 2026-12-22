import { it, expect } from "vitest";
import { SOLAR_SYSTEM } from "@sidereal/content/shared-system";
import { chartWells, orbits, warpedPoint } from "./chart-gravity";
const area = { x: 0, y: 0, w: 960, h: 520 };
it("renders only disclosed parent-child orbits and limits the distortion to the chart grid", () => {
  const [sun, planet, moon] = SOLAR_SYSTEM.bodies;
  const project = (p: { x: number; y: number }) => ({
    x: 480 + (p.x - sun.x) / 15000,
    y: 260 - (p.y - sun.y) / 15000,
  });
  expect(orbits([planet], project, area, 15000)).toEqual([]);
  const paths = orbits([sun, planet, moon], project, area, 15000);
  expect(paths.map((p) => p.moon)).toEqual([false, true]);
  const wells = chartWells([sun], project, area, 15000);
  expect(warpedPoint(480, 260, wells)).toEqual({ x: 480, y: 260 });
  expect(warpedPoint(540, 260, wells).x).toBeLessThan(539);
  expect(warpedPoint(800, 260, wells).x).toBe(800);
});
