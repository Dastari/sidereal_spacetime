/** The shared list of actions (#864) against the real module: what the list
 * offers in a pose, the server does. */
import { beforeAll, describe, expect, test } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  ACTION_RULES,
  type ActionVerb,
  type ActorCondition,
  objectActions,
} from "@sidereal/sim/object-actions";
import { FIXTURE_REACH_M, fixtureSide } from "@sidereal/sim/station-armoury";
import { rackContainerId, stationRacks } from "@sidereal/sim/station-racks";
import { POWER_CONSOLE_REACH_M } from "@sidereal/sim/station-sections";
import { shuttleStop } from "@sidereal/sim/station-shuttle";
import { allStationSeats, stationSeatExits } from "@sidereal/sim/station-seats";
import {
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import {
  DOOR_BUTTON_REACH_M,
  LIFT_CALL_REACH_M,
} from "@sidereal/sim/station-ways";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { shipPrefabBinding } from "./ship-logic";
import { placeOnStation } from "./station-plan-host";
import { stationSeatObject } from "./seat-reach";

const STATION = "keystone-actions";
const keystone = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
type Ctx = any;
type Point = readonly [number, number];
let world: WorldTestContext, session: TestSession, me: string, shipId: string;
let operations = 0;
const op = () => "actions-" + String(++operations).padStart(4, "0");
const db = () => world.harness.db as any;
const operator = (run: (ctx: Ctx) => void) =>
  world.harness.withReducerTx(world.operatorAuth, run);
const view = (name: keyof typeof worldModule): any[] =>
  (worldModule[name] as any)(world.harness.viewContext(session.auth));

const TRIED = "tried and taken back";
/** What the server says to a request, without keeping what it did. */
function ask(request: (ctx: Ctx) => void): string | undefined {
  try {
    world.harness.withReducerTx(session.auth, (ctx) => {
      request(ctx);
      throw Error(TRIED);
    });
  } catch (error) {
    const { message } = error as Error;
    if (message.includes(TRIED)) return undefined;
    return message;
  }
  throw Error("not taken back");
}
const move = ([localX, localY]: Point) =>
  operator((ctx) =>
    ctx.db.character.id.update({
      ...ctx.db.character.id.find(me)!,
      localX,
      localY,
    }),
  );

interface Case {
  verb: ActionVerb;
  /** Go where somebody standing can do it. */
  go: () => void;
  request: (ctx: Ctx) => void;
  /** Metres from where the character is now, and from where it can be done on
   * foot. Without them it is close by. */
  gap?: () => number;
  reachM?: number;
}
type Pose = readonly [
  name: string,
  actor: ActorCondition,
  into: (ctx: Ctx) => void,
];
/** One row for each pose: does the list offer it, and does the server do it? */
function compare(one: Case, poses: readonly Pose[]) {
  one.go();
  const distanceM = one.gap?.() ?? 0.5;
  expect(ask(one.request), `${one.verb}, standing`).toBeUndefined();
  return poses.map(([pose, actor, into]) => {
    expect(ask(into), `to be ${pose}`).toBeUndefined();
    const [listed] = objectActions(
      [
        {
          id: "it",
          verb: one.verb,
          label: "It",
          distanceM,
          reachM: one.reachM ?? 1.8,
        },
      ],
      actor,
    );
    const said = ask((ctx) => {
      into(ctx);
      one.request(ctx);
    });
    return {
      pose,
      verb: one.verb,
      list: !!listed?.allowed,
      server: said === undefined,
      said,
    };
  });
}
/** Nothing is offered that the server refuses, and nothing is held back that it
 * would do. */
const agree = (rows: ReturnType<typeof compare>) =>
  expect(rows.filter((r) => r.list !== r.server)).toEqual([]);
const crouched: Pose = [
  "crouched",
  { pose: "crouched" },
  (ctx) => worldModule.setCrouch(ctx, { crouched: true }),
];
const dead: Pose = [
  "dead",
  { pose: "standing", dead: true },
  (ctx) => {
    const { characterVitals } = ctx.db,
      old = characterVitals.characterId.find(me);
    if (old) characterVitals.characterId.delete(me);
    characterVitals.insert({
      maxHealth: 100,
      lastDamageMicros: 0n,
      downedUntilMicros: 0n,
      checkpointMicros: 0n,
      hitSequence: 0n,
      lastHitDamage: 0,
      ...old,
      characterId: me,
      health: 0,
      state: "dead",
    });
  },
];

beforeAll(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab();
  session = world.connectDevPlayer("actions");
  ({ characterId: me, shipId } = world.enterPlayer(session, "Actions"));
  world.stepWorldTicks(2);
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.claimInputControl(ctx, {}),
  );
}, 60_000);

describe("on a ship", () => {
  /** A place where `usable` finds something, near one of these points. */
  function find<T>(points: readonly Point[], usable: () => T | undefined) {
    for (const [px, py] of points)
      for (const away of [0, 0.6, 1.2, 1.6])
        for (let turn = 0; turn < (away ? 12 : 1); turn++) {
          const a = (turn * Math.PI) / 6,
            at: Point = [px + Math.cos(a) * away, py + Math.sin(a) * away];
          move(at);
          const found = usable();
          if (found) return { at, found };
        }
    throw Error("nothing in reach");
  }
  /** All over the deck, for what does not say where it is. */
  const deck = Array.from({ length: 10 * 15 }, (_, i): Point => [
    (i % 10) * 2 - 9,
    Math.floor(i / 10) * 2 - 14,
  ]);
  const seats = () =>
    view("ownInteractions").filter((r) => r.kind === "seat" && r.reachable);
  const sit = (ctx: Ctx, row: any) =>
    worldModule.interactObject(ctx, {
      objectId: row.id,
      action: "sit",
      expectedRevision: row.revision,
      operationId: op(),
    });
  /** On some seat, but with the body where the request can be made. */
  const seated: Pose = [
    "seated",
    { pose: "seated" },
    (ctx) => {
      ctx.db.couchSeat.insert({ characterId: me, objectId: "somewhere" });
    },
  ];
  const helm: Pose = [
    "at the helm",
    { pose: "helm" },
    (ctx) => {
      const station = ctx.db.station.shipId.find(shipId)!,
        { deckId } = ctx.db.constructionLocation.characterId.find(me)!;
      ctx.db.station.id.update({ ...station, occupantId: me });
      ctx.db.constructionPilotSeat.insert({
        characterId: me,
        owner: ctx.sender,
        stationId: station.id,
        shipId,
        deckId,
        instanceRevision: 1n,
        revision: 1n,
        recoveryRequested: false,
        recoveryReason: "",
      });
    },
  ];
  const traversal: Pose = [
    "between decks",
    { pose: "standing", way: "traversal" },
    (ctx) => {
      ctx.db.constructionTraversal.insert({
        characterId: me,
        id: "t",
        owner: ctx.sender,
        instanceId: shipId,
        linkId: "",
        visitId: "",
        sourceDeckId: "",
        destinationDeckId: "",
        instanceRevision: 1n,
        linkRevision: 1n,
        revision: 1n,
        locationRevision: 1n,
        stateJson: "{}",
        acceptedX: 0,
        acceptedY: 0,
        acceptedZ: 0,
        phase: "",
        interruption: "",
        lastTick: 0n,
      });
    },
  ];
  const poses = [crouched, seated, helm, traversal, dead];

  test("another seat", () => {
    const places = view("ownInteractions").map((r): Point => [
      r.localX,
      r.localY,
    ]);
    const { at, found } = find(places, () => {
      const [row] = seats();
      return row && ask((ctx) => sit(ctx, row)) === undefined ? row : undefined;
    });
    agree(
      compare(
        { verb: "sit", go: () => move(at), request: (ctx) => sit(ctx, found) },
        poses,
      ),
    );
  });
  test("the switch of a machine", { timeout: 60_000 }, () => {
    const { at, found } = find(deck, () =>
      view("ownShipSwitches").find((row) => row.reachable),
    );
    agree(
      compare(
        {
          verb: "switch",
          go: () => move(at),
          request: (ctx) =>
            worldModule.setShipDeviceEnabled(ctx, {
              shipId,
              mountId: found.mountId,
              deviceId: found.deviceId,
              enabled: !found.enabled,
              expectedRevision: found.revision,
            }),
        },
        poses,
      ),
    );
  });
  test("a button on the wall", () => {
    const panels = shipPrefabBinding(db(), shipId)!.logic!.panels.filter(
      (p) => p.side === "interior",
    );
    const press = (deviceId: string) => (ctx: Ctx) =>
      worldModule.pressShipButton(ctx, { shipId, deviceId });
    const { at, found } = find(
      panels.map((p) => p.front),
      () => panels.find((p) => ask(press(p.deviceId)) === undefined),
    );
    agree(
      compare(
        {
          verb: "button",
          go: () => move(at),
          request: press(found.deviceId),
        },
        poses,
      ),
    );
  });
  test("the control seat", () => {
    const seat = db().station.shipId.find(shipId);
    let expectedStationRevision: bigint | undefined;
    const take = (ctx: Ctx) =>
      worldModule.enterAuthoredPilot(ctx, {
        stationId: seat.id,
        expectedStationRevision: expectedStationRevision!,
        operationId: op(),
      });
    const { at } = find([[seat.localX, seat.localY]], () => {
      expectedStationRevision = view("ownAuthoredFlights")[0]?.stationRevision;
      return (
        (expectedStationRevision !== undefined && ask(take) === undefined) ||
        undefined
      );
    });
    agree(compare({ verb: "helm", go: () => move(at), request: take }, poses));
  });
  test("something on the floor", { timeout: 60_000 }, () => {
    const command = () => ({
      operationId: op(),
      expectedRevision: db().inventoryState.characterId.find(me).revision,
    });
    operator((ctx) =>
      worldModule.operatorIssueRolledItem(ctx, {
        operationId: op(),
        dryRun: false,
        characterId: me,
        definitionId: "carbine",
        itemLevel: 1,
        quality: "common",
      }),
    );
    const { itemId } = [...db().itemRoll.iter()].at(-1)!;
    // Where one stands at a wall button there is floor.
    const floor = shipPrefabBinding(db(), shipId)!
      .logic!.panels.filter((p) => p.side === "interior")
      .map((p) => p.front);
    const { at } = find(floor, () => {
      const drop = { itemId, ...command() };
      return ask((ctx) => worldModule.dropInventoryItem(ctx, drop)) ===
        undefined
        ? true
        : undefined;
    });
    const drop = { itemId, ...command() };
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.dropInventoryItem(ctx, drop),
    );
    const { containerId } = db().inventoryItem.id.find(itemId),
      { expectedRevision } = command(),
      // Read before the request opens its transaction.
      expectedContainerRevision =
        db().inventoryContainerScope.containerId.find(containerId)?.revision ??
        1n;
    const take = (ctx: Ctx) =>
      worldModule.pickupGroundItem(ctx, {
        itemId,
        containerId,
        expectedContainerRevision,
        destinationContainerId: "",
        expectedRevision,
        operationId: op(),
      });
    agree(
      compare({ verb: "pick-up", go: () => move(at), request: take }, poses),
    );
  });
  test("a cargo crate", () => {
    const reach = (ctx: Ctx) => {
      const rows = (worldModule.ownReachableCargoContainers as any)(ctx);
      if (!rows.length) throw Error("no crate in reach");
    };
    const crates = [...db().inventoryContainerScope.iter()]
      .filter((r: any) => r.instanceId === shipId)
      .map((r: any): Point => [r.accessX, r.accessY]);
    const { at } = find(crates, () => ask(reach) === undefined || undefined);
    // Reading what is in a crate is no request, so stairs do not end it.
    agree(
      compare(
        { verb: "crate", go: () => move(at), request: reach },
        poses.filter(([name]) => name !== "dead"),
      ),
    );
  });
});

describe("on a station", () => {
  const seats = [...allStationSeats(keystone)],
    chair = seats.find((s) => s.spec.pose === "sit")!,
    bed = seats.find((s) => s.spec.pose === "lie")!;
  const put = (deck: number, [x, y]: Point) => {
    operator((ctx) => {
      if (!placeOnStation(ctx, me, STATION, { deck, x, y }))
        throw Error(`no room at ${x} ${y}`);
    });
  };
  const here = (): Point => {
    const { localX, localY } = db().character.id.find(me);
    return [localX, localY];
  };
  /** Somewhere about a point where it can be done, as near or far as asked. */
  const around = (
    deck: number,
    [ax, ay]: Point,
    request: Case["request"],
    fits: () => boolean = () => true,
  ) => {
    for (const away of [0.8, 1, 1.2, 1.4, 1.6, 1.8, 2, 2.2, 2.4])
      for (let turn = 0; turn < 24; turn++) {
        const a = (turn * Math.PI) / 12;
        try {
          put(deck, [ax + Math.cos(a) * away, ay + Math.sin(a) * away]);
        } catch {
          continue;
        }
        if (fits() && ask(request) === undefined) return;
      }
    throw Error("no place to do it from");
  };
  /** Once within an arm's length, and once where only the feet reach it: there
   * whoever sits may do nothing, whatever the verb. */
  const armAndFeet = (
    one: Omit<Case, "go"> & { gap: () => number; reachM: number },
    deck: number,
    point: Point,
    poses: readonly Pose[],
    ranges: readonly Point[] = [ARM, [ARM[1] + 0.3, one.reachM - 0.15]],
  ) => {
    for (const [from, to] of ranges)
      agree(
        compare(
          {
            ...one,
            go: () =>
              around(deck, point, one.request, () => {
                const gap = one.gap();
                return gap >= from && gap <= to;
              }),
          },
          poses,
        ),
      );
  };
  /** Clear of the margin by which the list is more careful than the server. */
  const ARM: Point = [0, ACTION_RULES.armM - 0.15];
  /** To a line on the plan of a wing, such as a door. */
  const lineGap =
    (wing: Parameters<typeof wingToStation>[0], a: Point, b: Point) => () => {
      const [x, y] = here(),
        [ax, ay] = wingToStation(wing, [...a]),
        [bx, by] = wingToStation(wing, [...b]),
        [dx, dy] = [bx - ax, by - ay],
        t = Math.min(
          1,
          Math.max(
            0,
            ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1),
          ),
        );
      return Math.hypot(ax + dx * t - x, ay + dy * t - y);
    };
  const on =
    (seat: typeof chair): Pose[2] =>
    (ctx) => {
      ctx.db.couchSeat.insert({
        characterId: me,
        objectId: stationSeatObject(STATION, seat.id),
      });
    };
  const link: Pose = [
    "in a lift",
    { pose: "standing", way: "link" },
    (ctx) => {
      const visit = ctx.db.stationVisit.characterId.find(me)!;
      ctx.db.stationVisit.characterId.update({
        ...visit,
        linkId: "l1-lift-2",
      });
    },
  ];
  const sitting: Pose[] = [
    ["seated", { pose: "seated" }, on(chair)],
    ["lying", { pose: "lying" }, on(bed)],
  ];
  const poses = [crouched, ...sitting, dead];

  beforeAll(() => {
    const [system] = [...db().worldSystem.iter()] as any[];
    operator((ctx) => {
      worldModule.operatorPlaceStation(ctx, {
        operationId: op(),
        stationId: STATION,
        planId: KEYSTONE_PLAN.id,
        planRevision: KEYSTONE_PLAN.revision,
        systemId: system.id,
        name: "Keystone",
        factionId: "",
        x: 0,
        y: 0,
        heading: 0,
        stage: "testers",
      });
      worldModule.operatorSetStationTester(ctx, {
        operationId: op(),
        characterId: me,
        allowed: true,
      });
    });
  });

  test("another chair", () => {
    const other = seats.find(
        (s) =>
          s !== chair &&
          s.spec.pose === "sit" &&
          stationSeatExits(keystone, s)[0],
      )!,
      { x, y } = stationSeatExits(keystone, other)[0]!;
    agree(
      compare(
        {
          verb: "sit",
          go: () => put(other.deck, [x, y]),
          request: (ctx) =>
            worldModule.interactObject(ctx, {
              objectId: stationSeatObject(STATION, other.id),
              action: "sit",
              expectedRevision: 0n,
              operationId: op(),
            }),
        },
        [...poses, link],
      ),
    );
  });
  test("getting up", () => {
    const { x, y } = stationSeatExits(keystone, chair)[0]!;
    put(chair.deck, [x, y]);
    for (const [, , into] of sitting)
      expect(
        ask((ctx) => {
          into(ctx);
          const { objectId } = ctx.db.couchSeat.characterId.find(me);
          worldModule.interactObject(ctx, {
            objectId,
            action: "stand",
            expectedRevision: 0n,
            operationId: op(),
          });
          if (ctx.db.couchSeat.characterId.find(me)) throw Error("still sits");
        }),
      ).toBeUndefined();
  });
  test("the button of a blast door", () => {
    const [id, way] = [...stationWaysOf(keystone).doorways].find(
      ([, w]) => w.timing.mode === "button" && !w.staffOnly,
    )!;
    const wing = keystone.plan.wings.find((w) => w.id === way.door.wing)!,
      middle = wingToStation(wing, [
        (way.a[0] + way.b[0]) / 2,
        (way.a[1] + way.b[1]) / 2,
      ]);
    const request = (ctx: Ctx) =>
      worldModule.pressStationDoor(ctx, { doorId: id });
    armAndFeet(
      {
        verb: "door",
        request,
        gap: lineGap(wing, way.a as Point, way.b as Point),
        reachM: DOOR_BUTTON_REACH_M,
      },
      way.door.deck,
      middle,
      poses,
    );
  });
  test("a lift, called from the landing and from inside", () => {
    const [id, shaft] = [...stationWaysOf(keystone).shafts].find(
      ([liftId]) => liftId === "l1-lift-2",
    )!;
    const wing = keystone.plan.wings.find((w) => w.id === shaft.link.wing)!,
      deck = shaft.spec.decks[0]!,
      door = shaft.doors.get(deck)!,
      middle = wingToStation(wing, [
        (door.a[0] + door.b[0]) / 2,
        (door.a[1] + door.b[1]) / 2,
      ]);
    const request = (ctx: Ctx) =>
      worldModule.callStationLift(ctx, { liftId: id, deck });
    armAndFeet(
      {
        verb: "lift",
        request,
        gap: lineGap(wing, door.a as Point, door.b as Point),
        reachM: LIFT_CALL_REACH_M,
      },
      deck,
      middle,
      [...poses, link],
    );
  });
  test("a power console", () => {
    const desk = keystone.plan.fixtures.find(
        ({ kind }) => kind === "power-console",
      )!,
      wing = keystone.plan.wings.find((w) => w.id === desk.wing)!;
    const request = (ctx: Ctx) => {
      worldModule.setStationSwitch(ctx, {
        targetId: "no such switch",
        on: false,
        expectedRevision:
          ctx.db.stationPower?.stationId.find(STATION)?.revision ?? 0n,
      });
    };
    // A name that is not there: every other check comes first.
    const works = (ctx: Ctx) => {
      try {
        request(ctx);
      } catch (error) {
        if (!/No such switch|Look again/.test((error as Error).message))
          throw error;
      }
    };
    // Its middle is what counts, and that is farther away than an arm.
    const middle = wingToStation(wing, desk.at);
    armAndFeet(
      {
        verb: "screen",
        request: works,
        gap: () => Math.hypot(here()[0] - middle[0], here()[1] - middle[1]),
        reachM: POWER_CONSOLE_REACH_M,
      },
      desk.deck,
      middle,
      poses,
      [[ARM[1] + 0.3, POWER_CONSOLE_REACH_M - 0.15]],
    );
  });
  test("a rack, opened and looked into", () => {
    // A bench of the armoury stands right in front of it.
    const rackId = "armoury/rack.gun-7",
      { crate } = stationRacks(keystone).get(rackId)!,
      places = seats.filter((s) => s.piece === "armoury/bench.2-1"),
      side = (x: number, y: number) => {
        const at = fixtureSide(crate, x, y);
        return Math.hypot(at.x - x, at.y - y);
      };
    const onBench =
      (pose: "sit" | "lie"): Pose[2] =>
      (ctx) => {
        const seat = places
          .filter((s) => s.spec.pose === pose)
          .sort((a, b) => side(a.x, a.y) - side(b.x, b.y))[0]!;
        expect(side(seat.x, seat.y)).toBeLessThan(ARM[1]);
        on(seat)(ctx);
        ctx.db.character.id.update({
          ...ctx.db.character.id.find(me),
          localX: seat.x,
          localY: seat.y,
        });
      };
    const request = (ctx: Ctx) => {
      worldModule.openStationRack(ctx, { rackId });
      const rows = (worldModule.ownReachableCargoContainers as any)(ctx);
      if (!rows.some((r: any) => r.id === rackContainerId(STATION, rackId)))
        throw Error("shut again at once");
    };
    const one = {
        verb: "rack",
        request,
        gap: () => side(...(here() as [number, number])),
        reachM: FIXTURE_REACH_M,
      } as const,
      at = crate.at as Point;
    armAndFeet(
      one,
      crate.deck,
      at,
      [
        crouched,
        ["seated", { pose: "seated" }, onBench("sit")],
        ["lying", { pose: "lying" }, onBench("lie")],
        dead,
      ],
      [ARM],
    );
    armAndFeet(one, crate.deck, at, poses, [
      [ARM[1] + 0.3, FIXTURE_REACH_M - 0.15],
    ]);
  });
  test("the shuttle at the berth boards", () => {
    const board = keystone.plan.fixtures.find(
        ({ kind }) => kind === "berth-board",
      )!,
      wing = keystone.plan.wings.find((w) => w.id === board.wing)!;
    const request = (ctx: Ctx) => {
      const { localX: x, localY: y } = ctx.db.character.id.find(me),
        { deck } = ctx.db.stationVisit.characterId.find(me);
      if (!shuttleStop(keystone.plan, { deck, x, y })) throw Error("too far");
      worldModule.leaveStation(ctx, {});
    };
    agree(
      compare(
        {
          verb: "board",
          go: () => around(board.deck, wingToStation(wing, board.at), request),
          request,
        },
        poses,
      ),
    );
  });
});
