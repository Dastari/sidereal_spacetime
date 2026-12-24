import { describe, expect, it } from "vitest";
import { entryLayout, entryLoadingLayout, entryScale } from "./entry-layout";
import { loadBarHeight } from "./kit/display";
import type { Rect } from "./layout";
import { every } from "@sidereal/content/test-every";

const SIZES = [
  [3440, 1440, "wide"],
  [1920, 1080, "wide"],
  [1366, 768, "wide"],
  [1024, 768, "wide"],
  [844, 390, "short"],
  [667, 375, "short"],
  [390, 844, "tall"],
  [375, 667, "tall"],
  [768, 1024, "tall"],
] as const;
const overlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.w - 0.01 &&
  b.x < a.x + a.w - 0.01 &&
  a.y < b.y + b.h - 0.01 &&
  b.y < a.y + a.h - 0.01;

/** The size of a screen in the units of the interface. */
const inside = (width: number, height: number) => {
  const scale = entryScale(width, height);
  return [width / scale, height / scale] as const;
};
describe("entry layout at every size", () => {
  it("fits without overlaps, editing or not", () =>
    every(
      SIZES.flatMap((s) =>
        [false, true].map((editing) => [...s, editing] as const),
      ),
      (width, height, shape, editing) => {
        const [w, h] = inside(width, height);
        const l = entryLayout(w, h, editing);
        expect(l.shape).toBe(shape);
        for (const r of [l.left, l.right, l.bar]) {
          expect(r.x).toBeGreaterThanOrEqual(0);
          expect(r.y).toBeGreaterThanOrEqual(0);
          expect(r.x + r.w).toBeLessThanOrEqual(w + 0.01);
          expect(r.y + r.h).toBeLessThanOrEqual(h + 0.01);
          expect(r.w).toBeGreaterThan(0);
          expect(r.h).toBeGreaterThan(0);
        }
        expect(overlap(l.left, l.bar)).toBe(false);
        expect(overlap(l.right, l.bar)).toBe(false);
        // On a tall screen the editor and the name share the area below the stage.
        if (!(editing && shape === "tall"))
          expect(overlap(l.left, l.right)).toBe(false);
        expect(overlap(l.free, l.left)).toBe(false);
        expect(overlap(l.free, l.right)).toBe(false);
        expect(l.free.w).toBeGreaterThan(width >= 1000 ? 300 : 200);
      },
    ));
  it("puts the loading bar in the middle below the character", () =>
    every(SIZES, (width: number, height: number, _shape: string) => {
      const [w, h] = inside(width, height);
      const { progress, free, region, compact } = entryLoadingLayout(w, h);
      expect(progress.x + progress.w / 2).toBeCloseTo(w / 2);
      expect(progress.x).toBeGreaterThanOrEqual(0);
      expect(progress.y + progress.h).toBeLessThanOrEqual(h);
      // Room for the bar with its lines, and a button under or beside them.
      expect(progress.h).toBeGreaterThanOrEqual(loadBarHeight(compact));
      expect(progress.w).toBeGreaterThan(Math.min(340, w * 0.8));
      expect(overlap(free, progress)).toBe(false);
      expect(free.h).toBeGreaterThan(200);
      expect(region.y + region.h).toBeGreaterThanOrEqual(free.y + free.h);
    }));
});

it("keeps phone text at full size and limits growth on large screens", () => {
  expect(entryScale(390, 844)).toBe(1);
  expect(entryScale(844, 390)).toBe(1);
  expect(entryScale(1672, 941)).toBe(1);
  expect(entryScale(7680, 4320)).toBe(1.7);
});
