import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { pages } from "./gallery";
import { every } from "@sidereal/content/test-every";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Every specimen has to work from the narrowest phone to a wide desktop.
test("every page fits any width, with one name per control", () =>
  every(
    pages.map((p) => [p.id, p] as const),
    (_id, page) => {
      for (const width of [296, 360, 640, 1120]) {
        const f = kitFixture(width, 760);
        const area = { x: 0, y: 0, w: width, h: 740 };
        const draw = page.create(f.ui);
        f.ui.modal = true;
        f.ui.draw = () => {
          draw({ area, viewport: area, reducedMotion: true, time: 0 });
        };
        f.paint();
        f.ui.pointerType = "touch";
        f.paint();
        const ids = f.ui.hits.map((h) => h.id);
        expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
        for (const { id, rect } of f.ui.hits)
          if (rect.x < -0.5 || rect.x + rect.w > width + 0.5)
            throw new Error(
              `${id} leaves the page at ${width}: ${rect.x} to ${rect.x + rect.w}`,
            );
        // Something can always be reached from the keyboard.
        expect(f.ui.hits.some((h) => !h.skipTab && !h.disabled)).toBe(true);
        vi.unstubAllGlobals();
      }
    },
  ));
