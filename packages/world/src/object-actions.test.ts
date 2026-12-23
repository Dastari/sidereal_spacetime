/** The shared list of actions (#864) against the real module: what the list
 * offers in a pose, the server does. */
import { beforeAll, describe, expect, test } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  type ActionVerb,
  type ActorCondition,
  objectActions,
} from "@sidereal/sim/object-actions";
import { rackContainerId, stationRacks } from "@sidereal/sim/station-racks";
import { shuttleStop } from "@sidereal/sim/station-shuttle";
import { allStationSeats, stationSeatExits } from "@sidereal/sim/station-seats";
import {
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { shipPrefabBinding } from "./ship-logic";
import { placeOnStation } from "./station-plan-host";
import { stationSeatObject } from "./station-seats";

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
}
type Pose = readonly [
  name: string,
  actor: ActorCondition,
  into: (ctx: Ctx) => void,
];
/** One row for each pose: does the list offer it, and does the server do it? */
function compare(one: Case, poses: readonly Pose[]) {
  one.go();
  expect(ask(one.request), `${one.verb}, standing`).toBeUndefined();
  return poses.map(([pose, actor, into]) => {
    expect(ask(into), `to be ${pose}`).toBeUndefined();
    const [listed] = objectActions(
      [
        {
          id: "it",
          verb: one.verb,
          label: "It",
          distanceM: 0.5,
          reachM: 1.8,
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
  const around = (deck: number, [ax, ay]: Point, request: Case["request"]) => {
    for (const away of [0.8, 1.2, 1.6, 2])
      for (let turn = 0; turn < 16; turn++) {
        const a = (turn * Math.PI) / 8;
        try {
          put(deck, [ax + Math.cos(a) * away, ay + Math.sin(a) * away]);
        } catch {
          continue;
        }
        if (ask(request) === undefined) return;
      }
    throw Error("no place to do it from");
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
    agree(
      compare(
        {
          verb: "door",
          go: () => around(way.door.deck, middle, request),
          request,
        },
        poses,
      ),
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
    agree(
      compare(
        { verb: "lift", go: () => around(deck, middle, request), request },
        [...poses, link],
      ),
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
    agree(
      compare(
        {
          verb: "screen",
          go: () => around(desk.deck, wingToStation(wing, desk.at), works),
          request: works,
        },
        poses,
      ),
    );
  });
  test("a rack, opened and looked into", () => {
    const [rackId, { crate }] = [...stationRacks(keystone)][0]!;
    const request = (ctx: Ctx) => {
      worldModule.openStationRack(ctx, { rackId });
      const rows = (worldModule.ownReachableCargoContainers as any)(ctx);
      if (!rows.some((r: any) => r.id === rackContainerId(STATION, rackId)))
        throw Error("shut again at once");
    };
    agree(
      compare(
        {
          verb: "rack",
          go: () => around(crate.deck, crate.at as Point, request),
          request,
        },
        poses,
      ),
    );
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
