import { expect, it } from "vitest";
import { planningDeckLayout } from "./systems-design-layout";

it("keeps every part of the planning deck on screen and apart", () => {
  for (const [width, height] of [
    [1920, 1080],
    [1280, 800],
    [960, 540],
    [844, 390],
    [667, 375],
    [390, 844],
    [375, 667],
  ]) {
    const l = planningDeckLayout(width, height, 2);
    const parts = [
      l.mode,
      l.fit,
      ...l.channels,
      l.viewport,
      l.inspector,
      ...(l.switcher ? [l.switcher] : [l.equipment]),
      { ...l.footer, y: l.footer.y - 38, h: 58 },
    ];
    for (const [i, r] of parts.entries()) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.w).toBeGreaterThan(r === l.fit ? 36 : 80);
      expect(r.x + r.w).toBeLessThanOrEqual(width);
      expect(r.y + r.h).toBeLessThanOrEqual(height);
      for (const o of parts.slice(i + 1))
        expect(
          r.x + r.w <= o.x ||
            o.x + o.w <= r.x ||
            r.y + r.h <= o.y ||
            o.y + o.h <= r.y,
          `${width}×${height} part ${i}`,
        ).toBe(true);
    }
    expect(l.viewport.h).toBeGreaterThanOrEqual(120);
    expect(l.inspector.h).toBeGreaterThanOrEqual(120);
    expect(l.equipment).toEqual(l.stacked ? l.inspector : l.equipment);
  }
});
