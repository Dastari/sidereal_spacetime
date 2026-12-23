import { itemRollOf } from "@sidereal/content/item-presentation";
import { uniqueQuality } from "@sidereal/content/item-rolls";
import { ITEM_RARITY_PALETTES, type ItemRarity } from "@sidereal/ui/item-frame";

export * from "@sidereal/ui/item-frame";

/** The quality of an item: its own roll, or that of the Unique it is. A model alone has none, so
 * standard issue looks common. Pass the item id wherever there is an item and not only a model. */
export function itemRarity(definitionId: string, itemId?: string): ItemRarity {
  return (
    itemRollOf({ id: itemId, definitionId })?.quality ??
    uniqueQuality(definitionId) ??
    "common"
  );
}
/** The rarity in words, for a card or a spoken name. Nothing for a common item. */
export function rarityLabel(
  definitionId: string,
  before = "",
  itemId?: string,
) {
  const rarity = itemRarity(definitionId, itemId);
  return rarity === "common" ? "" : before + ITEM_RARITY_PALETTES[rarity].label;
}
