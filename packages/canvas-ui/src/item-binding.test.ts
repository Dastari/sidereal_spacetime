import { afterEach, expect, test, vi } from "vitest";
import { setItemPresentationSource } from "@sidereal/content/item-presentation";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { askBeforeBinding } from "./item-binding";
import type { InventoryActions, InventoryState } from "./inventory";
import type { CanvasDialogOptions } from "./toolkit";

const HELMET = "wardrobe-epic-ridgeline-helmet";
afterEach(() => setItemPresentationSource(null));

function setup(hold?: "bound" | "test") {
  setItemPresentationSource({
    hold: () => hold,
    roll: ({ id }) =>
      id === "epic"
        ? { quality: "epic", itemLevel: 1, points: {}, makerName: "" }
        : undefined,
    item: (i) => inventoryDefinition(i.definitionId),
    weapon: () => undefined,
  });
  const item = (id: string) => ({
    id,
    definitionId: HELMET,
    containerId: "bag",
    equipmentSlot: "" as const,
    x: 0,
    y: 0,
    rotated: false,
  });
  const state = {
    items: [item("epic"), item("plain")],
    hotbar: [{ slot: 2, itemId: "epic" }],
  } as unknown as InventoryState;
  let dialog: CanvasDialogOptions | undefined;
  const equipItem = vi.fn(),
    activateHotbar = vi.fn(),
    actions = askBeforeBinding(
      { openDialog: (options) => (dialog = options) },
      { equipItem, activateHotbar } as unknown as InventoryActions,
      () => state,
    );
  return { state, actions, equipItem, activateHotbar, dialog: () => dialog };
}

test("asks before an item binds, on the item and on its number key", () => {
  const { actions, equipItem, activateHotbar, dialog, state } = setup();
  actions.equipItem("plain");
  expect(equipItem).toHaveBeenCalledWith("plain");
  expect(dialog()).toBeUndefined();

  actions.equipItem("epic");
  expect(equipItem).toHaveBeenCalledTimes(1);
  expect(dialog()!.title).toMatch(/^Put on /);
  dialog()!.onAccept!();
  expect(equipItem).toHaveBeenLastCalledWith("epic");

  actions.activateHotbar(2);
  expect(activateHotbar).not.toHaveBeenCalled();
  expect(dialog()!.read!()).toEqual({ valid: true });
  state.items.shift();
  expect(dialog()!.read!()).toEqual({ valid: false });
  dialog()!.onAccept!();
  expect(activateHotbar).toHaveBeenCalledWith(2);
  // An optional action that does not exist still reads as missing.
  expect(actions.dropItem).toBeUndefined();
});

test.each(["bound", "test"] as const)("does not ask for a %s item", (hold) => {
  const { actions, equipItem, dialog } = setup(hold);
  actions.equipItem("epic");
  expect(equipItem).toHaveBeenCalledWith("epic");
  expect(dialog()).toBeUndefined();
});
