import { afterEach, expect, it, vi } from "vitest";
import { edgeLayout, markerBounds } from "../edge-markers";
import { overlaps } from "../layout";
import { clearMarkers, speedRect } from "./play";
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
