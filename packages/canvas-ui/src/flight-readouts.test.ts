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
  expect(rangeLabel(2100000)).toBe("2,100 km");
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
  // Without any free height it stands beside the panel, at the same height.
  const wall = { x: 700, y: 0, w: 144, h: 390 };
  const [beside] = edgeLayout(844, 390, [marker], [wall]);
  const box = markerBounds(beside);
  expect(box.x + box.w).toBeLessThanOrEqual(wall.x);
  expect(beside.y).toBe(free.y);
  // With no free place at all the marker keeps its own.
  const all = { x: 0, y: 0, w: 844, h: 390 };
  expect(edgeLayout(844, 390, [marker], [all])[0]).toEqual(free);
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

it("keeps two airlock markers off the instruments and off each other", () => {
  const w = 960,
    h = 540;
  const hud = [
    { x: 16, y: 308, w: 285, h: 222 },
    { x: 312, y: 443, w: 636, h: 87 },
    { x: 12, y: 12, w: 230, h: 44 },
    { x: 736, y: 12, w: 212, h: 44 },
    { x: 760, y: 395, w: 184, h: 39 },
  ];
  const marker = (turn: number, label: string) => ({
    kind: "airlock" as const,
    label,
    dx: Math.sin(turn) * 50,
    dy: Math.cos(turn) * 50,
    distance: 50,
  });
  const over = (a: (typeof hud)[number], b: (typeof hud)[number]) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const covered: unknown[] = [];
  for (let i = 0; i < 72; i++)
    for (let j = 0; j < 24; j++) {
      const turn = (i * Math.PI) / 36;
      const [station, ship] = edgeLayout(
        w,
        h,
        [
          marker(turn, "Keystone"),
          marker(turn + (j * Math.PI) / 12, "Bastion"),
        ],
        hud,
      ).map(markerBounds);
      if (
        over(station, ship) ||
        hud.some((panel) => over(panel, station) || over(panel, ship))
      )
        covered.push([i, j]);
    }
  expect(covered).toEqual([]);
});

it("says what to do at an objective, inside the view and clear of the others", () => {
  const objective = {
    kind: "objective",
    dx: 10,
    dy: 0,
    distance: 900,
    lines: ["Patrol point 2 of 4", "Slow below 50 m/s"],
  } as const;
  const other = { kind: "waypoint", dx: 10, dy: 0.1, distance: 50 } as const;
  for (const [w, h] of [
    [1280, 720],
    [844, 390],
  ] as const) {
    const [a, b] = edgeLayout(w, h, [objective, other]).map(markerBounds);
    expect(a!.x).toBeGreaterThanOrEqual(0);
    expect(a!.x + a!.w).toBeLessThanOrEqual(w);
    expect(a!.y + a!.h).toBeLessThanOrEqual(h);
    const apart =
      a!.y + a!.h <= b!.y ||
      b!.y + b!.h <= a!.y ||
      a!.x + a!.w <= b!.x ||
      b!.x + b!.w <= a!.x;
    expect(apart).toBe(true);
  }
});

it("keeps an edge objective marker clear of a top-right quest tracker panel", () => {
  const w = 1440,
    h = 900;
  const questTracker = { x: w - 16 - 260, y: 74, w: 260, h: 148 };
  const objective = {
    kind: "objective",
    dx: 10,
    dy: 6,
    distance: 1600,
    lines: ["Patrol point 1 of 4", "Slow below 50 m/s"],
  } as const;
  const [box] = edgeLayout(w, h, [objective], [questTracker]).map(markerBounds);
  const overlaps =
    box!.x < questTracker.x + questTracker.w &&
    box!.x + box!.w > questTracker.x &&
    box!.y < questTracker.y + questTracker.h &&
    box!.y + box!.h > questTracker.y;
  expect(overlaps).toBe(false);
});
