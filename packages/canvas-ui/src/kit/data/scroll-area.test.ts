import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { createScrollArea } from "./scroll-area";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function listFixture(options: { reduced?: boolean; anchor?: "end" } = {}) {
  const f = kitFixture(600, 400);
  const clicks: number[] = [];
  let rows = 40;
  const area = createScrollArea(f.ui, "list", {
    label: "Rows",
    anchor: options.anchor,
    reducedMotion: () => options.reduced ?? true,
  });
  f.ui.modal = true;
  f.ui.draw = () => {
    area.draw({ x: 20, y: 20, w: 300, h: 200 }, (view) => {
      for (let i = 0; i < rows; i++)
        f.ui.button(
          `row-${i}`,
          `Row ${i}`,
          { x: view.x, y: view.y + i * 40, w: view.w, h: 36 },
          () => clicks.push(i),
        );
      return rows * 40;
    });
  };
  f.paint();
  return { ...f, area, clicks, grow: (n: number) => (rows += n) };
}

test("the wheel scrolls, stops at the end and hands over to the page", () => {
  const f = listFixture();
  const page = vi.fn();
  f.ui.scroll = page;
  expect(f.area.limit.y).toBe(1400);
  f.wheel(100, 100, 120);
  expect(f.area.y).toBe(120);
  f.wheel(100, 100, 5000);
  expect(f.area.y).toBe(1400);
  // The same gesture stays in the area. A new one reaches the page.
  f.wheel(100, 100, 50);
  expect(page).not.toHaveBeenCalled();
  f.advance(500);
  f.wheel(100, 100, 50);
  expect(page).toHaveBeenCalledOnce();
});

test("the scrollbar drags, and a press on its track jumps there", () => {
  const f = listFixture();
  f.drag("list-scrolly", 0, 0);
  expect(f.area.y).toBeGreaterThan(500);
  f.area.scrollTo({ y: 0 });
  f.paint();
  f.pointer("pointerdown", 315, 25);
  f.pointer("pointermove", 315, 60);
  f.pointer("pointermove", 315, 900);
  f.pointer("pointerup", 315, 900);
  f.paint();
  expect(f.area.y).toBe(1400);
});

test("touch pans from a button without pressing it, and then glides", () => {
  const f = listFixture({ reduced: false });
  const touch = { pointerType: "touch" };
  f.pointer("pointerdown", 100, 180, touch);
  for (const y of [160, 130, 100]) {
    f.advance(16);
    f.pointer("pointermove", 100, y, touch);
  }
  expect(f.area.y).toBe(80);
  f.pointer("pointerup", 100, 100, touch);
  f.paint();
  expect(f.clicks).toEqual([]);
  expect(f.area.y).toBeGreaterThan(100);
  // A tap still works, and a press stops the glide.
  const row = Math.floor((f.area.y + 80) / 40);
  f.pointer("pointerdown", 100, 100, touch);
  f.pointer("pointerup", 100, 100, touch);
  expect(f.clicks.length).toBe(1);
  expect(Math.abs(f.clicks[0] - row)).toBeLessThanOrEqual(1);
});

test("Tab reaches rows out of sight and scrolls them into view", () => {
  const f = listFixture();
  f.key("F6");
  expect(f.ui.focus).toBe("row-0");
  for (let i = 0; i < 8; i++) f.key("Tab");
  expect(f.ui.focus).toBe("row-8");
  expect(f.area.y).toBeGreaterThan(100);
  expect(f.find("row-8").rect.h).toBe(36);
  f.key("End");
  expect(f.area.y).toBe(1400);
  f.key("PageUp");
  expect(f.area.y).toBeLessThan(1300);
});

test("rows out of sight never take a click", () => {
  const f = listFixture();
  for (const [x, y] of [
    [20, 20],
    [20.375, 20.375],
    [21, 21],
  ])
    f.clickAt(x, y);
  expect(new Set(f.clicks)).toEqual(new Set([0]));
});

test("a log stays at the end until the player scrolls up", () => {
  const f = listFixture({ anchor: "end" });
  expect(f.area.y).toBe(1400);
  f.grow(5);
  f.paint();
  expect(f.area.y).toBe(1600);
  f.wheel(100, 100, -200);
  f.grow(5);
  f.paint();
  expect(f.area.y).toBe(1400);
});

test("nested areas scroll inside first", () => {
  const f = kitFixture(600, 400);
  const outer = createScrollArea(f.ui, "outer", { reducedMotion: () => true });
  const inner = createScrollArea(f.ui, "inner", { reducedMotion: () => true });
  f.ui.modal = true;
  f.ui.draw = () =>
    outer.draw({ x: 0, y: 0, w: 400, h: 300 }, (view) => {
      inner.draw({ x: view.x, y: view.y, w: 200, h: 100 }, () => 150);
      return 900;
    });
  f.paint();
  f.wheel(50, 50, 80);
  expect([inner.y, outer.y]).toEqual([50, 0]);
  f.advance(500);
  f.wheel(50, 50, 30);
  expect([inner.y, outer.y]).toEqual([50, 30]);
});

test("text alone can be scrolled from the keyboard", () => {
  const f = kitFixture(600, 400);
  const area = createScrollArea(f.ui, "text", { reducedMotion: () => true });
  f.ui.modal = true;
  f.ui.draw = () => area.draw({ x: 0, y: 0, w: 200, h: 100 }, () => 500);
  f.paint();
  f.key("Tab");
  expect(f.ui.focus).toBe("text-scroll");
  f.key("ArrowDown");
  expect(area.y).toBe(48);
});
