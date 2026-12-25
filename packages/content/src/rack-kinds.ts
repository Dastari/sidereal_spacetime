import type { InventoryDefinition } from "./inventory";
import { itemTags } from "./item-tags";

/** The things that have a place of their own on a rack (#654), by tag, and how large that place is. */
export const RACK_PLACES = {
  "weapon.long-gun": { width: 4, height: 2 },
  "weapon.heavy": { width: 4, height: 2 },
  "weapon.sidearm": { width: 3, height: 2 },
  "weapon.blade": { width: 3, height: 1 },
  tool: { width: 3, height: 2 },
  medical: { width: 3, height: 2 },
  canister: { width: 3, height: 2 },
  ammo: { width: 1, height: 2 },
} as const;
export type RackTag = keyof typeof RACK_PLACES;
const RACK_TAGS = Object.keys(RACK_PLACES) as RackTag[];

/** The rack place an item belongs in; undefined for things that do not hang. */
export function rackTagOf(d: InventoryDefinition): RackTag | undefined {
  const tags = itemTags(d);
  if (!tags.has("held") && !tags.has("ammo")) return undefined;
  return RACK_TAGS.find((tag) => tags.has(tag));
}
