import { beforeAll, describe, expect, test, vi } from "vitest";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { chamberSpot } from "@sidereal/sim/station-airlock";
import {
  berthFrame,
  stationToWorld,
  worldToStation,
} from "@sidereal/sim/station-docking";
import { stationStructure } from "@sidereal/sim/station-structure";
import * as worldModule from "./index";
import { saveCharacter } from "./character-place";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import { saveShipMotion } from "./ship-place";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { show } from "./view-scenario-test-support";

const station = stationStructure("keystone", 3)!,
  NAMES = ["visitor", "north", "south", "held"] as const;
type Name = (typeof NAMES)[number];
/** In the plan: before the glass of the Wharf, and far behind the other side. */
const NORTH = [134, 230],
  SOUTH = [134, -120];

describe("what somebody on foot in Keystone is sent of space (#797)", () => {
  const world = createWorldTestContext(),
    { harness } = world,
    db = harness.db as any,
    sessions = {} as Record<Name, TestSession>,
    characters = {} as Record<Name, string>,
    ships = {} as Record<Name, string>;
  let host: { x: number; y: number; heading: number };
  const act = (auth: any, run: (ctx: any) => void) =>
    harness.withReducerTx(auth, run);
  const operator = (run: (ctx: any) => void) => act(world.operatorAuth, run);
  const move = (who: Name, [x, y]: number[]) =>
    operator((ctx) => {
      const [wx, wy] = stationToWorld(host as any, [x!, y!]),
        cell = spatialCell({ x: wx, y: wy });
      saveShipMotion(ctx.db, {
        ...shipMotionOf<ShipMotionRow>(ctx.db, ships[who])!,
        x: wx,
        y: wy,
        vx: 0,
        vy: 0,
        cellX: BigInt(cell.cellX),
        cellY: BigInt(cell.cellY),
      });
    });
  let placed = 0;
  const place = (roomId: string) =>
    operator((ctx) =>
      worldModule.operatorPlaceCharacter(ctx, {
        operationId: `outlook-${++placed}`,
        characterId: characters.visitor,
        stationId: "keystone-test",
        roomId,
      }),
    );
  const enter = (roomId: string) => {
    place(roomId);
    world.stepWorldTicks(1);
  };
  const rows = (view: string): any[] => {
    const ctx = harness.viewContext(sessions.visitor.auth) as any,
      now = show(view, ctx);
    // The same without what the world step remembers.
    const measured = Object.create(ctx.db, {
      spaceContacts: { value: undefined },
    });
    expect(show(view, { ...ctx, db: measured }), view).toBe(now);
    return JSON.parse(now);
  };
  const seen = (view = "visibleShipMotion") => {
    const ids = new Set(rows(view).map((row) => row.shipId));
    return NAMES.filter((who) => ids.has(ships[who]));
  };

  beforeAll(() => {
    world.configureStarterPrefab();
    for (const who of NAMES) {
      sessions[who] = world.connectDevPlayer(`outlook-${who}`);
      const entered = world.enterPlayer(sessions[who], `Outlook ${who}`);
      characters[who] = entered.characterId;
      ships[who] = entered.shipId;
    }
    act(sessions.visitor.auth, (ctx) => worldModule.claimInputControl(ctx, {}));
    world.stepWorldTicks(1);
    const near = shipMotionOf<ShipMotionRow>(db, ships.visitor)!;
    host = { x: near.x - 230, y: near.y - 100, heading: 0.4 };
    operator((ctx) =>
      worldModule.operatorPlaceStation(ctx, {
        operationId: "outlook-station",
        stationId: "keystone-test",
        planId: "keystone",
        planRevision: 3,
        systemId: near.systemId,
        name: "Keystone",
        factionId: "federation",
        ...host,
        stage: "testers",
      }),
    );
    operator((ctx) =>
      worldModule.operatorSetStationTester(ctx, {
        operationId: "outlook-tester",
        characterId: characters.visitor,
        allowed: true,
      }),
    );
    move("north", NORTH);
    move("south", SOUTH);
    move("held", [134, -140]);
  });

  test("somebody who arrives sees out at once, before the next step", () => {
    expect(seen()).toContain("north");
    place("wharf");
    expect(seen()).toEqual(["visitor", "north"]);
    world.stepWorldTicks(1);
    expect(seen()).toEqual(["visitor", "north"]);
    place("belts");
    expect(seen()).toEqual(["visitor"]);
  });
  test("the first ship entering empty station cells appears through the window and leaves again", () => {
    enter("wharf");
    const original = shipMotionOf<ShipMotionRow>(db, ships.visitor)!;
    for (const [i, who] of NAMES.entries()) move(who, [2500 + i * 200, 3100]);
    try {
      expect(seen("nearShipMotion")).toEqual(["visitor"]);
      move("north", NORTH);
      expect(seen("nearShipMotion")).toEqual(["visitor", "north"]);
      move("north", [2700, 3100]);
      expect(seen("nearShipMotion")).toEqual(["visitor"]);
    } finally {
      operator((ctx) => saveShipMotion(ctx.db, original));
      move("north", NORTH);
      move("south", SOUTH);
      move("held", [134, -140]);
    }
  });
  test("skips motion scans only while the room has no view of outside traffic", () => {
    const scans = () => {
      const ctx = harness.viewContext(sessions.visitor.auth);
      const source = ctx.db.shipWorldMotion;
      const cell = vi.fn(source.by_cell.filter.bind(source.by_cell));
      const system = vi.fn(source.by_system.filter.bind(source.by_system));
      const watched = Object.create(source, {
        by_cell: { value: { filter: cell } },
        by_system: { value: { filter: system } },
      });
      const db = Object.create(ctx.db, { shipWorldMotion: { value: watched } });
      const actual = show("nearShipMotion", { ...ctx, db });
      expect(actual).toBe(show("nearShipMotion", ctx));
      expect(actual).toContain(ships.visitor);
      return cell.mock.calls.length + system.mock.calls.length;
    };
    enter("belts");
    expect(scans()).toBe(0);
    // The atrium has a sight line even though it is well inside the station.
    enter("atrium");
    expect(scans()).toBeGreaterThan(0);
    expect(seen("nearShipMotion")).toEqual(["visitor", "north"]);
    enter("belts");
    expect(scans()).toBe(0);
  });
  test("a malformed outlook cannot take away the return ship", () => {
    enter("belts");
    const row = db.stationOutlook.characterId.find(characters.visitor);
    const set = (outlookJson: string) =>
      operator((ctx) => {
        ctx.db.stationOutlook.characterId.update({ ...row, outlookJson });
      });
    try {
      set("{");
      expect(seen("nearShipMotion")).toEqual(["visitor"]);
    } finally {
      set(row.outlookJson);
    }
  });
  test("only their own ship in a room without a window", () => {
    enter("belts");
    expect(seen()).toEqual(["visitor"]);
    for (const view of ["visibleShipDescriptions", "visibleShipLogic"])
      expect(
        seen(view).filter((who) => who !== "visitor"),
        view,
      ).toEqual([]);
  });
  test("the ship before the glass, not the one behind the wall", () => {
    enter("wharf");
    expect(seen()).toEqual(["visitor", "north"]);
    move("north", SOUTH);
    move("south", NORTH);
    world.stepWorldTicks(1);
    expect(seen()).toEqual(["visitor", "south"]);
    move("north", NORTH);
    move("south", SOUTH);
    world.stepWorldTicks(1);
    expect(seen("visibleShipDescriptions")).toEqual(["visitor", "north"]);
  });
  test("the ship before the glass of the next room, before the door to it opens", () => {
    enter("eva");
    const door = station.decks
        .get(2)!
        .openings.find(({ id }) => id === "eva--wharf")!,
      walkTo = (before: number) => {
        operator((ctx) =>
          saveCharacter(ctx, {
            ...ctx.db.character.id.find(characters.visitor),
            localX: (door.a[0] + door.b[0]) / 2,
            localY: door.a[1] - before,
          }),
        );
        world.stepWorldTicks(1);
        return seen();
      };
    expect(walkTo(8)).toEqual(["visitor"]);
    expect(walkTo(5.5)).toEqual(["visitor", "north"]);
    expect([...db.stationDoorState.iter()].map((row) => row.wayId)).toEqual([]);
    // Somebody who stands still sees the next room go when its door is locked.
    const id = "keystone-test/eva--wharf",
      lock = (locked: boolean) => {
        operator((ctx) => {
          ctx.db.stationDoorState.id.delete(id);
          if (locked)
            ctx.db.stationDoorState.insert({
              ...{ id, stationId: "keystone-test", wayId: "eva--wharf" },
              ...{ open: false, fromOpen: 0, sinceMicros: 0n, locked },
              ...{ refused: false, clearedMicros: 0n },
            });
        });
        world.stepWorldTicks(1);
        return seen();
      };
    expect(lock(true)).toEqual(["visitor"]);
    expect(lock(false)).toEqual(["visitor", "north"]);
    expect(walkTo(8)).toEqual(["visitor"]);
  });
  test("a ship at a collar from every room, one over its pad from the bay, and one in its own hangar from nowhere", () => {
    const { by_station } = db.stationBerthClaim;
    expect([...by_station.filter("keystone-test")]).toEqual([]);
    const claim = (berthId: string, kind: string, phase = "docked") =>
      operator((ctx) => {
        ctx.db.stationBerthClaim.shipId.delete(ships.held);
        ctx.db.stationBerthClaim.insert({
          shipId: ships.held,
          stationId: "keystone-test",
          berthKey: `keystone-test/${berthId}`,
          berthId,
          wantedBerthId: "",
          entryId: "",
          kind,
          characterId: characters.held,
          phase,
          collarM: 0,
          shiftM: 0,
          fromX: 0,
          fromY: 0,
          fromVx: 0,
          fromVy: 0,
          fromHeading: 0,
          fromOmega: 0,
          toX: 134,
          toY: -140,
          toHeading: 0,
          moveSeconds: 0,
          collarOut: false,
          doorOpened: false,
          queuedMicros: 0n,
          // The hatch is just opening.
          phaseMicros: ctx.timestamp.microsSinceUnixEpoch,
          expiresMicros: 0n,
          revision: 1n,
        });
        // What the step remembered is from before.
        ctx.db.spaceContacts.observerId.delete(characters.visitor);
      });
    enter("belts");
    claim("N3", "collar");
    expect(seen()).toEqual(["visitor", "held"]);
    claim("P1", "pad", "rising");
    expect(seen()).toEqual(["visitor"]);
    // Its name stands on the departures board.
    expect(seen("visibleShipDescriptions")).toEqual(["visitor", "held"]);
    enter("pad-bay-P1");
    expect(seen()).toContain("held");
    claim("P1", "pad");
    for (const view of ["visibleShipMotion", "visibleShipDescriptions"])
      expect(seen(view), view).not.toContain("held");
    operator((ctx) => void ctx.db.stationBerthClaim.shipId.delete(ships.held));
  });
  test("everything around from the chamber of an airlock", () => {
    enter("wharf");
    const hatch = station.plan.berths.find(({ id }) => id === "EVA")!,
      { at: door, out } = berthFrame(station.plan, hatch),
      at = chamberSpot(station.plan, hatch, [
        door[0] + out[0] * 2,
        door[1] + out[1] * 2,
      ]);
    operator((ctx) =>
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characters.visitor),
        localX: at.x,
        localY: at.y,
      }),
    );
    world.stepWorldTicks(1);
    expect(seen()).toEqual([...NAMES]);
    // Floating out changes nothing, and neither does coming in again.
    const [x, y] = stationToWorld(host as any, [at.x, at.y]),
      cell = spatialCell({ x, y });
    operator((ctx) =>
      ctx.db.evaBody.insert({
        characterId: characters.visitor,
        owner: sessions.visitor.identity,
        systemId: shipMotionOf<ShipMotionRow>(ctx.db, ships.visitor)!.systemId,
        cellX: BigInt(cell.cellX),
        cellY: BigInt(cell.cellY),
        phase: "free",
        x,
        y,
        vx: 0,
        vy: 0,
        heading: 0,
        anchorShipId: "",
        localX: 0,
        localY: 0,
        localHeading: 0,
        refShipId: "",
        refVx: 0,
        refVy: 0,
        forward: 0,
        strafe: 0,
        turn: 0,
        walking: false,
        exitShipId: ships.visitor,
        visitId: "",
        deckId: "",
        returnEndsMicros: 0n,
        serverTick: 0n,
        revision: 1n,
      }),
    );
    expect(seen()).toEqual([...NAMES]);
    operator(
      (ctx) => void ctx.db.evaBody.characterId.delete(characters.visitor),
    );
    expect(seen()).toEqual([...NAMES]);
    enter("belts");
    expect(seen()).toEqual(["visitor"]);
  });
  test("the scanners of the ship left behind tell nothing either", () => {
    enter("belts");
    for (const view of [
      "ownScannerPlot",
      "ownScannerContacts",
      "ownTargetIntel",
    ])
      expect(rows(view), view).toEqual([]);
  });
});
