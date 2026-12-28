/** Only plain, stackable factory goods have a lossless representation at
 * Freight. Refuse the whole crate if another item would be left behind. */
import { FACTORY_GOODS_IDS } from "@sidereal/content/factory-goods";
import { itemKey } from "@sidereal/content/material-stock";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import {
  CRAFTED_ITEM_SOURCE,
  SHOP_ITEM_SOURCE,
} from "@sidereal/sim/station-shops";
import { isTestCopy } from "./armoury";
import { effectiveCargoRevision } from "./cargo-containers";
import type { gridStorageOf } from "./grid-storage";
import type { itemDefinitions } from "./item-definitions";

type Lot = { key: string; quantity: number; crafted: number; salvaged: number };
export function crateDeposit(
  ctx: Parameters<typeof effectiveCargoRevision>[0],
  { crate, container }: ReturnType<typeof gridStorageOf>[number],
  defs: ReturnType<typeof itemDefinitions>,
  index: number,
) {
  const { db } = ctx;
  if (
    cargoContainerSpec(crate.sizeClass)?.freightKind !== "dry" ||
    db.stationCargoRelease.containerId.find(crate.id) ||
    db.inventoryContainerSlotPolicy.containerId.find(crate.id)
  )
    return;
  const items = [...db.inventoryItem.by_container.filter(crate.id)];
  if (!items.length) return;
  const goods = new Map<string, Lot>();
  let kg = 0,
    blocked = "";
  for (const item of items) {
    const pin = db.inventoryItemPin.itemId.find(item.id);
    if (
      !pin ||
      ![SHOP_ITEM_SOURCE, CRAFTED_ITEM_SOURCE, "salvage"].includes(
        pin.source,
      ) ||
      item.equipmentSlot ||
      item.characterId ||
      isTestCopy(ctx, item.id) ||
      db.itemBinding.itemId.find(item.id) ||
      db.itemRoll.itemId.find(item.id) ||
      [...db.inventoryContainer.by_parent_item.filter(item.id)].length ||
      !FACTORY_GOODS_IDS.includes(item.definitionId) ||
      pin.definitionId !== item.definitionId ||
      pin.itemRevision !==
        (defs.reader.currentRevision?.("item", item.definitionId) ?? 1n)
    ) {
      blocked = "Only loose ore and factory materials";
      break;
    }
    const key = itemKey(item);
    const lot = goods.get(key) ?? { key, quantity: 0, crafted: 0, salvaged: 0 };
    lot.quantity += item.quantity;
    if (pin.source === CRAFTED_ITEM_SOURCE) lot.crafted += item.quantity;
    if (pin.source === "salvage") lot.salvaged += item.quantity;
    kg += defs.item(item).massKg * item.quantity;
    goods.set(key, lot);
  }
  return {
    items,
    quote: {
      crateId: crate.id,
      label: `${index + 1} · ${container.name}`,
      revision: String(effectiveCargoRevision(ctx, crate.id, crate.revision)),
      blocked,
      kg: blocked ? 0 : kg,
      goods: blocked ? [] : [...goods.values()],
    },
  };
}
