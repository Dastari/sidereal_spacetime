import { expect, test, vi } from "vitest";
import { CanvasUI } from "./toolkit";
import { availableGear, gearMass } from "./gear-list";
import {
  createCharacterSheet,
  protectionReport,
  type CrewStatus,
} from "./character-sheet";
import type { InventoryState } from "./inventory";
test("protection follows equipment slots and live reserves, independently of mag boots", () => {
  const status: CrewStatus = {
    connected: true,
    location: "On deck",
    suit: {
      reserves: {
        batteryKJ: { current: 1, max: 8 },
        oxygenLitres: { current: 4, max: 10 },
        propellantKg: { current: 0, max: 4 },
      },
      helmetSealed: true,
      sealIntegrity: 1,
      maglockActive: false,
      maglockRequested: false,
    },
  };
  const state: InventoryState = {
    revision: "1",
    containers: [],
    hotbar: [],
    carriedMassKg: 6,
    carryLimitKg: 32,
    items: ["body", "helmet", "pack"].map((part, i) => ({
      id: part,
      definitionId: "wardrobe-suit-" + part,
      equipmentSlot: (["uniform", "helmet", "back"] as const)[i],
      containerId: "",
      rotated: false,
      x: 0,
      y: 0,
    })),
  };
  expect(protectionReport(state, status)).toMatchObject({
    ready: true,
    boots: false,
    exposure: "none",
  });
  expect(
    protectionReport(state, { ...status, connected: false }).exposure,
  ).toBeUndefined();
  status.suit!.reserves.batteryKJ.current = 0;
  expect(protectionReport(state, status).exposure).toBe("hypoxia");
  state.items[1].equipmentSlot = "";
  expect(protectionReport(state, status)).toMatchObject({
    missing: ["helmet"],
    exposure: "vacuum",
  });
});

function loadout() {
  const ctx = new Proxy(
    {
      measureText: (s: string) => ({ width: s.length * 7 }),
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
    },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  );
  const ui = Object.assign(Object.create(CanvasUI.prototype), {
    ctx,
    hits: [],
    panels: [],
    focus: "",
    hover: "",
    keyboard: true,
    opacity: 1,
    invalidate: vi.fn(),
  }) as CanvasUI;
  const equip = vi.fn();
  const sheet = createCharacterSheet(ui, {
    icon: vi.fn(),
    equipment: vi.fn(),
    equip,
  });
  const state: InventoryState = {
    revision: "7",
    hotbar: [],
    carriedMassKg: 8,
    carryLimitKg: 32,
    containers: [
      {
        id: "locker",
        name: "Locker",
        scopedCargo: true,
        parentItemId: "",
        kind: "grid",
        width: 12,
        height: 20,
        liquidType: "",
        maxMassKg: 200,
        capacityLitres: 0,
        amountLitres: 0,
      },
    ],
    items: [
      "compact-pistol",
      "carbine",
      "scanner",
      "long-rifle",
      "heavy-handgun",
      "field-pack",
      "crew-security-gloves",
    ].map((id, i) => ({
      id,
      definitionId: id,
      equipmentSlot: i ? "" : "hand",
      containerId: i ? "locker" : "",
      x: 0,
      y: i * 3,
      rotated: false,
    })),
  };
  const draw = (w = 304) => {
    const r = { x: 0, y: 0, w, h: 380 };
    ui.hits = [];
    ui.panels = [];
    return sheet.draw(state, r, "Pilot", false, r, {
      connected: true,
      location: "Aboard",
    });
  };
  const hit = (id: string) => ui.hits.find((h) => h.id === id)!;
  draw();
  hit("equip-slot-gloves").action?.();
  draw();
  hit("gear-clear").action?.();
  draw();
  return { hit, draw, ui, state, equip };
}
test("gear pages count valid replacements, transfer focus and clamp when locker contents shrink", () => {
  const { ui, hit, draw, state, equip } = loadout();
  expect(hit("gear-type-All").label).toContain("All, 6");
  expect(hit("gear-type-Hand").label).toContain("Hand, 4");
  hit("gear-type-Hand").action?.();
  expect(draw()).toBeLessThanOrEqual(380);
  hit("gear-next").action?.();
  draw();
  expect(hit(ui.focus).id).toMatch(/^gear-equip-/);
  expect(hit("gear-next").disabled).toBe(true);
  expect(hit(ui.focus).confirmation?.message).toContain(
    "Replaces Compact pistol",
  );
  expect(equip).not.toHaveBeenCalled();
  state.items = state.items.filter(
    (i) => i.id === "carbine" || i.equipmentSlot,
  );
  draw();
  expect(hit("gear-next")).toBeUndefined();
  expect(ui.focus).toBe("gear-type-Hand");
  expect(hit("gear-equip-carbine")).toBeDefined();
  expect(gearMass(availableGear(state)[0])).toBe("3.2 kg · +2.1 kg");
  hit("gear-type-Outfit").action?.();
  draw();
  expect(hit("gear-equip-carbine")).toBeUndefined();
  expect(equip).not.toHaveBeenCalled();
});
test.each([304, 334])(
  "long outfit names remain accessible and only confirmation issues the current revision at %i",
  (w) => {
    const { hit, draw, equip } = loadout();
    hit("gear-type-Outfit").action?.();
    draw(w);
    const row = hit("gear-equip-crew-security-gloves");
    expect(row.label).toContain("Security officer gloves / gauntlets");
    expect(row.confirmation?.message).toContain("Locker");
    expect(row.rect.x + row.rect.w).toBeLessThan(w);
    expect(equip).not.toHaveBeenCalled();
    row.confirmation?.run();
    expect(equip).toHaveBeenCalledWith("crew-security-gloves", "7");
  },
);
