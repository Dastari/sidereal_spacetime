import { expect, test, vi } from "vitest";
import {
  createInventoryUI,
  inventoryPlacement,
  type InventoryState,
} from "./inventory";
import { createKitGallery } from "./kit/gallery";
import { kitFixture } from "./kit/test-fixture";

test("opening a take-only salvage container opens inventory beside it on wide screens and rejects drops back into salvage", () => {
  const { ui } = kitFixture(1280, 800);
  ui.width = 1280;
  ui.height = 800;
  const state: InventoryState = {
    revision: "1",
    carriedMassKg: 0,
    carryLimitKg: 40,
    hotbar: [],
    containers: [
      {
        id: "pockets",
        parentItemId: "",
        kind: "grid",
        name: "Pockets",
        width: 4,
        height: 2,
        maxMassKg: 10,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
        carried: true,
      },
      {
        id: "wreck-hold",
        parentItemId: "",
        kind: "grid",
        name: "Wren Wreck",
        width: 8,
        height: 8,
        maxMassKg: 2000,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
        placementId: "ground:wreck-1",
        scopedCargo: true,
        takeOnly: true,
        salvageKind: "ship_wreck",
        carried: false,
      },
    ],
    items: [
      {
        id: "own-med",
        definitionId: "medkit",
        containerId: "pockets",
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 1,
      },
    ],
  };

  expect(
    inventoryPlacement(
      state,
      state.items[0]!,
      state.containers[1]!,
      0,
      0,
      false,
    ),
  ).toMatch(/only be taken out/i);

  const inv = createInventoryUI(ui, {
    claimKit: vi.fn(),
    moveItem: vi.fn(),
    transferItem: vi.fn(),
    equipItem: vi.fn(),
    assignHotbar: vi.fn(),
    activateHotbar: vi.fn(),
  });
  expect(inv.openContainer("wreck-hold", state)).toBe(true);
  expect(inv.isOpen("inventory")).toBe(true);
  expect(inv.isOpen("wreck-hold")).toBe(true);
});

test("salvage gallery pages render cleanly and transfer all items on Take all", () => {
  const { ui } = kitFixture(1280, 800);
  ui.width = 1280;
  ui.height = 800;
  const gallery = createKitGallery(ui, () => {}, { initial: "salvage/wreck" });
  expect(gallery.paths).toContain("salvage/wreck");
  expect(gallery.paths).toContain("salvage/corpse");

  ui.hits = [];
  gallery.draw();
  const takeAll = ui.hits.find((h) => h.id === "take-all-wreck-sample");
  expect(takeAll).toBeDefined();
  expect(takeAll?.disabled).toBeFalsy();
  takeAll?.action?.();

  ui.hits = [];
  gallery.draw();
  const after = ui.hits.find((h) => h.id === "take-all-wreck-sample");
  expect(after?.disabled).toBe(true);
});
