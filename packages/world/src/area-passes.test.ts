import { beforeEach, describe, expect, test } from "vitest";
import { STARTER_PILOT_POSE } from "../../../scripts/native-starter-smoke";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import * as worldModule from "./index";
import { AREA_NEIGHBOURS } from "./area-passes";
import { saveCharacter } from "./character-place";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import {
  allShipMotions,
  shipMotionOf,
  shipsBelow,
  type ShipMotionRow,
} from "./ship-motion";
import { upsertActiveCharacterSession } from "./character-selection";
import { TEST_HEART, TEST_SHELL } from "./giant-test-plan";
import { endAreaReady } from "./ship-area";
import { saveShipMotion, shipBelowChanged } from "./ship-place";

type Row = Record<string, unknown> & { shipId: string };
type Pass = { pass: string; area: string; since: bigint };
const json = (value: unknown) =>
  JSON.stringify(value, (_key, v) => (typeof v === "bigint" ? `${v}n` : v));
const sorted = (rows: Iterable<object>) =>
  [...rows].map((row) => json(Object.entries(row).sort())).sort();
const ask = <R>(name: string, ctx: object, args?: object) =>
  (worldModule as unknown as Record<string, (c: object, a?: object) => R[]>)[
    name
  ]!(ctx, args);

function start() {
  const world = createWorldTestContext(),
    { harness } = world,
    db = harness.db as any;
  world.configureStarterPrefab();
  const join = (name: string) => {
    const session = world.connectDevPlayer(`area-${name}`),
      { characterId, shipId } = world.enterPlayer(session, `Area ${name}`);
    return { session, characterId, shipId };
  };
  type Player = ReturnType<typeof join>;
  const act = (auth: TestSession["auth"], run: (ctx: any) => void) => {
    // The test database hides an error thrown while it is in use; keep the real one.
    let reason: unknown;
    try {
      harness.withReducerTx(auth, (ctx) => {
        try {
          run(ctx);
        } catch (error) {
          reason = error;
          throw error;
        }
      });
    } catch (error) {
      throw reason ?? error;
    }
  };
  const operator = (run: (ctx: any) => void) => act(world.operatorAuth, run);
  let operations = 0;
  const turn = (on: boolean) =>
    operator((ctx) =>
      worldModule.operatorSetAreaPasses(ctx, {
        operationId: `area-switch-${++operations}`,
        on,
      }),
    );
  const place = (
    { shipId }: Player,
    x: number,
    y: number,
    change: object = {},
  ) =>
    operator((ctx) => {
      const { cellX, cellY } = spatialCell({ x, y });
      saveShipMotion(ctx.db, {
        ...shipMotionOf<ShipMotionRow>(ctx.db, shipId)!,
        ...{ x, y, vx: 0, vy: 0, omega: 0 },
        ...{ cellX: BigInt(cellX), cellY: BigInt(cellY) },
        ...change,
      });
    });
  const own = (who: Player) => harness.viewContext(who.session.auth);
  const passes = (who: Player) => ask<Pass>("ownAreaPasses", own(who));
  /** What anybody gets for a pass. */
  const open = (view: "areaShipMotion" | "areaShipExhaust", pass: string) =>
    ask<Row>(view, { db: harness.db }, { pass });
  /** What the page of a player shows: ship-sight.ts in packages/net joins it the same way. */
  const joined = (who: Player, near: string, area: "Motion" | "Exhaust") => {
    const named = new Set([
        who.shipId,
        ...ask<Row>("visibleShipDescriptions", own(who)).map((r) => r.shipId),
      ]),
      rows = new Map(ask<Row>(near, own(who)).map((r) => [r.shipId, r]));
    for (const { pass } of passes(who))
      for (const row of open(`areaShip${area}`, pass))
        if (named.has(row.shipId)) rows.set(row.shipId, row);
    return sorted(rows.values());
  };
  const expectAsBefore = (who: Player, what: string) => {
    expect(joined(who, "nearShipMotion", "Motion"), what).toEqual(
      sorted(ask("visibleShipMotion", own(who))),
    );
    expect(joined(who, "nearShipExhaust", "Exhaust"), what).toEqual(
      sorted(ask("visibleShipExhaust", own(who))),
    );
  };
  /** Every ship in space is in the row of the cell where it really is. */
  const expectPlaces = (what: string) => {
    const below = shipsBelow(db),
      cell = (at: number) => BigInt(Math.floor(at / 200));
    expect(
      sorted(
        [...db.shipArea.iter()].map((r: any) => ({
          ...{ shipId: r.shipId, systemId: r.systemId },
          ...{ x: r.cellX, y: r.cellY },
        })),
      ),
      what,
    ).toEqual(
      sorted(
        [...allShipMotions<ShipMotionRow>(db)]
          .filter(({ shipId }) => !below.has(shipId))
          .map((r) => ({
            ...{ shipId: r.shipId, systemId: r.systemId },
            ...{ x: cell(r.x), y: cell(r.y) },
          })),
      ),
    );
  };
  world.stepWorldTicks(2);
  return {
    ...{ world, harness, db, join, act, operator, turn, place, own, passes },
    ...{ open, expectAsBefore, expectPlaces },
    step: (ticks = 1) => world.stepWorldTicks(ticks),
  };
}
/** What a ship down in its own hangar has. */
const hangarOf = (who: { shipId: string; characterId: string }) => ({
  ...{ shipId: who.shipId, kind: "pad", phase: "docked" },
  ...{ stationId: "none", berthKey: "none/pad", berthId: "pad" },
  ...{ wantedBerthId: "", entryId: "", characterId: who.characterId },
  ...{ collarM: 0, shiftM: 0, moveSeconds: 0 },
  ...{ fromX: 0, fromY: 0, fromVx: 0, fromVy: 0 },
  ...{ fromHeading: 0, fromOmega: 0, toX: 0, toY: 0, toHeading: 0 },
  ...{ collarOut: false, doorOpened: false, revision: 0n },
  ...{ queuedMicros: 0n, phaseMicros: 0n, expiresMicros: 0n },
});
let w: ReturnType<typeof start>,
  reader: ReturnType<ReturnType<typeof start>["join"]>,
  other: typeof reader;
beforeEach(() => {
  w = start();
  reader = w.join("reader");
  other = w.join("other");
  w.step(2);
  w.turn(true);
});

test("a pass opens its own cell only, and nothing without the signature of this server", () => {
  w.place(reader, 100, 100);
  w.place(other, 150, 120);
  w.step();
  const system = shipMotionOf<ShipMotionRow>(w.db, other.shipId)!.systemId,
    mine = w.passes(reader),
    { pass } = mine.find(({ area }) => area === `${system}/0/0`)!,
    ships = (text: string) =>
      w.open("areaShipMotion", text).map((r) => r.shipId);
  expect(mine).toHaveLength(AREA_NEIGHBOURS.length);
  expect(ships(pass).sort()).toEqual([reader.shipId, other.shipId].sort());
  for (const next of mine)
    if (next.pass !== pass) expect(ships(next.pass)).toEqual([]);
  // The rows say nothing about who asks: everybody who shows the pass gets the same.
  const twin = w.passes(other).find(({ area }) => area === `${system}/0/0`);
  expect(twin?.pass).toBe(pass);

  const [, x, y, period, signature] = pass.split("/") as [
    ...[string, string, string, string, string],
  ];
  const flipped = (signature[0] === "a" ? "b" : "a") + signature.slice(1);
  for (const forged of [
    "",
    "nonsense",
    "/".repeat(4),
    pass.slice(0, -1),
    `${pass}0`,
    ` ${pass}`,
    `${pass}\n`,
    pass.toUpperCase(),
    [system, x, y, period, flipped].join("/"),
    [system, x, y, period, ""].join("/"),
    // A right signature under another cell, period or system.
    [system, "1", y, period, signature].join("/"),
    [system, "-0", y, period, signature].join("/"),
    [system, x, y, String(BigInt(period) + 1n), signature].join("/"),
    ["elsewhere", x, y, period, signature].join("/"),
    `${system}/${"9".repeat(4000)}/${y}/${period}/${signature}`,
  ]) {
    expect(w.open("areaShipMotion", forged), forged).toEqual([]);
    expect(w.open("areaShipExhaust", forged), forged).toEqual([]);
  }
});

test("a pass counts in its period and the next one, and not after the passes were turned off", () => {
  w.place(reader, 100, 100);
  w.place(other, 5000, 5000);
  w.step();
  const at = () =>
      w.passes(reader).find(({ area }) => area.endsWith("/0/0"))!.pass,
    rows = (pass: string) => w.open("areaShipMotion", pass).length,
    first = at();
  w.world.advanceMicros(600_000_000n);
  w.step();
  const second = at();
  expect(second).not.toBe(first);
  expect([rows(first), rows(second)]).toEqual([1, 1]);
  w.world.advanceMicros(600_000_000n);
  w.step();
  expect([rows(first), rows(second), rows(at())]).toEqual([0, 1, 1]);

  w.turn(false);
  expect(rows(second)).toBe(0);
  expect(w.passes(reader)).toEqual([]);
  expect([...w.db.shipArea.iter()]).toEqual([]);
  w.expectAsBefore(reader, "off");
});

test("with passes a player sees the same ships as before, at every border and below zero", () => {
  const { shipId } = other;
  let seen = 0,
    hidden = 0;
  for (const [x, y] of [
    [0.5, 0.5],
    [-0.001, -0.001],
    [-200, 199.999],
    [1234.5, -777.7],
  ] as const)
    for (const [dx, dy] of [
      [399.9, 0],
      [400.1, 0],
      [0, -399.9],
      [0, -400.1],
      [-282.8, 282.8],
      [-283, -283],
      [60, -200],
    ] as const) {
      w.place(reader, x, y);
      w.place(other, x + dx, y + dy);
      w.step();
      w.expectAsBefore(reader, `${x},${y} and ${dx},${dy}`);
      w.expectAsBefore(other, `${x},${y} and ${dx},${dy}, the other way`);
      if (
        ask<Row>("visibleShipMotion", w.own(reader)).some(
          (r) => r.shipId === shipId,
        )
      )
        seen++;
      else hidden++;
    }
  expect([seen, hidden]).toEqual([16, 12]);
  w.expectPlaces("after all of it");
});

test("no pass shows a ship in a giant asteroid, and who looks in through its mouth sees it", () => {
  const system = shipMotionOf<ShipMotionRow>(w.db, other.shipId)!.systemId,
    [X, Y] = [60_000, 40_000];
  w.operator((ctx) =>
    worldModule.operatorSetGiantAsteroid(ctx, {
      ...{ operationId: "area-giant", id: "lump", systemId: system },
      ...{ x: X, y: Y, contentsJson: "" },
      shellJson: JSON.stringify(TEST_SHELL),
      heartJson: JSON.stringify(TEST_HEART),
    }),
  );
  const sees = () =>
      ask<Row>("visibleShipMotion", w.own(reader)).some(
        (r) => r.shipId === other.shipId,
      ),
    /** Of the cells around the ship, for anybody who has a right pass from elsewhere. */
    shown = () =>
      [...w.db.shipArea.iter()].some((r: any) => r.shipId === other.shipId);
  for (const [what, from, to, seen] of [
    ["beside each other outside", [0, -300], [40, -300], true],
    ["behind the rock", [0, 260], [0, 30], false],
    ["looking in", [0, -260], [0, 30], true],
    ["both inside", [30, 30], [0, 30], true],
    ["looking out", [0, 30], [0, -260], true],
    ["out again", [0, 700], [100, 700], true],
  ] as const) {
    w.place(reader, X + from[0], Y + from[1]);
    w.place(other, X + to[0], Y + to[1]);
    w.step();
    w.expectAsBefore(reader, what);
    w.expectAsBefore(other, what);
    expect(sees(), what).toBe(seen);
    expect(shown(), what).toBe(to[1] !== 30);
  }
  // Two seconds after the asteroid is out of reach the passes come back.
  w.step(60);
  expect(w.passes(reader)).toHaveLength(AREA_NEIGHBOURS.length);
});

describe("a flight", () => {
  test("ships, jets and cells are right over borders, and the passes stay while the ship is in its cell", () => {
    const { db } = w;
    w.act(other.session.auth, (ctx) => worldModule.claimInputControl(ctx, {}));
    const [localX, localY] = STARTER_PILOT_POSE.approach;
    w.operator((ctx) =>
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(other.characterId)!,
        localX,
        localY,
      }),
    );
    w.step();
    const helm = ask<{ stationId: string; stationRevision: bigint }>(
      "ownAuthoredFlights",
      w.own(other),
    )[0]!;
    w.act(other.session.auth, (ctx) =>
      worldModule.enterAuthoredPilot(ctx, {
        ...{ stationId: helm.stationId, operationId: "area-helm" },
        expectedStationRevision: helm.stationRevision,
      }),
    );
    w.step(25);
    w.place(reader, 320, 140);
    w.place(other, 250, 60, { vx: 90, vy: 0 });
    w.step();
    /** What the passes of a player are made from: a new row of it makes the server ask again. */
    const read = (who: typeof other) => {
      // Once before, so that both readings find in memory what the marks allow.
      w.passes(who);
      const rows = new Set<string>(),
        ctx = w.own(who),
        note = (found: any) => {
          for (const row of found?.[Symbol.iterator] ? [...found] : [found])
            if (row) rows.add(json(row));
          return found;
        };
      const table = (real: any) =>
        new Proxy({} as any, {
          get(_t, member: string) {
            const value = real[member];
            if (member === "iter") return () => note([...real.iter()]);
            if (typeof value === "function") return value.bind(real);
            if (!value || typeof value !== "object") return value;
            return {
              find: (key: unknown) => note(value.find(key)),
              filter: (key: unknown) => note([...value.filter(key)]),
            };
          },
        });
      const result = ask<Pass>("ownAreaPasses", {
        ...ctx,
        db: new Proxy({} as any, {
          get: (_t, name: string) => db[name] && table(db[name]),
        }),
      });
      return { result: json(result), rows: json([...rows].sort()) };
    };
    const cells = new Set<string>(),
      jets = new Set<string>();
    let sequence = 0n,
      reruns = 0,
      before = read(other);
    for (let i = 0; i < 60; i++) {
      w.act(other.session.auth, (ctx) =>
        worldModule.setIntent(ctx, {
          ...{ sequence: ++sequence, throttle: i % 8 < 4 ? 0.6 : -0.6 },
          ...{ turn: 0.4, dx: 0, dy: 0, sprint: false },
        }),
      );
      // Somebody walks about in the other ship meanwhile.
      w.operator((ctx) => {
        const body = ctx.db.character.id.find(reader.characterId)!;
        saveCharacter(ctx, { ...body, localX: body.localX + 0.01 });
      });
      const still = read(reader);
      w.step();
      expect(read(reader), `step ${i}`).toEqual(still);
      for (const who of [reader, other]) w.expectAsBefore(who, `step ${i}`);
      w.expectPlaces(`step ${i}`);
      const area = db.shipArea.shipId.find(other.shipId)!,
        now = read(other);
      if (now.rows !== before.rows) reruns++;
      before = now;
      cells.add(`${area.cellX}/${area.cellY}`);
      jets.add(json(ask("visibleShipExhaust", w.own(reader))));
    }
    expect(cells.size).toBeGreaterThan(1);
    // Asked again once for each border, and not for the way between them.
    expect(reruns).toBe(cells.size - 1);
    expect(jets.size).toBeGreaterThan(2);
  });

  test("every way in which a ship gets elsewhere keeps its cell right", () => {
    const { db } = w,
      hangar = hangarOf(other);
    w.place(reader, 10, 10);
    w.place(other, 60, 10);
    w.step();
    const sees = () =>
      w
        .passes(reader)
        .flatMap(({ pass }) => w.open("areaShipMotion", pass))
        .some((r) => r.shipId === other.shipId);
    expect(sees()).toBe(true);
    // Down into its own hangar, a flight of somebody else meanwhile, and up again.
    w.operator((ctx) => {
      ctx.db.stationBerthClaim.insert(hangar);
      shipBelowChanged(ctx.db, other.shipId);
    });
    expect(shipsBelow(db).has(other.shipId)).toBe(true);
    expect(sees()).toBe(false);
    expect(w.passes(other)).toEqual([]);
    w.expectPlaces("down");
    w.place(reader, 210, 10);
    w.step();
    w.expectPlaces("a step with a ship down");
    w.operator((ctx) => {
      ctx.db.stationBerthClaim.shipId.delete(other.shipId);
      shipBelowChanged(ctx.db, other.shipId);
    });
    expect(sees()).toBe(true);
    w.expectPlaces("up");
    // A new player with a new ship, a jump to another system, and a ship that is no more.
    const third = w.join("third");
    w.expectPlaces("a new ship");
    w.step();
    w.place(third, 5, 5, { systemId: "elsewhere" });
    w.expectPlaces("elsewhere");
    w.place(third, 5, 5);
    w.expectPlaces("back");
    w.operator((ctx) => ctx.db.shipWorldMotion.shipId.delete(third.shipId));
    w.place(reader, 15, 10);
    w.step();
    w.expectPlaces("a ship is no more");
    // Off and on again while everybody is somewhere else.
    w.turn(false);
    w.place(other, 900, 900);
    w.step();
    expect(db.shipArea.count()).toBe(0n);
    w.turn(true);
    w.expectPlaces("on again");
  });
});

describe("what a page says about its areas", () => {
  type Word = { since: bigint; cellX: bigint; cellY: bigint };
  const none: Word = { since: 0n, cellX: 0n, cellY: 0n },
    motion = (who = reader) => ask<Row>("nearShipMotion", w.own(who)),
    all = (who = reader) => ask<Row>("visibleShipMotion", w.own(who)),
    said = () => json([...w.db.areaReady.iter()]),
    /** The middle of the areas this player has now. */
    word = (who = reader): Word => {
      const middle = w.passes(who)[AREA_NEIGHBOURS.length >> 1]!,
        [cellX, cellY] = middle.area.split("/").slice(-2).map(BigInt);
      return { since: middle.since, cellX: cellX!, cellY: cellY! };
    },
    say = (what: Word, session = reader.session) =>
      w.act(session.auth, (ctx) => worldModule.sayAreasReady(ctx, what)),
    /** Everything comes as before, and nothing after the page said it. */
    anew = (what: string, before?: Word) => {
      expect(motion().length, what).toBeGreaterThan(0);
      expect(sorted(motion()), what).toEqual(sorted(all()));
      // What was said about the areas from before does not count.
      if (before) expect(() => say(before), what).toThrow("not the areas");
      w.world.advanceMicros(1_000_000n);
      say(word());
      expect(motion(), what).toEqual([]);
      w.expectAsBefore(reader, what);
    };
  beforeEach(() => {
    w.place(reader, 10, 10);
    w.place(other, 60, 10);
    w.step();
  });

  test("it stops the own view, and counts only next to the middle of those areas", () => {
    anew("the first time", { ...word(), since: word().since + 1n });
    expect(motion(other)).toHaveLength(2);
    const first = word(),
      before = said();
    // One cell on the ship and all cells around it are still among them, and nothing is written.
    w.place(reader, 210, 10);
    w.step();
    expect(word().since).toBe(first.since);
    expect(motion()).toEqual([]);
    expect(said()).toBe(before);
    w.expectAsBefore(reader, "one cell on");
    // The page is silent: two cells on the server brings everything itself.
    w.place(reader, 410, 10);
    w.step();
    expect(word().since).toBe(first.since);
    anew("two cells on", first);
  });

  test("it ends with everything that takes the areas away for a while", () => {
    const { db } = w;
    anew("at first");
    let last = word();
    w.step();
    w.place(reader, 2000, 10);
    anew("a jump", last);
    last = word();
    w.step();
    w.operator((ctx) => ctx.db.stationBerthClaim.insert(hangarOf(reader)));
    w.operator((ctx) => shipBelowChanged(ctx.db, reader.shipId));
    expect(motion()).toEqual(all());
    w.operator((ctx) => {
      ctx.db.stationBerthClaim.shipId.delete(reader.shipId);
      shipBelowChanged(ctx.db, reader.shipId);
    });
    anew("up from a hangar", last);
    last = word();
    w.step();
    w.turn(false);
    expect(motion()).toEqual(all());
    w.turn(true);
    anew("off and on", last);
    // Out in a suit and back, or into a station: the ship and its areas are the same.
    w.operator((ctx) => endAreaReady(ctx.db, reader.characterId));
    anew("back in the ship");
    // Aboard another ship and back.
    const admission = db.worldAdmission.characterId.find(reader.characterId)!;
    w.operator((ctx) =>
      ctx.db.worldAdmission.characterId.update({
        ...admission,
        revision: admission.revision + 2n,
      }),
    );
    anew("another way aboard");
    // Another character of the same person, and back.
    for (const id of ["somebody else", reader.characterId])
      w.operator((ctx) =>
        upsertActiveCharacterSession(ctx, reader.session.identity, id),
      );
    anew("the same character again");
    say(none);
    anew("an area ended");
  });

  test("a page that is loaded again has its own ship at once", () => {
    const own = () => motion().map((row) => row.shipId);
    anew("the first page");
    // The new page is there before the old one is gone, or after it.
    const second = w.world.reconnectDevPlayer(reader.session, 77n);
    expect(own()).toContain(reader.shipId);
    expect(sorted(motion())).toEqual(sorted(all()));
    w.world.disconnectPlayer(reader.session);
    expect(own()).toContain(reader.shipId);
    say(word(), second);
    expect(motion()).toEqual([]);
    w.world.disconnectPlayer(second);
    expect(said()).toBe("[]");
    const third = w.world.reconnectDevPlayer(reader.session, 78n);
    w.world.enterPlayer(third, "Area reader");
    expect(own()).toContain(reader.shipId);
    expect(sorted(motion())).toEqual(sorted(all()));
  });

  test("one of two pages that says it keeps nothing from the other", () => {
    anew("the first page");
    const second = w.world.reconnectDevPlayer(reader.session, 77n);
    expect(motion()).toEqual(all());
    w.world.disconnectPlayer(second);
    expect(motion()).toEqual([]);
  });

  test("it cannot make the server write often", () => {
    anew("at first");
    const before = said(),
      rows = () => [...w.db.areaReady.iter()];
    say(word());
    expect(said()).toBe(before);
    say(none);
    const back = said();
    expect(back).not.toBe(before);
    for (let i = 0; i < 5; i++) {
      say(none);
      expect(() => say(word())).toThrow("too often");
    }
    expect(said()).toBe(back);
    expect(motion()).toEqual(all());
    w.world.advanceMicros(1_000_000n);
    say(word());
    expect(motion()).toEqual([]);
    expect(rows()).toHaveLength(1);
  });
});

test("two seconds without passes after supercruise, also when the server is late", () => {
  const { db } = w,
    here = (from = db) => shipMotionOf<ShipMotionRow>(from, reader.shipId)!,
    clock = () => w.world.harness.clock.now().microsSinceUnixEpoch;
  w.place(reader, 10, 10);
  // With steps of 250 ms from here on, no tick is ever a multiple of five.
  while ((clock() / 50_000n) % 5n !== 1n) w.step();
  // The ship rests, so its own tick is an old one.
  w.world.stepWorldTicks(6, 250_000n);
  expect(clock() / 50_000n - here().serverTick).toBeGreaterThan(20n);
  w.operator((ctx) => {
    ctx.db.shipTransit.insert({
      ...{ shipId: reader.shipId, reason: "", ending: "", holdTicks: 0 },
      ...{ characterId: reader.characterId, connectionId: "", speed: 0 },
      ...{ initialHeading: 0, goalX: undefined, goalY: undefined },
      systemId: here(ctx.db).systemId,
    });
    saveShipMotion(ctx.db, here(ctx.db));
  });
  w.operator((ctx) => {
    ctx.db.shipTransit.shipId.delete(reader.shipId);
    saveShipMotion(ctx.db, here(ctx.db));
  });
  for (let late = 1; late <= 7; late++) {
    w.world.stepWorldTicks(1, 250_000n);
    expect(w.passes(reader), `${late * 250} ms`).toEqual([]);
  }
  w.world.stepWorldTicks(2, 250_000n);
  expect(w.passes(reader)).toHaveLength(AREA_NEIGHBOURS.length);
});

test("no passes in a suit, on a station, in supercruise, outside the game or before the world has a secret", () => {
  const { db } = w,
    without = (what: string) => {
      expect(w.passes(reader), what).toEqual([]);
      w.expectAsBefore(reader, what);
    };
  w.place(reader, 10, 10);
  w.place(other, 60, 10);
  w.step();
  expect(w.passes(reader)).toHaveLength(AREA_NEIGHBOURS.length);

  // In supercruise the ship is still where others look for it.
  w.operator((ctx) => {
    ctx.db.shipTransit.insert({
      ...{ shipId: reader.shipId, reason: "", ending: "", holdTicks: 0 },
      ...{ characterId: reader.characterId, connectionId: "", speed: 0 },
      ...{ initialHeading: 0, goalX: undefined, goalY: undefined },
      systemId: shipMotionOf<ShipMotionRow>(ctx.db, reader.shipId)!.systemId,
    });
    saveShipMotion(ctx.db, shipMotionOf<ShipMotionRow>(ctx.db, reader.shipId)!);
  });
  without("supercruise");
  w.expectAsBefore(other, "beside a ship in supercruise");
  w.expectPlaces("supercruise");
  w.operator((ctx) => {
    ctx.db.shipTransit.shipId.delete(reader.shipId);
    saveShipMotion(ctx.db, shipMotionOf<ShipMotionRow>(ctx.db, reader.shipId)!);
  });
  without("just out of supercruise");
  w.step(35);
  without("a moment later");
  // Also for a ship that rests meanwhile.
  w.step(15);
  expect(w.passes(reader)).toHaveLength(AREA_NEIGHBOURS.length);

  const { x, y, systemId } = shipMotionOf<ShipMotionRow>(db, reader.shipId)!;
  w.operator((ctx) =>
    ctx.db.evaBody.insert({
      characterId: reader.characterId,
      owner: reader.session.identity,
      ...{ systemId, x: x + 30, y, vx: 0, vy: 0, heading: 0 },
      ...{ cellX: 0n, cellY: 0n, phase: "free", anchorShipId: "" },
      ...{ localX: 0, localY: 0, localHeading: 0, forward: 0, strafe: 0 },
      ...{ refShipId: "", refVx: 0, refVy: 0, turn: 0, walking: false },
      ...{ exitShipId: "", visitId: "", deckId: "", returnEndsMicros: 0n },
      ...{ serverTick: 0n, revision: 0n },
    }),
  );
  without("in a suit");
  w.operator((ctx) => ctx.db.evaBody.characterId.delete(reader.characterId));
  expect(w.passes(reader)).not.toEqual([]);

  w.operator((ctx) => {
    worldModule.operatorPlaceStation(ctx, {
      ...{ operationId: "area-station", stationId: "keystone-test" },
      ...{ planId: "keystone", planRevision: 3, systemId, name: "Keystone" },
      ...{ factionId: "federation", heading: 0, stage: "testers" },
      ...{ x: x - 134, y: y - 170 },
    });
    worldModule.operatorSetStationTester(ctx, {
      ...{ operationId: "area-tester", allowed: true },
      characterId: reader.characterId,
    });
    worldModule.operatorPlaceCharacter(ctx, {
      ...{ operationId: "area-visit", characterId: reader.characterId },
      ...{ stationId: "keystone-test", roomId: "wharf" },
    });
  });
  w.step();
  without("on a station");

  expect(w.passes(other)).not.toEqual([]);
  const secret = db.lastingSecretRow.id.find(0)!;
  w.operator((ctx) => ctx.db.lastingSecretRow.id.delete(0));
  expect(w.passes(other)).toEqual([]);
  w.expectAsBefore(other, "without a secret");
  expect(() => w.turn(true)).toThrow(/no secret/);
  w.operator((ctx) => ctx.db.lastingSecretRow.insert(secret));
  w.world.disconnectPlayer(other.session);
  expect(w.passes(other)).toEqual([]);
});
