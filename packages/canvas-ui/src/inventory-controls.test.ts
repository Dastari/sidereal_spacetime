import { expect, test, vi } from "vitest";
import {
  drawCapacity,
  drawCountTabs,
  drawSearchField,
} from "./inventory-controls";
import { CanvasUI, palette } from "./toolkit";

function fixture() {
  const ctx = new Proxy(
    {
      measureText: (s: string) => ({ width: s.length * 7 }),
    },
    { get: (o, k) => Reflect.get(o, k) ?? vi.fn() },
  );
  return Object.assign(Object.create(CanvasUI.prototype), {
    ctx,
    hits: [],
    focus: "",
    hover: "",
    keyboard: false,
    bar: vi.fn(),
  }) as CanvasUI;
}
test("narrow count tabs preserve selection, names and exact counts for keyboard users", () => {
  const ui = fixture(),
    change = vi.fn();
  drawCountTabs(
    ui,
    "group",
    { x: 12, y: 8, w: 94, h: 44 },
    [
      { label: "All", glyph: "grid", count: 129 },
      { label: "Tools", glyph: "repair", count: 0 },
    ],
    "All",
    change,
  );
  expect(ui.hits.map((h) => h.label)).toEqual([
    "All, 129, selected",
    "Tools, 0",
  ]);
  const [a, b] = ui.hits;
  expect(a.rect.x + a.rect.w).toBeLessThan(b.rect.x);
  expect(b.rect.x + b.rect.w).toBe(106);
  b.action?.();
  expect(change).toHaveBeenCalledWith("Tools");
});
test("clear search is a separate hit and restores editing without dismissing its window", () => {
  const ui = fixture(),
    change = vi.fn();
  const rect = { x: 0, y: 8, w: 192, h: 32 };
  drawSearchField(ui, "lookup", "Find", "cell", rect, change);
  const [field, clear] = ui.hits;
  expect(field.edit?.clearOnEscape).toBe(true);
  expect(field.rect.x + field.rect.w).toBeLessThan(clear.rect.x);
  clear.action?.();
  expect(change).toHaveBeenCalledWith("");
  expect(ui.focus).toBe("lookup");
  expect(ui.keyboard).toBe(true);
  ui.hits = [];
  drawSearchField(ui, "lookup", "Find", "", rect, change);
  expect(ui.hits).toHaveLength(1);
});
test("capacity bar handles unavailable, full and overweight quantities", () => {
  const ui = fixture(),
    rect = { x: 0, y: 0, w: 180, h: 30 };
  for (const [amount, limit, fraction, color] of [
    [undefined, 5, 0, palette.blue],
    [0, 0, 0, palette.blue],
    [5, 5, 1, palette.gold],
    [6, 5, 1.2, palette.red],
  ] as const) {
    drawCapacity(ui, rect, "Mass", amount, limit, " kg");
    expect(ui.bar).toHaveBeenLastCalledWith(expect.anything(), fraction, color);
  }
});
