/** Goods that machines on the server take in and make (#565), as ordinary items
 * in the hand, in a crate and on a belt. One kilogram each, as in the recipes. */
import type { InventoryDefinition } from "./inventory";

/** One batch of ore, and what still fits into the field pack of a new player,
 * which holds 24 kg. */
const STACK = 10;
const goods = (
  id: string,
  name: string,
  role: string,
  /** The first goods have a picture of their own; later ones show their model. */
  drawn = true,
): InventoryDefinition =>
  Object.freeze({
    id,
    name,
    width: 1,
    height: 1,
    massKg: 1,
    assetId: id,
    // Rendered by scripts/art_library/industry/part_icons.py.
    ...(drawn && { iconUrl: `/assets/equipment/parts-r001/icons/${id}.png` }),
    role,
    maxStack: STACK,
  });
export const FACTORY_GOODS_DEFINITIONS: readonly InventoryDefinition[] =
  Object.freeze([
    goods("iron-ore", "Iron ore", "Smelted into iron ingots"),
    goods("iron-ingot", "Iron ingot", "Metal for parts"),
    goods("copper-ore", "Copper ore", "Smelted into copper cathodes"),
    goods("copper-cathode", "Copper cathode", "Pure copper for wiring"),
    goods("nickel-ore", "Nickel ore", "Smelted into nickel ingots"),
    goods("nickel-ingot", "Nickel ingot", "Metal for tough alloys"),
    // The other two materials of ships (`ship-materials.ts`, #985).
    goods("glass", "Glass panes", "For windows and lenses", false),
    goods("polymer-resin", "Polymer resin", "For paint and plastics", false),
  ]);
export const FACTORY_GOODS_IDS: readonly string[] = Object.freeze(
  FACTORY_GOODS_DEFINITIONS.map(({ id }) => id),
);
