/**
 * Presentation lookup of an item instance's pinned definitions (roadmap X-2), for the game client
 * and its UI packages. The client installs a source fed by the server's `published_item_definitions`
 * and `own_item_definition_pins` views; until then (and for instances whose pin it cannot see) the
 * code catalogue is used, which is revision 1, the seed. The server never uses this module: its
 * reducers resolve pins from the database (`packages/world/src/item-definitions.ts`).
 */
import { INVENTORY_DEFINITIONS, type InventoryDefinition } from "./inventory";
import { gunLookKey, withLook } from "./gun-looks";
import type { ItemEffect } from "./item-effects";
import { bindRule, type ItemQuality, type ItemStat } from "./item-rolls";
import { LAB_WEAPONS, type WeaponDefinition } from "./weapons";

/** `id` is the instance UUID when known; without it the instance resolves as revision 1. */
export type ItemInstanceRef = {
  id?: string;
  definitionId: string;
  /** Look of a gun that somebody else holds, whose instance the viewer does not know. */
  look?: string;
};
/** Quality, level and stat points of a rolled item, and who made it. */
export interface ItemRollView {
  readonly quality: ItemQuality;
  readonly itemLevel: number;
  readonly points: Readonly<Partial<Record<ItemStat, number>>>;
  readonly makerName: string;
  /** Mark and skin of a gun (`gun-looks.ts`). */
  readonly mark?: number;
  readonly skin?: string;
  readonly silenced?: boolean;
  readonly effects?: readonly ItemEffect[];
}
export interface ItemPresentationSource {
  /** "bound": the viewer's own for good. "test": goes back when they leave the station. */
  hold?(instance: ItemInstanceRef): "bound" | "test" | undefined;
  roll?(instance: ItemInstanceRef): ItemRollView | undefined;
  /** Level of the viewer's character. */
  level?(): number | undefined;
  item(instance: ItemInstanceRef): InventoryDefinition | undefined;
  weapon(instance: ItemInstanceRef): WeaponDefinition | undefined;
}
let source: ItemPresentationSource | null = null;
const CODE = new Map(INVENTORY_DEFINITIONS.map((d) => [d.id, d]));

export function setItemPresentationSource(next: ItemPresentationSource | null) {
  source = next;
}
export function itemDefinitionOf(
  instance: ItemInstanceRef | undefined,
): InventoryDefinition | undefined {
  if (!instance) return undefined;
  const d = source ? source.item(instance) : CODE.get(instance.definitionId);
  return d && inItsLook(d, instance.look ?? rolledLook(instance));
}
const rolledLook = (instance: ItemInstanceRef) => {
  const roll = instance.id ? source?.roll?.(instance) : undefined;
  return (
    roll &&
    gunLookKey({
      mark: roll.mark ?? 0,
      skin: roll.skin ?? "",
      silenced: roll.silenced,
    })
  );
};
const looked = new WeakMap<
  InventoryDefinition,
  Map<string, InventoryDefinition>
>();
/** The same definition with the art of its look, so that everything that draws the item shows it. */
function inItsLook(d: InventoryDefinition, look: string | undefined) {
  if (!look || !d.crewItemId) return d;
  let looks = looked.get(d);
  if (!looks) looked.set(d, (looks = new Map()));
  let found = looks.get(look);
  if (!found)
    looks.set(
      look,
      (found = { ...d, crewItemId: withLook(d.crewItemId, look) }),
    );
  return found;
}
export function weaponDefinitionOf(
  instance: ItemInstanceRef | undefined,
): WeaponDefinition | undefined {
  if (!instance) return undefined;
  return source ? source.weapon(instance) : LAB_WEAPONS[instance.definitionId];
}
/** The roll of an item the viewer can see. None: standard issue, or only a model. */
export function itemRollOf(
  instance: ItemInstanceRef | undefined,
): ItemRollView | undefined {
  return instance && source?.roll?.(instance);
}
/** Level of the viewer's character, or undefined before the server has sent it. */
export const viewerLevel = () => source?.level?.();
export const itemHoldOf = (instance: ItemInstanceRef | undefined) =>
  instance && source?.hold?.(instance);
/** Putting this item on would make it the viewer's own for good. */
export function bindsWhenWorn(instance: ItemInstanceRef) {
  return (
    !itemHoldOf(instance) &&
    !!bindRule(instance.definitionId, itemRollOf(instance)?.quality)
  );
}
