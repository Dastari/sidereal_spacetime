import { describe, expect, it } from "vitest";
import { PREFAB_SHIPS, SHIP_PLANS } from "./prefabs";
import { CATHEDRAL_PLAN } from "./prefabs/cathedral-plan";
import { defaultPrefabComponentCatalog } from "./ship-prefab-catalog";
import { deriveInterior, validateShipPrefab } from "./ship-prefab";

const catalog = defaultPrefabComponentCatalog();

describe("the ship check", () => {
  // It runs inside reducers, where the whole world waits for it.
  it("derives each prefab ship and plan once, not once for every machine and button", () => {
    for (const source of [...PREFAB_SHIPS, ...SHIP_PLANS]) {
      const ship = structuredClone(source as (typeof SHIP_PLANS)[number]);
      const { volumes } = ship;
      let asked = 0;
      Object.defineProperty(ship, "volumes", {
        enumerable: true,
        get: () => (asked++, volumes),
      });
      validateShipPrefab(ship, catalog);
      expect(asked, source.id).toBeLessThan(20);
    }
  });

  it("forgets the ship afterwards, because editors change it in place", () => {
    const ship = structuredClone(CATHEDRAL_PLAN);
    const errors = () =>
      validateShipPrefab(ship, catalog).filter((i) => i.severity === "error");
    expect(errors()).toEqual([]);
    const floors = deriveInterior(ship, 0, catalog).floors.length;
    const lost = ship.rooms.pop()!;
    expect(deriveInterior(ship, 0, catalog).floors.length).toBeLessThan(floors);
    expect(errors()).not.toEqual([]);
    ship.rooms.push(lost);
    expect(errors()).toEqual([]);
  });
});
