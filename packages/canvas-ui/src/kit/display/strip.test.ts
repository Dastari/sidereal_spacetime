import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import * as popover from "../overlays/popover";
import {
  drawStripCells,
  drawStripProgress,
  type StripCell,
  stripCellWidth,
} from "./strip";

let kit: ReturnType<typeof kitFixture>;
beforeEach(() => (kit = kitFixture(600, 200)));
afterEach(() => vi.unstubAllGlobals());

const run = vi.fn(),
  cells: StripCell[] = [
    { id: "off", label: "Cruise", icon: "thruster", hint: "X", action: run },
    ...(["on", "charging", "blocked"] as const).map((state) => ({
      ...{ id: state, label: "Transit", icon: "warp" as const, state },
      ...{ progress: 0.5, note: "No fuel.", action: run },
    })),
  ];

it("says every state in words too, and presses only what can be done", () => {
  let end = 0;
  kit.ui.draw = () =>
    void (end = drawStripCells(kit.ui, { x: 10, y: 10, w: 40, h: 36 }, cells));
  kit.paint();
  const hits = cells.map(({ id }) => kit.ui.hits.find((h) => h.id === id)!);
  expect(hits.map((h) => h.label)).toEqual([
    "X · Cruise",
    "Transit · active · No fuel.",
    "Transit · charging · No fuel.",
    "Transit · not possible now · No fuel.",
  ]);
  expect(hits.map((h) => !!h.disabled)).toEqual([false, false, false, true]);
  for (const [i, { rect }] of hits.entries()) {
    expect(rect.w).toBeGreaterThanOrEqual(32);
    expect(rect.x).toBeGreaterThanOrEqual(
      i ? hits[i - 1]!.rect.x + hits[i - 1]!.rect.w : 10,
    );
  }
  expect(end).toBe(hits[3]!.rect.x + hits[3]!.rect.w);
  kit.click("on");
  expect(run).toHaveBeenCalledTimes(1);
});

it("gives a large sign more room", () => {
  const cell = cells[0]!;
  expect(stripCellWidth(kit.ui, { ...cell, large: true })).toBeGreaterThan(
    stripCellWidth(kit.ui, cell),
  );
});

it("draws the bar of the time that is left, and only its rail without one", () => {
  const fill = vi.fn(),
    ui = { ctx: { fillRect: fill } } as never,
    r = { x: 0, y: 0, w: 200, h: 2 };
  drawStripProgress(ui, r, undefined);
  drawStripProgress(ui, r, { text: "Cruise", progress: NaN });
  expect(fill).toHaveBeenCalledTimes(2);
  drawStripProgress(ui, r, { text: "Keystone", progress: 0.25 });
  expect(fill).toHaveBeenLastCalledWith(0, 0, 50, 2);
});

it("a tooltip never repeats the word on the button", () => {
  const tips = vi.spyOn(popover, "drawTooltip"),
    menu = { id: "menu", label: "Menu", icon: "menu" } as const,
    draw = (cell: StripCell) => {
      tips.mockClear();
      kit.ui.draw = () =>
        void drawStripCells(kit.ui, { x: 10, y: 80, w: 90, h: 36 }, [cell]);
      kit.paint();
      return tips.mock.calls.length > 0;
    };
  expect(draw(menu)).toBe(true);
  expect(draw({ ...menu, text: "Menu" })).toBe(false);
  expect(draw({ ...menu, text: "Menu", note: "Not now." })).toBe(true);
});
