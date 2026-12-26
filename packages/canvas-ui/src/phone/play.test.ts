import { afterEach, expect, it, vi } from "vitest";
import { edgeLayout, markerBounds } from "../edge-markers";
import { overlaps } from "../layout";
import { clearMarkers, moveCoveredObjectives, speedRect } from "./play";
import { safeRect } from "../kit/phone/frame";
import { kitFixture } from "../kit/test-fixture";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it.each([
  [844, 390, 242],
  [667, 375, 181],
])("fits a berth beside the open orders at %i × %i", (w, h, x) => {
  const { ui, paint } = kitFixture(w, h);
  paint();
  const speed = speedRect(safeRect({ x: 0, y: 0, w, h }, 1));
  const taken = [
    speed,
    { x, y: 64, w: w - 2 * x, h: h - 140 },
    { x, y: h - 68, w: w - 2 * x, h: 50 },
    { x: w - 212, y: 8, w: 72, h: 52 },
  ];
  const point = {
    kind: "objective" as const,
    dx: 0,
    dy: -1,
    distance: 124,
    lines: ["Berth N2"],
  };
  const placed = edgeLayout(w, h, [point], taken);
  const mark = placed[0]!;
  expect(taken.some((r) => overlaps(markerBounds(mark), r))).toBe(true);
  clearMarkers(ui, placed, taken);
  expect(mark.lines).toEqual(["Berth N2"]);
  const box = { ...markerBounds(mark), x: mark.x - 40, w: 80 };
  expect(taken.some((r) => overlaps(r, box))).toBe(false);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.w).toBeLessThanOrEqual(w);
  const here = { ...mark };
  clearMarkers(ui, placed, []);
  expect(mark).toEqual(here);
});

it("changes only the covered berth to a bearing, leaving visible objectives and target frames anchored", () => {
  const { ui, paint } = kitFixture(844, 390);
  paint();
  const berth = {
    kind: "objective" as const,
    dx: 0,
    dy: -1,
    distance: 124,
    lines: ["Berth N2"],
    frame: { x: 307 / 844, y: 35 / 390, size: 0 },
  };
  const target = { ...berth, kind: "target" as const };
  const other = { ...berth, frame: { x: 0.6, y: 0.5, size: 0 } };
  const framed = [berth, target, other],
    edge: typeof framed = [];
  moveCoveredObjectives(ui, framed, edge, [{ x: 48, y: 8, w: 252, h: 50 }]);
  expect(framed).toEqual([target, other]);
  expect(edge).toEqual([berth]);
});
