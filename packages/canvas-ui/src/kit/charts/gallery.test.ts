import { afterEach, expect, test, vi } from "vitest";
import * as kit from "./index";
import { pages } from "./gallery";
import { chartFixture } from "./test-chart";
import { every } from "@sidereal/content/test-every";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("every page draws at every width without leaving its area", () =>
  every(
    pages.flatMap((page) =>
      [1120, 356, 288].map((w) => [page.id, w, page] as const),
    ),
    (_id, w, page) => {
      const f = chartFixture(
        (ui) => {
          const draw = page.create(ui);
          return (area) => {
            const h = draw({
              area,
              viewport: area,
              reducedMotion: true,
              time: 0,
            });
            return h;
          };
        },
        w,
        5000,
      );
      expect(f.bad).toEqual([]);
      expect(f.used()).toBeGreaterThan(200);
      for (const t of f.texts) {
        const wide = t.text.length * 7;
        const left =
          t.align === "right"
            ? t.x - wide
            : t.align === "center"
              ? t.x - wide / 2
              : t.x;
        expect(left, t.text).toBeGreaterThanOrEqual(14);
        expect(left + wide, t.text).toBeLessThanOrEqual(w + 26);
      }
      // Ids are what focus and presses follow, so none may repeat.
      const ids = f.ui.hits.map((h) => h.id);
      expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    },
  ));

test("every control on the example boards can be reached by Tab", () => {
  const page = pages.find((p) => p.id === "power")!;
  const f = chartFixture(
    (ui) => {
      const draw = page.create(ui);
      return (area) =>
        draw({ area, viewport: area, reducedMotion: true, time: 0 });
    },
    1120,
    1300,
  );
  const wanted = new Set(
    f.ui.hits
      .filter((h) => !h.disabled && (h.key || h.action))
      .map((h) => h.id),
  );
  for (let i = 0; i < 80 && wanted.size; i++) {
    f.key("Tab");
    wanted.delete(f.ui.focus!);
  }
  expect([...wanted]).toEqual([]);
});

test("everything public has a name", () => {
  expect(Object.keys(kit).length).toBeGreaterThan(40);
  for (const [name, value] of Object.entries(kit))
    expect(value, name).toBeDefined();
});
