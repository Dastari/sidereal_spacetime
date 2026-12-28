import { afterEach, expect, test, vi } from "vitest";
import {
  buildHandheldDisplayPolicy,
  buildSuitLockerPolicy,
  buildWeaponRackPolicy,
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
      createRadialGradient: () => ({ addColorStop: noop }),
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
  const moveItem = vi.fn(),
    swapOutfit = vi.fn();
  const board = createInventoryUI(ui, {
    claimKit: noop,
    swapOutfit,
    moveItem,
    equipItem: noop,
    assignHotbar: noop,
    activateHotbar: noop,
  });
  const { width, height, policy } = buildHandheldDisplayPolicy(kind);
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
  return {
    board,
    state,
    rack,
    item,
    draw,
    hit,
    ui,
    moveItem,
    swapOutfit,
    click,
  };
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
  hit("filter-rack-Armour").action?.();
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

test("a wide display row shares the whole width between its item and details", () => {
  const { draw, item, ui, hit, click, moveItem } = fixture(
    "display-case",
    "scanner",
  );
  item.containerId = "rack";
  const text = vi.spyOn(ui, "text");
  draw();
  const stock = hit("item-rack-instance");
  const bay = hit("slot-rack-0-0");
  expect(stock.rect).toEqual(bay.rect);
  expect(stock.rect.w).toBeGreaterThan(480);
  const labels = text.mock.calls.map(([label]) => label);
  expect(labels).toContain("Survey scanner");
  expect(labels).toContain("Empty");
  expect(labels.some((l) => l.includes("0.5 kg"))).toBe(true);
  // Every bay says one thing: no size class, grid cells or invented quality.
  expect(labels.join(" ")).not.toMatch(/BAY|Universal|cells|Common/);
  expect(hit("slot-rack-0-2").label).toMatch(/Empty.*4 × 2/);
  stock.action?.();
  draw();
  click("slot-rack-0-2");
  expect(moveItem).toHaveBeenCalledExactlyOnceWith({
    itemId: item.id,
    containerId: "rack",
    x: 0,
    y: 2,
    rotated: false,
  });
});

test("the far edge of the third cubby column and header map to the same logical bay", () => {
  const { draw, item, ui, hit, click, moveItem } = fixture(
    "equipment-cubby",
    "scanner",
  );
  draw();
  hit("item-inventory-instance").action?.();
  draw();
  expect(hit("slot-rack-4-0").rect.w).toBeGreaterThan(180);
  click("slot-rack-4-0");
  expect(moveItem).toHaveBeenCalledExactlyOnceWith({
    itemId: item.id,
    containerId: "rack",
    x: 4,
    y: 0,
    rotated: false,
  });
  item.containerId = "rack";
  item.x = 5;
  ui.keyboard = true;
  ui.focus = "item-rack-instance";
  draw();
  hit(ui.focus).grid!.key("Space");
  draw();
  expect(ui.focus).toBe("slot-rack-4-0");
});

test("two locker bays fit a compact window without hiding a column or moving the drop anchor", () => {
  const { draw, ui, hit, click, moveItem } = fixture("equipment-locker");
  ui.width = 380;
  draw();
  const left = hit("slot-rack-0-0");
  const right = hit("slot-rack-4-0");
  expect(left.rect.w).toBe(right.rect.w);
  expect(left.rect.x + left.rect.w).toBe(right.rect.x);
  expect(right.rect.x + right.rect.w).toBeLessThan(ui.width);
  expect(ui.hits.some((h) => h.id === "grid-pan-rack")).toBe(false);
  hit("item-inventory-instance").action?.();
  draw();
  click("slot-rack-4-0");
  expect(moveItem).toHaveBeenCalledExactlyOnceWith({
    itemId: "instance",
    containerId: "rack",
    x: 4,
    y: 0,
    rotated: true,
  });
});

test("a gun rack: any point of a place takes the gun, on end, and nothing else", () => {
  const f = fixture("display-case", "rifle"),
    { width, height, policy } = buildWeaponRackPolicy(
      [["weapon.long-gun", "weapon.long-gun", "weapon.long-gun"]],
      true,
    );
  Object.assign(f.rack, { width, height, slotPolicy: policy });
  f.draw();
  // Seen as a whole: no search, no sorting, no "Take all".
  expect(
    f.ui.hits.some((h) => /(filter|search|take-all)-rack/.test(h.id)),
  ).toBe(false);
  f.hit("item-inventory-instance").action?.();
  f.draw();
  expect(f.hit("slot-rack-2-0").label).toBe("Long gun: empty");
  f.click("slot-rack-2-0");
  expect(f.moveItem).toHaveBeenCalledExactlyOnceWith({
    itemId: "instance",
    containerId: "rack",
    x: 2,
    y: 0,
    rotated: true,
  });
  f.moveItem.mockClear();
  f.item.definitionId = "scanner";
  f.draw();
  f.hit("item-inventory-instance").action?.();
  f.draw();
  f.click("slot-rack-2-0");
  expect(f.moveItem).not.toHaveBeenCalled();
});

test("a suit stand has one button that swaps everything", () => {
  const f = fixture("display-case", "scanner"),
    { width, height, policy } = buildSuitLockerPolicy("suit-mannequin");
  Object.assign(f.rack, { width, height, slotPolicy: policy });
  f.state.items = [
    {
      ...f.item,
      id: "worn",
      definitionId: "wardrobe-basic-jumpsuit",
      containerId: "",
      equipmentSlot: "uniform",
    },
  ];
  f.draw();
  expect(f.hit("store-armour-rack").label).toBe("Store armour");
  f.state.items.push({
    ...f.item,
    id: "suit",
    definitionId: "wardrobe-suit-body",
    containerId: "rack",
    ...policy.slots.find((s) => s.slotId === "uniform")!,
  });
  f.draw();
  expect(f.hit("equip-armour-rack").label).toBe("Equip armour");
  f.hit("equip-armour-rack").action?.();
  expect(f.swapOutfit).toHaveBeenCalledExactlyOnceWith("rack");
});

test("a stand opens with the player's own things beside it, a plain box does not", () => {
  const f = fixture("display-case", "scanner"),
    { width, height, policy } = buildSuitLockerPolicy("suit-mannequin"),
    open = (id: string) => {
      while (f.board.isOpen()) f.board.close();
      expect(f.board.openContainer(id, f.state)).toBe(true);
      f.draw();
      return f.ui.hits.map((h) => h.id);
    };
  Object.assign(f.rack, { width, height, slotPolicy: policy });
  const beside = open("rack");
  expect(beside).toContain("rack-title");
  expect(beside).toContain("inventory-title");
  const rack = f.hit("rack-surface").rect,
    own = f.hit("inventory-surface").rect;
  expect(own.x).toBeGreaterThanOrEqual(rack.x + rack.w);
  // A narrow screen has room for one window.
  f.ui.width = 1024;
  expect(open("rack")).not.toContain("inventory-title");
  f.ui.width = 1280;
  f.rack.slotPolicy = undefined;
  expect(open("rack")).not.toContain("inventory-title");
});

test("a gun on its rack is drawn muzzle up and not mirrored (#1383)", () => {
  const f = fixture("display-case", "rifle");
  const { width, height, policy } = buildWeaponRackPolicy(
    [["weapon.long-gun", "weapon.long-gun", "weapon.long-gun"]],
    true,
  );
  Object.assign(f.rack, { width, height, slotPolicy: policy });
  Object.assign(f.item, { containerId: "rack", rotated: true });
  vi.stubGlobal(
    "Image",
    class {
      complete = true;
      naturalWidth = 384;
      naturalHeight = 192;
    },
  );
  // The turning part of the canvas transform: [a, b, c, d].
  let at = [1, 0, 0, 1];
  const kept: number[][] = [],
    drawn: number[][] = [];
  const by = (a: number, b: number, c: number, d: number) => {
    const [e, g, h, i] = at as [number, number, number, number];
    at = [e * a + h * b, g * a + i * b, e * c + h * d, g * c + i * d];
  };
  Object.assign(f.ui.ctx, {
    save: () => kept.push(at),
    restore: () => (at = kept.pop()!),
    scale: (x: number, y: number) => by(x, 0, 0, y),
    rotate: (t: number) =>
      by(Math.cos(t), Math.sin(t), -Math.sin(t), Math.cos(t)),
    drawImage: () => drawn.push(at.map((v) => Math.round(v) || 0)),
  });
  f.draw();
  // Pictures show the muzzle on the right: its right is now up, its top now left.
  expect(drawn).toContainEqual([0, -1, 1, 0]);
  expect(drawn).not.toContainEqual([0, 1, 1, 0]);
});
