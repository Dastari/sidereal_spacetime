import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { pages } from "./gallery";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(
  pages.flatMap((page) => [320, 390, 1440].map((w) => [page.id, w] as const)),
)("keeps every control of %s inside a %i px screen", (id, width) => {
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
  for (const { id: hit, label, rect } of f.ui.hits) {
    expect(label, hit).toBeTruthy();
    expect(rect.x, hit).toBeGreaterThanOrEqual(area.x - 1);
    expect(rect.x + rect.w, hit).toBeLessThanOrEqual(area.x + area.w + 1);
    expect(rect.w, hit).toBeGreaterThan(8);
  }
});
