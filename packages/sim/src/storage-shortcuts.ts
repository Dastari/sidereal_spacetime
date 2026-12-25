/**
 * What one press does at a locker, a rack or a stand, beside opening it: the
 * same words and the same rule beside the thing in the room, on its card and in
 * its window. It only says what is offered; the server checks the change itself.
 */
import { itemTags } from "@sidereal/content/item-tags";
import type { GridDefinition } from "./inventory";
import {
  isSuitLockerKind,
  planSlotPolicyStock,
  slotForPlacement,
  type ContainerSlotPolicy,
} from "./inventory-slot-policy";

export const STORAGE_SHORTCUTS = {
  "equip-armour": "Equip armour",
  "store-armour": "Store armour",
  "store-weapon": "Store held weapon",
  "equip-weapon": "Equip this weapon",
} as const;
export type StorageShortcutId = keyof typeof STORAGE_SHORTCUTS;
export interface StorageShortcut {
  id: StorageShortcutId;
  label: string;
  /** The weapon to equip, and its place. */
  itemId?: string;
  slotId?: string;
}

interface Thing {
  id: string;
  definitionId: string;
  quantity?: number;
}
export interface StorageShortcutInput {
  storage: {
    width: number;
    height: number;
    slotPolicy?: ContainerSlotPolicy | null;
  };
  /** What lies in it. */
  items: readonly (Thing & { x: number; y: number; rotated: boolean })[];
  /** What the character wears and holds. */
  gear: readonly (Thing & { equipmentSlot: string })[];
  definitionOf: (
    item: Pick<Thing, "id" | "definitionId">,
  ) => GridDefinition | undefined;
  /** The place that is pointed at, where one can point at it. */
  slotId?: string;
}

const isWeapon = (d: GridDefinition | undefined) =>
  !!d && itemTags(d).has("weapon");
const forWeapons = (tags: readonly string[] | undefined) =>
  !!tags?.some((tag) => tag === "weapon" || tag.startsWith("weapon."));
/** A rack or locker that is made for weapons. A shelf that takes anything is not. */
export const holdsWeapons = (policy: ContainerSlotPolicy | null | undefined) =>
  !!policy &&
  (forWeapons(policy.allowedTags) ||
    policy.slots.some(({ allowedTags }) => forWeapons(allowedTags)));

export function storageShortcuts({
  storage,
  items,
  gear,
  definitionOf,
  slotId,
}: StorageShortcutInput): StorageShortcut[] {
  const policy = storage.slotPolicy;
  if (!policy) return [];
  const offer = (
    id: StorageShortcutId,
    weapon?: { itemId: string; slotId: string },
  ): StorageShortcut => ({ id, label: STORAGE_SHORTCUTS[id], ...weapon });
  if (isSuitLockerKind(policy.fixtureKind)) {
    if (items.length) return [offer("equip-armour")];
    const worn = gear.some(
      ({ equipmentSlot: slot }) =>
        slot &&
        slot !== "hand" &&
        (!policy.swapSlots || policy.swapSlots.includes(slot)),
    );
    return worn ? [offer("store-armour")] : [];
  }
  if (!holdsWeapons(policy)) return [];
  const weapons = items.flatMap((item) => {
      const d = definitionOf(item);
      if (!d || !isWeapon(d)) return [];
      const [width, height] = item.rotated
          ? [d.height, d.width]
          : [d.width, d.height],
        slot = slotForPlacement(policy, item.x, item.y, width, height);
      return slot ? [{ itemId: item.id, slotId: slot.slotId }] : [];
    }),
    // Which one is meant is clear when it is pointed at, or when it is the only one.
    meant = slotId
      ? weapons.find((weapon) => weapon.slotId === slotId)
      : weapons.length === 1
        ? weapons[0]
        : undefined,
    held = gear.find(({ equipmentSlot }) => equipmentSlot === "hand"),
    heldDefinition = held && definitionOf(held),
    fits =
      isWeapon(heldDefinition) &&
      planSlotPolicyStock(
        storage,
        policy,
        items.map((item) => ({
          ...item,
          containerId: "",
          equipmentSlot: "",
          quantity: item.quantity ?? 1,
        })),
        [heldDefinition!],
        definitionOf,
      ).ok,
    equip = meant ? [offer("equip-weapon", meant)] : [],
    store = fits ? [offer("store-weapon")] : [];
  // The first one has the key: what is pointed at, else what makes the hands free.
  return slotId ? [...equip, ...store] : [...store, ...equip];
}
