/**
 * What one press does at a locker, a rack or a stand, beside opening it: the
 * same words and the same rule beside the thing in the room, on its card and in
 * its window. It only says what is offered; the server checks the change itself.
 */
import { itemTags } from "@sidereal/content/item-tags";
import type { GridDefinition } from "./inventory";
import { EXTINGUISHER, FIRE_HOLDER } from "./ship-fire";
import {
  isSuitLockerKind,
  planSlotPolicyStock,
  slotForPlacement,
  TANK_PLACE_KIND,
  type ContainerSlotPolicy,
} from "./inventory-slot-policy";

export const STORAGE_SHORTCUTS = {
  "equip-armour": "Equip armour",
  "store-armour": "Store armour",
  "store-weapon": "Store held weapon",
  "equip-weapon": "Equip this weapon",
  "take-extinguisher": "Take",
  "hang-extinguisher": "Hang up",
  "fill-tank": "Fill from",
  "fill-canister": "Fill",
} as const;
export type StorageShortcutId = keyof typeof STORAGE_SHORTCUTS;
export interface StorageShortcut {
  id: StorageShortcutId;
  label: string;
  /** Named target of the shortcut (e.g. a specific weapon or canister, or "Fire extinguisher"). */
  object?: string;
  /** Full spoken words for screen readers. */
  spoken?: string;
  /** The weapon to equip, and its place; or the canister. */
  itemId?: string;
  slotId?: string;
  /** Why it cannot be done here. */
  refusal?: string;
  /** What the first press does, before opening the window: something goes into empty hands. */
  direct?: boolean;
}
/** The offers at a storage in the order of the keys. With full hands the window opens first. */
export const inKeyOrder = <T>(
  open: readonly T[],
  shortcuts: readonly { offer: T; direct?: boolean }[],
) => [
  ...shortcuts.filter((s) => s.direct).map((s) => s.offer),
  ...open,
  ...shortcuts.filter((s) => !s.direct).map((s) => s.offer),
];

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
  ) => (GridDefinition & { readonly name?: string }) | undefined;
  /** The place that is pointed at, where one can point at it. */
  slotId?: string;
  /** What the character can still carry, kg. */
  roomKg?: number;
  /** For the place at a tank: what else the character carries, how full a canister is, and how much
   * the tank takes and gives, where that is known. */
  carried?: readonly Thing[];
  litresIn?: (
    itemId: string,
  ) => { amountLitres: number; capacityLitres: number } | undefined;
  tank?: {
    roomL: number;
    spareL: number;
    /** Why nothing goes in and nothing comes out. */
    refusal?: string;
    /** Why nothing comes out. */
    keeps?: string;
  };
}

/** Why something of this mass cannot be picked up: said before the try, not after it. */
export const carryRefusal = (massKg: number, roomKg: number | undefined) =>
  roomKg !== undefined && massKg > roomKg + 1e-6
    ? `Too heavy: put down ${(Math.ceil((massKg - roomKg) * 10 - 1e-6) / 10).toFixed(1)} kg first`
    : undefined;

/** Less than this is empty, or full. */
const MIN_L = 0.05;
const isWeapon = (d: GridDefinition | undefined) =>
  !!d && itemTags(d).has("weapon");
const goesInHand = (d: GridDefinition | undefined) =>
  isWeapon(d) || d?.equipSlot === "hand";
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
  roomKg,
  carried = [],
  litresIn,
  tank,
}: StorageShortcutInput): StorageShortcut[] {
  const policy = storage.slotPolicy;
  if (!policy) return [];
  const offer = (
    id: StorageShortcutId,
    weapon?: { itemId: string; slotId: string },
  ): StorageShortcut => ({ id, label: STORAGE_SHORTCUTS[id], ...weapon });
  if (policy.fixtureKind === TANK_PLACE_KIND) {
    const takes = (item: Thing) => {
        const d = definitionOf(item);
        return (
          !!d && policy.slots[0]!.allowedTags!.some((t) => itemTags(d).has(t))
        );
      },
      // The one in its place, else those in the bags.
      canisters = (items.length ? items : carried).filter(takes),
      // One without a gauge is sealed: it is full until it is used up.
      left = ({ id }: Thing) => litresIn?.(id)?.amountLitres ?? Infinity,
      room = ({ id }: Thing) => {
        const l = litresIn?.(id);
        return l ? l.capacityLitres - l.amountLitres : 0;
      },
      most = (of: (item: Thing) => number) =>
        [...canisters].sort((a, b) => of(b) - of(a)).find((c) => of(c) > MIN_L),
      full = most(left),
      nameOf = (item: Thing) => definitionOf(item)?.name ?? "Canister";
    // How full the tank is stays with its owner, so only the reason is said.
    if (tank?.refusal)
      return full
        ? [
            {
              ...offer("fill-tank"),
              object: nameOf(full),
              itemId: full.id,
              refusal: tank.refusal,
            },
          ]
        : [];
    const empty = most(room),
      // How full the tank is counts only for canisters with a gauge.
      goesIn = full && (!litresIn?.(full.id) || (tank?.roomL ?? 1) > MIN_L),
      comesOut = empty && (tank?.spareL ?? 1) > MIN_L;
    return [
      ...(goesIn
        ? [{ ...offer("fill-tank"), object: nameOf(full), itemId: full.id }]
        : []),
      ...(comesOut
        ? [
            {
              ...offer("fill-canister"),
              object: nameOf(empty),
              itemId: empty.id,
              ...(tank?.keeps && { refusal: tank.keeps }),
            },
          ]
        : []),
    ];
  }
  const handsFree = !gear.some((i) => i.equipmentSlot === "hand");
  /** One press, unless it would be refused: then the window opens and says why. */
  const direct = (now: StorageShortcut, free = handsFree): StorageShortcut =>
    free && !now.refusal ? { ...now, direct: true } : now;
  const heavy = (item: Thing | undefined) => {
    const refusal =
      item && carryRefusal(definitionOf(item)?.massKg ?? 0, roomKg);
    return refusal ? { refusal } : {};
  };
  if (policy.fixtureKind === FIRE_HOLDER) {
    const inside = items.find((i) => i.definitionId === EXTINGUISHER),
      inHand = gear.some(
        (i) => i.equipmentSlot === "hand" && i.definitionId === EXTINGUISHER,
      );
    return inside
      ? [
          direct({
            ...offer("take-extinguisher"),
            object: "Fire extinguisher",
            spoken: "Take fire extinguisher",
            itemId: inside.id,
            ...heavy(inside),
          }),
        ]
      : inHand
        ? [
            direct(
              {
                ...offer("hang-extinguisher"),
                object: "Fire extinguisher",
                spoken: "Hang up fire extinguisher",
              },
              true,
            ),
          ]
        : [];
  }
  if (isSuitLockerKind(policy.fixtureKind)) {
    // Both sets change places, so the next press gives the old one back.
    if (items.length) return [direct(offer("equip-armour"))];
    const worn = gear.some(
      ({ equipmentSlot: slot }) =>
        slot &&
        slot !== "hand" &&
        (!policy.swapSlots || policy.swapSlots.includes(slot)),
    );
    return worn ? [offer("store-armour")] : [];
  }
  const rack = holdsWeapons(policy);
  // Of a shelf with other goods nothing is meant until it is pointed at.
  if (!rack && !slotId && items.length !== 1) return [];
  const weapons = items.flatMap((item) => {
      const d = definitionOf(item);
      if (!d || !goesInHand(d) || (item.quantity ?? 1) > 1) return [];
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
      rack &&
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
    meantItem = meant ? items.find(({ id }) => id === meant.itemId) : undefined,
    meantName = meantItem ? definitionOf(meantItem)?.name : undefined,
    equip = meant
      ? [
          direct({
            ...offer("equip-weapon", meant),
            ...(meantName
              ? {
                  label: rack ? "Take" : "Take in hand",
                  object: meantName,
                }
              : !rack
                ? { label: "Take in hand" }
                : {}),
            ...heavy(meantItem),
          }),
        ]
      : [],
    store = fits
      ? [
          {
            ...offer("store-weapon"),
            ...(heldDefinition?.name
              ? { label: "Store", object: heldDefinition.name }
              : {}),
          },
        ]
      : [];
  // The first one has the key: what is pointed at, else what makes the hands free.
  return slotId ? [...equip, ...store] : [...store, ...equip];
}
