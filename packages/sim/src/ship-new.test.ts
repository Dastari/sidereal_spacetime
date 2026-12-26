import { describe, expect, it } from "vitest";
import { addBill, type shipMaterials } from "@sidereal/content/ship-materials";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { shipRoomStamp } from "@sidereal/content/ship-room-stamps";
import {
  bridgeStampId,
  shipStart,
  SHIP_STARTS,
} from "@sidereal/content/ship-starts";
import { newBuildProblem, shipBuildProblems } from "./ship-build-check";
import { buildDroneSpecFor, buildOrderMaterials } from "./ship-build-queue";
import {
  applyExteriorSwaps,
  exteriorSwapsOf,
  prefabExteriorAssetIdForDocument,
  prefabIdOfExterior,
} from "./ship-exterior";
import {
  flightNeeds,
  cannotFlyYet,
  newShipDone,
  newShipOrder,
  newShipProblem,
  newShipSoFar,
  newShipSteps,
} from "./ship-new";
import { orderCommands } from "./ship-order";
import {
  editVessel,
  NEW_SHIP_PROFILE,
  PLAYER_PROFILE,
  type VesselCommand,
} from "./vessel-edit";

const catalog = defaultPrefabComponentCatalog(),
  HULL = "fed.s.wren-plan",
  start = shipStart(HULL)!;
const does = (
  ship: ShipPrefabDocumentV1,
  commands: VesselCommand[],
  profile = NEW_SHIP_PROFILE,
) => {
  const edit = editVessel(ship, commands, { catalog, profile });
  if (!edit.ok) throw Error(edit.problems[0]!.text);
  return edit.document;
};
const stamp = (
  id: string,
  room: string,
  x: number,
  y: number,
): VesselCommand => ({ do: "room-stamp", id, stamp: room, at: [x, y] });
const place = (
  id: string,
  what: string,
  x: number,
  y: number,
  turn: "fore" | "aft" | "port" | "starboard" = "fore",
): VesselCommand => ({ do: "place", id, what, at: [x, y], turn });
const FIRST = [
  stamp("n-bridge", bridgeStampId(HULL), 10, -4),
  stamp("n-hall", "room.corridor.3x2", 7, -1),
  stamp("n-lock", "room.airlock.3x3", 7, -4),
];
const missing = (ship: ShipPrefabDocumentV1) =>
  flightNeeds(ship, catalog)
    .filter((n) => !n.done)
    .map((n) => n.id);
const sorted = (bill: Record<string, number>) =>
  Object.fromEntries(Object.entries(bill).sort());

describe("a new ship from an empty plan (#1491)", () => {
  it("begins with a bare hull, and every hull has its bridge", () => {
    for (const id of SHIP_STARTS) {
      const hull = shipStart(id)!,
        bridge = shipRoomStamp(bridgeStampId(id))!;
      expect([hull.rooms, hull.mounts, hull.edges]).toEqual([[], [], []]);
      const next = does(hull, [
        stamp("b", bridge.id, ...(bridge.bow!.at as [number, number])),
      ]);
      expect(missing(next), id).not.toContain("bridge");
    }
  });

  it("says what is missing until the ship can fly, and accepts it piece by piece", () => {
    let ship = start;
    expect(newShipProblem(ship, catalog)).toMatch(/^Bridge is missing/);
    ship = does(ship, FIRST.slice(0, 2));
    expect(newShipProblem(ship, catalog)).toMatch(/^Airlock is missing/);
    ship = does(ship, FIRST.slice(2));
    expect(newShipProblem(ship, catalog)).toBeUndefined();
    // It can be built, but not flown: the helm says what is open.
    expect(cannotFlyYet(ship, catalog)).toMatch(
      /^This ship cannot fly yet. Still missing: .*engine/,
    );
    expect(missing(ship)).toEqual([
      ...["reactor", "fuel", "engine", "thrusters", "cooling", "air"],
    ]);
    // It stands now, so these are orders like for any ship, one after the other.
    for (const [commands, still] of [
      [
        [
          stamp("n-plant", "room.cargo.m", 4, -2),
          place("n-r", "reactor.sm", 4, -2),
        ],
        ["fuel", "engine", "thrusters", "cooling", "air"],
      ],
      [
        [
          stamp("n-hall2", "room.corridor.2x2", 8, 1),
          place("n-t", "fuel-tank.sm", 5, 0),
          place("n-l", "life-support.sm", 8, 2),
        ],
        ["engine", "thrusters", "cooling"],
      ],
      [
        [
          place("n-e1", "thrust-block.sm", 0, -2, "aft"),
          place("n-e2", "thrust-block.sm", 0, 2, "aft"),
        ],
        ["thrusters", "cooling"],
      ],
      [
        [
          place("n-c1", "rcs.sm", 10.5, -4, "starboard"),
          place("n-c2", "rcs.sm", 10.5, 4, "port"),
          { do: "place", id: "n-d1", what: "radiator.md", at: [1, 1] },
          { do: "place", id: "n-d2", what: "radiator.md", at: [1, -3] },
        ],
        // Radiators alone cool nothing: a pump has to bring them the heat.
        ["cooling"],
      ],
      [[place("n-p", "coolant-pump.sm", 6, -2)], []],
    ] as [VesselCommand[], string[]][]) {
      const next = does(ship, commands, PLAYER_PROFILE);
      expect(newBuildProblem(ship, next, catalog)).toBeUndefined();
      ship = next;
      expect(missing(ship)).toEqual(still);
    }
    expect(shipBuildProblems(ship, catalog)).toEqual([]);
    // A ship that can fly does not get worse again.
    const { document } = editVessel(ship, [{ do: "remove", id: "n-r" }], {
      catalog,
      profile: PLAYER_PROFILE,
    }) as { document: ShipPrefabDocumentV1 };
    expect(newBuildProblem(ship, document, catalog)).toMatch(/Power deficit/);
  });

  it("is built by drones in steps that take exactly its material", () => {
    const tile: VesselCommand = { do: "hull-add", cell: [-1, 0] },
      ship = does(start, [tile, ...FIRST]),
      commands = orderCommands(start, ship, catalog, NEW_SHIP_PROFILE);
    expect(does(start, commands)).toEqual(ship);
    const { required } = buildOrderMaterials(
      newShipOrder(ship, catalog),
      catalog,
      () => 0,
    );
    const steps = newShipSteps(
      ...([start, ship, commands, catalog] as const),
      ...([buildDroneSpecFor("station"), 4, required] as const),
    );
    expect(steps.map((s) => s.label)).toEqual([
      ...[1, 2, 3, 4].map((i) => `Hull, section ${i} of 4`),
      ...["Bridge", "Corridor", "Airlock"],
    ]);
    const used: ReturnType<typeof shipMaterials>["built"] = {};
    for (const s of steps) {
      addBill(used, s.materialBill);
      expect(s.backBill).toEqual({});
      expect(Number(s.durationMicros)).toBeGreaterThan(0);
    }
    expect(sorted(used)).toEqual(sorted(required));
    const soFar = (n: number) =>
      newShipSoFar(start, newShipDone(commands, steps, n), catalog);
    expect(soFar(2).rooms).toEqual([]);
    expect(soFar(5).rooms.map((r) => r.id)).toEqual(["n-bridge"]);
    expect(soFar(7)).toEqual(ship);
  });

  it("looks from outside like what was built, and not like its plan", () => {
    const plan = prefabById(HULL)!,
      ship = does(start, [
        { do: "hull-remove", cell: [0, 3] },
        ...FIRST,
        {
          ...{ do: "place", id: "n-g", what: "autocannon.sm", at: [4, 0] },
          roof: { kind: "turret", facing: "fore" },
        } as VesselCommand,
        place("n-e1", "thrust-block.sm", 0, -2, "aft"),
      ]),
      id = prefabExteriorAssetIdForDocument(plan, ship);
    expect(prefabIdOfExterior(id)).toBe(HULL);
    const seen = applyExteriorSwaps(plan, exteriorSwapsOf(id)!),
      outside = (doc: ShipPrefabDocumentV1) =>
        doc.mounts
          .filter((m) => m.attach !== "interior" && m.attach !== "edge")
          .map((m) => `${m.component} ${m.at}`)
          .sort();
    expect(outside(seen)).toEqual(outside(ship));
    expect(seen.mountTiles).toMatchObject(
      ship.mountTiles!.map(({ kind, at, facing }) => ({ kind, at, facing })),
    );
    const tiles = (doc: ShipPrefabDocumentV1) =>
      doc.volumes[0]!.tiles.map((t) => `${t.shape} ${t.x},${t.y}`).sort();
    expect(tiles(seen)).toEqual(tiles(ship));
    expect(seen.markings.name).toBe("");
  });
});
