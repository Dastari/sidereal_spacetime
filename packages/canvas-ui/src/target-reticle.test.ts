import { expect, it, vi } from "vitest";
import * as readouts from "./flight-readouts";
import * as hud from "./kit/display/hud";
import type { CanvasUI } from "./toolkit";
import {
  drawTargetReticle,
  resolveMarkers,
  reticleLayout,
  type TrackedMarker,
} from "./target-reticle";

const marker = (over: Partial<TrackedMarker>): TrackedMarker => ({
  kind: "selection",
  dx: 1,
  dy: 0,
  distance: 97,
  ...over,
});
const frame = { x: 0.5, y: 0.5, size: 0.1 };

it("moves a marker to the object, keeps offscreen ones and clears vanished contacts", () => {
  const markers = [
    marker({ key: "space:ship:seen", position: { x: 1, y: 2 } }),
    marker({ key: "space:ship:off" }),
    marker({ key: "space:ship:lost" }),
  ];
  const read = vi.fn(() => [frame, undefined, "gone" as const]);
  const { framed, edge } = resolveMarkers(markers, read, 1280, 720);
  expect(framed.map((m) => m.key)).toEqual(["space:ship:seen"]);
  expect(edge.map((m) => m.key)).toEqual(["space:ship:off"]);
  expect(read).toHaveBeenCalledWith([
    { key: "space:ship:seen", x: 1, y: 2 },
    { key: "space:ship:off" },
    { key: "space:ship:lost" },
  ]);
  // Without a renderer every marker stays at the border.
  expect(resolveMarkers(markers, undefined, 1280, 720).edge).toHaveLength(3);
});

it("draws a contact that is both selected and locked once, with its scan", () => {
  const key = "space:ship:a",
    vitals = { shield: 40, hull: 80 };
  for (const markers of [
    [marker({ key, vitals }), marker({ key, kind: "target" })],
    [marker({ key, kind: "target" }), marker({ key, vitals })],
  ]) {
    const { framed } = resolveMarkers(markers, () => [frame], 1280, 720);
    expect(framed).toHaveLength(1);
    expect(framed[0]).toMatchObject({ kind: "target", vitals });
    expect(resolveMarkers(markers, undefined, 1280, 720).edge).toHaveLength(1);
  }
});

it("folds a waypoint into the contact it was dropped on, not into a nearby one", () => {
  const markers = [marker({ kind: "waypoint" }), marker({ key: "a" })];
  const at = (x: number) =>
    resolveMarkers(markers, () => [{ ...frame, x }, frame], 1280, 720).framed;
  expect(at(0.505).map((m) => m.kind)).toEqual(["selection"]);
  expect(at(0.53).map((m) => m.kind)).toEqual(["waypoint", "selection"]);
});

it("keeps a square around the object, with bars above and range below", () => {
  const { box, bars, label } = reticleLayout(1280, 720, frame, 2);
  expect(box.w).toBeCloseTo(82);
  expect(box.h).toBeCloseTo(box.w);
  expect(box.x + box.w / 2).toBeCloseTo(640);
  expect(bars.y + bars.h).toBeLessThan(box.y);
  expect(label.y).toBeGreaterThan(box.y + box.h);
  expect(reticleLayout(1280, 720, { ...frame, size: 0 }, 0).box.w).toBe(26);
});

it("keeps bars and range inside the view at every edge and size", () => {
  for (const [w, h] of [
    [1280, 720],
    [390, 700],
  ])
    for (const size of [0, 0.1, 0.5, 4])
      for (const x of [0, 0.5, 1])
        for (const y of [0, 0.02, 0.5, 1]) {
          const { box, bars, label } = reticleLayout(w, h, { x, y, size }, 2);
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.y + box.h).toBeLessThanOrEqual(h);
          expect(bars.x).toBeGreaterThanOrEqual(0);
          expect(bars.x + bars.w).toBeLessThanOrEqual(w);
          expect(bars.y).toBeGreaterThanOrEqual(0);
          expect(bars.y + bars.h).toBeLessThanOrEqual(h);
          expect(label.y).toBeGreaterThanOrEqual(0);
          expect(label.y + 14).toBeLessThanOrEqual(h);
          expect(label.y >= bars.y + bars.h || label.y + 14 <= bars.y).toBe(
            true,
          );
        }
});

it("shows only disclosed bars", () => {
  const segments = vi
    .spyOn(readouts, "drawSegments")
    .mockImplementation(() => {});
  const text = vi.spyOn(hud, "drawValueTag").mockImplementation(() => {});
  const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
  const ui = { ctx, width: 1280, height: 720 } as unknown as CanvasUI;
  const levels = (vitals?: { hull?: number; shield?: number }) => {
    segments.mockClear();
    drawTargetReticle(ui, marker({ vitals }), frame);
    return segments.mock.calls.map((call) => call[2]);
  };
  expect(levels()).toEqual([]);
  expect(levels({ hull: -1, shield: -1 })).toEqual([]);
  // A server without the hull column yet still shows shields.
  expect(levels({ shield: 38 })).toEqual([0.38]);
  expect(levels({ shield: 0, hull: 71 })).toEqual([0, 0.71]);
  expect(text).toHaveBeenCalledWith(
    ui,
    "97 m",
    640,
    expect.any(Number),
    expect.any(String),
  );
  segments.mockRestore();
  text.mockRestore();
});
