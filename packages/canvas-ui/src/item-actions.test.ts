import { expect, it } from "vitest";
import { itemActionLayout } from "./item-actions";

it("keeps five storage actions and their close button on screen at every corner", () => {
  for (const [width, height] of [
    [980, 720],
    [360, 640],
    [568, 320],
    [320, 260],
  ]) {
    for (const x of [0, width - 32])
      for (const y of [0, height - 32]) {
        const { rect, header, pitch } = itemActionLayout(
          width,
          height,
          { x, y, w: 32, h: 32 },
          5,
        );
        expect(rect.x).toBeGreaterThanOrEqual(8);
        expect(rect.y).toBeGreaterThanOrEqual(8);
        expect(rect.x + rect.w).toBeLessThanOrEqual(width - 8);
        expect(rect.y + rect.h).toBeLessThanOrEqual(height - 8);
        expect(header + pitch * 5).toBeLessThan(rect.h);
        expect(pitch).toBeGreaterThanOrEqual(27);
      }
  }
});
