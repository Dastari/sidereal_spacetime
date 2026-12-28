import { drawTransferSlot, slotTone } from "./slot-grid";
import { paintChannels } from "./gear-paint";
import {
  schemeColours,
  type CrewAppearance,
} from "@sidereal/render/crew/appearance";

import { afterEach, expect, test, vi } from "vitest";
import { CanvasUI, palette } from "./toolkit";
import { dismissGroundLootMenu, drawGroundLoot } from "./ground-loot";
import {
  clearScaledIconCache,
  createInventoryUI,
  drawInventoryIcon,
  inventoryIconUrl,
  type InventoryState,
} from "./inventory";
import { drawItemTooltip } from "./item-details";
import {
  characterEquipmentFromInventory,
  INVENTORY_DEFINITIONS,
} from "@sidereal/content/inventory";
import { itemModel } from "@sidereal/content/item-models";
import { setItemPresentationSource } from "@sidereal/content/item-presentation";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { crewStudyEquipment } from "@sidereal/content/crew-study";
import gearIcons from "./crew-inventory-icons.json";
import { GEAR_ICON_SHEETS, type GearIconSheet } from "./gear-icon-sheets";
import iconCrops from "./inventory-icon-bounds.json";
afterEach(() => {
  clearScaledIconCache();
  vi.unstubAllGlobals();
});
test("hotbar keeps the same compact item menu, cancelling if a slot changes", () => {
  const { board, ui, state, actions, hit } = fixture();
  const paint = () => {
    ui.hits = [];
    board.hotbar(state, { x: 10, y: 640, w: 580, h: 86 }, false, false, {
      connected: true,
      location: "Aboard",
    });
  };
  state.hotbar = [{ slot: 0, itemId: "gun" }];
  paint();
  hit("tool-0").context!({ x: 20, y: 660, button: 2, shiftKey: false });
  paint();
  const stale = hit("equip-item").action!;
  state.hotbar = [{ slot: 0, itemId: "pack" }];
  paint();
  stale();
  expect(actions.equipItem).not.toHaveBeenCalled();
  expect(ui.hits.some((h) => h.id === "item-menu-surface")).toBe(false);
});
test("a dense ground pile keeps pickup labels separate and inside a compact viewport", () => {
  const { ui } = fixture();
  ui.width = 390;
  ui.height = 400;
  ui.scale = 1;
  const labels = vi.spyOn(ui, "text");
  drawGroundLoot(
    ui,
    Array.from({ length: 128 }, (_, i) => ({
      id: String(i),
      definitionId: "scanner",
      localX: 0,
      localY: 0,
      reachable: true,
      x: 195,
      y: 200,
    })),
    vi.fn(),
    false,
  );
  expect(ui.hits.length).toBeGreaterThan(0);
  expect(ui.hits.length).toBeLessThan(128);
  for (const [i, hit] of ui.hits.entries()) {
    const r = hit.rect;
    expect(r.x).toBeGreaterThanOrEqual(8);
    expect(r.x + r.w).toBeLessThanOrEqual(382);
    expect(r.y).toBeGreaterThanOrEqual(55);
    expect(r.y + r.h).toBeLessThanOrEqual(296);
    for (const other of ui.hits.slice(i + 1)) {
      const b = other.rect;
      expect(
        r.x + r.w <= b.x ||
          b.x + b.w <= r.x ||
          r.y + r.h <= b.y ||
          b.y + b.h <= r.y,
      ).toBe(true);
    }
  }
  expect(labels.mock.calls.some(([text]) => text.includes("more nearby"))).toBe(
    true,
  );
  expect(labels.mock.calls.some(([text]) => text === "SURVEY SCANNER")).toBe(
    true,
  );
});
test("ground backpack offers a separate Equip/Swap action and retains ordinary pickup", () => {
  const { ui } = fixture();
  ui.scale = 1;
  const pickup = vi.fn(),
    equip = vi.fn();
  const rows = [
    {
      id: "ground-pack",
      definitionId: "field-pack",
      localX: 0,
      localY: 0,
      x: 500,
      y: 350,
      reachable: true,
    },
  ];
  const draw = (backpackEquipped: boolean, pending = false) => {
    ui.hits = [];
    drawGroundLoot(ui, rows, pickup, pending, { equip, backpackEquipped });
  };
  draw(false);
  ui.hits[0].context?.({ x: 510, y: 350, button: 2, shiftKey: false });
  draw(false);
  expect(ui.hits.find((h) => h.id === "ground-menu-equip")?.label).toBe(
    "Equip backpack",
  );
  draw(true);
  expect(ui.hits.find((h) => h.id === "ground-menu-equip")?.label).toBe(
    "Swap backpack",
  );
  draw(true, true);
  expect(ui.hits.find((h) => h.id === "ground-menu-equip")?.disabled).toBe(
    true,
  );
  draw(true);
  ui.hits.find((h) => h.id === "ground-menu-equip")?.action?.();
  expect(equip).toHaveBeenCalledWith("ground-pack");
  expect(pickup).not.toHaveBeenCalled();
  draw(false);
  expect(ui.hits.some((h) => h.id === "ground-menu-equip")).toBe(false);
  ui.hits[0].action?.();
  expect(pickup).toHaveBeenCalledWith("ground-pack");
  draw(false);
  ui.hits[0].context?.({ x: 510, y: 350, button: 2, shiftKey: false });
  expect(ui.keyboard).toBe(true);
  dismissGroundLootMenu(ui);
  expect(ui.keyboard).toBe(false);
  expect(ui.focus).toBe("");
});
function fixture() {
  vi.stubGlobal(
    "Image",
    class {
      complete = false;
      decoding = "";
      src = "";
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve({ json: () => Promise.resolve({ entries: [] }) }),
    ),
  );
  const noop = () => {};
  const ctx = new Proxy(
    {
      beginPath: noop,
      measureText: (text: string) => ({ width: text.length * 7 }),
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
    },
    {
      get: (o, k) => Reflect.get(o, k) ?? noop,
      set: (o, k, v) => Reflect.set(o, k, v),
    },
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
  const actions = {
    receiveStack: vi.fn(),
    transferRepairStock: vi.fn(),
    claimKit: vi.fn(),
    moveItem: vi.fn(),
    equipItem: vi.fn(),
    transferItem: vi.fn(),
    takeAll: vi.fn(),
    storeAll: vi.fn(),
    dropItem: vi.fn(),
    fitSilencer: vi.fn(),
    openSupply: vi.fn(),
    openOperation: vi.fn(),
    setSuitGear: vi.fn(),
    assignHotbar: vi.fn(),
    activateHotbar: vi.fn(),
  };
  const board = createInventoryUI(ui, actions);
  const state: InventoryState = {
    revision: "1",
    carriedMassKg: 9.7,
    carryLimitKg: 32,
    hotbar: [],
    items: [
      {
        id: "pack",
        definitionId: "field-pack",
        containerId: "",
        equipmentSlot: "back",
        x: 0,
        y: 0,
        rotated: false,
      },
      {
        id: "gun",
        definitionId: "carbine",
        containerId: "bag",
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
      },
    ],
    containers: [
      {
        id: "bag",
        parentItemId: "pack",
        kind: "grid",
        name: "Backpack",
        width: 8,
        height: 6,
        maxMassKg: 24,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
        carried: true,
      },
      {
        id: "pocket",
        parentItemId: "",
        kind: "grid",
        name: "Pockets",
        width: 4,
        height: 2,
        maxMassKg: 6,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
        carried: true,
      },
      {
        id: "crate",
        parentItemId: "",
        kind: "grid",
        name: "Storage crate",
        width: 6,
        height: 6,
        maxMassKg: 500,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
        carried: false,
      },
    ],
  };
  const draw = () => {
    ui.hits = [];
    ui.panels = [];
    board.draw(state, { x: 0, y: 0, w: 1280, h: 800 }, "Review", () => {});
  };
  const hit = (id: string) => {
    const h = ui.hits.find((h) => h.id === id);
    if (!h) throw Error("Missing " + id);
    return h;
  };
  return { ui, board, state, actions, draw, hit };
}

test("the bar under the open bag shows a learned skill on its key, not a lock", () => {
  const { board, state, ui, hit } = fixture();
  board.open("inventory");
  board.draw(
    state,
    { x: 0, y: 0, w: 1280, h: 800 },
    "Review",
    () => {},
    false,
    "",
    undefined,
    undefined,
    undefined,
    [{ id: "brace", slot: 0, readyAt: 0 }],
  );
  // Only shown: skills are not used while the bag is open.
  expect(hit("ability-foot-0")).toMatchObject({ disabled: true });
  // A place without a skill cannot take an item, so the bar does not show it.
  expect(ui.hits.some((h) => /^tool-[5-7]$/.test(h.id))).toBe(false);
});

test("click picks up without a mutation; context menu equips through authority", () => {
  const { board, draw, hit, ui, actions, state } = fixture();
  board.open("inventory");
  draw();
  const before = JSON.stringify(state);
  hit("item-inventory-gun").action?.();
  draw();
  expect(actions.moveItem).not.toHaveBeenCalled();
  expect(actions.equipItem).not.toHaveBeenCalled();
  expect(ui.hits.some((h) => h.id === "selected-item-surface")).toBe(false);
  board.close(); // Escape cancels the held item first.
  hit("item-inventory-gun").context?.({
    x: 200,
    y: 200,
    button: 2,
    shiftKey: false,
  });
  draw();
  hit("equip-item").action?.();
  expect(actions.equipItem).toHaveBeenCalledWith("gun");
  expect(JSON.stringify(state)).toBe(before);
});
test("equipped EVA gear projects compact, current suit actions without granting equipment", () => {
  const { board, ui, actions, state, hit } = fixture();
  const meter = { current: 10, max: 10 };
  const suit = {
    reserves: { oxygenLitres: meter, batteryKJ: meter, propellantKg: meter },
    helmetSealed: true,
    sealIntegrity: 1,
    maglockActive: false,
    maglockRequested: true,
    outside: false,
    canToggleBoots: true,
  };
  const status = { connected: true, location: "Aboard", suit };
  state.items.push(
    ...(["helmet", "boots"] as const).map((slot) => ({
      ...state.items[1],
      id: slot,
      definitionId: "wardrobe-suit-" + slot,
      equipmentSlot: slot,
      containerId: "",
    })),
  );
  board.open("character");
  const draw = () => {
    ui.hits = [];
    ui.panels = [];
    board.draw(
      state,
      { x: 0, y: 0, w: 1280, h: 800 },
      "Review",
      () => {},
      false,
      "",
      () => {},
      undefined,
      status,
    );
  };
  draw();
  const inspect = (slot: string) => {
    hit("equip-slot-" + slot).context!({
      x: 100,
      y: 110,
      button: 2,
      shiftKey: false,
    });
    draw();
    expect(hit("item-menu-surface").rect).toMatchObject({
      x: 103,
      y: 110,
      w: 216,
    });
  };
  inspect("helmet");
  expect(hit("helmet-seal").label).toBe("Open visor");
  const old = hit("helmet-seal").action!;
  suit.outside = true;
  draw();
  old();
  expect(actions.setSuitGear).not.toHaveBeenCalled();
  expect(ui.hits.some((h) => h.id === "helmet-seal")).toBe(false);
  suit.helmetSealed = false;
  draw();
  expect(hit("helmet-seal").label).toBe("Close visor");
  hit("helmet-seal").action!();
  expect(actions.setSuitGear).toHaveBeenCalledWith("helmet", "helmet", true);
  expect(suit.helmetSealed).toBe(false);
  suit.outside = false;
  inspect("boots");
  expect(hit("mag-boots").label).toBe("Disable mag boots");
  hit("mag-boots").action!();
  expect(actions.setSuitGear).toHaveBeenCalledWith("boots", "boots", false);
  suit.canToggleBoots = false;
  inspect("boots");
  expect(ui.hits.some((h) => h.id === "mag-boots")).toBe(false);
});
test("ground menus dismiss stale actions when a pickup leaves reach", () => {
  const { ui, hit } = fixture();
  ui.scale = 1;
  const rows = [
    {
      id: "scanner",
      definitionId: "scanner",
      x: 300,
      y: 200,
      localX: 1,
      localY: 1,
      reachable: true,
    },
  ];
  const pickup = vi.fn();
  const paint = () => {
    ui.hits = [];
    drawGroundLoot(ui, rows, pickup, false);
  };
  paint();
  hit("ground-pickup-scanner").context!({
    x: 300,
    y: 200,
    button: 2,
    shiftKey: false,
  });
  paint();
  const stale = hit("ground-menu-pickup").action!;
  rows[0].reachable = false;
  paint();
  stale();
  expect(pickup).not.toHaveBeenCalled();
  expect(ui.hits.some((h) => h.id === "ground-menu-pickup")).toBe(false);
});
test("inventory replacement backpack context action explicitly swaps through authority", () => {
  const { board, draw, hit, actions, state } = fixture();
  state.items[1] = { ...state.items[1], definitionId: "field-pack" };
  board.open("inventory");
  draw();
  hit("item-inventory-gun").context?.({
    x: 200,
    y: 200,
    button: 2,
    shiftKey: false,
  });
  draw();
  expect(hit("equip-item").label).toBe("Swap backpack");
  hit("equip-item").action?.();
  expect(actions.equipItem).toHaveBeenCalledWith("gun");
});
test("Shift-click transfers to open storage and storage-to-backpack does not require its window", () => {
  const { board, draw, hit, actions, state } = fixture();
  board.open("inventory");
  board.open("crate");
  draw();
  hit("item-inventory-gun").action?.({ x: 0, y: 0, button: 0, shiftKey: true });
  expect(actions.transferItem).toHaveBeenLastCalledWith("gun", "crate");
  state.items[1].containerId = "crate";
  board.toggle("inventory");
  draw();
  hit("item-crate-gun").action?.({ x: 0, y: 0, button: 0, shiftKey: true });
  expect(actions.transferItem).toHaveBeenLastCalledWith("gun", "");
  hit("take-all-crate").action?.();
  expect(actions.takeAll).toHaveBeenCalledWith("crate");
  expect(board.isOpen("inventory")).toBe(false);
});
test("opening a crate has consistent size in either order and never opens the backpack", () => {
  const f = fixture();
  expect(f.board.openContainer("hidden", f.state)).toBe(false);
  f.board.openContainer("crate", f.state);
  f.draw();
  const size = { ...f.hit("crate-surface").rect };
  expect(f.board.isOpen("inventory")).toBe(false);
  f.board.open("character");
  f.draw();
  expect(f.hit("crate-surface").rect).toEqual(size);
  const g = fixture();
  g.board.open("character");
  g.board.openContainer("crate", g.state);
  g.draw();
  expect(g.hit("crate-surface").rect.w).toBe(size.w);
});
test("inventory-first and character-first both find nonoverlapping space without resizing", () => {
  for (const order of [
    ["inventory", "character"],
    ["character", "inventory"],
  ]) {
    const { board, draw, hit } = fixture();
    order.forEach((id) => board.open(id));
    draw();
    const a = hit("inventory-surface").rect,
      b = hit("character-surface").rect;
    const [left, right] = order[0] === "inventory" ? [a, b] : [b, a];
    expect(left.x).toBe(8);
    expect(right.x).toBe(left.x + left.w + 14);
    expect(left.y).toBe(right.y);
    expect(a.w).toBe(440);
    expect(b.w).toBe(620);
  }
});
test("a storage window is as large as its contents need", () => {
  const { board, draw, hit, state } = fixture();
  const size = (width: number, height: number) => {
    Object.assign(
      state.containers.find((c) => c.id === "crate")!,
      {
        width,
        height,
      },
    );
    board.close();
    board.open("crate");
    draw();
    draw();
    return hit("crate-surface").rect;
  };
  const small = size(4, 2),
    wide = size(12, 4);
  expect(small.w).toBe(440);
  expect(wide.w).toBe(620);
  expect(wide.h).toBeGreaterThan(small.h);
  // Tall contents stop at the screen and scroll.
  expect(size(8, 40).h).toBeLessThanOrEqual(640);
});
test("Take all is drawn whole, below the title bar of its window", () => {
  const { board, draw, hit } = fixture();
  board.open("crate");
  draw();
  draw();
  const top = hit("crate-surface").rect.y;
  // A clipped control keeps only the part inside the window's contents.
  expect(hit("take-all-crate").rect.h).toBeGreaterThanOrEqual(34);
  expect(hit("take-all-crate").rect.y).toBeGreaterThan(top + 50);
});
test("dragging onto the Backpack tab targets that container without switching first", () => {
  const { board, draw, hit, actions, state } = fixture();
  state.items[1].containerId = "pocket";
  board.open("inventory");
  draw();
  hit("storage-tab-pocket").action?.();
  draw();
  const source = hit("item-inventory-gun"),
    target = hit("storage-tab-bag").rect;
  source.drag?.(7, 0);
  source.drop?.(target.x + 10, target.y + 10);
  expect(actions.transferItem).toHaveBeenCalledWith("gun", "bag");
});
test("dragging to a backpack icon targets its contents rather than its parent grid", () => {
  const { board, draw, hit, actions, state } = fixture();
  state.items[0].equipmentSlot = "";
  state.items[0].containerId = "crate";
  state.items[1].containerId = "crate";
  state.items[1].x = 3;
  board.open("crate");
  draw();
  const source = hit("item-crate-gun");
  source.drag?.(7, 7);
  draw();
  const target = hit("item-crate-pack").rect;
  source.drop?.(target.x + 10, target.y + 10);
  expect(actions.transferItem).toHaveBeenCalledWith("gun", "bag");
});
test("paper-doll backpack accepts contents while matching armor equips and unequips", () => {
  const { board, draw, hit, actions, state } = fixture();
  board.open("character");
  board.open("inventory");
  draw();
  const source = hit("item-inventory-gun");
  source.drag?.(7, 7);
  draw();
  const back = hit("equip-slot-back").rect;
  for (const slot of [
    "helmet",
    "shoulders",
    "hand",
    "gloves",
    "legs",
    "uniform",
    "visor",
    "neck",
    "chest",
    "back",
    "belt",
    "boots",
  ]) {
    const box = hit("equip-slot-" + slot).rect;
    expect(box.w).toBe(box.h);
    expect(box.w).toBe(back.w);
  }
  source.drop?.(back.x + 10, back.y + 10);
  expect(actions.transferItem).toHaveBeenCalledWith("gun", "bag");
  const hand = hit("equip-slot-hand").rect;
  source.drag?.(7, 7);
  source.drop?.(hand.x + 10, hand.y + 10);
  expect(actions.equipItem).toHaveBeenCalledWith("gun");
  state.items[1].equipmentSlot = "hand";
  state.items[1].containerId = "";
  draw();
  hit("equip-slot-hand").context?.({
    x: 500,
    y: 250,
    button: 2,
    shiftKey: false,
  });
  draw();
  hit("unequip-item").action?.();
  expect(actions.transferItem).toHaveBeenLastCalledWith("gun", "");
});
test("default Tetris grid preserves placement coordinates and held rotation until drop", () => {
  const { board, draw, hit, actions, state } = fixture();
  board.open("inventory");
  draw();
  hit("item-inventory-gun").action?.();
  board.rotate();
  draw();
  expect(actions.moveItem).not.toHaveBeenCalled();
  hit("slot-bag-2-2").action?.();
  expect(actions.moveItem).toHaveBeenCalledWith({
    itemId: "gun",
    containerId: "bag",
    x: 2,
    y: 2,
    rotated: true,
  });
  expect(state.items[1].rotated).toBe(false);
});
test("backpacks and crates show different item footprints at their saved positions", () => {
  for (const [containerId, window] of [
    ["bag", "inventory"],
    ["crate", "crate"],
  ]) {
    const { board, draw, hit, state, ui } = fixture();
    state.items[1].containerId = containerId;
    state.items.push({
      id: "cell",
      definitionId: "power-cell",
      containerId,
      equipmentSlot: "",
      x: 4,
      y: 0,
      rotated: false,
    });
    board.open(window);
    draw();
    const unit = hit(`slot-${containerId}-0-0`).rect;
    const rifle = hit(`item-${window}-gun`).rect;
    const cell = hit(`item-${window}-cell`).rect;
    expect(rifle).toEqual({
      x: unit.x + 2,
      y: unit.y + 2,
      w: unit.w * 2 - 4,
      h: unit.h * 4 - 4,
    });
    expect(cell).toEqual({
      x: unit.x + unit.w * 4 + 2,
      y: unit.y + 2,
      w: unit.w - 4,
      h: unit.h * 2 - 4,
    });
    hit(`filter-${window}-Weapons`).action?.();
    draw();
    expect(hit(`item-${window}-gun`).rect).toEqual(rifle);
    expect(hit(`item-${window}-cell`).rect).toEqual(cell);
    expect(hit(`item-${window}-cell`).disabled).toBe(true);
    expect(hit(`view-${window}`).label).toBe("Icons");
    // Order means nothing in a grid that shows where items are.
    expect(ui.hits.some((h) => h.id === `sort-${window}`)).toBe(false);
  }
});
test("held item outlines its full landing footprint and rotation changes fit without changing inventory", () => {
  const { board, draw, hit, state, ui, actions } = fixture();
  board.open("inventory");
  draw();
  const slot = hit("slot-bag-5-1").rect;
  vi.spyOn(ui, "pointerPosition").mockReturnValue({
    x: slot.x + 10,
    y: slot.y + 10,
  });
  const strokes: { rect: number[]; color: string }[] = [];
  ui.ctx.strokeRect = (...rect) => {
    strokes.push({ rect, color: String(ui.ctx.strokeStyle) });
  };
  state.items.push({
    id: "cell",
    definitionId: "power-cell",
    containerId: "bag",
    equipmentSlot: "",
    x: 7,
    y: 2,
    rotated: false,
  });
  const before = JSON.stringify(state);
  hit("item-inventory-gun").action?.();
  draw();
  expect(strokes.at(-1)?.rect).toEqual([
    slot.x + 2,
    slot.y + 2,
    slot.w * 2 - 4,
    slot.h * 4 - 4,
  ]);
  expect(strokes.at(-1)?.color).toBe(palette.green);
  board.rotate();
  draw();
  // The turned 4x2 footprint no longer fits at column 5; the outline stays inside the grid
  // (column 4) and turns red because the power cell occupies part of it.
  expect(strokes.at(-1)?.rect).toEqual([
    slot.x - slot.w + 2,
    slot.y + 2,
    slot.w * 4 - 4,
    slot.h * 2 - 4,
  ]);
  expect(strokes.at(-1)?.color).toBe(slotTone.reject);
  hit("slot-bag-5-1").action?.();
  expect(actions.moveItem).not.toHaveBeenCalled();
  expect(JSON.stringify(state)).toBe(before);
});
test("a dragged item keeps its grab point: it lands where it is drawn, not at the pointer cell", () => {
  const { board, draw, hit, ui, actions } = fixture();
  board.open("inventory");
  board.open("crate");
  draw();
  const source = hit("item-inventory-gun"),
    box = source.rect;
  // Pressed 1.2 cells right and 3.1 cells down inside the 2x4 carbine.
  const grab = { x: 58, y: 150 };
  const pointer = vi.spyOn(ui, "pointerPosition");
  pointer.mockReturnValue({ x: box.x + grab.x + 6, y: box.y + grab.y });
  source.drag?.(6, 0);
  const target = hit("slot-crate-2-1").rect;
  // The grab point keeps its place under the pointer (no pickup jump); the grid then shows the
  // item on its cells.
  const release = {
    x: target.x + 2 + grab.x + 3,
    y: target.y + 2 + grab.y + 4,
  };
  pointer.mockReturnValue(release);
  const frames: number[][] = [];
  ui.ctx.strokeRect = (...rect) => {
    frames.push(rect);
  };
  const corners: number[][] = [];
  const alphas: number[] = [];
  ui.ctx.globalAlpha = 1;
  ui.ctx.save = () => void alphas.push(ui.ctx.globalAlpha);
  ui.ctx.restore = () => void (ui.ctx.globalAlpha = alphas.pop() ?? 1);
  ui.ctx.lineTo = (...at) => {
    if (ui.ctx.globalAlpha === 0.9) corners.push(at);
  };
  draw();
  // The outline covers the cells under the item's body, not the cell under the pointer.
  expect(frames.at(-1)).toEqual([target.x + 2, target.y + 2, 92, 188]);
  // The item itself lies there too, before it is let go.
  const tile = corners.slice(0, 5);
  // Its line runs half a pixel inside the edge.
  expect(Math.max(...tile.map(([x]) => x!))).toBe(target.x + 2 + 91.5);
  expect(Math.max(...tile.map(([, y]) => y!))).toBe(target.y + 2 + 187.5);
  source.drop?.(release.x, release.y);
  expect(actions.moveItem).toHaveBeenCalledWith({
    itemId: "gun",
    containerId: "crate",
    x: 2,
    y: 1,
    rotated: false,
  });
});
test("an invalid drag release returns the item to its origin without sending intent", () => {
  const { board, draw, hit, ui, actions, state } = fixture();
  board.open("inventory");
  board.open("character");
  draw();
  const source = hit("item-inventory-gun");
  source.drag?.(8, 0);
  const helmet = hit("equip-slot-helmet").rect;
  source.drop?.(helmet.x + 10, helmet.y + 10);
  expect(actions.equipItem).not.toHaveBeenCalled();
  expect(actions.moveItem).not.toHaveBeenCalled();
  expect(ui.holding).toBe(false);
  draw();
  expect(hit("item-inventory-gun").rect).toEqual(source.rect);
  expect(state.items[1].containerId).toBe("bag");
});
test("a compatible slot lights up in yellow before hover and equips through authority", () => {
  const { board, draw, hit, ui, actions } = fixture();
  board.open("inventory");
  board.open("character");
  draw();
  const hand = hit("equip-slot-hand").rect;
  const pointer = vi
    .spyOn(ui, "pointerPosition")
    .mockReturnValue({ x: 0, y: 0 });
  const square = vi.fn();
  ui.ctx.strokeRect = square;
  const colors: string[] = [];
  ui.ctx.stroke = () => colors.push(String(ui.ctx.strokeStyle));
  hit("item-inventory-gun").action?.();
  draw();
  // The hand, five available actions and two quick bindings accept the carried carbine.
  expect(colors.filter((c) => c === slotTone.accept)).toHaveLength(8);
  expect(colors).toContain(slotTone.reject);
  colors.length = 0;
  pointer.mockReturnValue({ x: hand.x + 10, y: hand.y + 10 });
  draw();
  // The hand, five available actions and two quick bindings accept the carried carbine.
  expect(colors.filter((c) => c === slotTone.accept)).toHaveLength(8);
  expect(colors).toContain(slotTone.reject);
  expect(square).not.toHaveBeenCalledWith(hand.x, hand.y, hand.w, hand.h);
  expect(
    ui.pointerAction({
      x: hand.x + 10,
      y: hand.y + 10,
      button: 0,
      shiftKey: false,
    }),
  ).toBe(true);
  expect(actions.equipItem).toHaveBeenCalledWith("gun");
});
test("Icons remains optional and returning to Slots restores the physical layout", () => {
  const { board, draw, hit, state, ui } = fixture();
  board.open("inventory");
  draw();
  const footprint = { ...hit("item-inventory-gun").rect };
  const before = JSON.stringify(state);
  expect(ui.hits.some((h) => h.id === "sort-inventory")).toBe(false);
  hit("view-inventory").action?.();
  draw();
  const icon = hit("item-inventory-gun").rect;
  expect(icon.w).toBeCloseTo(icon.h);
  hit("sort-inventory").action?.();
  draw();
  hit("view-inventory").action?.();
  draw();
  expect(hit("item-inventory-gun").rect).toEqual(footprint);
  expect(ui.hits.some((h) => h.id === "slot-bag-0-0")).toBe(true);
  expect(JSON.stringify(state)).toBe(before);
});
test("different container widths keep equal cells and scrolling preserves exact drop coordinates", () => {
  const { board, draw, hit, state, ui, actions } = fixture();
  state.containers[2].width = 14;
  state.containers[2].height = 14;
  state.items.push({
    ...state.items[1],
    id: "far-rifle",
    containerId: "crate",
    x: 12,
  });
  board.open("inventory");
  board.open("crate");
  draw();
  expect(hit("slot-bag-0-0").rect.w).toBe(48);
  expect(hit("slot-crate-0-0").rect.w).toBe(48);
  expect(hit("item-crate-far-rifle").rect.w).toBeLessThan(92);
  hit("grid-pan-crate").change?.(1);
  draw();
  expect(hit("item-crate-far-rifle").rect.w).toBe(
    hit("item-inventory-gun").rect.w,
  );
  expect(hit("item-crate-far-rifle").rect.h).toBe(
    hit("item-inventory-gun").rect.h,
  );
  const source = hit("item-inventory-gun");
  const destination = hit("slot-crate-10-0").rect;
  source.drag?.(8, 0);
  source.drop?.(destination.x + 5, destination.y + 5);
  expect(actions.moveItem).toHaveBeenCalledWith({
    itemId: "gun",
    containerId: "crate",
    x: 10,
    y: 0,
    rotated: false,
  });
  board.scroll(1000, destination.x, destination.y);
  draw();
  expect(hit("slot-crate-13-13").rect.w).toBe(48);
  board.scroll(-1000, destination.x, destination.y, -1000);
  ui.width = 390;
  draw();
  expect(hit("slot-crate-0-0").rect.w).toBe(48);
  expect(hit("grid-right-crate").disabled).toBe(false);
});
test("ground drop uses an item intent and modal menus cannot consume stale pickup targets", () => {
  const { board, draw, hit, ui, actions } = fixture();
  board.open("inventory");
  draw();
  hit("item-inventory-gun").action?.();
  draw();
  ui.modal = true;
  expect(
    ui.pointerAction({ x: ui.width - 20, y: 300, button: 0, shiftKey: false }),
  ).toBe(false);
  expect(actions.dropItem).not.toHaveBeenCalled();
  ui.modal = false;
  expect(
    ui.pointerAction({ x: ui.width - 20, y: 300, button: 0, shiftKey: false }),
  ).toBe(true);
  expect(actions.dropItem).toHaveBeenCalledWith("gun");
});
test("filters and search dim occupied footprints without changing source data", () => {
  const { board, draw, hit, state } = fixture();
  board.open("inventory");
  draw();
  const before = JSON.stringify(state);
  hit("filter-inventory-Armour").action?.();
  draw();
  expect(hit("item-inventory-gun").disabled).toBe(true);
  hit("filter-inventory-All").action?.();
  hit("search-inventory").edit?.change("frontier");
  draw();
  expect(hit("item-inventory-gun").disabled).toBe(false);
  expect(JSON.stringify(state)).toBe(before);
});
test("compact controls stay in bounds and stats are a separate tab", () => {
  const { board, draw, hit, ui } = fixture();
  ui.width = 390;
  ui.height = 600;
  board.open("inventory");
  draw();
  expect(hit("search-inventory").rect.w).toBeGreaterThan(80);
  expect(hit("filter-inventory-Storage").rect.x).toBeLessThan(390 - 40);
  // A whole backpack fits a phone without panning sideways.
  expect(hit("slot-bag-7-0").rect.w).toBeGreaterThanOrEqual(40);
  expect(ui.hits.some((h) => h.id === "grid-pan-bag")).toBe(false);
  board.toggle("inventory");
  board.open("character");
  draw();
  expect(ui.hits.some((h) => h.id === "character-stat-Overview")).toBe(false);
  hit("character-page-1").action?.();
  draw();
  expect(ui.hits.some((h) => h.id === "character-rotate")).toBe(false);
});
test("storage header exposes Store all only with a world destination and removes duplicated hints", () => {
  const { board, draw, hit, ui, actions } = fixture();
  const labels = vi.spyOn(ui, "text");
  board.open("inventory");
  draw();
  expect(ui.hits.some((h) => h.id === "store-all-bag")).toBe(false);
  board.open("crate");
  draw();
  hit("store-all-bag").action?.();
  expect(actions.storeAll).toHaveBeenCalledWith("bag", "crate");
  expect(
    labels.mock.calls.some(([text]) =>
      /Click to pick up|items ·|Backpack first/.test(text),
    ),
  ).toBe(false);
  board.open("character");
  draw();
  expect(
    ui.hits.some((h) =>
      ["character-body", "character-hair", "character-down"].includes(h.id),
    ),
  ).toBe(false);
  expect(labels.mock.calls.some(([text]) => text.includes("Body & hair"))).toBe(
    false,
  );
});

test("range loss closes storage and removes stale targets", () => {
  const { board, draw, state, ui } = fixture();
  board.open("crate");
  draw();
  state.containers = state.containers.filter((c) => c.id !== "crate");
  draw();
  expect(board.isOpen("crate")).toBe(false);
  expect(ui.hits.some((h) => h.id.startsWith("item-crate-"))).toBe(false);
});
test.each([
  ["medkit", 0, "Use medkit…"],
  ["power-cell", 1, "Recharge equipment…"],
] as const)(
  "opens %s from item actions and quick slots without consuming it",
  (definitionId, slot, label) => {
    const { board, draw, hit, actions, state } = fixture();
    state.items[1] = {
      ...state.items[1],
      id: "supply",
      definitionId,
      quantity: 3,
    };
    state.items.unshift({
      ...state.items[1],
      id: "stored",
      containerId: "crate",
    });
    const before = JSON.stringify(state);
    board.quickSlot(slot, state, false, true);
    expect(actions.openSupply).not.toHaveBeenCalled();
    board.quickSlot(slot, state);
    expect(actions.openSupply).toHaveBeenCalledWith("supply");
    board.open("inventory");
    draw();
    expect(hit("quick-slot-" + slot).label).toContain("review supply");
    hit("quick-slot-" + slot).action?.();
    hit("item-inventory-supply").context?.({
      x: 0,
      y: 0,
      button: 2,
      shiftKey: false,
    });
    draw();
    expect(hit("use-supply").label).toBe(label);
    hit("use-supply").action?.();
    expect(actions.openSupply.mock.calls).toEqual([
      ["supply"],
      ["supply"],
      ["supply"],
    ]);
    expect(actions.equipItem).not.toHaveBeenCalled();
    expect(JSON.stringify(state)).toBe(before);
  },
);
test("a medkit starts from its quick slot, hotbar slot and item menu, and shows its wait", () => {
  const f = fixture();
  const useSupply = vi.fn();
  Object.assign(f.actions, { useSupply });
  const { board, draw, hit, actions, state, ui } = f;
  vi.spyOn(performance, "now").mockReturnValue(1000);
  state.items[1] = { ...state.items[1], id: "kit", definitionId: "medkit" };
  state.hotbar = [{ slot: 2, itemId: "kit" }];
  board.quickSlot(0, state);
  expect(useSupply).toHaveBeenCalledExactlyOnceWith("kit");
  board.open("inventory");
  draw();
  expect(hit("quick-slot-0").label).toContain("use now");
  hit("tool-2").action?.();
  expect(useSupply).toHaveBeenCalledTimes(2);
  expect(actions.activateHotbar).not.toHaveBeenCalled();
  hit("item-inventory-kit").context?.({
    x: 0,
    y: 0,
    button: 2,
    shiftKey: false,
  });
  draw();
  expect(hit("use-supply").label).toBe("Use medkit");
  hit("use-supply").action?.();
  expect(useSupply).toHaveBeenCalledTimes(3);
  expect(board.isOpen()).toBe(false);
  expect(actions.openSupply).not.toHaveBeenCalled();

  state.medkit = { wait: { startedAt: 1000, readyAt: 21000 } };
  board.open("inventory");
  draw();
  for (const id of ["quick-slot-0", "tool-2"])
    expect(hit(id).label).toContain("ready in 20 seconds");
  ui.hits.length = 0;
  vi.spyOn(performance, "now").mockReturnValue(21001);
  draw();
  expect(hit("quick-slot-0").label).not.toContain("ready in");
});
test("storage cannot seed, bind or activate quick supplies, even after transfer", () => {
  const { board, draw, hit, actions, state, ui } = fixture();
  const item = (state.items[1] = {
    ...state.items[1],
    id: "supply",
    definitionId: "medkit",
  });
  board.open("inventory");
  draw();
  hit("item-inventory-supply").action?.();
  board.quickSlot(1, state, true);
  board.quickSlot(1, state);
  expect(actions.openSupply).toHaveBeenCalledWith("supply");
  actions.openSupply.mockClear();
  item.containerId = "crate";
  board.quickSlot(1, state);
  board.open("crate");
  draw();
  expect(hit("quick-slot-0").label).toContain("empty quick slot");
  expect(hit("quick-slot-1").label).toContain("empty quick slot");
  hit("item-crate-supply").action?.();
  board.quickSlot(1, state, true);
  draw();
  expect(hit("quick-slot-1").label).toContain("empty quick slot");
  hit("inventory-error-dismiss").action?.();
  hit("item-crate-supply").context?.({
    x: 0,
    y: 0,
    button: 2,
    shiftKey: false,
  });
  draw();
  expect(ui.hits.some((h) => h.id === "use-supply")).toBe(false);
  expect(actions.openSupply).not.toHaveBeenCalled();
});
test("an action slot takes only what is worn or used", () => {
  const { board, draw, hit, actions, state } = fixture();
  const gun = state.items.find((i) => i.id === "gun")!;
  const press = () => {
    board.open("inventory");
    draw();
    hit("item-inventory-gun").action?.();
    draw();
    hit("tool-2").action?.();
  };
  press();
  expect(actions.assignHotbar).toHaveBeenCalledWith(2, "gun");
  actions.assignHotbar.mockClear();
  gun.definitionId = "alloy-sheet";
  press();
  expect(actions.assignHotbar).not.toHaveBeenCalled();
});
test("hotbar quick slots bind locally without mutating inventory", () => {
  const { board, draw, hit, actions, state } = fixture();
  board.open("inventory");
  draw();
  hit("item-inventory-gun").action?.();
  draw();
  hit("quick-slot-0").action?.();
  board.close();
  board.quickSlot(0, state);
  draw();
  expect(board.isOpen("inventory")).toBe(true);
  expect(actions.equipItem).not.toHaveBeenCalled();
  expect(actions.assignHotbar).not.toHaveBeenCalled();
});
test("no item tooltip while dragging, nor after the drop until the pointer moves", () => {
  const { board, draw, hit, ui, state } = fixture();
  let now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  board.open("inventory");
  draw();
  const texts = vi.spyOn(ui, "text");
  const tooltip = () =>
    texts.mock.calls.some(([t]) => String(t).includes("FRONTIER"));
  const source = hit("item-inventory-gun"),
    target = hit("slot-bag-4-1").rect,
    release = { x: target.x + 5, y: target.y + 5 };
  const pointer = vi.spyOn(ui, "pointerPosition");
  pointer.mockReturnValue({ x: source.rect.x + 8, y: source.rect.y });
  source.drag?.(8, 0);
  ui.hover = "item-inventory-gun";
  pointer.mockReturnValue(release);
  draw();
  expect(tooltip()).toBe(false);
  source.drop?.(release.x, release.y);
  // The server confirms: the carbine now sits under the resting pointer.
  Object.assign(state.items[1], { x: 4, y: 1 });
  state.revision = "2";
  now += 500;
  texts.mockClear();
  draw();
  ui.hover = "item-inventory-gun";
  draw();
  expect(tooltip()).toBe(false);
  pointer.mockReturnValue({ x: release.x + 12, y: release.y + 9 });
  draw();
  expect(tooltip()).toBe(true);
});

test("each shipped revision has a non-empty image crop, including legacy aliases", () => {
  const urls = new Set(INVENTORY_DEFINITIONS.map(inventoryIconUrl));
  expect(new Set(Object.keys(iconCrops))).toEqual(urls);
  for (const [left, top, right, bottom] of Object.values(iconCrops)) {
    expect(left).toBeGreaterThanOrEqual(0);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(right).toBeGreaterThan(left);
    expect(bottom).toBeGreaterThan(top);
  }
  const medkit = INVENTORY_DEFINITIONS.find((d) => d.id === "medkit")!;
  // Older pins name the first pictures, or none: both show the model of today.
  const today = itemModel(medkit)!.icon;
  expect(inventoryIconUrl(medkit)).toBe(today);
  expect(inventoryIconUrl({ ...medkit, iconUrl: undefined })).toBe(today);
  const override = "/assets/crew/custom.png?revision=7";
  expect(inventoryIconUrl({ ...medkit, iconUrl: override })).toBe(override);
});

test("older wardrobe pins reconstruct published URLs without replacing explicit icon revisions", () => {
  for (const part of INVENTORY_DEFINITIONS.filter(
    (d) => d.wardrobeId || d.characterComponentId,
  )) {
    expect(inventoryIconUrl({ ...part, iconUrl: undefined })).toBe(
      part.iconUrl,
    );
    if (part.wardrobeId)
      expect(
        inventoryIconUrl({
          ...part,
          iconUrl: undefined,
          wardrobeId: undefined,
        }),
      ).toBe(part.iconUrl);
    const override = "/assets/crew/custom.png?revision=7";
    expect(inventoryIconUrl({ ...part, iconUrl: override })).toBe(override);
  }
});

function checkSheet(sheet: GearIconSheet) {
  const bytes = readFileSync(
    new URL(
      "../../../assets/runtime/" + sheet.url.slice("/assets/".length),
      import.meta.url,
    ),
  );
  const digest = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  expect(sheet.url).toContain(digest);
  expect(bytes.toString("ascii", 8, 16)).toBe("WEBPVP8X");
  const width = bytes.readUIntLE(24, 3) + 1,
    height = bytes.readUIntLE(27, 3) + 1;
  const mask = readFileSync(
    new URL(
      "../../../assets/runtime/" + sheet.maskUrl.slice("/assets/".length),
      import.meta.url,
    ),
  );
  expect(sheet.maskUrl).toContain(
    createHash("sha256").update(mask).digest("hex").slice(0, 16),
  );
  expect(sheet.channels).toEqual(paintChannels);
  expect(mask.toString("ascii", 8, 16)).toBe("WEBPVP8L");
  const dimensions = mask.readUInt32LE(21);
  expect((dimensions & 16383) + 1).toBe(width);
  expect(((dimensions >>> 14) & 16383) + 1).toBe(height);
  const indices = new Set(Object.values(sheet.cells));
  expect(width).toBe(sheet.columns * sheet.size);
  expect(height).toBe(Math.ceil(indices.size / sheet.columns) * sheet.size);
  expect([...indices].sort((a, b) => a - b)).toEqual(
    Array.from({ length: indices.size }, (_, i) => i),
  );
}

test("the wearable sheets cover every mapped fitting and ship their matching WebP", () => {
  const ids = INVENTORY_DEFINITIONS.filter((d) => {
    const slot = d.equipSlot;
    if (!slot || slot === "hand") return false;
    const id = characterEquipmentFromInventory([
      { definitionId: d.id, equipmentSlot: slot },
    ])[slot];
    return !!id && !!crewStudyEquipment(slot, id);
  }).map((d) => d.id);
  // Two items with the same model share one picture.
  expect(gearIcons.cells["wardrobe-study-eva-medic-back"]).toBe(
    gearIcons.cells["crew-medic-back"],
  );
  expect(
    GEAR_ICON_SHEETS.flatMap((sheet) => Object.keys(sheet.cells)).sort(),
  ).toEqual(ids.sort());
  for (const sheet of GEAR_ICON_SHEETS) checkSheet(sheet);
});

test("one wearable sheet per HUD keeps EVA slots distinct through loading and remount", () => {
  const { ui } = fixture();
  const second = fixture().ui;
  const requested: Icon[] = [];
  class Icon {
    src = "";
    complete = false;
    naturalWidth = 0;
    naturalHeight = 0;
    onload = () => {};
    constructor() {
      requested.push(this);
    }
  }
  vi.stubGlobal("Image", Icon);
  const invalidate = vi.spyOn(ui, "invalidate");
  const remount = vi.spyOn(second, "invalidate");
  const draw = vi.fn();
  ui.ctx.drawImage = draw;
  const pieces = ["pack", "body", "helmet", "boots"].map((part) =>
    INVENTORY_DEFINITIONS.find((d) => d.id === "wardrobe-suit-" + part)!,
  );
  const r = { x: 0, y: 0, w: 68, h: 68 };
  for (const part of pieces) drawInventoryIcon(ui, part, r);
  expect(draw).not.toHaveBeenCalled();
  expect(requested).toHaveLength(1);
  drawInventoryIcon(second, pieces[0], r);
  const other = requested.pop()!;
  other.onload();
  expect(remount).toHaveBeenCalledOnce();
  expect(invalidate).not.toHaveBeenCalled();
  const atlas = requested[0];
  expect(atlas.src).toBe(gearIcons.url);
  atlas.complete = true;
  atlas.naturalWidth = gearIcons.columns * gearIcons.size;
  atlas.naturalHeight =
    gearIcons.size *
    Math.ceil(new Set(Object.values(gearIcons.cells)).size / gearIcons.columns);
  atlas.onload();
  expect(invalidate).toHaveBeenCalledOnce();
  for (const d of pieces) drawInventoryIcon(ui, d, r);
  expect(requested).toHaveLength(1);
  expect(draw).toHaveBeenCalledTimes(4);
  const crops = draw.mock.calls.map(([image, x, y, w, h]) => {
    expect(image).toBe(atlas);
    expect(w).toBe(gearIcons.size);
    expect(h).toBe(gearIcons.size);
    return (y * gearIcons.columns + x) / gearIcons.size;
  });
  expect(new Set(crops).size).toBe(4);
  expect(crops).toEqual(
    pieces.map((d) => gearIcons.cells[d.id as keyof typeof gearIcons.cells]),
  );
  const custom = "/assets/crew/custom.png?revision=7";
  drawInventoryIcon(ui, { ...pieces[2], iconUrl: custom }, r, {
    trim: "#e5cd46",
  });
  expect(requested).toHaveLength(2);
  for (const piece of pieces)
    drawInventoryIcon(ui, piece, r, { trim: "#e5cd46" });
  expect(requested).toHaveLength(3);
  expect(requested.pop()?.src).toBe(gearIcons.maskUrl);
  expect(draw.mock.calls.at(-1)?.[0]).toBe(atlas);
  expect(requested.at(-1)?.src).toBe(custom);
  // An item that is on no sheet brings its own picture.
  const own = "/assets/crew/own.png";
  drawInventoryIcon(ui, { ...pieces[2], id: "on-no-sheet", iconUrl: own }, r);
  expect(requested.at(-1)?.src).toBe(own);
  atlas.naturalWidth = 0;
  draw.mockClear();
  drawInventoryIcon(ui, pieces[2], r);
  expect(draw).not.toHaveBeenCalled();
});

test("a picture that did not load is asked for again, ever less often", () => {
  vi.useFakeTimers();
  const { ui } = fixture();
  const requested: { onerror: () => void }[] = [];
  vi.stubGlobal(
    "Image",
    class {
      complete = true;
      naturalWidth = 0;
      onerror = () => {};
      constructor() {
        requested.push(this);
      }
    },
  );
  const medkit = INVENTORY_DEFINITIONS.find((d) => d.id === "medkit-cuff")!;
  const draw = () =>
    drawInventoryIcon(ui, medkit, { x: 0, y: 0, w: 68, h: 68 });
  try {
    for (const seconds of [2, 4, 8]) {
      const asked = requested.length;
      draw();
      expect(requested).toHaveLength(asked + 1);
      requested.at(-1)!.onerror();
      vi.advanceTimersByTime(seconds * 1000 - 1);
      draw();
      expect(requested).toHaveLength(asked + 1);
      vi.advanceTimersByTime(1);
    }
  } finally {
    vi.useRealTimers();
  }
});

/** Every canvas records the pixel it was last given, so a draw reports its colour. */
function recordPaint() {
  class Loaded {
    src = "";
    complete = true;
    naturalWidth = gearIcons.columns * gearIcons.size;
    naturalHeight = this.naturalWidth;
  }
  vi.stubGlobal("Image", Loaded);
  const surface = () => {
    const canvas = { width: 0, height: 0, pixel: "factory" };
    const ctx = {
      clearRect() {},
      drawImage: (source: { pixel?: string }) => {
        canvas.pixel = source.pixel ?? "factory";
      },
      getImageData: () => ({
        data: new Uint8ClampedArray([1, 0, 255, 255]),
      }),
      putImageData: ({ data }: { data: Uint8ClampedArray }) => {
        canvas.pixel =
          "#" +
          [...data.slice(0, 3)]
            .map((n) => n.toString(16).padStart(2, "0"))
            .join("");
      },
    };
    return Object.assign(canvas, { getContext: () => ctx });
  };
  vi.stubGlobal("document", { createElement: surface });
  vi.stubGlobal("OffscreenCanvas", undefined);
}

test("the basic clothing icon follows the wearer's scheme, and a repaint is not served from the old one", () => {
  const { ui } = fixture();
  recordPaint();
  let shown = "";
  ui.ctx.drawImage = ((source: { pixel?: string }) => {
    shown = source.pixel ?? "factory";
  }) as typeof ui.ctx.drawImage;
  const painted = (id: string, look?: CrewAppearance) => {
    drawInventoryIcon(
      ui,
      INVENTORY_DEFINITIONS.find((d) => d.id === id)!,
      { x: 0, y: 0, w: 60, h: 60 },
      look,
    );
    return shown;
  };
  const suit = "wardrobe-basic-jumpsuit";
  expect(painted(suit)).toBe("factory");
  const scheme = painted(suit, {});
  expect(scheme).toBe(schemeColours({}).suit!.toLowerCase());
  expect(painted(suit, { suit: "#345678" })).toBe("#345678");
  expect(painted(suit, { outfit: "medic" })).toBe(
    schemeColours({ outfit: "medic" }).suit!.toLowerCase(),
  );
  expect(painted(suit, {})).toBe(scheme);
  // The same picture on an item with its own colours stays untouched.
  expect(painted("wardrobe-study-clothing-civilian", {})).toBe("factory");
  // The backpack has a picture of its own, and is repainted for the character who wears it.
  expect(painted("field-pack")).toBe("factory");
  expect(painted("field-pack", { suit: "#345678" })).toBe("#345678");
});

test("a slot and its tooltip show equipped gear in the worn colours, and loose gear in its own", () => {
  const { ui, state, actions } = fixture();
  recordPaint();
  const look = { suit: "#e8e8f0", trim: "#902838", accent: "#282838" };
  const board = createInventoryUI(ui, actions, {
    presets: [],
    selected: () => "crew",
    select: () => {},
    appearance: () => look,
  });
  Object.assign(state.items[0], { definitionId: "wardrobe-suit-pack" });
  Object.assign(state.items[1], { definitionId: "wardrobe-suit-helmet" });
  board.open("character");
  board.open("inventory");
  const colours = (hover: string) => {
    ui.hits = [];
    ui.panels = [];
    ui.hover = hover;
    const seen: string[] = [];
    ui.ctx.drawImage = ((source: { pixel?: string }) => {
      seen.push(source.pixel ?? "factory");
    }) as typeof ui.ctx.drawImage;
    board.draw(state, { x: 0, y: 0, w: 1280, h: 800 }, "Review", () => {});
    return seen.sort();
  };
  colours("");
  // The worn pack in its slot and the loose helmet in the bag.
  expect(colours("")).toEqual([look.suit, "factory"]);
  expect(colours("equip-slot-back")).toEqual([look.suit, look.suit, "factory"]);
  expect(colours("item-inventory-gun")).toEqual([
    look.suit,
    "factory",
    "factory",
  ]);
  // A spare field backpack goes with the player's suit; one from elsewhere keeps its own look.
  Object.assign(state.items[1], { definitionId: "field-pack" });
  expect(colours("")).toEqual([look.suit, look.suit]);
  Object.assign(state.items[1], {
    definitionId: "wardrobe-armor-back-strider-rare",
  });
  expect(colours("")).toEqual([look.suit, "factory"]);
});

test("category totals reflect search but physical usage includes dimmed footprints", () => {
  const { board, draw, hit, ui, actions, state } = fixture();
  state.items.push({
    ...state.items[1],
    id: "cell",
    definitionId: "power-cell",
    x: 4,
    rotated: true,
  });
  const before = JSON.stringify(state);
  const labels = vi.spyOn(ui, "text");
  board.open("inventory");
  draw();
  expect(hit("filter-inventory-All").label).toBe("All, 2, selected");
  hit("search-inventory").edit?.change("  CeLL  ");
  labels.mockClear();
  draw();
  expect(hit("filter-inventory-All").label).toBe("All, 1, selected");
  expect(hit("filter-inventory-Supplies").label).toBe("Supplies, 1");
  expect(hit("item-inventory-gun").disabled).toBe(true);
  expect(labels.mock.calls.some(([text]) => text === "10 / 48")).toBe(true);
  hit("filter-inventory-Tools").action?.();
  hit("view-inventory").action?.();
  draw();
  expect(ui.hits.some((h) => h.id === "item-inventory-cell")).toBe(false);
  hit("reset-filters-inventory").action?.();
  draw();
  expect(hit("filter-inventory-All").label).toBe("All, 2, selected");
  expect(hit("search-inventory").edit?.value).toBe("");
  expect(hit("item-inventory-cell").disabled).toBe(false);
  expect(actions.moveItem).not.toHaveBeenCalled();
  expect(JSON.stringify(state)).toBe(before);
});

test("painting work is bounded by the viewport rather than full storage dimensions", () => {
  const { board, draw, ui, state, hit } = fixture();
  const opens = vi.spyOn(ui.ctx, "beginPath");
  state.containers[2].width = 64;
  state.containers[2].height = 64;
  board.open("crate");
  draw();
  const paths = opens.mock.calls.length;
  expect(ui.hits.some((h) => h.id === "slot-crate-63-63")).toBe(false);
  opens.mockClear();
  state.containers[2].width = 128;
  state.containers[2].height = 128;
  draw();
  expect(opens.mock.calls.length).toBe(paths);
  hit("grid-pan-crate").change?.(1);
  board.scroll(10000);
  draw();
  expect(hit("slot-crate-127-127").rect.w).toBe(48);
  expect(ui.hits.some((h) => h.id === "slot-crate-0-0")).toBe(false);
});

test("shrinking an open inventory keeps the last visible row clear of the action bar", () => {
  const { board, draw, ui, hit } = fixture();
  board.open("inventory");
  draw();
  ui.width = 390;
  ui.height = 640;
  draw();
  const down = hit("inventory-scroll").rect;
  expect(down.y + down.h).toBeLessThan(hit("tool-0").rect.y);
});

test("inventory stack badges follow replicated quantities in both views and operations are opt-in", () => {
  const { ui, board, draw, state, hit } = fixture();
  const open = vi.fn();
  const labels = vi.spyOn(ui, "text");
  const rect = { x: 0, y: 0, w: 1280, h: 800 };
  const paint = (pending = false) => {
    ui.hits = [];
    ui.panels = [];
    labels.mockClear();
    board.draw(
      state,
      rect,
      "Review",
      () => {},
      pending,
      "",
      () => {},
      open,
    );
  };
  board.open("inventory");
  draw();
  expect(ui.hits.some((h) => h.id === "inventory-operations")).toBe(false);
  expect(hit("item-inventory-gun").label).not.toContain("×");
  state.items[1].quantity = 37;
  for (const view of ["slots", "icons"]) {
    if (view === "icons") hit("view-inventory").action?.();
    paint();
    expect(hit("item-inventory-gun").label).toContain("× 37");
    expect(labels.mock.calls.some(([text]) => text === "37")).toBe(true);
  }
  paint(true);
  hit("inventory-operations").action?.();
  expect(open).not.toHaveBeenCalled();
  paint();
  expect(
    hit("inventory-operations").rect.x + hit("inventory-operations").rect.w,
  ).toBeLessThan(hit("inventory-close").rect.x);
  hit("inventory-operations").action?.();
  expect(open).toHaveBeenCalledOnce();
  expect(board.isOpen("inventory")).toBe(true);
  expect(state.items[1].quantity).toBe(37);
});

test("item actions restore keyboard focus, cancel stale revisions and cannot submit twice", () => {
  const { board, ui, state, actions, hit, draw } = fixture();
  board.open("inventory");
  draw();
  const trigger = "item-inventory-gun";
  const inspect = () => {
    ui.keyboard = true;
    ui.focus = trigger;
    hit(trigger).context!({ x: 500, y: 220, button: 2, shiftKey: false });
    draw();
  };
  inspect();
  expect(ui.focus).toBe("equip-item");
  expect(ui.hits.some((h) => h.id === "item-actions-close")).toBe(false);
  (ui as unknown as { actionMenu: { dismiss(): void } }).actionMenu.dismiss();
  expect(ui.focus).toBe(trigger);
  expect(ui.keyboard).toBe(true);
  draw();
  inspect();
  const stale = hit("equip-item").action!;
  state.revision = "2";
  draw();
  expect(ui.hits.some((h) => h.id === "equip-item")).toBe(false);
  stale();
  expect(actions.equipItem).not.toHaveBeenCalled();
  inspect();
  const submit = hit("equip-item").action!;
  submit();
  submit();
  expect(actions.equipItem).toHaveBeenCalledOnce();
});

test("empty slots filter gear and a locker change invalidates the equip request", () => {
  const { board, state, actions, ui, hit } = fixture();
  state.items.push({
    ...state.items[1],
    id: "helmet",
    definitionId: "wardrobe-suit-helmet",
    containerId: "crate",
  });
  state.containers[2].placementId = "locker";
  const paint = (connected = true, pending = false) => {
    ui.hits = [];
    ui.panels = [];
    board.draw(
      state,
      { x: 0, y: 0, w: 1280, h: 800 },
      "Andrea",
      () => {},
      pending,
      "",
      undefined,
      undefined,
      { connected, location: "On deck" },
    );
  };
  board.open("character");
  paint();
  hit("equip-slot-helmet").action?.();
  paint();
  expect(ui.hits.some((h) => h.id === "gear-equip-gun")).toBe(false);
  // Clothes change places without a question; the row names the place.
  expect(hit("gear-equip-helmet").confirmation).toBeUndefined();
  const before = hit("gear-equip-helmet").action;
  paint(false);
  expect(hit("gear-equip-helmet").disabled).toBe(true);
  paint(true, true);
  expect(hit("gear-equip-helmet").disabled).toBe(true);
  state.revision = "2";
  paint();
  before?.();
  expect(actions.equipItem).not.toHaveBeenCalled();
  hit("gear-equip-helmet").action?.();
  expect(actions.equipItem).toHaveBeenCalledWith("helmet");
  hit("gear-clear").action?.();
  paint();
  hit("gear-equip-gun").action?.();
  expect(actions.equipItem).toHaveBeenCalledWith("gun");
  state.containers[2].placementId = "ground:item";
  paint();
  expect(ui.hits.some((h) => h.id === "gear-equip-helmet")).toBe(false);
});

test("live vitals use the actor reading and never render study XP", () => {
  const { board, ui, hit, state, draw } = fixture();
  const text = vi.spyOn(ui, "text"),
    openSuit = vi.fn();
  board.open("character");
  draw();
  hit("character-page-1").action?.();
  ui.hits = [];
  board.draw(
    state,
    { x: 0, y: 0, w: 1280, h: 800 },
    "Andrea",
    () => {},
    false,
    "",
    undefined,
    undefined,
    {
      connected: true,
      health: { health: 73, maxHealth: 125 },
      location: "On deck",
      openSuit,
    },
  );
  const labels = text.mock.calls.map((call) => call[0]);
  expect(labels).toContain("73 / 125");
  expect(labels).toContain("Armour reduction");
  expect(labels).toContain("In hand");
  expect(labels.join(" ")).not.toMatch(/Suit readings|EVA SUIT|Mag boots|Gear/);
  expect(labels.join(" ")).not.toMatch(/LEVEL 12|XP|386|480|RESISTANCES/);
  expect(ui.hits.some((h) => h.id === "character-suit")).toBe(false);
});

test("idle backpack skips empty focus stops until placing an item", () => {
  const { board, draw, hit } = fixture();
  board.open("inventory");
  draw();
  expect(hit("slot-bag-4-1").disabled).toBe(true);
  hit("item-inventory-gun").action?.();
  draw();
  expect(hit("slot-bag-4-1").disabled).toBe(false);
});

test("a sparse locker can be entered even when all matches are offscreen, scrolled and filtered", () => {
  const { ui, board, draw, state, hit } = fixture();
  ui.width = 360;
  ui.height = 640;
  ui.keyboard = true;
  state.containers[2].width = 18;
  state.containers[2].height = 22;
  const kit = {
    ...state.items[1],
    id: "a",
    definitionId: "medkit",
    containerId: "crate",
    x: 11,
    y: 9,
  };
  state.items.push(
    { ...kit, id: "b", x: 16, y: 9 },
    { ...kit, id: "c", x: 16, y: 19 },
    kit,
  );
  board.open("crate");
  draw();
  expect(ui.hits.some((h) => h.id.startsWith("item-crate-"))).toBe(false);
  hit("grid-entry-crate").grid!.enter(false);
  draw();
  expect(ui.focus).toBe("item-crate-a");
  hit(ui.focus).grid!.key("ArrowRight");
  draw();
  expect(ui.focus).toBe("item-crate-b");
  hit(ui.focus).grid!.key("ArrowDown");
  draw();
  expect(ui.focus).toBe("item-crate-c");
  expect(hit(ui.focus).rect).toMatchObject({ w: 92, h: 92 });
  hit(ui.focus).grid!.key("Home");
  draw();
  expect(ui.focus).toBe("item-crate-a");
  board.scroll(-Infinity);
  draw();
  hit("filter-crate-Armour").action?.();
  draw();
  expect(ui.hits.some((h) => h.grid)).toBe(false);
});

test("a held item uses real grid positions across panes, rotates, refuses overlap and cancels to source", () => {
  const { ui, board, draw, state, hit, actions } = fixture();
  ui.keyboard = true;
  state.items.push({
    ...state.items[1],
    id: "other",
    containerId: "crate",
    definitionId: "medkit",
  });
  board.open("inventory");
  board.open("crate");
  draw();
  hit("grid-entry-inventory").grid!.enter(false);
  draw();
  const intent = (code: string) => {
    expect(hit(ui.focus).grid!.key(code)).toBe(true);
    draw();
  };
  intent("Space");
  expect(ui.focus).toBe("slot-bag-0-0");
  intent("Tab");
  expect(ui.focus).toBe("slot-crate-0-0");
  hit(ui.focus).action?.();
  expect(actions.moveItem).not.toHaveBeenCalled();
  intent("Escape");
  expect(ui.focus).toBe("item-inventory-gun");
  expect(ui.holding).toBe(false);
  intent("Space");
  intent("Tab");
  intent("KeyR");
  intent("ArrowRight");
  intent("ArrowRight");
  expect(ui.focus).toBe("slot-crate-2-0");
  hit(ui.focus).action?.();
  expect(actions.moveItem).toHaveBeenCalledExactlyOnceWith({
    itemId: "gun",
    containerId: "crate",
    x: 2,
    y: 0,
    rotated: true,
  });
});

test("carrying from icons uses physical coordinates and ignores a removed locker", () => {
  const { ui, board, draw, state, hit, actions } = fixture();
  ui.keyboard = true;
  state.items[1].x = 2;
  state.items[1].y = 1;
  board.open("inventory");
  board.open("crate");
  draw();
  hit("view-inventory").action?.();
  draw();
  hit("grid-entry-inventory").grid!.enter(false);
  hit(ui.focus).grid!.key("Space");
  draw();
  expect(ui.focus).toBe("slot-bag-2-1");
  hit(ui.focus).grid!.key("Tab");
  draw();
  const old = hit(ui.focus);
  state.containers = state.containers.filter((c) => c.id !== "crate");
  draw();
  old.action?.();
  expect(actions.moveItem).not.toHaveBeenCalled();
  expect(board.isOpen("crate")).toBe(false);
});

test("keyboard details yield to the second grid without hiding the active item hint", () => {
  const { ui, board, draw } = fixture();
  ui.keyboard = true;
  board.open("inventory");
  draw();
  ui.focus = "item-inventory-gun";
  const text = vi.spyOn(ui, "text");
  const hasDetails = () =>
    text.mock.calls.some(([s]) => String(s) === "Damage");
  draw();
  expect(hasDetails()).toBe(true);
  board.open("crate");
  text.mockClear();
  draw();
  expect(hasDetails()).toBe(false);
  expect(text.mock.calls.some(([s]) => String(s).includes("Arrows move"))).toBe(
    true,
  );
});

test("a held item can cycle through all three open grids in stacking order", () => {
  const { board, ui, state, draw, hit } = fixture();
  state.containers.push({ ...state.containers[2], id: "second" });
  ui.keyboard = true;
  for (const id of ["inventory", "crate", "second"]) board.open(id);
  draw();
  hit("grid-entry-inventory").grid!.enter(false);
  draw();
  hit(ui.focus).grid!.key("Space");
  draw();
  for (const id of ["crate", "second", "bag", "crate"]) {
    hit(ui.focus).grid!.key("Tab");
    draw();
    expect(ui.focus).toBe("slot-" + id + "-0-0");
  }
});

test.each([false, true])(
  "a lost keyboard transfer restores a real focus target in the front pane (empty %s)",
  (empty) => {
    const { ui, state, board, hit, actions, draw } = fixture();
    ui.keyboard = true;
    ui.width = 1024;
    ui.height = 720;
    if (!empty)
      state.items.push({
        ...state.items[1],
        id: "kit",
        definitionId: "medkit",
        x: 4,
        containerId: "crate",
      });
    board.open("crate");
    board.open("inventory");
    draw();
    hit("grid-entry-inventory").grid!.enter(false);
    draw();
    hit(ui.focus).grid!.key("Space");
    draw();
    hit(ui.focus).grid!.key("Tab");
    draw();
    hit(ui.focus).action?.();
    expect(ui.focus).toBe("item-crate-gun");
    // The response can arrive after the replica already removed the lost item.
    state.items = state.items.filter((i) => i.id !== "gun");
    state.revision = "2";
    board.draw(
      state,
      { x: 0, y: 0, w: 1024, h: 720 },
      "Review",
      () => {},
      true,
    );
    expect(ui.focus).toBe("item-crate-gun");
    ui.modal = true;
    draw();
    expect(ui.focus).toBe("item-crate-gun");
    ui.modal = false;
    draw();
    expect(ui.focus).toBe(empty ? "filter-crate-All" : "item-crate-kit");
    expect(hit(ui.focus).disabled).toBeFalsy();
    expect(hit(ui.focus).rect.w).toBeGreaterThan(0);
    expect(actions.moveItem).toHaveBeenCalledTimes(1);
  },
);

test("storage and backpack share smaller desktops in either order and still accept manual placement", () => {
  for (const order of [
    ["inventory", "crate"],
    ["crate", "inventory"],
  ]) {
    const { ui, board, hit, draw } = fixture();
    ui.width = 1024;
    order.forEach((id) => board.open(id));
    for (const width of [1024, 390, 948, 830, 1280, 1024]) {
      ui.width = width;
      draw();
      const a = hit("crate-surface").rect;
      const b = hit("inventory-surface").rect;
      if (width === 390) {
        expect(a.w).toBe(374);
        expect(b.w).toBe(374);
      } else {
        const [left, right] = order[0] === "crate" ? [a, b] : [b, a];
        expect(left.x).toBe(8);
        expect(left.x + left.w + 14).toBe(right.x);
        expect(right.x + right.w).toBeLessThanOrEqual(width - 8);
        expect(Math.min(a.w, b.w)).toBeGreaterThanOrEqual(400);
      }
    }
    const before = hit("crate-surface").rect.x;
    const dx = before === 8 ? 35 : -35;
    hit("crate-title").drag?.(dx, 0);
    draw();
    expect(hit("crate-surface").rect.x).toBe(before + dx);
    board.toggle("inventory");
    draw();
    expect(hit("crate-surface").rect.w).toBe(440);
  }
});

test.each([
  [360, 640],
  [390, 640],
  [1024, 720],
])(
  "locker equip conflicts leave character tabs and gear actions clear at %i × %i",
  (width, height) => {
    const { board, ui, state, hit, actions } = fixture();
    ui.width = width;
    ui.height = height;
    state.containers[2].scopedCargo = true;
    for (const part of ["body", "boots"])
      state.items.push({
        ...state.items[1],
        id: part,
        definitionId: "wardrobe-suit-" + part,
        containerId: "crate",
        equipmentSlot: "",
      });
    const dismiss = vi.fn();
    const draw = (error = "") => {
      ui.hits = [];
      ui.panels = [];
      board.draw(
        state,
        { x: 0, y: 0, w: width, h: height },
        "Kai",
        () => {},
        false,
        error,
        dismiss,
        undefined,
        { connected: true, location: "Aboard" },
      );
    };
    board.open("character");
    draw();
    hit("equip-slot-gloves").action?.();
    draw();
    hit("gear-clear").action?.();
    draw();
    hit("gear-type-Outfit").action?.();
    draw();
    const first = hit("gear-equip-body").rect;
    draw("Inventory changed. Check the current items before trying again.");
    const close = hit("inventory-error-dismiss");
    const notice = { y: close.rect.y - 8 };
    const sheet = hit("character-surface").rect;
    expect(close.rect.y + close.rect.h).toBeLessThan(sheet.y + sheet.h);
    expect(hit("gear-equip-body").rect).toEqual(first);
    expect(hit("gear-equip-boots").action).toBeDefined();
    for (const h of ui.hits.filter(
      (h) => h.id.startsWith("character-page-") || h.id.startsWith("gear-"),
    ))
      expect(h.rect.y + h.rect.h).toBeLessThanOrEqual(notice.y);
    close.action?.();
    expect(dismiss).toHaveBeenCalledOnce();
    expect(actions.equipItem).not.toHaveBeenCalled();
    draw();
    expect(ui.hits.some((h) => h.id === "inventory-error-dismiss")).toBe(false);
  },
);

test("off-screen scrolled grid cells and icon rows are culled while partially-visible edge cells remain drawn and interactive", () => {
  const { board, ui, state, hit, draw, actions } = fixture();
  state.containers[2].width = 6;
  state.containers[2].height = 24;
  state.items.push(
    {
      id: "top-medkit",
      definitionId: "medkit",
      containerId: "crate",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
    },
    {
      id: "mid-medkit",
      definitionId: "medkit",
      containerId: "crate",
      equipmentSlot: "",
      x: 2,
      y: 8,
      rotated: false,
    },
    {
      id: "bot-medkit",
      definitionId: "medkit",
      containerId: "crate",
      equipmentSlot: "",
      x: 0,
      y: 22,
      rotated: false,
    },
  );
  board.open("crate");
  draw();
  const view = hit("crate-scroll").rect;
  const viewTop = view.y;
  const viewBottom = view.y + view.h;

  // Scroll into the middle of the 24-row grid with a partial-row offset so an edge row is partially visible.
  const firstRowY = hit("slot-crate-0-0").rect.y;
  const scrollToMid = firstRowY - viewTop + 8 * 48 - 20;
  board.scroll(scrollToMid);

  const drawnSlots = new Set<string>();
  const origFill = ui.ctx.fill;
  let strokeCalls = 0;
  ui.ctx.stroke = () => {
    strokeCalls++;
  };
  draw();
  ui.ctx.fill = origFill;

  for (const h of ui.hits) {
    if (h.id.startsWith("slot-crate-")) drawnSlots.add(h.id);
  }
  // Top rows (0..6) and bottom rows (20..23) are completely off-screen and culled.
  expect(drawnSlots.has("slot-crate-0-0")).toBe(false);
  expect(drawnSlots.has("slot-crate-0-5")).toBe(false);
  expect(drawnSlots.has("slot-crate-0-23")).toBe(false);
  expect(ui.hits.some((h) => h.id === "item-crate-top-medkit")).toBe(false);
  expect(ui.hits.some((h) => h.id === "item-crate-bot-medkit")).toBe(false);

  // Partially-visible top edge row (row 7, clipped at viewTop) and middle item (row 8) remain visible and interactive.
  expect(drawnSlots.has("slot-crate-0-7")).toBe(true);
  expect(hit("slot-crate-0-7").rect.y).toBe(viewTop);
  expect(hit("slot-crate-0-7").rect.h).toBeLessThan(48);
  expect(hit("slot-crate-0-7").rect.h).toBeGreaterThan(0);

  const midHit = hit("item-crate-mid-medkit");
  expect(midHit.rect.y + midHit.rect.h).toBeLessThanOrEqual(viewBottom);
  midHit.action?.();
  draw();
  expect(ui.holding).toBe(true);
  hit("slot-crate-0-8").action?.();
  expect(actions.moveItem).toHaveBeenCalledWith({
    itemId: "mid-medkit",
    containerId: "crate",
    x: 0,
    y: 8,
    rotated: false,
  });
  expect(strokeCalls).toBeGreaterThan(0);

  // Switch back to top, then test Icons view culling with 80 items.
  board.scroll(-10000);
  draw();
  for (let i = 0; i < 80; i++) {
    state.items.push({
      id: `bulk-${i}`,
      definitionId: "medkit",
      containerId: "crate",
      equipmentSlot: "",
      x: i % 6,
      y: Math.floor(i / 6),
      rotated: false,
    });
  }
  hit("view-crate").action?.();
  draw();
  expect(ui.hits.some((h) => h.id === "item-crate-bulk-0")).toBe(true);
  const visibleAtTop = ui.hits.filter((h) =>
    h.id.startsWith("item-crate-bulk-"),
  ).length;
  expect(visibleAtTop).toBeLessThan(80);
  board.scroll(10000);
  draw();
  expect(ui.hits.some((h) => h.id === "item-crate-bulk-0")).toBe(false);
  expect(ui.hits.some((h) => h.id === "item-crate-bulk-79")).toBe(true);
});

test("pre-scaled inventory icon cache reuses offscreen bitmaps per image, crop, size, and DPR", () => {
  const { ui } = fixture();
  let scale = 1;
  ui.ctx.getTransform = () =>
    ({ a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 }) as DOMMatrix;
  const targetDrawImage = vi.fn();
  ui.ctx.drawImage = targetDrawImage;

  const offscreens: {
    width: number;
    height: number;
    drawImage: ReturnType<typeof vi.fn>;
  }[] = [];
  class FakeOffscreenCanvas {
    readonly drawImage = vi.fn();
    constructor(
      public width: number,
      public height: number,
    ) {
      offscreens.push({ width, height, drawImage: this.drawImage });
    }
    getContext(kind: string) {
      return kind === "2d"
        ? {
            imageSmoothingEnabled: false,
            imageSmoothingQuality: "low",
            drawImage: this.drawImage,
          }
        : null;
    }
  }
  vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);

  const loaded: {
    src: string;
    complete: boolean;
    naturalWidth: number;
    naturalHeight: number;
    onload: () => void;
  }[] = [];
  class FakeImage {
    src = "";
    complete = true;
    naturalWidth = 256;
    naturalHeight = 256;
    onload = () => {};
    constructor() {
      loaded.push(this);
    }
  }
  vi.stubGlobal("Image", FakeImage);

  const medkit = INVENTORY_DEFINITIONS.find((d) => d.id === "medkit")!;
  const rect = { x: 0, y: 0, w: 48, h: 48 };
  for (let i = 0; i < 4; i++) {
    drawInventoryIcon(ui, medkit, rect);
  }
  expect(offscreens).toHaveLength(1);
  expect(offscreens[0].drawImage).toHaveBeenCalledTimes(1);
  expect(targetDrawImage).toHaveBeenCalledTimes(4);
  expect(targetDrawImage.mock.calls[0][0]).toBeInstanceOf(FakeOffscreenCanvas);

  // Different DPR allocates a separate high-res pre-scaled bitmap.
  scale = 2;
  drawInventoryIcon(ui, medkit, rect);
  expect(offscreens).toHaveLength(2);
  expect(offscreens[1].width).toBeGreaterThan(offscreens[0].width);
  expect(offscreens[1].height).toBeGreaterThan(offscreens[0].height);

  // Matching physical dimensions (96px @ 1x == 48px @ 2x) shares the cached bitmap;
  // a genuinely distinct physical size (72px @ 1x) allocates a new entry.
  scale = 1;
  drawInventoryIcon(ui, medkit, { x: 0, y: 0, w: 96, h: 96 });
  expect(offscreens).toHaveLength(2);
  drawInventoryIcon(ui, medkit, { x: 0, y: 0, w: 72, h: 72 });
  expect(offscreens).toHaveLength(3);
});

test("drawItemTooltip wraps title and description once without duplicate measureText passes", () => {
  const { ui } = fixture();
  const measureSpy = vi.fn((text: string) => ({ width: text.length * 7 }));
  ui.ctx.measureText =
    measureSpy as unknown as CanvasRenderingContext2D["measureText"];
  const textSpy = vi.spyOn(ui, "text");
  const carbine = INVENTORY_DEFINITIONS.find((d) => d.id === "carbine")!;

  drawItemTooltip(
    ui,
    carbine,
    { x: 40, y: 40, w: 80, h: 80 },
    {
      icon: () => {},
    },
  );
  const firstCalls = measureSpy.mock.calls.length;
  // Each unique prefix in title/description is measured once (never twice for height + render).
  const firstMeasuredStrings = measureSpy.mock.calls.map(([s]) => String(s));
  expect(firstCalls).toBeGreaterThan(0);
  expect(new Set(firstMeasuredStrings).size).toBe(firstMeasuredStrings.length);
  expect(textSpy.mock.calls.some(([t]) => /carbine/i.test(String(t)))).toBe(
    true,
  );

  // A second repaint of the same tooltip hits CanvasUI's text-metrics cache (0 measureText calls).
  measureSpy.mockClear();
  drawItemTooltip(
    ui,
    carbine,
    { x: 40, y: 40, w: 80, h: 80 },
    {
      icon: () => {},
    },
  );
  expect(measureSpy).not.toHaveBeenCalled();
});

test("a machine output uses the live, clipped backpack cells and respects the entire footprint", () => {
  const { board, draw, hit, ui, state, actions } = fixture();
  const [pack] = state.containers;
  pack.scale = 0.75;
  pack.slotFilter = (x, y) =>
    x === 5 && y === 1 ? { disabled: true } : undefined;
  board.open("inventory");
  const output = { id: "ore-output", definitionId: "iron-ore", quantity: 42 };
  function paint() {
    draw();
    drawTransferSlot(
      ui,
      { x: 1080, y: 100, w: 72, h: 72 },
      {
        id: "smelter-output",
        label: "Collect",
        stack: output,
        draggable: true,
      },
    );
  }
  function deposit(x: number, y: number, repaint = true) {
    paint();
    const item = hit("smelter-output");
    item.drag!(8, 0);
    if (repaint) paint();
    const { rect } = hit("slot-bag-" + x + "-" + y);
    expect(rect.w).toBe(36);
    item.drop!(rect.x + 5, rect.y + 5);
  }
  deposit(0, 1);
  deposit(5, 1);
  expect(actions.receiveStack).not.toHaveBeenCalled();
  deposit(4, 1, false);
  expect(actions.receiveStack).toHaveBeenCalledExactlyOnceWith(
    output,
    "bag",
    4,
    1,
  );
  expect(state.items).toHaveLength(2);
});
test("a rotated backpack tool can be dropped into a filtered service window without becoming a ground drop", () => {
  const { board, draw, hit, ui, actions } = fixture();
  board.open("inventory");
  draw();
  const send = vi.fn();
  const gun = hit("item-inventory-gun");
  gun.drag!(9, 0);
  board.rotate();
  draw();
  drawTransferSlot(
    ui,
    { x: 1080, y: 100, w: 72, h: 72 },
    { id: "service-input", label: "Tool", allow: ["carbine"], receive: send },
  );
  gun.drop!(1090, 110);
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      id: "gun",
      definitionId: "carbine",
      width: 4,
      height: 2,
    }),
  );
  expect(actions.dropItem).not.toHaveBeenCalled();
  expect(ui.holding).toBe(false);
});

test("repair stock moves only between the live bay and a free carried cell", () => {
  const { board, draw, hit, ui, state, actions } = fixture();
  const bay = {
    deviceId: "bench",
    revision: 7n,
    enabled: true,
    canTransfer: true,
    patchCapacity: 64,
    stockJson: '{"patch-kit":2}',
    manufacturing: "",
    remainingMs: 0,
  };
  state.repairBays = [bay];
  expect(board.openRepairStock("bench", state)).toBe(true);
  draw();
  const slot = () => hit("repair-stock:bench-patch-kit");
  const drop = (x: number, y: number, stale = false) => {
    const origin = slot();
    origin.drag!(7, 0);
    if (stale) bay.revision++;
    draw();
    const cell = hit("slot-bag-" + x + "-" + y).rect;
    origin.drop!(cell.x + 6, cell.y + 6);
  };
  drop(0, 0);
  drop(6, 1, true);
  expect(actions.transferRepairStock).not.toHaveBeenCalled();
  drop(6, 1);
  expect(actions.transferRepairStock).toHaveBeenCalledExactlyOnceWith({
    deviceId: "bench",
    expectedRevision: 8n,
    expectedInventoryRevision: 1n,
    definitionId: "patch-kit",
    quantity: 2,
    containerId: "bag",
    itemId: "",
    x: 6,
    y: 1,
  });
  expect(actions.receiveStack).not.toHaveBeenCalled();
  expect(bay.stockJson).toBe('{"patch-kit":2}');
  bay.canTransfer = false;
  draw();
  expect(ui.hits.some((h) => h.id.startsWith("repair-stock:"))).toBe(false);
  expect(board.openRepairStock("bench", state)).toBe(false);
});

test("one tap can feed or withdraw stock on a phone without opening a second pane", () => {
  const { board, draw, hit, ui, state, actions } = fixture();
  ui.width = 375;
  state.repairBays = [
    {
      deviceId: "a",
      revision: 1n,
      enabled: true,
      canTransfer: true,
      patchCapacity: 64,
      stockJson: '{"alloy-sheet":3}',
      manufacturing: "patch-kit",
      remainingMs: 3000,
    },
  ];
  state.items.push({
    ...state.items[1],
    id: "sheets",
    definitionId: "alloy-sheet",
    quantity: 4,
    x: 5,
  });
  board.openRepairStock("a", state);
  draw();
  expect(board.isOpen("inventory")).toBe(false);
  const load = hit("repair-stock:a-alloy-sheet-load");
  expect(load.disabled).toBe(false);
  load.action!();
  expect(actions.transferRepairStock).toHaveBeenCalledWith(
    expect.objectContaining({ itemId: "sheets", quantity: 4 }),
  );
  const take = hit("repair-stock:a-alloy-sheet-take");
  expect(take.rect.x + take.rect.w).toBeLessThanOrEqual(375);
  take.action!();
  expect(actions.transferRepairStock).toHaveBeenCalledWith(
    expect.objectContaining({ itemId: "", quantity: 1, containerId: "" }),
  );
});

test("the fabricator only accepts a matching, carried stack that fits in its reserve", () => {
  const { state, board, draw, actions, hit } = fixture();
  const bay = {
    deviceId: "a",
    revision: 2n,
    canTransfer: true,
    enabled: true,
    manufacturing: "",
    remainingMs: 0,
    patchCapacity: 64,
    stockJson: '{"alloy-sheet":62}',
  };
  state.repairBays = [bay];
  state.items.push({
    ...state.items[1],
    id: "sheets",
    definitionId: "alloy-sheet",
    quantity: 3,
    x: 5,
  });
  board.openRepairStock("a", state);
  function drag(item: string, part: string) {
    draw();
    const origin = hit("item-inventory-" + item);
    origin.drag!(6, 0);
    draw();
    const box = hit("repair-stock:a-" + part).rect;
    origin.drop!(box.x + 2, box.y + 2);
  }
  drag("gun", "alloy-sheet");
  drag("sheets", "pressure-seal");
  drag("sheets", "alloy-sheet");
  expect(actions.transferRepairStock).not.toHaveBeenCalled();
  expect(actions.moveItem).not.toHaveBeenCalled();
  bay.stockJson = '{"alloy-sheet":61}';
  drag("sheets", "alloy-sheet");
  expect(actions.transferRepairStock).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      itemId: "sheets",
      quantity: 3,
      definitionId: "alloy-sheet",
    }),
  );
});

test("a phone on its side keeps the whole grid in view beside the controls", () => {
  const { board, draw, hit, ui } = fixture();
  ui.width = 844;
  ui.height = 390;
  board.open("inventory");
  draw();
  const last = hit("slot-bag-7-5").rect;
  expect(last.w).toBe(48);
  expect(last.y + last.h).toBeLessThanOrEqual(390 - 16);
  const search = hit("search-inventory").rect;
  expect(search.x + search.w).toBeLessThan(hit("slot-bag-0-0").rect.x);
});

test("touch brings rotate, details and put back to a picked-up item instead of a hover card", () => {
  const { board, draw, hit, ui, actions } = fixture();
  ui.width = 390;
  ui.height = 844;
  ui.pointerType = "touch";
  const text = vi.spyOn(ui, "text");
  const says = (line: string) =>
    text.mock.calls.some(([value]) => String(value) === line);
  board.open("inventory");
  ui.hover = "item-inventory-gun";
  draw();
  expect(says("Damage")).toBe(false);
  hit("item-inventory-gun").action?.();
  draw();
  const surface = hit("inventory-surface").rect;
  for (const id of ["held-rotate", "held-details", "held-cancel"]) {
    const r = hit(id).rect;
    expect(Math.min(r.w, r.h)).toBeGreaterThanOrEqual(44);
    expect(r.y + r.h).toBeLessThan(surface.y + surface.h);
  }
  // With no finger down there is no place to preview yet.
  expect(says("Tap where it goes")).toBe(true);
  expect(
    text.mock.calls.some(([value]) => String(value).startsWith("Store in")),
  ).toBe(false);
  hit("held-rotate").action?.();
  draw();
  hit("held-details").action?.();
  draw();
  expect(ui.holding).toBe(false);
  expect(says("Damage")).toBe(true);
  hit("item-details-close").action?.();
  text.mockClear();
  draw();
  expect(says("Damage")).toBe(false);
  expect(actions.moveItem).not.toHaveBeenCalled();
});

test("a filter that matches nothing says so and clears in one press", () => {
  const { board, draw, hit, ui } = fixture();
  board.open("inventory");
  draw();
  hit("search-inventory").edit?.change("zzz");
  draw();
  hit("reset-filters-inventory").action?.();
  draw();
  expect(ui.hits.some((h) => h.id === "reset-filters-inventory")).toBe(false);
  expect(hit("item-inventory-gun").disabled).toBe(false);
});

test("Strip It is in the menu of gear once learned, one material or a choice, and asks first", () => {
  const { state, board, draw, actions, hit, ui } = fixture();
  state.items[1] = {
    ...state.items[1],
    id: "vest",
    definitionId: "crew-security-shoulders",
  };
  const run = vi.fn();
  board.open("inventory");
  const offers = () => {
    draw();
    const { rect, context } = hit("item-inventory-vest");
    context!({ x: rect.x + 4, y: rect.y + 4, button: 2, shiftKey: false });
    draw();
    return ui.hits.filter((h) => h.label?.startsWith("Take apart"));
  };
  expect(offers()).toEqual([]);
  Object.assign(actions, { takeApart: { choose: false, run } });
  expect(offers()).toHaveLength(1);
  Object.assign(actions, { takeApart: { choose: true, run } });
  const all = offers();
  expect(all.length).toBeGreaterThan(1);
  const asked = vi.spyOn(ui, "openDialog");
  all.find(({ label }) => /pressure seal/i.test(label!))!.action!();
  expect(run).not.toHaveBeenCalled();
  asked.mock.lastCall![0].onAccept!();
  expect(run).toHaveBeenCalledExactlyOnceWith("vest", "pressure-seal");
});

test("Field Bench is in the menu of a material, and says what else it needs", () => {
  const { state, board, draw, actions, hit, ui } = fixture();
  const loose = (id: string, definitionId: string, x: number) => ({
    ...state.items[1],
    ...{ id, definitionId, x, y: 0, quantity: 1 },
  });
  state.items[1] = loose("sheet", "alloy-sheet", 0);
  const fieldBench = vi.fn();
  Object.assign(actions, { fieldBench });
  board.open("inventory");
  const offer = () => {
    draw();
    const { rect, context } = hit("item-inventory-sheet");
    context!({ x: rect.x + 4, y: rect.y + 4, button: 2, shiftKey: false });
    draw();
    return ui.hits.find((h) => h.label?.startsWith("Make 2"))!;
  };
  expect(offer().disabled).toBe(true);
  state.items.push(loose("seal", "pressure-seal", 5));
  const ready = offer();
  expect(ready.disabled).toBeFalsy();
  ready.action!();
  expect(fieldBench).toHaveBeenCalledExactlyOnceWith("patch-kit");
});

test("a silencer goes on a gun by dropping it there, and comes off through the menu of the gun", () => {
  const { state, board, draw, actions, hit, ui } = fixture();
  const loose = (id: string, definitionId: string, x: number, y = 0) => ({
    ...state.items[1],
    id,
    definitionId,
    x,
    y,
  });
  state.items[1] = loose("gun", "postern-ballistic", 0);
  state.items.push(
    loose("short", "silencer-short", 5),
    loose("long", "silencer-long", 5, 2),
  );
  const rolls = new Map([["gun", { silenced: false }]]);
  setItemPresentationSource({
    item: ({ definitionId }) =>
      INVENTORY_DEFINITIONS.find((d) => d.id === definitionId),
    weapon: ({ definitionId }) => LAB_WEAPONS[definitionId],
    roll: ({ id }) => rolls.get(id!) as never,
  });
  try {
    board.open("inventory");
    const drag = (id: string) => {
      draw();
      const origin = hit("item-inventory-" + id);
      origin.drag!(7, 0);
      draw();
      const { x, y } = hit("item-inventory-gun").rect;
      origin.drop!(x + 6, y + 6);
    };
    drag("long");
    expect(actions.fitSilencer).not.toHaveBeenCalled();
    drag("short");
    expect(actions.fitSilencer).toHaveBeenCalledExactlyOnceWith("gun", "short");
    expect(actions.moveItem).not.toHaveBeenCalled();

    const menu = (id: string) => {
      draw();
      const { rect, context } = hit("item-inventory-" + id);
      context!({
        x: rect.x + 4,
        y: rect.y + 4,
        button: 2,
        shiftKey: false,
      });
      draw();
      return ui.hits.filter((h) => /silencer|fit/i.test(h.label ?? ""));
    };
    menu("gun").find((h) => h.label === "Fit silencer")!.action!();
    expect(actions.fitSilencer).toHaveBeenLastCalledWith("gun", "short");
    rolls.set("gun", { silenced: true });
    menu("gun").find((h) => h.label === "Take silencer off")!.action!();
    expect(actions.fitSilencer).toHaveBeenLastCalledWith("gun");
    // On already: another one is not taken.
    actions.fitSilencer.mockClear();
    drag("short");
    expect(actions.fitSilencer).not.toHaveBeenCalled();
  } finally {
    setItemPresentationSource(null);
  }
});

test("an item above the player's level says so and cannot be put on", () => {
  const { state, board, draw, actions, hit, ui } = fixture();
  state.items[1] = {
    ...state.items[1],
    id: "boots",
    definitionId: "wardrobe-epic-ridgeline-boots",
  };
  let level = 5;
  setItemPresentationSource({
    item: ({ definitionId }) =>
      INVENTORY_DEFINITIONS.find((d) => d.id === definitionId),
    weapon: ({ definitionId }) => LAB_WEAPONS[definitionId],
    roll: ({ id }) =>
      id === "boots"
        ? {
            ...{ quality: "uncommon" as const, itemLevel: 6 },
            ...{ points: { health: 40, medicine: 10 }, makerName: "" },
          }
        : undefined,
    level: () => level,
  });
  try {
    board.open("inventory");
    const equip = () => {
      draw();
      const { rect, context } = hit("item-inventory-boots");
      context!({ x: rect.x + 4, y: rect.y + 4, button: 2, shiftKey: false });
      draw();
      return hit("equip-item");
    };
    expect(equip()).toMatchObject({
      disabled: true,
      a11y: { description: "Needs level 6. You are level 5" },
    });
    level = 6;
    equip().action!();
    expect(actions.equipItem).toHaveBeenCalledExactlyOnceWith("boots");

    // Worn, its bonuses stand in the sheet as the sum of all pieces.
    state.items[1] = {
      ...state.items[1],
      containerId: "",
      equipmentSlot: "boots",
    };
    board.open("character");
    draw();
    hit("character-page-1").action?.();
    const text = vi.spyOn(ui, "text");
    board.draw(
      state,
      { x: 0, y: 0, w: 1280, h: 800 },
      "Andrea",
      () => {},
      false,
      "",
      undefined,
      undefined,
      { connected: true, location: "On deck" },
    );
    const words = text.mock.calls.map(([value]) => value);
    expect(words).toContain("More from medkits");
    expect(words).toContain("+5%");
  } finally {
    setItemPresentationSource(null);
  }
});
