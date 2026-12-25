import {
  INVENTORY_DEFINITIONS,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import { itemTags } from "@sidereal/content/item-tags";
import { expect, it } from "vitest";
import {
  buildSuitLockerPolicy,
  buildWeaponRackPolicy,
  planSlotPolicyStock,
} from "./inventory-slot-policy";
import { storageShortcuts } from "./storage-shortcuts";

const definitionOf = ({ definitionId }: { definitionId: string }) =>
  inventoryDefinition(definitionId);
const gun = INVENTORY_DEFINITIONS.find((d) =>
  itemTags(d).has("weapon.long-gun"),
)!;
const knife = INVENTORY_DEFINITIONS.find((d) =>
  itemTags(d).has("weapon.blade"),
)!;
const chest = INVENTORY_DEFINITIONS.find((d) => d.equipSlot === "chest")!;
const inHand = {
  id: "held",
  definitionId: gun.id,
  equipmentSlot: "hand",
};
const worn = { id: "worn", definitionId: chest.id, equipmentSlot: "chest" };

const rack = buildWeaponRackPolicy([["weapon.long-gun", "weapon.long-gun"]]);
const storage = { ...rack, slotPolicy: rack.policy };
/** So many guns hang in the first places. */
function hang(n: number) {
  const plan = planSlotPolicyStock(
    rack,
    rack.policy,
    [],
    Array.from({ length: n }, () => gun),
    definitionOf,
  );
  if (!plan.ok) throw Error(plan.message);
  return plan.placements.map((place, i) => ({ id: `gun-${i}`, ...place }));
}
const labels = (offers: ReturnType<typeof storageShortcuts>) =>
  offers.map(({ label }) => label);

it("a rack stores the weapon in the hands and hands out the one that is meant", () => {
  const of = (n: number, gear: (typeof inHand)[] = [], slotId?: string) =>
    storageShortcuts({ storage, items: hang(n), gear, definitionOf, slotId });
  expect(of(0)).toEqual([]);
  expect(labels(of(0, [inHand]))).toEqual(["Store held weapon"]);
  expect(of(1)).toMatchObject([
    { label: "Equip this weapon", itemId: "gun-0" },
  ]);
  // Of several, only the one that is pointed at.
  expect(of(2)).toEqual([]);
  const second = hang(2)[1]!.slotId;
  expect(of(2, [], second)).toMatchObject([{ itemId: "gun-1" }]);
  // A full rack takes no more.
  expect(of(rack.policy.slots.length, [inHand])).toEqual([]);
  // What does not fit a place is not offered.
  expect(
    labels(
      storageShortcuts({
        storage: {
          ...storage,
          slotPolicy: {
            ...rack.policy,
            slots: rack.policy.slots.map((slot) => ({
              ...slot,
              allowedTags: ["weapon.sidearm"],
            })),
          },
        },
        items: [],
        gear: [{ ...inHand, definitionId: knife.id }],
        definitionOf,
      }),
    ),
  ).toEqual([]);
});

it("a stand puts its armour on, or takes what is worn when it is empty", () => {
  const stand = buildSuitLockerPolicy("suit-mannequin"),
    place = stand.policy.slots.find(({ slotId }) => slotId === "chest")!,
    of = (items: boolean, gear: (typeof worn)[]) =>
      labels(
        storageShortcuts({
          storage: { ...stand, slotPolicy: stand.policy },
          items: items
            ? [
                {
                  id: "a",
                  definitionId: chest.id,
                  x: place.x,
                  y: place.y,
                  rotated: false,
                },
              ]
            : [],
          gear,
          definitionOf,
        }),
      );
  expect(of(true, [worn])).toEqual(["Equip armour"]);
  expect(of(false, [worn])).toEqual(["Store armour"]);
  expect(of(false, [])).toEqual([]);
  // The gun in the hands is not armour.
  expect(of(false, [inHand])).toEqual([]);
});

it("an ordinary crate offers nothing beside its window", () => {
  expect(
    storageShortcuts({
      storage: { width: 8, height: 8 },
      items: [],
      gear: [inHand, worn],
      definitionOf,
    }),
  ).toEqual([]);
});
