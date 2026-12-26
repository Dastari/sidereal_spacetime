import { expect, test, vi } from "vitest";
import {
  drawCapacity,
  drawPlacementTarget,
  drawSlotWell,
  drawCountTabs,
  drawSearchField,
} from "./inventory-controls";
import { CanvasUI, palette } from "./toolkit";
import { slotTone } from "./slot-grid";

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

test("empty wells allocate no gradients and do not change the hit list", () => {
  const ui = fixture(),
    gradient = vi.fn();
  ui.ctx.createLinearGradient = gradient;
  drawSlotWell(ui, { x: 0, y: 0, w: 44, h: 44 });
  drawSlotWell(ui, { x: 48, y: 0, w: 44, h: 44 }, true);
  expect(gradient).not.toHaveBeenCalled();
  expect(ui.hits).toHaveLength(0);
});
test.each([false, true])(
  "placement %s has a distinct edge and glyph inside the target",
  (valid) => {
    const ui = fixture(),
      dash = vi.fn(),
      outline = vi.fn();
    ui.ctx.setLineDash = dash;
    ui.ctx.strokeRect = outline;
    drawPlacementTarget(ui, { x: 3, y: 5, w: 140, h: 92 }, valid);
    expect(outline).toHaveBeenCalledWith(3, 5, 140, 92);
    expect(dash.mock.calls.some(([pattern]) => pattern.length > 0)).toBe(
      !valid,
    );
    expect(dash).toHaveBeenLastCalledWith([]);
    expect(ui.ctx.strokeStyle).toBe(valid ? palette.green : slotTone.reject);
    // The refused outline is broken, so the two never differ by colour alone.
    expect(ui.hits).toHaveLength(0);
  },
);
