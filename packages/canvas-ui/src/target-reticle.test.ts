import { afterEach, expect, it, vi } from "vitest";
import { markRange } from "./edge-markers";
import { kitFixture } from "./kit/test-fixture";
import {
  drawTargetReticle,
  moveCovered,
  reticleLayout,
  resolveMarkers,
  type TrackedMarker,
} from "./target-reticle";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("frames a body at the border, but draws no frame around the whole picture", () => {
  const f = kitFixture(1280, 720),
    marker = {
      ...{ kind: "target" as const, dx: 0, dy: 0 },
      ...{ distance: 62, vitals: { hull: 80 } },
    };
  let strokes = 0;
  f.paint();
  f.ui.ctx.stroke = () => void strokes++;
  drawTargetReticle(f.ui, marker, { x: 0.1, y: 0.5, size: 1.4 });
  expect(strokes).toBeGreaterThan(0);
  strokes = 0;
  drawTargetReticle(f.ui, marker, { x: 0.5, y: 0.5, size: 3 });
  expect(strokes).toBe(0);
});
it("keeps the range readable beside the words over the picture", () => {
  const at = (over?: { x: number; y: number; w: number; h: number }[]) =>
      reticleLayout(960, 540, { x: 0.5, y: 0.6, size: 0.1 }, 0, over).label.y,
    below = at(),
    words = { x: 400, y: below - 4, w: 200, h: 34 };
  expect(at([words])).toBeLessThan(below - 60);
  expect(at([{ ...words, x: 0 }])).toBe(below);
});

it("gives an offscreen scanner bearing only where there is no higher-priority marker", () => {
  const sensor = {
    kind: "sensor" as const,
    key: "space:ship:a",
    dx: 1,
    dy: 0,
    distance: 250,
  };
  const lock = { ...sensor, kind: "target" as const };
  expect(resolveMarkers([sensor], () => [undefined], 960, 540).edge).toEqual([
    sensor,
  ]);
  expect(
    resolveMarkers([sensor, lock], () => [undefined], 960, 540).edge,
  ).toEqual([lock]);
  expect(
    resolveMarkers([sensor], () => [{ x: 0.4, y: 0.5, size: 0.1 }], 960, 540),
  ).toEqual({ edge: [], framed: [] });
});

it("says once how far a place is, and at a gate only how far its way in is (#2848)", () => {
  const at = (kind: TrackedMarker["kind"], y: number, key?: string) => ({
      ...{ kind, key, dx: 0, dy: 1, distance: y },
      position: { x: 0, y },
    }),
    frames = (n: number) => () =>
      Array.from({ length: n }, () => ({ x: 0.5, y: 0.5, size: 0.1 })),
    quiet = (marks: TrackedMarker[]) =>
      resolveMarkers(marks, frames(marks.length), 960, 540)
        .framed.filter((m) => m.quiet)
        .map((m) => m.kind),
    gate = at("selection", 121, "space:gate:bosona"),
    station = at("selection", 1600, "space:station:a"),
    star = (y: number) => at("objective", y);
  expect(quiet([station, star(1600)])).toEqual(["selection"]);
  // A berth has a distance of its own.
  expect(quiet([station, star(1558)])).toEqual([]);
  expect(quiet([gate, star(121)])).toEqual(["selection"]);
  const marks = [at("waypoint", 2.4), gate, star(121)];
  expect(
    resolveMarkers(
      marks,
      () => [0.2, 0.5, 0.5].map((x) => ({ x, y: 0.5, size: 0.1 })),
      960,
      540,
    ).framed.map((m) => !!m.quiet),
  ).toEqual([false, true, true]);
  expect(markRange(marks[0]!)).toBe("2 m");
  // At the edge of the screen one mark is enough.
  const { edge } = resolveMarkers([station, star(1600)], undefined, 960, 540);
  expect(edge.map((m) => m.kind)).toEqual(["objective"]);
});

it("shows the bearing of a star or a way point that an instrument covers", () => {
  const mark = (kind: TrackedMarker["kind"], y: number, size = 0) => ({
      ...{ kind, dx: 0, dy: -1, distance: 124, frame: { x: 0.5, y, size } },
    }),
    bar = [{ x: 300, y: 440, w: 360, h: 90 }],
    left = (...framed: ReturnType<typeof mark>[]) => {
      const edge: typeof framed = [];
      moveCovered(960, 540, framed, edge, bar);
      return { framed, edge };
    };
  const star = mark("objective", 0.9),
    way = mark("waypoint", 0.88),
    lock = mark("target", 0.9),
    free = mark("waypoint", 0.5),
    // Its frame reaches the bar, and the thing itself is seen over it.
    station = mark("objective", 0.6, 0.5);
  expect(left(star, way, lock, free, station)).toEqual({
    framed: [lock, free, station],
    edge: [way, star],
  });
  // What it says under the frame counts as well.
  expect(left(mark("waypoint", 0.77)).framed).toEqual([]);
});
