import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { createRackInventory, type RackInventoryState } from "./rack-inventory";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function fixture(slots = 9, w = 312, h = 454, touch = false) {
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
  const kit = kitFixture(w, h);
  if (touch) kit.ui.pointerType = "touch";
  const panel = createRackInventory(kit.ui, () => state, act, vi.fn());
  kit.ui.draw = () => panel.draw({ x: 0, y: 0, w, h });
  kit.ui.focus = "rack-slot-1";
  kit.ui.keyboard = true;
  const get = (id: string) =>
    kit.ui.hits.find((hit) => hit.id === "rack-" + id)!;
  kit.paint();
  return { get, ui: kit.ui, draw: kit.paint, state, act, panel };
}

it.each([3, 4, 9])(
  "keeps all buttons inside compact and regular %i-slot panels",
  (slots) => {
    for (const [w, h] of [
      [312, 454],
      [372, 596],
      [288, 428],
    ]) {
      for (const touch of [false, true])
        for (const { rect } of fixture(slots, w, h, touch).ui.hits) {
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
  get("slot-4").action!();
  draw();
  get("stock-id1").action!();
  expect(act).toHaveBeenCalledExactlyOnceWith("id1", 4);
  expect(state.slots[4]).toBeNull();
  state.slots = state.slots.map((id, i) => (i === 4 ? "id1" : id));
  draw();
  expect(get("stock-id1")).toBeUndefined();
  get("take").action!();
  expect(act).toHaveBeenLastCalledWith("id1", -1);
});

it("rejects stale, incompatible, duplicate and occupied slot requests", () => {
  const { get, draw, state, act } = fixture(3, 372, 596);
  const stale = get("stock-id1");
  expect(get("stock-id2").disabled).toBe(true);
  get("stock-id2").action?.();
  state.slots = ["id0", null, "id1"];
  stale.action!();
  state.slots = ["id0", "id3", null];
  stale.action!();
  draw();
  const take = get("take");
  state.slots = ["id0", "id0", null];
  take.action!();
  expect(act).not.toHaveBeenCalled();
});

it("pages through every item with no repeated or hidden stock", () => {
  const { get, draw, ui, panel } = fixture();
  const seen = new Set<string>();
  for (let p = 0; p < 12; p++) {
    ui.hits
      .filter((hit) => hit.id.startsWith("rack-stock-"))
      .forEach((hit) => seen.add(hit.id));
    if (get("pager-next").disabled) break;
    panel.scroll(120);
    draw();
  }
  expect(seen.size).toBe(11);
  expect(get("pager-next").disabled).toBe(true);
});

it("returns focus to the display after the last page disables Next", () => {
  const { get, draw, ui } = fixture();
  ui.focus = "rack-pager-next";
  for (let i = 0; i < 12 && !get("pager-next").disabled; i++) {
    get("pager-next").action!();
    draw();
  }
  expect(ui.focus).toBe("rack-slot-1");
  expect(get("slot-1").grid!.key("ArrowRight")).toBe(true);
  expect(ui.focus).toBe("rack-slot-2");
});
