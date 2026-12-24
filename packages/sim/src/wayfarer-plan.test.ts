import { describe, expect, it } from "vitest";
import {
  PREFAB_SHIPS,
  STARTER_CANDIDATES,
  WAYFARER_PLAN as ship,
  prefabById,
} from "@sidereal/content/prefabs";
import {
  parseShipPrefabJson,
  prefabOrigin,
  prefabStats,
  validateShipPrefab,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabWalkRoute } from "./prefab-construction";

const catalog = defaultPrefabComponentCatalog();
const [ox, oy] = prefabOrigin(ship);
const local = (x: number, y: number): [number, number] => [-(y - oy), x - ox];
const walk = (from: [number, number], to: [number, number]) => {
  const route = prefabWalkRoute(ship, catalog, local(...from), local(...to));
  return route.reduce(
    (m, p, i) =>
      m +
      Math.hypot(
        p[0] - (route[i - 1] ?? local(...from))[0],
        p[1] - (route[i - 1] ?? local(...from))[1],
      ),
    0,
  );
};

describe("the plan of the one Wayfarer", () => {
  it("passes the ship rules and survives storage", () => {
    expect(validateShipPrefab(ship, catalog)).toEqual([]);
    expect(parseShipPrefabJson(JSON.stringify(ship))).toEqual(ship);
  });

  it("is only there to look at", () => {
    expect(prefabById(ship.id)).toBe(ship);
    expect(PREFAB_SHIPS).not.toContain(ship);
    expect(STARTER_CANDIDATES).not.toContain(ship.id);
  });

  it("has power, cooling and thrust to spare", () => {
    const s = prefabStats(ship, catalog);
    expect(s.powerBalanceW).toBeGreaterThan(0);
    expect(s.heatBalanceW).toBeLessThan(0);
    expect(s.accelerationMs2).toBeGreaterThan(2.5);
  });

  // One leg for every door, so each is walked through with the game's own collision.
  it.each<[string, [number, number], [number, number]]>([
    ["bunk to the way", [9.2, 3.6], [8.6, 0]],
    ["second bunk to the plants", [11.2, 3.6], [13.3, 2.4]],
    ["plants to the sofa", [13.3, 2.4], [17.4, 5.6]],
    ["washroom to the way", [7, 3], [6.6, 0]],
    ["reactor to the way", [5.5, 1.5], [6.6, 0]],
    ["fuel to the engineer's place", [3.5, -2.5], [4.5, 4.4]],
    ["machine room to the hold", [5.4, -2.4], [9, -2]],
    ["hold to the way", [9, -2], [9, 0]],
    ["hold to the workbench", [9, -2], [13, -3.6]],
    ["workbench to the way", [13, -3.6], [13, 0]],
    ["workbench to the suits", [13, -3.6], [16.4, -3]],
    ["airlock to the suits", [16.5, -6.5], [16.4, -3]],
    ["suits to the table", [16.4, -3], [17, 1.2]],
    ["aft way to the galley", [14, 0], [20.4, -3.6]],
    ["galley to the sickbay", [20.4, -3.6], [22.3, -1.6]],
    ["captain to the command seat", [22.6, 2], [24.6, 3]],
    ["commons to the helm", [20, 0], [26.2, 0]],
  ])("lets you walk from the %s", (_, from, to) => {
    expect(walk(from, to)).toBeGreaterThan(0);
  });
});
