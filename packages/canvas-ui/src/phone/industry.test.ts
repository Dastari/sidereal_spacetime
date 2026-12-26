import { it, expect } from "vitest";
import { workshopLayout } from "./industry";
it("keeps the order controls below the scrollable machine page", () => {
  for (const [w, h] of [
    [615, 293],
    [354, 722],
    [748, 308],
    [836, 348],
  ]) {
    for (const double of [true, false]) {
      const { page, dock } = workshopLayout(
        { x: 20, y: 68, w, h },
        true,
        double,
      );
      expect(page.h).toBeGreaterThanOrEqual(100);
      expect(page.y + page.h + 8).toBeLessThanOrEqual(dock.y);
      expect(dock.h).toBeGreaterThanOrEqual(double ? 104 : 48);
      expect(dock.y + dock.h).toBe(68 + h);
    }
  }
});
