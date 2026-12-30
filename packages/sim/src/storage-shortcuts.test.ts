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
import { FITTED_STORAGE } from "./fitted-storage";
import { inKeyOrder, storageShortcuts } from "./storage-shortcuts";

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
  expect(of(0, [inHand])).toMatchObject([
    { id: "store-weapon", label: "Store", object: gun.name },
  ]);
  expect(of(1)).toMatchObject([
    { id: "equip-weapon", label: "Take", object: gun.name, itemId: "gun-0" },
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

it("a tank fills from a canister and fills one, as far as there is fuel and room", () => {
  const place = FITTED_STORAGE["fuel-tank.canister"]!,
    at = { definitionId: "resource-canister", x: 0, y: 0, rotated: false };
  const of = (
    litres: Record<string, number>,
    {
      inside = "",
      roomL = 100,
      spareL = 100,
      refusal = undefined as string | undefined,
      keeps = undefined as string | undefined,
    } = {},
  ) =>
    storageShortcuts({
      storage: { ...place, slotPolicy: place.policy },
      items: inside ? [{ id: inside, ...at }] : [],
      gear: [],
      carried: [
        { id: "gun", definitionId: gun.id },
        ...Object.keys(litres)
          .filter((id) => id !== inside)
          .map((id) => ({ id, definitionId: "resource-canister" })),
      ],
      litresIn: (id) => ({ amountLitres: litres[id]!, capacityLitres: 5 }),
      tank: { roomL, spareL, refusal, keeps },
      definitionOf,
    }).map(
      ({ label, object, itemId, refusal: why }) =>
        `${label}${object ? ` ${object}` : ""}: ${itemId}${why ? ` (${why})` : ""}`,
    );
  const canName = definitionOf({ definitionId: "resource-canister" })!.name;
  expect(of({})).toEqual([]);
  expect(of({ a: 5 })).toEqual([`Fill from ${canName}: a`]);
  expect(of({ a: 0 })).toEqual([`Fill ${canName}: a`]);
  // The one at the tank is meant, not those in the bags.
  expect(of({ a: 5, b: 2 }, { inside: "b" })).toEqual([
    `Fill from ${canName}: b`,
    `Fill ${canName}: b`,
  ]);
  expect(of({ a: 5, b: 0 })).toEqual([
    `Fill from ${canName}: a`,
    `Fill ${canName}: b`,
  ]);
  // On somebody else's ship the full one is offered with the reason, and nothing is taken out.
  expect(of({ a: 5 }, { refusal: "Not your ship" })).toEqual([
    `Fill from ${canName}: a (Not your ship)`,
  ]);
  expect(of({ a: 0 }, { refusal: "Not your ship" })).toEqual([]);
  // A friend with the right to the cargo fills it, and takes nothing out.
  expect(of({ a: 5, b: 0 }, { keeps: "Only the owner" })).toEqual([
    `Fill from ${canName}: a`,
    `Fill ${canName}: b (Only the owner)`,
  ]);
  // A full tank takes nothing, one with only its last tenth gives nothing.
  expect(of({ a: 2 }, { roomL: 0, spareL: 0 })).toEqual([]);
});

it("a canister of quantum fuel is sealed: it only goes in", () => {
  const place = FITTED_STORAGE["quantum-tank.canister"]!;
  const offers = storageShortcuts({
    storage: { ...place, slotPolicy: place.policy },
    items: [],
    gear: [],
    carried: [
      { id: "q", definitionId: "quantum-canister" },
      { id: "f", definitionId: "resource-canister" },
    ],
    // The fuel tank says nothing about this one.
    tank: { roomL: 0, spareL: 0 },
    definitionOf,
  });
  const qName = definitionOf({ definitionId: "quantum-canister" })!.name;
  expect(offers).toEqual([
    { id: "fill-tank", label: "Fill from", object: qName, itemId: "q" },
  ]);
});

it("an extinguisher is taken in one press, and one that is too heavy says so first", () => {
  const { width, height, policy } = FITTED_STORAGE["extinguisher-holder"]!,
    bottle = {
      id: "bottle",
      definitionId: "fire-extinguisher",
      x: 0,
      y: 0,
      rotated: false,
    },
    at = (items: (typeof bottle)[], roomKg: number, hand = false) =>
      storageShortcuts({
        storage: { width, height, slotPolicy: policy },
        items,
        gear: hand ? [{ ...bottle, equipmentSlot: "hand" }] : [],
        definitionOf,
        roomKg,
      });
  expect(at([bottle], 4)).toMatchObject([
    { id: "take-extinguisher", itemId: "bottle" },
  ]);
  expect(at([bottle], 4)[0]!.refusal).toBeUndefined();
  expect(at([bottle], 2.1)[0]!.refusal).toBe(
    "Too heavy: put down 1.9 kg first",
  );
  expect(at([], 0, true)).toMatchObject([{ id: "hang-extinguisher" }]);
});

it("the first press puts one thing into empty hands; with full hands the window opens", () => {
  const first = (
    preset: Pick<typeof rack, "width" | "height" | "policy">,
    items: Parameters<typeof storageShortcuts>[0]["items"],
    gear: Parameters<typeof storageShortcuts>[0]["gear"],
    roomKg = 100,
  ) =>
    inKeyOrder(
      ["open"],
      storageShortcuts({
        storage: { ...preset, slotPolicy: preset.policy },
        items,
        gear,
        definitionOf,
        roomKg,
      }).map(({ id, direct }) => ({ offer: id, direct })),
    )[0];
  const holder = FITTED_STORAGE["extinguisher-holder"]!,
    at = (definitionId: string) => [
      { id: "it", definitionId, x: 0, y: 0, rotated: false },
    ],
    bottle = at("fire-extinguisher");
  expect(first(holder, bottle, [])).toBe("take-extinguisher");
  expect(first(holder, bottle, [inHand])).toBe("open");
  expect(first(holder, bottle, [], 1)).toBe("open");
  expect(first(holder, [], [{ ...inHand, ...bottle[0]! }])).toBe(
    "hang-extinguisher",
  );
  expect(first(rack, hang(1), [])).toBe("equip-weapon");
  expect(first(rack, hang(1), [inHand])).toBe("open");
  expect(first(rack, hang(2), [])).toBe("open");
  const stand = buildSuitLockerPolicy("suit-mannequin"),
    place = stand.policy.slots.find(({ slotId }) => slotId === "chest")!,
    suit = [{ ...at(chest.id)[0]!, x: place.x, y: place.y }];
  expect(first(stand, suit, [worn])).toBe("equip-armour");
  expect(first(stand, suit, [inHand])).toBe("open");
});
