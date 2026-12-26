import { it, expect } from "vitest";
import { selectionCamera } from "./chart";
import { safeRect } from "../kit/phone/frame";
import { mapPixel } from "../kit/data/map-view";
it("keeps both ship and selected place clear of chart tools at phone sizes", () => {
  for (const [w, h] of [
    [667, 375],
    [844, 390],
    [390, 844],
    [932, 430],
  ]) {
    const r = { x: 0, y: 0, w, h },
      a = safeRect(r, 1),
      ship = { x: 200, y: -220 };
    for (const place of [
      { x: -250, y: 8800 },
      { x: -19000, y: -12000 },
      { x: 60, y: 20 },
    ]) {
      const view = selectionCamera(a, r, ship, place, 4);
      expect(view.scale).toBeGreaterThanOrEqual(4);
      for (const at of [ship, place]) {
        const { x, y } = mapPixel(view, r, at);
        expect(x).toBeGreaterThan(a.x + 30);
        expect(x).toBeLessThan(a.x + a.w - 90);
        expect(y).toBeGreaterThan(a.y + 86);
        expect(y).toBeLessThan(a.y + a.h - (w > h ? 106 : 162) - 30);
      }
    }
  }
});
