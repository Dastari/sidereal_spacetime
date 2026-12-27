import { describe, expect, it } from "vitest";
import {
  BASTION_PLAN,
  FACTION_SHUTTLES,
  JACKAL_PLAN,
  PREFAB_SHIPS,
  SHUTTLE_PLAN,
  SHIP_PLANS,
  SNUB_FIGHTERS,
  STARTER_CANDIDATES,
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
import {
  inChamber,
  inDoorway,
  reachablePanel,
  shipLogicModel,
} from "./ship-logic-model";
import { compilePrefabShipSystems } from "./prefab-ship-systems";
import { powerDevices, stepPower, type PowerDeviceState } from "./ship-power";
import { shipBuildProblems } from "./ship-build-check";
import { prefabHandling } from "./prefab-handling";
import { blockedDoors, piecesOutOfReach } from "./ship-plan-walk";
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

  it("passes the ship rules and survives storage", () =>
    every(
      PLANS.map((ship) => [ship.id, ship] as const),
      (_, ship) => {
        expect(validateShipPrefab(ship, catalog)).toEqual([]);
        expect(parseShipPrefabJson(JSON.stringify(ship))).toEqual(ship);
        expect(prefabById(ship.id)).toBe(ship);
        if (ship !== WREN_PLAN) {
          expect(PREFAB_SHIPS).not.toContain(ship);
          expect(STARTER_CANDIDATES).not.toContain(ship.id);
        }
      },
    ));

  // Shuttles and fighters have no bed: one wakes at the pilot's place.
  it("wakes people beside a bunk, on free floor", () =>
    every(
      PLANS.filter((ship) => !BEDLESS.includes(ship)).map(
        (ship) => [ship.id, ship] as const,
      ),
      (_, ship) => {
        expect(ship.wakeBeside).toMatch(/^bunk/);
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

  it("can be built: every room, bunk, lock and machine works", () =>
    every(
      PLANS.map((ship) => [ship.id, ship] as const),
      (_, ship) => expect(shipBuildProblems(ship, catalog)).toEqual([]),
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

// Every room, bunk, console and machine is reached on foot (above and below); a door that
// is too tight would still show nowhere if there is another way round.
it("lets people through every inner door of every ship", () =>
  every(
    PLANS.map((ship) => [ship.id, ship] as const),
    (_, ship) => expect(blockedDoors(ship)).toEqual([]),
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
    PLANS.map((ship) => [ship.id, ship] as const),
    (_, ship) => {
      const { doors, panels } = shipLogicModel(ship, catalog)!;
      const blocked = panels.filter(({ deviceId, side, front }) =>
        doors.some(
          (door) =>
            ((!door.exterior && /-inside$/.test(deviceId)) ||
              (!left.includes(ship) && side === "interior")) &&
            inDoorway(door, front),
        ),
      );
      expect(blocked.map(({ deviceId }) => deviceId)).toEqual([]);
    },
  );
});

it("one can reach each usable seat, bed, console, machine, locker and kitchen", () =>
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
        chair = prefabPilotChair(ship, catalog)!.at,
        // The door of the Provost is two tiles wide, with the button beside the far one.
        door = [2.5, ship.id === "cw.s.shuttle-plan" ? 2.5 : 1.5];
      const pressed = [door, [4, 1.5], chair].map(
        (p) => reachablePanel(model, at([p[0]!, p[1]!]), "interior")?.deviceId,
      );
      expect(pressed).toEqual([
        "personnel-hall-2",
        "personnel-inside",
        "personnel-hall",
      ]);
    },
  ));

// Whoever leaves through the lock shuts its inner doors behind them.
it("one can open the inner doors of a lock from the room behind them", () =>
  every(
    [...new Set([...PLANS, ...PREFAB_SHIPS])].map(
      (ship) => [ship.id, ship] as const,
    ),
    (_, ship) => {
      const model = shipLogicModel(ship, catalog);
      const stuck = (model?.chambers ?? []).flatMap((chamber) =>
        model!.graph.wires
          .get(chamber.controllerId + ".inner")!
          .map(({ device }) => model!.doors.find((d) => d.deviceId === device)!)
          .filter(({ center, normal, along, span, deviceId }) => {
            const works = [-span / 2, 0, span / 2]
              .flatMap((u) =>
                [0.6, -0.6].map((v): [number, number] => [
                  center[0] + along[0] * u + normal[0] * v,
                  center[1] + along[1] * u + normal[1] * v,
                ]),
              )
              .filter((at) => !inChamber(chamber, at))
              .flatMap((at) => {
                const button = reachablePanel(
                  model!,
                  at,
                  "interior",
                  (id) => id === deviceId,
                );
                return (
                  model!.graph.wires.get(button?.deviceId + ".pressed") ?? []
                );
              });
            return !works.some(
              ({ device, port }) =>
                device === chamber.controllerId &&
                ["cycle", "open_inner"].includes(port),
            );
          }),
      );
      expect(stuck.map(({ deviceId }) => deviceId)).toEqual([]);
    },
  ));

it("the Bastion speeds up, stops and turns like the ship it replaces", () => {
  const today = prefabById("fed.l.bastion")!;
  const now = prefabHandling(today, catalog);
  const plan = prefabHandling(BASTION_PLAN, catalog);
  expect(prefabStats(BASTION_PLAN, catalog).accelerationMs2).toBeGreaterThan(3);
  expect(plan.zeroToCruiseS).toBeLessThanOrEqual(now.zeroToCruiseS);
  expect(plan.stopS).toBeLessThanOrEqual(now.stopS);
  expect(plan.turn90S).toBeLessThanOrEqual(now.turn90S * 1.05);
});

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
