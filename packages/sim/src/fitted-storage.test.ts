import { CREW_WARDROBE_KITS } from "@sidereal/content/crew-wardrobe";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { itemTags } from "@sidereal/content/item-tags";
import { expect, it } from "vitest";
import {
  FITTED_STORAGE,
  isOwnersStorage,
  placesInFitting,
} from "./fitted-storage";
import { policyTakes } from "./inventory-slot-policy";

const cold = FITTED_STORAGE["cabin.cold-store"]!,
  suits = FITTED_STORAGE["cabin.locker.suit"]!;
const held = (ids: readonly string[]) =>
  ids.map((definitionId, i) => ({ id: `${i}`, definitionId }));

it("the cold store takes every food and drink and nothing else", () => {
  expect(policyTakes(cold.policy)).toBe("Takes food and drinks");
  const fits = INVENTORY_DEFINITIONS.filter((d) =>
    placesInFitting(cold, held([d.id])),
  );
  const meals = INVENTORY_DEFINITIONS.filter((d) => {
    const tags = itemTags(d);
    return tags.has("food") || tags.has("drink");
  });
  expect(meals.length).toBeGreaterThan(5);
  expect(fits.map(({ id }) => id)).toEqual(meals.map(({ id }) => id));
});

it("a suit locker has a place for each piece of the spacesuit of a ship, and for one of each", () => {
  const kit = CREW_WARDROBE_KITS["eva-suit"]!;
  expect(placesInFitting(suits, held(kit))).toHaveLength(kit.length);
  // Two helmets do not go in, so an older locker with them keeps its box.
  expect(placesInFitting(suits, held([...kit, kit[0]!]))).toBeUndefined();
});

it("only the clothes stay with the owner of a ship", () => {
  expect(isOwnersStorage("bunks/cabin.locker.suit#2")).toBe(true);
  for (const design of ["cabin.locker.gun", "cabin.cold-store", "cabin.safe"])
    expect(isOwnersStorage(`bunks/${design}`)).toBe(false);
  expect(isOwnersStorage("cargo:crate")).toBe(false);
});
