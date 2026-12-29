import { test, expect } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { fireHolders } from "./fire-holders";
import { FIRE, burn, sprayHits } from "./ship-fire";

test("pressure and absence put fires out and the nozzle must point at the fire", () => {
  expect(burn(0.3, 101, 0, 1)).toBeGreaterThan(0.3);
  expect(burn(0.3, 0, 0, 1)).toBe(0);
  expect(burn(1, 101, FIRE.unattended, 1)).toBe(0);
  expect(sprayHits(0, 2, 0, 1, 3)).toBe(true);
  expect(sprayHits(0, -2, 0, 1, 3)).toBe(false);
  expect(sprayHits(0, 2, 0, 1, 1)).toBe(false);
});
test("two wall holders with an approach on crewed plans", () => {
  const catalog = defaultPrefabComponentCatalog();
  const missing = PREFAB_SHIPS.filter(
    (doc) => doc.rooms.length && fireHolders(doc, catalog).length !== 2,
  ).map((doc) => doc.id);
  expect(missing).toEqual([]);
});
