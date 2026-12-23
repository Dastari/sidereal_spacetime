import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import { inventoryDefinition } from "./inventory";
import { itemModel } from "./item-models";
import { prefabById } from "./prefabs";
import {
  coverKindOf,
  coverKindsFor,
  readShipCovers,
  SHIP_COVERS,
  shipCoverItem,
} from "./ship-covers";
import { defaultPrefabComponentCatalog } from "./ship-prefab-catalog";
import { shopOffers, STATION_SHOPS } from "./station-shops";

const parts = SHIP_COVERS.flatMap((cover) => cover.parts);

test("a cover belongs to a part that exists, and a part takes one kind", () => {
  const catalog = defaultPrefabComponentCatalog();
  expect(new Set(parts).size).toBe(parts.length);
  for (const part of parts) {
    const component = catalog.get(part);
    expect(component, part).toBeDefined();
    expect(
      existsSync(
        new URL(
          `../../../assets/runtime/ship-components/covers-r001/${part}.glb`,
          import.meta.url,
        ),
      ),
      part,
    ).toBe(true);
  }
});

test("each cover is an item with a picture that an engine shop sells", () => {
  const offers = shopOffers(STATION_SHOPS.find((s) => s.id === "engines")!);
  for (const cover of SHIP_COVERS) {
    expect(shipCoverItem(cover.id)).toBe(cover);
    const item = inventoryDefinition(cover.id)!;
    expect(item).toMatchObject({ name: cover.name, massKg: cover.massKg });
    // Looks only: nothing on it may read as a figure of the ship.
    expect(Object.keys(item)).not.toContain("roll");
    expect(itemModel(item)?.icon).toBeTruthy();
    expect(offers).toContainEqual(
      expect.objectContaining({ definitionId: cover.id, price: cover.price }),
    );
  }
});

test("a ship offers only the kinds that it has a place for", () => {
  const kinds = (id: string) =>
    coverKindsFor(prefabById(id)!.mounts.map((m) => m.component));
  expect(kinds("fed.s.wren")).toContain("engines");
  expect(coverKindsFor([])).toEqual([]);
  expect(coverKindsFor(["sensor-dish.sm", "rcs.md", "airlock.sm"])).toEqual([
    "thrusters",
    "dishes",
  ]);
  expect(coverKindOf("airlock.sm")).toBeUndefined();
});

test("the list from the server is read without unknown kinds", () => {
  expect(readShipCovers("engines,dishes")).toEqual(["engines", "dishes"]);
  expect(readShipCovers("engines,sails")).toEqual(["engines"]);
  expect(readShipCovers("")).toEqual([]);
  expect(readShipCovers(undefined)).toEqual([]);
});
