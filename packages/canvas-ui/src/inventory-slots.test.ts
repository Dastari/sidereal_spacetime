import { afterEach, expect, test, vi } from "vitest";
import {
  buildHandheldDisplayPolicy,
  type HandheldDisplayFixtureKind,
} from "@sidereal/sim/inventory-slot-policy";
import { CanvasUI } from "./toolkit";
import {
  createInventoryUI,
  inventoryPlacement,
  type InventoryContainer,
  type InventoryItem,
  type InventoryState,
} from "./inventory";

afterEach(() => vi.unstubAllGlobals());
function fixture(
  kind: HandheldDisplayFixtureKind = "display-case",
  definitionId = "plasma-cutter",
) {
  vi.stubGlobal(
    "Image",
    class {
      complete = false;
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ json: async () => ({ entries: [] }) })),
  );
  const noop = () => {};
  const ctx = new Proxy(
    {
      measureText: (text: string) => ({ width: text.length * 7 }),
      createLinearGradient: () => ({ addColorStop: noop }),
    },
    { get: (obj, key) => Reflect.get(obj, key) ?? noop },
  );
  const ui = Object.assign(Object.create(CanvasUI.prototype), {
    ctx,
    hits: [],
    panels: [],
    width: 1280,
    height: 800,
    focus: "",
    hover: "",
    opacity: 0.94,
  }) as CanvasUI;
  const moveItem = vi.fn();
  const board = createInventoryUI(ui, {
    claimKit: noop,
    moveItem,
    equipItem: noop,
    assignHotbar: noop,
    activateHotbar: noop,
  });
  const { width, height, policy } = buildHandheldDisplayPolicy(kind, [
    "scanner",
    "plasma-cutter",
  ]);
  const rack: InventoryContainer = {
    id: "rack",
    name: "Tools",
    parentItemId: "",
    kind: "grid",
    width,
    height,
    maxMassKg: 30,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    slotPolicy: policy,
  };
  const item: InventoryItem = {
    id: "instance",
    definitionId,
    containerId: "bag",
    x: 0,
    y: 0,
    rotated: false,
    equipmentSlot: "",
  };
  const state: InventoryState = {
    revision: "1",
    carriedMassKg: 2,
    carryLimitKg: 20,
    hotbar: [],
    items: [item],
    containers: [
      {
        ...rack,
        id: "bag",
        name: "Pack",
        carried: true,
        width: 4,
        height: 4,
        slotPolicy: undefined,
      },
      rack,
    ],
  };
  const draw = () => {
    ui.hits = [];
    ui.panels = [];
    board.draw(state, { x: 0, y: 0, w: 1280, h: 800 }, "Test", noop);
  };
  board.open("inventory");
  board.open("rack");
  const hit = (id: string) => {
    const h = ui.hits.find((h) => h.id === id);
    if (!h) throw new Error("Missing " + id);
    return h;
  };
  const click = (id: string) => {
    const r = hit(id).rect;
    return ui.pointerAction({
      x: r.x + r.w - 5,
      y: r.y + r.h - 5,
      button: 0,
      shiftKey: false,
    });
  };
  return { state, rack, item, draw, hit, ui, moveItem, click };
}

test("pointer at the far edge of a bay targets its origin and turns the pinned footprint", () => {
  const { state, draw, hit, moveItem, click } = fixture();
  const before = JSON.stringify(state);
  draw();
  hit("item-inventory-instance").action?.();
  draw();
  expect(hit("slot-rack-0-2").label).toMatch(/02.*Fits/);
  expect(click("slot-rack-0-2")).toBe(true);
  expect(moveItem).toHaveBeenCalledExactlyOnceWith({
    itemId: "instance",
    containerId: "rack",
    x: 0,
    y: 2,
    rotated: true,
  });
  expect(JSON.stringify(state)).toEqual(before);
});

test("controller focus jumps between bays and keeps orientation when it fits", () => {
  const { ui, draw, hit, moveItem, item } = fixture(
    "equipment-cubby",
    "scanner",
  );
  item.rotated = true;
  ui.keyboard = true;
  draw();
  ui.focus = "item-inventory-instance";
  hit(ui.focus).grid!.key("Space");
  draw();
  hit(ui.focus).grid!.key("Tab");
  draw();
  expect(ui.focus).toBe("slot-rack-0-0");
  hit(ui.focus).grid!.key("ArrowRight");
  draw();
  expect(ui.focus).toBe("slot-rack-2-0");
  hit(ui.focus).grid!.key("End");
  draw();
  expect(ui.focus).toBe("slot-rack-4-4");
  hit(ui.focus).action?.();
  expect(moveItem).toHaveBeenCalledExactlyOnceWith({
    itemId: "instance",
    containerId: "rack",
    x: 4,
    y: 4,
    rotated: true,
  });
});

test("a filtered occupied compartment rejects spare-cell drops and supports moving its own UUID", () => {
  const { state, item, rack, draw, click, hit, moveItem } = fixture(
    "display-case",
    "scanner",
  );
  const other = { ...item, id: "stored", containerId: "rack" };
  state.items.push(other);
  expect(inventoryPlacement(state, item, rack, 3, 0, false)).toMatch(
    /already holds/,
  );
  expect(inventoryPlacement(state, other, rack, 0, 2, false)).toBeUndefined();
  draw();
  hit("filter-rack-Armor").action?.();
  hit("item-inventory-instance").action?.();
  draw();
  expect(hit("slot-rack-0-0").label).toMatch(/Occupied/);
  click("slot-rack-0-0");
  expect(moveItem).not.toHaveBeenCalled();
});

test("incompatible stock, straddling and invalid policy fail closed", () => {
  const { state, item, rack, draw, hit, ui, moveItem } = fixture(
    "equipment-locker",
    "scanner",
  );
  draw();
  hit("item-inventory-instance").action?.();
  draw();
  expect(hit("slot-rack-0-0").label).toMatch(/Incompatible/);
  hit("slot-rack-0-0").action?.();
  expect(moveItem).not.toHaveBeenCalled();
  item.definitionId = "plasma-cutter";
  expect(inventoryPlacement(state, item, rack, 2, 0, true)).toMatch(
    /single slot/,
  );
  expect(
    inventoryPlacement(state, { ...item, quantity: 2 }, rack, 0, 0, true),
  ).toMatch(/quantity/);
  rack.slotPolicy = null;
  expect(inventoryPlacement(state, item, rack, 0, 0, true)).toMatch(
    /unavailable/,
  );
  draw();
  expect(ui.hits.some((h) => h.id.startsWith("slot-rack-"))).toBe(false);
});

test("a partially exposed shelf remains a single drop target after horizontal pan", () => {
  const { draw, hit, rack, moveItem } = fixture();
  rack.width = 16;
  rack.slotPolicy = {
    ...rack.slotPolicy!,
    slots: [{ slotId: "end", x: 12, y: 0, width: 4, height: 2 }],
  };
  draw();
  hit("grid-pan-rack").change?.(0.45);
  draw();
  const box = hit("slot-rack-12-0").rect;
  expect(box.w).toBeLessThan(192);
  const source = hit("item-inventory-instance");
  source.drag?.(8, 0);
  source.drop?.(box.x + box.w - 4, box.y + 4);
  expect(moveItem).toHaveBeenCalledExactlyOnceWith({
    itemId: "instance",
    containerId: "rack",
    x: 12,
    y: 0,
    rotated: true,
  });
});

test("re-slot a non-origin UUID by controller with no mutation if the revision changes", () => {
  const { draw, hit, item, ui, moveItem, state } = fixture(
    "display-case",
    "scanner",
  );
  item.containerId = "rack";
  item.x = 3;
  ui.keyboard = true;
  draw();
  ui.focus = "item-rack-instance";
  hit(ui.focus).grid!.key("Space");
  draw();
  expect(ui.focus).toBe("slot-rack-0-0");
  hit(ui.focus).grid!.key("ArrowDown");
  draw();
  expect(ui.focus).toBe("slot-rack-0-2");
  const submit = hit(ui.focus).action;
  state.revision = "2";
  draw();
  submit?.();
  expect(moveItem).not.toHaveBeenCalled();
  hit(ui.focus).action?.();
  expect(moveItem).toHaveBeenCalledExactlyOnceWith({
    itemId: "instance",
    containerId: "rack",
    x: 0,
    y: 2,
    rotated: false,
  });
});
