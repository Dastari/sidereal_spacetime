import { expect, it } from "vitest";
import { actionBarRect, contextHudRects, playerStatusRect } from "./action-bar";

it.each([
  [320, 568],
  [390, 700],
  [430, 672],
  [568, 320],
  [568, 640],
  [640, 480],
  [667, 375],
  [960, 540],
  [1150, 700],
  [1440, 900],
])(
  "keeps the station prompt clear of status, action bar and combat readouts at %ix%i",
  (w, h) => {
    const { weapon, interaction } = contextHudRects(w, h, true);
    const panels = [
      weapon,
      interaction,
      playerStatusRect(w, h),
      actionBarRect(w, h),
    ];
    for (const [i, r] of panels.entries()) {
      expect(r.y).toBeGreaterThanOrEqual(55);
      expect(r.x + r.w).toBeLessThanOrEqual(w);
      expect(r.y + r.h).toBeLessThanOrEqual(h);
      for (const b of panels.slice(i + 1))
        expect(
          r.x + r.w <= b.x ||
            b.x + b.w <= r.x ||
            r.y + r.h <= b.y ||
            b.y + b.h <= r.y,
        ).toBe(true);
    }
  },
);
