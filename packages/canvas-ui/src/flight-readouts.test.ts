import { it, expect } from "vitest";
import { meterFraction } from "./flight-readouts";
import { edgeLayout, markerBounds, rangeLabel } from "./edge-markers";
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

it("moves a marker to the nearest height that is clear of every panel", () => {
  const marker = { kind: "waypoint" as const, dx: 10, dy: 2, distance: 200 };
  const [free] = edgeLayout(844, 390, [marker]);
  const button = { x: 700, y: free.y - 30, w: 130, h: 50 };
  // A second panel closes the gap above the first.
  const panel = { x: 700, y: button.y - 60, w: 130, h: 55 };
  const [at] = edgeLayout(844, 390, [marker], [button, panel]);
  for (const r of [button, panel])
    expect(at.y + 24 <= r.y || at.y - 20 >= r.y + r.h).toBe(true);
  expect(at.x).toBe(free.x);
  // Without any free height the marker keeps its place.
  const wall = { x: 700, y: 0, w: 144, h: 390 };
  expect(edgeLayout(844, 390, [marker], [wall])[0]).toEqual(free);
});

it("keeps the bearing clear of the compact helm header", () => {
  const [p] = edgeLayout(480, 320, [
    { kind: "waypoint", dx: 0, dy: -1, distance: 200 },
  ]);
  expect(p.x).toBeGreaterThan(390);
  expect(p.y).toBeGreaterThan(109);
  expect(p.y).toBeLessThan(121);
});

it("leaves room for the name under an airlock marker", () => {
  const airlock = {
    kind: "airlock" as const,
    label: "Keystone",
    dx: 10,
    dy: 0,
    distance: 62,
  };
  const [a, b] = edgeLayout(1280, 720, [
    airlock,
    { ...airlock, label: "Bastion" },
  ]);
  expect(Math.abs(a.y - b.y)).toBeGreaterThan(markerBounds(a).h);
  const [low] = edgeLayout(1280, 720, [{ ...airlock, dx: 0, dy: 10 }]);
  const bounds = markerBounds(low);
  expect(bounds.y + bounds.h).toBeLessThanOrEqual(720);
});
