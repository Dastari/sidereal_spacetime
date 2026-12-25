import { describe, expect, it } from "vitest";
import {
  ALBATROSS_PLAN,
  FACTION_SHUTTLES,
  HERON_PLAN,
  JACKAL_PLAN,
  LUMEN_PLAN,
  MARAUDER_PLAN,
  MAW_PLAN,
  PREFAB_SHIPS,
  SHUTTLE_PLAN,
  SHIP_PLANS,
  SNUB_FIGHTERS,
  STARTER_CANDIDATES,
  WAYFARER_PLAN,
  WREN_PLAN,
  prefabById,
} from "@sidereal/content/prefabs";
import {
  parseShipPrefabJson,
  prefabPilotChair,
  prefabStats,
  prefabWakePoint,
  validateShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { canOccupyDeck } from "./construction-collision";
import {
  prefabConstructionDocument,
  prefabToShipMetres,
  prefabWalkFrame,
} from "./prefab-construction";
import { prefabConstructionSpawnPreference } from "./prefab-deck-objects";
import { inDoorway, reachablePanel, shipLogicModel } from "./ship-logic-model";
import { compilePrefabShipSystems } from "./prefab-ship-systems";
import { powerDevices, stepPower, type PowerDeviceState } from "./ship-power";
import { shipBuildProblems } from "./ship-build-check";
import { piecesOutOfReach, walkPlan } from "./ship-plan-walk";
import {
  SNUB_DRIVES,
  SNUB_NOSES,
  SNUB_WINGS,
  VIREO_PLAN,
  snubFighter,
  type SnubFighter,
} from "@sidereal/content/prefabs/snub-fighters";
import { every } from "@sidereal/content/test-every";
import {
  SHIP_COMPONENT_CATALOG_ID,
  SHIP_COMPONENT_CATALOG_REVISION,
} from "@sidereal/content/ship-components-source";

const catalog = defaultPrefabComponentCatalog(),
  COMPONENTS = `${SHIP_COMPONENT_CATALOG_ID}@${SHIP_COMPONENT_CATALOG_REVISION}`;
type Leg = [string, [number, number], [number, number]];

/** All plans of the new kind: those in the game and those still to look at. */
const PLANS = [WREN_PLAN, ...SHIP_PLANS],
  SHUTTLES = [SHUTTLE_PLAN, ...FACTION_SHUTTLES],
  BEDLESS = [...SHUTTLES, ...SNUB_FIGHTERS];

describe("every ship plan", () => {
  it("cools itself under way, and its cold reactor starts", () =>
    every(
      PLANS.map((ship) => [ship.id, ship] as const),
      (_, ship) => {
        const { input, report } = compilePrefabShipSystems(ship, COMPONENTS);
        const faults = report.issues.filter(
          (i) => i.severity === "error" && /heat|power|coolant/.test(i.code),
        );
        expect(faults).toEqual([]);
        const devices = powerDevices(input, "cruise");
        // As a new ship is handed over: full batteries, everything else off.
        let states: PowerDeviceState[] = devices.map((d) => ({
          id: d.id,
          uuid: d.id,
          energyJ: d.capacityJ,
          running: false,
        }));
        let step;
        for (let i = 0; i < 20; i++) {
          step = stepPower(devices, report.networks, states);
          states = step.devices;
        }
        expect(step!.networks.some((n) => n.brownout)).toBe(false);
        expect(step!.supply["mount:reactor"] ?? 1).toBe(1);
      },
    ));

  it("shuts its lock while somebody stands at the button inside", () =>
    every(
      PLANS.map((ship) => [ship.id, ship] as const),
      (_, ship) => {
        const { doors, panels } = shipLogicModel(ship, catalog)!;
        const inner = doors.filter((d) => !d.exterior);
        for (const { deviceId, front } of panels)
          if (/-inside$/.test(deviceId))
            expect(inner.some((d) => inDoorway(d, front))).toBe(false);
      },
    ));

  it("passes the ship rules and survives storage", () =>
    every(
      PLANS.map((ship) => [ship.id, ship] as const),
      (_, ship) => {
        expect(validateShipPrefab(ship, catalog)).toEqual([]);
        expect(parseShipPrefabJson(JSON.stringify(ship))).toEqual(ship);
      },
    ));

  it("is only there to look at, until it is in the game", () =>
    every(
      SHIP_PLANS.map((ship) => [ship.id, ship] as const),
      (_, ship) => {
        expect(prefabById(ship.id)).toBe(ship);
        expect(PREFAB_SHIPS).not.toContain(ship);
        expect(STARTER_CANDIDATES).not.toContain(ship.id);
      },
    ));

  // Shuttles and fighters have no bed: one wakes at the pilot's place.
  it("wakes people beside a bunk, on free floor", () =>
    every(
      PLANS.filter((ship) => !BEDLESS.includes(ship)).map(
        (ship) => [ship.id, ship] as const,
      ),
      (_, ship) => {
        expect(prefabWakePoint(ship, catalog)).not.toBeNull();
        const frame = prefabWalkFrame(ship, catalog);
        // The bunk first, the pilot's place second.
        const places = prefabConstructionSpawnPreference(
          prefabConstructionDocument(ship, catalog),
        );
        expect(places).toHaveLength(2);
        expect(
          canOccupyDeck(
            frame,
            {
              shipId: frame.shipId,
              deckId: frame.deckId,
              position: places[0],
            },
            0.3,
          ),
        ).toBe(true);
      },
    ));

  // Outside parts in each other's way, found by the rules of #940. A changed ship is
  // only refused for new faults, so these stop nobody. Take a line out with its repair.
  const KNOWN: Record<string, readonly string[]> = {
    "cry.m.shard-plan": ["rcs-c", "rcs-a", "rcs-b", "plasma"],
    "rj.m.marauder-plan": ["guns"],
    "rj.l.maw-plan": ["guns", "missiles-s", "missiles-p", "flak"],
  };
  it("can be built: every room, bunk, lock and machine works", () =>
    every(
      PLANS.map((ship) => [ship.id, ship] as const),
      (_, ship) =>
        expect(
          shipBuildProblems(ship, catalog).map(({ ref }) =>
            ref && "id" in ref ? ref.id : ref,
          ),
        ).toEqual(KNOWN[ship.id] ?? []),
    ));

  it("is flown from a chair before the console, which one can walk to", () =>
    every(
      PLANS.map((ship) => [ship.id, ship] as const),
      (_, ship) => {
        const chair = prefabPilotChair(ship, catalog)!;
        expect(chair).toBeTruthy();
        const bed = prefabWakePoint(ship, catalog);
        if (bed) expect(walkPlan(ship, bed, chair.at)).toBeGreaterThan(0);
      },
    ));

  it("has power, cooling and thrust to spare", () =>
    every(
      PLANS.map((ship) => [ship.id, ship] as const),
      (_, ship) => {
        const s = prefabStats(ship, catalog);
        expect(s.powerBalanceW).toBeGreaterThan(0);
        expect(s.heatBalanceW).toBeLessThan(0);
        // The Cathedral is the slowest of the fleet: it carries the reactor of
        // its large gun.
        expect(s.accelerationMs2).toBeGreaterThan(
          ship.id === "au.l.cathedral-plan" ? 1.7 : 2.3,
        );
      },
    ));
});

// One leg for every door, so each is walked through.
const LEGS: [ShipPrefabDocumentV1, Leg[]][] = [
  [
    SHUTTLE_PLAN,
    [
      ["hatch to the suits", [4, 0.8], [4.5, 1.7]],
      ["suits to the chair", [4.5, 1.7], [6.5, 1.5]],
      ["chair to the reactor", [6.5, 1.5], [2.5, 1.5]],
    ],
  ],
  // The same keel under every fighter: the hood opens over the hatch.
  ...SNUB_FIGHTERS.map((ship): [ShipPrefabDocumentV1, Leg[]] => [
    ship,
    [
      ["hatch to the seat", [5.5, 0.45], [6.5, 1]],
      ["seat to the reactor", [6.5, 1], [2.5, 0.5]],
    ],
  ]),
  // The others have the same three rooms, the lock always between x 3 and 5.
  ...FACTION_SHUTTLES.map((ship): [ShipPrefabDocumentV1, Leg[]] => {
    const [x, y] = prefabPilotChair(ship, catalog)!.at;
    return [
      ship,
      [
        ["hatch to the chair", [4, ship.mounts[0]!.at[1] + 0.8], [x, y]],
        ["chair to the reactor", [x, y], [2.5, 1.5]],
      ],
    ];
  }),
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
      ["suits to the table", [16.4, -3], [17, 0.8]],
      ["aft way to the galley", [14, 0], [20.4, -3.6]],
      ["galley to the sickbay", [20.4, -3.6], [22.3, -1.6]],
      ["captain to the command seat", [21.8, 2], [24.6, 3]],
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
      ["entry to the washroom", [9, 0.6], [8.7, 2.6]],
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
      ["entry to the washroom", [4.6, 1], [5, 2.5]],
      ["bunk to the port plants", [7.6, 2.6], [10.4, 2]],
      ["garden to the helm", [10.4, 2], [12.3, 0]],
      ["helm to the glass", [12.3, 0], [12.2, 2.4]],
    ],
  ],
  [
    MARAUDER_PLAN,
    [
      ["reactor to the way", [3.6, 0], [6, 0]],
      ["reactor to the engineer's place", [3.6, 0], [1.5, 4]],
      ["reactor to the fuel", [3.6, 0], [3.7, -3.4]],
      ["machine room to the hold", [3.7, -3.4], [5.5, -3]],
      ["hold to the way", [5.5, -3], [8, 0]],
      ["hold to the magazine", [11.5, -4.5], [13, -4.5]],
      ["magazine to the boarding lock", [13, -4.5], [15.2, -4.5]],
      ["boarding lock to the table", [15.2, -4.5], [14.5, 0.25]],
      ["boarding lock to the sick bed", [15.2, -4.5], [19.4, -2.7]],
      ["way to the table", [9, 0], [14.5, 0.25]],
      ["way to the bunks", [9, 0], [6.6, 3.4]],
      ["bunks to the washroom", [8.6, 2], [11, 2.8]],
      ["washroom to the galley", [11, 2.8], [13.4, 4.4]],
      ["galley to the strongroom", [13.4, 4.4], [10, 7]],
      ["table to the captain's desk", [14.5, 0.25], [18.6, 2.6]],
      ["captain to the command seat", [18.6, 2.6], [21.6, 3.5]],
      ["captain to the fore way", [18.6, 2.6], [19.5, 0]],
      ["sick bed to the bridge", [19.4, -2.7], [22, -1.4]],
      ["table to the helm", [14.5, 0.25], [23.2, 0.5]],
    ],
  ],
  [
    HERON_PLAN,
    [
      ["reactor to the way", [5.5, 0], [6.6, 0]],
      ["reactor to the engineer's place", [5.5, 0], [4.5, 5.4]],
      ["reactor to the fuel", [5.5, 0], [4.5, -4.4]],
      ["ambulance bay to the triage bed", [8, -7], [7.7, -2]],
      ["triage to the operating table", [7.7, -2], [7, 4]],
      ["operating table to the sterile store", [7, 4], [7.6, 6.2]],
      ["way to the isolation bed", [12, 0], [11.7, 6]],
      ["way to the last bed of the ward", [12, 0], [15.5, 6.8]],
      ["way to the desk", [12, 0], [17.2, -2.8]],
      ["triage to the waiting room", [9, -2.4], [11.7, -2.4]],
      ["airlock to the waiting room", [14.5, -7], [15, -4]],
      ["waiting room to the pharmacy", [11.6, -4], [12, -6.4]],
      ["waiting room to the washroom", [15, -4], [17, -6.4]],
      ["way to the bunks", [17, 0], [20.5, 2.6]],
      ["bunks to the staff table", [20.5, 2.6], [19.75, -3.25]],
      ["staff table to the helm", [19.75, -3.25], [23.6, 0]],
    ],
  ],
  [
    ALBATROSS_PLAN,
    [
      ["reactor to the way", [5.6, 0], [8, 0]],
      ["reactor to the engineer's place", [5.6, 0], [4.5, 5.4]],
      ["reactor to the life support", [5.6, 0], [2, -3.5]],
      ["machine room to the starboard hold", [6.3, -4], [8, -2]],
      ["machine room to the port hold", [6.3, 4], [7.6, 2]],
      ["way to the starboard hatch", [17, 0], [17, -9.4]],
      ["way to the port hatch", [17, 0], [17, 9.4]],
      ["starboard hold to the load desk", [26.4, -2], [28.5, -4.5]],
      ["way to the load desk", [26, 0], [28.5, -4.5]],
      ["load desk to the suits", [28.5, -4.5], [33.8, -3]],
      ["suits to the airlock", [33.8, -3], [32.5, -6.5]],
      ["suits to the fore way", [33.8, -3], [33, 0]],
      ["fore way to the captain's bunk", [33, 0], [36.2, -4.5]],
      ["fore way to the table", [30, 0], [29.5, 1.75]],
      ["table to the kitchen", [29.5, 1.75], [30.5, 5.4]],
      ["table to the washroom", [29.5, 1.75], [34, 3]],
      ["fore way to the bunks", [33, 0], [36.4, 3.4]],
      ["fore way to the helm", [33, 0], [40.1, 0]],
    ],
  ],
  [
    JACKAL_PLAN,
    [
      ["bunk to the helm", [4.4, 2.5], [10.2, 1]],
      ["bunk to the reactor", [4.4, 2.5], [1.5, 0.5]],
      ["reactor to the hold", [1.5, 0.5], [3.7, -3]],
      ["hold to the kitchen", [3.7, -3], [6.4, 0.3]],
      ["hold to the bridge", [7.5, -2.4], [8.8, -1.6]],
      ["table to the washroom", [6.75, 0.75], [6.5, 2.5]],
    ],
  ],
  [
    MAW_PLAN,
    [
      ["engineer's place to the reactor", [1.5, 0.5], [5, -3]],
      ["engineer's place to the fuel", [1.5, 0.5], [4.4, 5]],
      ["engineer's place to the way", [1.5, 0.5], [9, 0]],
      ["reactor to the armory", [5, -3], [8.5, -3.5]],
      ["armory to the magazine", [8.5, -3.5], [9, -5.6]],
      ["armory to the way", [8.5, -3.5], [10, 0]],
      ["armory to the muster", [8.5, -3.5], [15, -2.25]],
      ["muster to the way", [15, -2.25], [14, 0]],
      ["muster to the boarding lock", [15, -2.25], [15, -7]],
      ["muster to the scrap bay", [15, -2.25], [18.5, -4.6]],
      ["way to the hangar", [12, 0], [19, 0]],
      ["hangar to the scrap bay", [19, 0], [21, -5.4]],
      ["hangar to the workshop", [26.8, 0], [27, -7]],
      ["scrap bay to the workshop", [23.6, -5.5], [27, -7]],
      ["workshop to the crane", [27, -7], [33.25, -6]],
      ["hangar to the lookout", [27.2, 3.4], [30, 4.4]],
      ["way to the bunks", [12, 0], [9.5, 2.4]],
      ["bunks to the washroom", [9.5, 2.4], [10, 4.8]],
      ["washroom to the other bunks", [10, 4.8], [9.2, 7.3]],
      ["other bunks to the kitchen", [9.2, 7.3], [14.5, 7.75]],
      ["washroom to the den", [10, 4.8], [12.5, 2.4]],
      ["way to the den", [12, 0], [14.5, 1.5]],
      ["den to the port way", [16.5, 5], [22, 5]],
      ["port way to the sick bed", [22, 5], [19.5, 7.3]],
      ["port way to the mates", [22, 5], [24.2, 7.2]],
      ["port way to the captain", [22, 5], [28.8, 7.2]],
      ["captain to the command seat", [28.8, 7.2], [32.5, 7.5]],
      ["lookout to the helm", [30, 4.4], [34.5, 6]],
    ],
  ],
];
it("lets you walk through every door of every ship", () =>
  every(
    LEGS.flatMap(([ship, legs]) =>
      legs.map(([name, from, to]) => [ship.id, name, ship, from, to] as const),
    ),
    (_id, _name, ship, from, to) => {
      expect(walkPlan(ship, from, to)).toBeGreaterThan(0);
    },
  ));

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

it("nobody who presses a lock button stands in a door", () => {
  // These locks have no other free wall. There one steps clear, or sits down.
  const left = [SHUTTLE_PLAN, JACKAL_PLAN, ...SNUB_FIGHTERS];
  every(
    PLANS.filter((ship) => !left.includes(ship)).map(
      (ship) => [ship.id, ship] as const,
    ),
    (_, ship) => {
      const { doors, panels } = shipLogicModel(ship, catalog)!;
      const blocked = panels.filter(
        ({ side, front }) =>
          side === "interior" && doors.some((door) => inDoorway(door, front)),
      );
      expect(blocked.map(({ deviceId }) => deviceId)).toEqual([]);
    },
  );
});

it("one can stand before every console, machine, locker and kitchen", () =>
  every(
    PLANS.map((ship) => [ship.id, ship] as const),
    (_, ship) => expect(piecesOutOfReach(ship)).toEqual([]),
  ));

it("nothing stands in front of a lock button", () =>
  every(
    PLANS.map((ship) => [ship.id, ship] as const),
    (_, ship) => {
      const frame = prefabWalkFrame(ship, catalog);
      const blocked = shipLogicModel(ship, catalog)!.panels.filter(
        ({ side, front }) =>
          side === "interior" &&
          !canOccupyDeck(
            frame,
            { shipId: frame.shipId, deckId: frame.deckId, position: front },
            0.3,
          ),
      );
      expect(blocked.map(({ deviceId }) => deviceId)).toEqual([]);
    },
  ));

it("a shuttle has a lock button within reach in each of its three rooms", () =>
  every(
    SHUTTLES.map((ship) => [ship.id, ship] as const),
    (_, ship) => {
      const model = shipLogicModel(ship, catalog)!,
        at = prefabToShipMetres(ship),
        chair = prefabPilotChair(ship, catalog)!.at;
      const pressed = ([[2.5, 1.5], [4, 1.5], chair] as const).map(
        (p) => reachablePanel(model, at([p[0], p[1]]), "interior")?.deviceId,
      );
      expect(pressed).toEqual([
        "personnel-hall-2",
        "personnel-inside",
        "personnel-hall",
      ]);
    },
  ));

it("a snub fighter flies with any nose, wings and drive", () => {
  const kinds = <T extends object>(of: T) => Object.keys(of) as (keyof T)[],
    all = kinds(SNUB_NOSES).flatMap((nose) =>
      kinds(SNUB_WINGS).flatMap((wings) =>
        kinds(SNUB_DRIVES).map(
          (drive): Pick<SnubFighter, "nose" | "wings" | "drive"> => ({
            nose,
            wings,
            drive,
          }),
        ),
      ),
    );
  expect(all).toHaveLength(36);
  every(
    all.map((set) => [Object.values(set).join(" "), set] as const),
    (_, set) =>
      expect(
        validateShipPrefab(
          snubFighter({
            id: VIREO_PLAN.id,
            name: VIREO_PLAN.name,
            description: VIREO_PLAN.description,
            faction: VIREO_PLAN.faction,
            theme: VIREO_PLAN.theme,
            markings: VIREO_PLAN.markings,
            ...set,
          }),
          catalog,
        ),
      ).toEqual([]),
  );
});
