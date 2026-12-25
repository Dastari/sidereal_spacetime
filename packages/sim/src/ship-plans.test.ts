import { describe, expect, it } from "vitest";
import {
  BASTION_PLAN,
  FACTION_SHUTTLES,
  JACKAL_PLAN,
  PREFAB_SHIPS,
  SHUTTLE_PLAN,
  SHIP_PLANS,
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
import { inDoorway, reachablePanel, shipLogicModel } from "./ship-logic-model";
import { shipBuildProblems } from "./ship-build-check";
import { prefabHandling } from "./prefab-handling";
import { blockedDoors, piecesOutOfReach } from "./ship-plan-walk";
import { every } from "@sidereal/content/test-every";

const catalog = defaultPrefabComponentCatalog();

/** All plans of the new kind: those in the game and those still to look at. */
const PLANS = [WREN_PLAN, ...SHIP_PLANS],
  SHUTTLES = [SHUTTLE_PLAN, ...FACTION_SHUTTLES];

describe("every ship plan", () => {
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

  // A shuttle has no bed: one wakes at the pilot's place.
  it("wakes people beside a bunk, on free floor", () =>
    every(
      PLANS.filter((ship) => !SHUTTLES.includes(ship)).map(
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
  // Two locks have no other free wall. There one steps clear.
  const left = [SHUTTLE_PLAN, JACKAL_PLAN];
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

it("one can walk to the pilot's chair, and to every console, machine, locker and kitchen", () =>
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

it("the Bastion speeds up, stops and turns like the ship it replaces", () => {
  const today = prefabById("fed.l.bastion")!;
  const now = prefabHandling(today, catalog);
  const plan = prefabHandling(BASTION_PLAN, catalog);
  expect(prefabStats(BASTION_PLAN, catalog).accelerationMs2).toBeGreaterThan(3);
  expect(plan.zeroToCruiseS).toBeLessThanOrEqual(now.zeroToCruiseS);
  expect(plan.stopS).toBeLessThanOrEqual(now.stopS);
  expect(plan.turn90S).toBeLessThanOrEqual(now.turn90S * 1.05);
});
