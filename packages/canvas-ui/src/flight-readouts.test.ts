import { it, expect } from "vitest";
import { meterFraction } from "./flight-readouts";
import { edgeLayout, rangeLabel } from "./edge-markers";
it("separates aligned contacts and keeps labels legible across scales", () => {
  const waypoint = { kind: "waypoint" as const, dx: 10, dy: 0, distance: 1500 };
  const [a, b] = edgeLayout(1280, 720, [
    waypoint,
    { ...waypoint, kind: "target" },
  ]);
  expect(a.x).toBe(1232);
  expect(a.y).toBe(360);
  expect(Math.abs(a.y - b.y)).toBeGreaterThan(44);
  expect(rangeLabel(1500)).toBe("1.5 km");
  expect(rangeLabel(2100000)).toBe("2.10 Mm");
  expect(rangeLabel(0.6)).toBe("0.6 m");
  expect(edgeLayout(960, 540, [{ ...waypoint, dx: NaN }])).toEqual([]);
  expect([NaN, -1, 0.23, 1.2].map(meterFraction)).toEqual([0, 0, 0.23, 1]);
});

it("keeps the bearing clear of the compact helm header", () => {
  const [p] = edgeLayout(480, 320, [
    { kind: "waypoint", dx: 0, dy: -1, distance: 200 },
  ]);
  expect(p.x).toBeGreaterThan(390);
  expect(p.y).toBeGreaterThan(109);
  expect(p.y).toBeLessThan(121);
});
