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

test("the own view stops when the page says that its areas have answered, and is back with every new start", () => {
  const { db } = w,
    near = (who = reader) => ask<Row>("nearShipMotion", w.own(who)),
    all = () => ask<Row>("visibleShipMotion", w.own(reader)),
    since = () => w.passes(reader)[0]!.since,
    say = (value: bigint) =>
      w.act(reader.session.auth, (ctx) =>
        worldModule.sayAreasReady(ctx, { since: value }),
      ),
    /** Everything comes as before; after the page said it again, nothing. */
    anew = (what: string, before: bigint) => {
      expect(sorted(near()), what).toEqual(sorted(all()));
      expect(near().length, what).toBeGreaterThan(0);
      // What was said about the areas from before does not count.
      say(before);
      expect(near(), what).not.toEqual([]);
      say(since());
      expect(near(), what).toEqual([]);
      w.expectAsBefore(reader, what);
    };
  w.place(reader, 10, 10);
  w.place(other, 60, 10);
  w.step();
  expect(near()).toHaveLength(2);
  say(since() + 1n);
  expect(near()).toHaveLength(2);
  say(since());
  expect(near()).toEqual([]);
  expect(near(other)).toHaveLength(2);
  w.expectAsBefore(reader, "ready");

  // Over borders it stays so, and nothing is written for it.
  const at = since(),
    said = json([...db.areaReady.iter()]);
  for (const x of [190, 210, 390, 410]) {
    w.place(reader, x, 10);
    w.step();
    expect(near(), `at ${x}`).toEqual([]);
    w.expectAsBefore(reader, `at ${x}`);
  }
  expect([since(), json([...db.areaReady.iter()])]).toEqual([at, said]);

  // One of its areas did not answer.
  say(0n);
  anew("not ready", 0n);
  let last = since();
  w.step();
  w.place(reader, 2000, 10);
  anew("a jump", last);
  last = since();
  w.step();
  w.operator((ctx) => ctx.db.stationBerthClaim.insert(hangarOf(reader)));
  w.operator((ctx) => shipBelowChanged(ctx.db, reader.shipId));
  expect(near()).toEqual(all());
  w.operator((ctx) => {
    ctx.db.stationBerthClaim.shipId.delete(reader.shipId);
    shipBelowChanged(ctx.db, reader.shipId);
  });
  anew("up from a hangar", last);
  last = since();
  w.step();
  w.turn(false);
  expect(near()).toEqual(all());
  w.turn(true);
  anew("off and on", last);

  // Out in a suit and back: the ship and its areas are the same, the page has to say it again.
  w.operator((ctx) => endAreaReady(ctx.db, reader.characterId));
  expect(near()).not.toEqual([]);
  say(since());
  // A second page of the same person has areas of its own to wait for.
  const second = w.world.reconnectDevPlayer(reader.session, 77n);
  expect(near()).toEqual(all());
  w.world.disconnectPlayer(second);
  expect(near()).toEqual([]);
  w.world.disconnectPlayer(reader.session);
  expect([...db.areaReady.iter()]).toEqual([]);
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
      ...{ planId: "keystone", planRevision: 1, systemId, name: "Keystone" },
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
