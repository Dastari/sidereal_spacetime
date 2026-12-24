import { describe, expect, it } from "vitest";
import {
  LUMEN_PLAN,
  PREFAB_SHIPS,
  SHIP_PLANS,
  STARTER_CANDIDATES,
  WAYFARER_PLAN,
  WREN_PLAN,
  prefabById,
} from "@sidereal/content/prefabs";
import {
  parseShipPrefabJson,
  prefabOrigin,
  prefabStats,
  prefabWakePoint,
  validateShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { canOccupyDeck } from "./construction-collision";
import {
  prefabConstructionDocument,
  prefabWalkFrame,
  prefabWalkRoute,
} from "./prefab-construction";
import { prefabConstructionSpawnPreference } from "./prefab-deck-objects";

const catalog = defaultPrefabComponentCatalog();
type Leg = [string, [number, number], [number, number]];

/** Metres walked with the game's own collision; throws when there is no way. */
function walk(
  ship: ShipPrefabDocumentV1,
  from: [number, number],
  to: [number, number],
) {
  const [ox, oy] = prefabOrigin(ship);
  const local = ([x, y]: [number, number]): [number, number] => [
    -(y - oy),
    x - ox,
  ];
  const stops = [
    local(from),
    ...prefabWalkRoute(ship, catalog, local(from), local(to)),
  ];
  return stops
    .slice(1)
    .reduce(
      (m, p, i) => m + Math.hypot(p[0] - stops[i][0], p[1] - stops[i][1]),
      0,
    );
}

describe.each(SHIP_PLANS.map((ship) => [ship.id, ship] as const))(
  "the plan %s",
  (_, ship) => {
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
      expect(s.accelerationMs2).toBeGreaterThan(2.4);
    });
  },
);

// One leg for every door, so each is walked through.
const LEGS: [ShipPrefabDocumentV1, Leg[]][] = [
  [
    WAYFARER_PLAN,
    [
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
    ],
  ],
  [
    WREN_PLAN,
    [
      ["bunk to the helm", [5, 2.5], [11.2, 0]],
      ["bunk to the kitchen", [5, 2.5], [6.7, 0.35]],
      ["bunk to the reactor", [5, 2.5], [3.4, 2.4]],
      ["reactor to the fuel", [3.4, 2.4], [2.6, -2.3]],
      ["machine room to the hold", [2.6, -2.3], [5.6, -2.6]],
      ["hold to the airlock", [5.6, -2.6], [8.4, -2.6]],
      ["airlock to the table", [8.4, -2.6], [5.7, 1.1]],
      ["entry to the washroom", [9, 0.6], [9, 3]],
    ],
  ],
  [
    LUMEN_PLAN,
    [
      ["bunk to the reactor", [7.6, 2.6], [3.5, 0]],
      ["reactor to the coolant pump", [3.5, 0], [0.7, -2.4]],
      ["reactor to the life support", [3.5, 0], [0.8, 2.4]],
      ["reactor to the store", [3.5, 0], [4.6, -2.5]],
      ["store to the airlock", [4.6, -2.5], [7.6, -2.5]],
      ["airlock to the table", [7.6, -2.5], [7.5, 0.5]],
      ["airlock to the garden", [7.6, -2.5], [10.4, -3.4]],
      ["entry to the washroom", [4.6, 1], [5, 3]],
      ["bunk to the port plants", [7.6, 2.6], [10.4, 2]],
      ["garden to the helm", [10.4, 2], [12.3, 0]],
      ["helm to the glass", [12.3, 0], [12.2, 2.4]],
    ],
  ],
];
describe.each(LEGS.map(([ship, legs]) => [ship.id, ship, legs] as const))(
  "aboard %s",
  (_, ship, legs) => {
    it.each(legs)("you can walk from the %s", (_, from, to) => {
      expect(walk(ship, from, to)).toBeGreaterThan(0);
    });
  },
);

describe("the place where people wake", () => {
  it("is beside the bunk of the Wren, and the pilot's place is the second choice", () => {
    expect(prefabWakePoint(WREN_PLAN, catalog)).toEqual([5, 2.5]);
    const frame = prefabWalkFrame(WREN_PLAN, catalog);
    const places = prefabConstructionSpawnPreference(
      prefabConstructionDocument(WREN_PLAN, catalog),
    );
    expect(places).toHaveLength(2);
    for (const position of places)
      expect(
        canOccupyDeck(
          frame,
          { shipId: frame.shipId, deckId: frame.deckId, position },
          0.3,
        ),
      ).toBe(true);
  });

  it("must be a bunk aboard, with nothing standing on it", () => {
    const codes = (ship: ShipPrefabDocumentV1) =>
      validateShipPrefab(ship, catalog).map((i) => i.code);
    expect(() =>
      parseShipPrefabJson(JSON.stringify({ ...WREN_PLAN, wakeBeside: "x" })),
    ).toThrow(/wakeBeside/);
    expect(codes({ ...WREN_PLAN, wakeBeside: "helm" })).toContain("wake.bunk");
    const moved = WREN_PLAN.fixtures!.map((f) =>
      f.id === "locker-a" ? { ...f, at: [4.8, 2.3] as [number, number] } : f,
    );
    expect(codes({ ...WREN_PLAN, fixtures: moved })).toContain(
      "fixture.approach",
    );
  });
});
