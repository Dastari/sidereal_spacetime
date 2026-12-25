import { expect, test } from "vitest";
import { inventoryDefinition, INVENTORY_DEFINITIONS } from "./inventory";
import {
  ITEM_TAGS,
  itemTagProblem,
  itemTags,
  shipAmmoTag,
  tagWords,
} from "./item-tags";
import { RACK_PLACES } from "./rack-kinds";
import { SHIP_AMMO_DEFINITIONS } from "./ship-ammunition";

const has = (id: string, ...tags: string[]) =>
  tags.filter((tag) => !itemTags(inventoryDefinition(id)).has(tag));

test("every item says what it is, in words of the list", () => {
  expect(
    INVENTORY_DEFINITIONS.flatMap((d) => {
      const problem = itemTagProblem(d);
      return problem ? [`${d.id}: ${problem}`] : [];
    }),
  ).toEqual([]);
});

test("no tag is left without an item", () => {
  const used = new Set(INVENTORY_DEFINITIONS.flatMap((d) => [...itemTags(d)]));
  // Only for things made in developer mode.
  expect(Object.keys(ITEM_TAGS).filter((tag) => !used.has(tag))).toEqual([
    "other",
  ]);
  for (const tag of Object.keys(RACK_PLACES)) expect(used).toContain(tag);
});

test("an item has the general tag and the exact one", () => {
  expect(has("rifle", "weapon", "weapon.long-gun", "held")).toEqual([]);
  expect(has("grenade", "weapon.thrown", "size.compact")).toEqual([]);
  expect(has("ammo-mag-carbine", "ammo", "ammo.flechette")).toEqual([]);
  expect(has("power-cell", "ammo", "ammo.cell")).toEqual([]);
  expect(has("part.ion-drive.sm", "ship-part", "size.freight")).toEqual([]);
  expect(has("crew-marine-chest", "armor", "worn.chest")).toEqual([]);
  expect(has("wardrobe-basic-jumpsuit", "clothing", "worn.uniform")).toEqual(
    [],
  );
  expect(has("contraband-bilgefire", "drink", "forbidden")).toEqual([]);
  for (const { id } of SHIP_AMMO_DEFINITIONS)
    expect(
      has(id, "ship-ammo", shipAmmoTag(id.slice("ship-ammo-".length))),
    ).toEqual([]);
});

test("a new item is asked what it is, and may say it itself", () => {
  const made = { id: "made", width: 1, height: 1, massKg: 1 };
  expect(itemTagProblem(made)).toBe(
    "Choose at least one tag that says what this is",
  );
  expect(itemTagProblem({ ...made, tags: ["material.metal"] })).toBe(undefined);
  expect(itemTagProblem({ ...made, tags: ["food", "spoon"] })).toBe(
    'There is no tag "spoon"',
  );
});

test("a filter reads as words", () => {
  expect(tagWords(["weapon.long-gun", "weapon.heavy", "tool"])).toBe(
    "long guns, heavy weapons and tools",
  );
});
