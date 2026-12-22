import { expect, it, vi } from "vitest";
import { createRackInventory, type RackInventoryState } from "./rack-inventory";
import type { CanvasUI, GridNavigation } from "./toolkit";
import type { Rect } from "./layout";

function fixture(slots = 9, w = 312, h = 454) {
  const state: RackInventoryState = {
    title: "Display",
    slots: ["id0", ...Array(slots - 1).fill(null)],
    items: Array.from({ length: 12 }, (_, i) => ({
      id: "id" + i,
      name: "Sample " + i,
      icon: "",
      compatible: i !== 2,
    })),
  };
  const act = vi.fn();
  const ui = {
    focus: "rack-slot-1",
    hits: [] as {
      id: string;
      rect: Rect;
      action: () => void;
      grid?: GridNavigation;
      disabled: boolean;
    }[],
    invalidate: vi.fn(),
    ctx: new Proxy({}, { get: () => vi.fn() }),
    measureWidth: (_font: string, text: string) => text.length * 7,
    windowFrame() {},
    bar() {},
    text() {},
    button(
      id: string,
      label: string,
      rect: Rect,
      action: () => void,
      options: { disabled: boolean; grid?: GridNavigation },
    ) {
      ui.hits.push({
        id,
        rect,
        action,
        grid: options.grid,
        disabled: options.disabled,
      });
    },
  };
  const panel = createRackInventory(
    ui as unknown as CanvasUI,
    () => state,
    act,
    vi.fn(),
  );
  const draw = () => {
    ui.hits = [];
    panel.draw({ x: 0, y: 0, w, h });
  };
  const get = (id: string) => ui.hits.find((hit) => hit.id === "rack-" + id)!;
  draw();
  return { get, ui, draw, state, act, panel };
}

it.each([3, 4, 9])(
  "keeps all buttons inside compact and regular %i-slot panels",
  (slots) => {
    for (const [w, h] of [
      [312, 454],
      [372, 596],
      [288, 428],
    ]) {
      const { ui } = fixture(slots, w, h);
      for (const { rect } of ui.hits) {
        expect(rect.x).toBeGreaterThanOrEqual(0);
        expect(rect.y).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.w).toBeLessThanOrEqual(w);
        expect(rect.y + rect.h).toBeLessThanOrEqual(h);
      }
    }
  },
);

it("uses the shared keyboard grid and only sends the selected item and destination", () => {
  const { ui, get, act, draw, state } = fixture();
  expect(get("slot-1").grid!.key("ArrowDown")).toBe(true);
  expect(ui.focus).toBe("rack-slot-4");
  get("slot-4").action();
  draw();
  get("stock-id1").action();
  expect(act).toHaveBeenCalledExactlyOnceWith("id1", 4);
  expect(state.slots[4]).toBeNull();
  state.slots = state.slots.map((id, i) => (i === 4 ? "id1" : id));
  draw();
  expect(get("stock-id1")).toBeUndefined();
  get("take").action();
  expect(act).toHaveBeenLastCalledWith("id1", -1);
});

it("rejects stale, incompatible, duplicate and occupied slot requests", () => {
  const { get, draw, state, act } = fixture(3, 372, 596);
  const stale = get("stock-id1");
  expect(get("stock-id2").disabled).toBe(true);
  get("stock-id2").action();
  state.slots = ["id0", null, "id1"];
  stale.action();
  state.slots = ["id0", "id3", null];
  stale.action();
  draw();
  const take = get("take");
  state.slots = ["id0", "id0", null];
  take.action();
  expect(act).not.toHaveBeenCalled();
});

it("pages through every item with no repeated or hidden stock", () => {
  const { get, draw, ui, panel } = fixture();
  const seen = new Set<string>();
  for (let p = 0; p < 12; p++) {
    ui.hits
      .filter((hit) => hit.id.startsWith("rack-stock-"))
      .forEach((hit) => seen.add(hit.id));
    if (get("next").disabled) break;
    panel.scroll(120);
    draw();
  }
  expect(seen.size).toBe(11);
  expect(get("next").disabled).toBe(true);
});

it("returns focus to the display after the last page disables Next", () => {
  const { get, draw, ui } = fixture();
  ui.focus = "rack-next";
  for (let i = 0; i < 12 && !get("next").disabled; i++) {
    get("next").action();
    draw();
  }
  expect(ui.focus).toBe("rack-slot-1");
  expect(get("slot-1").grid!.key("ArrowRight")).toBe(true);
  expect(ui.focus).toBe("rack-slot-2");
});
