import { afterEach, expect, it, vi } from "vitest";
import type { Rect } from "../../layout";
import { kitFixture } from "../test-fixture";
import { pages } from "./gallery";
import { every } from "@sidereal/content/test-every";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps every control of every page inside the screen", () =>
  every(
    pages.flatMap((page) => [320, 390, 1440].map((w) => [page.id, w] as const)),
    (id, width) => {
      const f = kitFixture(width, 4000);
      const draw = pages.find((p) => p.id === id)!.create(f.ui);
      const area = { x: 12, y: 12, w: width - 24, h: 3900 };
      let used = 0;
      f.ui.draw = () => {
        f.ui.modal = true;
        used = draw({ area, viewport: area, reducedMotion: true, time: 0 });
      };
      f.paint();
      expect(used).toBeGreaterThan(100);
      const ids = f.ui.hits.map((h) => h.id);
      expect(ids.filter((v, i) => ids.indexOf(v) !== i)).toEqual([]);
      // Two controls share space only when one sits inside the other.
      const inside = (a: Rect, b: Rect) =>
        a.x >= b.x - 1 &&
        a.y >= b.y - 1 &&
        a.x + a.w <= b.x + b.w + 1 &&
        a.y + a.h <= b.y + b.h + 1;
      f.ui.hits.forEach((a, i) =>
        f.ui.hits.slice(i + 1).forEach((b) => {
          const apart =
            a.rect.x + a.rect.w <= b.rect.x + 6 ||
            b.rect.x + b.rect.w <= a.rect.x + 6 ||
            a.rect.y + a.rect.h <= b.rect.y ||
            b.rect.y + b.rect.h <= a.rect.y;
          expect(
            apart || inside(a.rect, b.rect) || inside(b.rect, a.rect),
            `${a.id} overlaps ${b.id}`,
          ).toBe(true);
        }),
      );
      for (const { id: hit, label, rect } of f.ui.hits) {
        expect(label, hit).toBeTruthy();
        expect(rect.x, hit).toBeGreaterThanOrEqual(area.x - 1);
        expect(rect.x + rect.w, hit).toBeLessThanOrEqual(area.x + area.w + 1);
        expect(rect.w, hit).toBeGreaterThan(8);
      }
    },
  ));
