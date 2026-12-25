/** Ask before an item becomes the player's own for good, and before one is destroyed. */
import {
  bindsWhenWorn,
  itemDefinitionOf,
} from "@sidereal/content/item-presentation";
import type {
  InventoryActions,
  InventoryItem,
  InventoryState,
} from "./inventory";
import type { CanvasUI } from "./toolkit";

const nameOf = (item: InventoryItem) =>
  itemDefinitionOf(item)?.name ?? "this item";

/** The same actions, with a question first where putting something on would bind it. */
export function askBeforeBinding(
  ui: Pick<CanvasUI, "openDialog">,
  actions: InventoryActions,
  state: () => InventoryState | undefined,
): InventoryActions {
  const ask = (itemId: string | undefined, run: () => void) => {
    const find = () => state()?.items.find((i) => i.id === itemId),
      item = find();
    if (
      !item ||
      item.equipmentSlot ||
      !itemDefinitionOf(item)?.equipSlot ||
      !bindsWhenWorn(item)
    )
      return run();
    ui.openDialog({
      id: "bind-item",
      title: `Put on ${nameOf(item)}?`,
      message:
        "It binds to you for good. You cannot trade it, drop it or send it to anyone after that.",
      acceptLabel: "Put on",
      onAccept: run,
      // It may be gone by the time the player answers.
      read: () => ({ valid: !!find() }),
    });
  };
  const equipItem = (itemId: string) =>
      ask(itemId, () => actions.equipItem(itemId)),
    activateHotbar = (slot: number) =>
      ask(state()?.hotbar.find((h) => h.slot === slot)?.itemId, () =>
        actions.activateHotbar(slot),
      );
  const asked: Partial<InventoryActions> = { equipItem, activateHotbar };
  return new Proxy(actions, {
    get: (target, key) => {
      const action: unknown = Reflect.get(target, key);
      // An action that is not there now must still read as missing.
      return (action && Reflect.get(asked, key)) || action;
    },
  });
}

/** Strip It: the thing is gone afterwards, so say what comes out of it. */
export function askToTakeApart(
  ui: Pick<CanvasUI, "openDialog">,
  item: InventoryItem,
  gives: string,
  run: () => void,
) {
  ui.openDialog({
    id: "take-apart-item",
    title: `Take ${nameOf(item)} apart?`,
    message: `You get ${gives}. The rest of it is gone for good.`,
    acceptLabel: "Take apart",
    onAccept: run,
  });
}

/** A bound item cannot be dropped, so the way to get rid of it is to destroy it. */
export function askToDestroy(
  ui: Pick<CanvasUI, "openDialog">,
  item: InventoryItem,
  destroy: () => void,
) {
  ui.openDialog({
    id: "destroy-item",
    title: `Destroy ${nameOf(item)}?`,
    message:
      "It is bound to you, so it cannot be dropped. It is gone for good, and you get nothing for it.",
    tone: "danger",
    acceptLabel: "Destroy",
    acceptVariant: "danger",
    onAccept: destroy,
  });
}
