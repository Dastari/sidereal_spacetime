import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { pages } from "./gallery";
import { every } from "@sidereal/content/test-every";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const sizes = [1140, 354, 290];
it("every page fits every width with distinct controls", () =>
  every(
    pages.flatMap((page) => sizes.map((w) => ({ page, w, id: page.id }))),
    ({ page, w }) => {
      const f = kitFixture(w + 30, 900);
      const area = { x: 15, y: 60, w, h: 3000 };
      let used = 0;
      const draw = page.create(f.ui);
      f.ui.modal = true;
      f.ui.draw = () => {
        used = draw({ area, viewport: area, reducedMotion: true, time: 0 });
      };
      f.paint();
      expect(used).toBeGreaterThan(40);
      const ids = f.ui.hits.map((h) => h.id);
      expect(ids.length).toBeGreaterThan(3);
      expect(new Set(ids).size).toBe(ids.length);
      for (const { id, rect } of f.ui.hits) {
        expect(rect.x, id).toBeGreaterThanOrEqual(area.x - 6);
        expect(rect.x + rect.w, id).toBeLessThanOrEqual(area.x + w + 6);
        expect(rect.y + rect.h, id).toBeLessThanOrEqual(area.y + used + 2);
      }
    },
  ));
