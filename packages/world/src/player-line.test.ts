import { expect, test } from "vitest";
import { TestAuth } from "spacetimedb/server/test-utils";
import { canReadGame } from "./auth";
import * as world from "./index";
import {
  createWorldTestContext,
  createOidcJwtPayload,
  DEFAULT_TEST_START_MICROS,
  type TestSession,
} from "./module-test-harness";
import { ownPlayerPlace, noteStepTime } from "./player-line";

function setup(limit = 1) {
  const w = createWorldTestContext();
  const { harness } = w;
  let operation = 0;
  const setLimit = (places: number) =>
    harness.withReducerTx(w.operatorAuth, (ctx) =>
      world.operatorSetPlayerLimit(ctx, {
        operationId: `line-limit-${++operation}`,
        places,
      }),
    );
  setLimit(limit);
  return {
    ...w,
    setLimit,
    logout: (player: TestSession) =>
      harness.withReducerTx(player.auth, (ctx) => world.signOutGame(ctx, {})),
    line: (player: TestSession) =>
      ownPlayerPlace(harness.viewContext(player.auth))[0],
    place: (player: TestSession) =>
      ownPlayerPlace(harness.viewContext(player.auth))[0]?.place,
    admitted: (player: TestSession) =>
      canReadGame(harness.viewContext(player.auth)),
  };
}

test("one place per account, private FIFO, no game session or entry until promotion", () => {
  const w = setup();
  const first = w.connectDevPlayer("first"),
    tab = w.reconnectDevPlayer(first);
  const second = w.connectOidcPlayer("second");
  const bind = () =>
    w.harness.withReducerTx(second.auth, (ctx) =>
      world.bindGameSession(ctx, {
        connectionId: second.connectionId.toHexString(),
      }),
    );
  expect(w.place(second)).toBeUndefined();
  bind();
  const third = w.connectDevPlayer("third");
  bind();
  expect(w.admitted(tab)).toBe(true);
  expect([first, second, third].map(w.place)).toEqual([undefined, 1, 2]);
  expect(w.line(second)).toEqual({
    id: "own",
    place: 1,
    total: 2,
    paused: false,
  });
  for (const player of [second, third]) {
    expect(() => w.logout(player)).toThrow(
      "Active game authentication required",
    );
    expect(() =>
      w.harness.withReducerTx(player.auth, (ctx) =>
        world.claimInputControl(ctx, {}),
      ),
    ).toThrow("Active game authentication required");
    expect(() =>
      w.harness.withReducerTx(player.auth, (ctx) =>
        world.operatorSetPlayerLimit(ctx, { operationId: "bypass", places: 0 }),
      ),
    ).toThrow();
    expect([
      ...w.harness.db.character.by_owner.filter(player.identity),
    ]).toHaveLength(0);
    expect(w.admitted(player)).toBe(false);
    expect([
      ...w.harness.db.authSession.by_owner.filter(player.identity),
    ]).toHaveLength(0);
    expect(() => w.enterPlayer(player, "Waiting")).toThrow(
      "Active game authentication required",
    );
  }
  w.harness.withReducerTx(second.auth, (ctx) =>
    world.cancelPlayerLine(ctx, {}),
  );
  expect(w.place(second)).toBeUndefined();
  expect(w.place(third)).toBe(1);
  w.setLimit(2);
  expect(w.admitted(second)).toBe(false);
  expect(w.admitted(third)).toBe(true);
  expect(w.place(third)).toBeUndefined();
  w.enterPlayer(third, "Third");
});

test("a line place lasts one minute and an admitted place lasts five", () => {
  const w = setup();
  const first = w.connectDevPlayer("first"),
    second = w.connectDevPlayer("second"),
    third = w.connectDevPlayer("third");
  w.disconnectPlayer(first);
  w.disconnectPlayer(second);
  w.advanceMicros(59_999_999n);
  const returned = w.reconnectDevPlayer(first),
    waiting = w.reconnectDevPlayer(second);
  expect(w.admitted(returned)).toBe(true);
  expect(w.place(waiting)).toBe(1);
  w.disconnectPlayer(waiting);
  w.advanceMicros(60_000_000n);
  const late = w.reconnectDevPlayer(waiting);
  expect(w.place(late)).toBe(2);
  expect(w.place(third)).toBe(1);
  w.disconnectPlayer(returned);
  w.advanceMicros(299_900_000n);
  w.stepWorldTicks();
  expect(w.admitted(third)).toBe(false);
  w.stepWorldTicks();
  expect(w.admitted(third)).toBe(true);
  expect(w.place(late)).toBe(1);
  expect(w.place(w.reconnectDevPlayer(first))).toBe(2);
});

test("verified administrators and developers can enter even with admissions closed", () => {
  const w = setup();
  w.connectDevPlayer("first");
  const ordinary = w.connectDevPlayer("ordinary"),
    admin = w.connectOidcPlayer("admin"),
    developer = w.connectOidcPlayer("developer");
  const payload = JSON.parse(
    createOidcJwtPayload(
      "admin",
      Number(DEFAULT_TEST_START_MICROS / 1000000n) + 3600,
    ),
  );
  const proof = TestAuth.fromJwtPayload(
    JSON.stringify({
      ...payload,
      realm_access: { roles: ["sidereal-construction-admin"] },
    }),
    admin.connectionId,
  );
  w.harness.withReducerTx(proof, (ctx) =>
    world.bindGameSession(ctx, {
      connectionId: admin.connectionId.toHexString(),
    }),
  );
  w.harness.withReducerTx(w.operatorAuth, (ctx) =>
    world.operatorSetDeveloperGrant(ctx, {
      operationId: "line-developer",
      principal: developer.identity.toHexString(),
      capability: "developer.inspect",
      expiresMicros: DEFAULT_TEST_START_MICROS + 3600000000n,
      revoked: false,
    }),
  );
  w.harness.withReducerTx(developer.auth, (ctx) =>
    world.bindGameSession(ctx, {
      connectionId: developer.connectionId.toHexString(),
    }),
  );
  expect([ordinary, admin, developer].map(w.admitted)).toEqual([
    false,
    true,
    true,
  ]);
  expect(w.place(ordinary)).toBe(1);
});

test("last explicit logout promotes all proven tabs of the next account, even after a limit change", () => {
  const w = setup(2),
    a = w.connectDevPlayer("a"),
    tab = w.reconnectDevPlayer(a),
    b = w.connectDevPlayer("b"),
    c = w.connectDevPlayer("c"),
    other = w.reconnectDevPlayer(c),
    d = w.connectDevPlayer("d");
  expect(w.line(other)).toMatchObject({ place: 1, total: 2 });
  w.logout(tab);
  expect(w.admitted(a)).toBe(true);
  expect(w.admitted(c)).toBe(false);
  w.setLimit(1);
  w.logout(a);
  expect(w.admitted(b)).toBe(true);
  expect(w.place(c)).toBe(1);
  w.logout(b);
  w.disconnectPlayer(b);
  expect(w.admitted(c)).toBe(true);
  expect([
    ...w.harness.db.authSession.by_owner.filter(other.identity),
  ]).toHaveLength(2);
  expect(w.line(d)).toMatchObject({ place: 1, total: 1 });
  expect(w.place(w.reconnectDevPlayer(b))).toBe(2);
  w.setLimit(0);
  expect(w.admitted(d)).toBe(true);
  expect(w.admitted(w.connectDevPlayer("e"))).toBe(true);
});

test("a slow minute pauses new entry, allows a first player, then automatically drains on recovery", () => {
  const w = setup(0);
  const sample = (ms: number, peak = ms) =>
    w.harness.withReducerTx(w.operatorAuth, (ctx) =>
      noteStepTime(ctx, ms, 20, peak),
    );
  // Even repeated isolated stalls among on-time steps must not close entry.
  for (let n = 0; n < 2; n++) {
    w.advanceMicros(61_000_000n);
    sample(3050, 60050);
  }
  expect(w.harness.db.slowSteps.id.find(0)).toBeFalsy();
  sample(250);
  w.advanceMicros(54_999_999n);
  sample(250);
  expect(w.harness.db.playerLineState.id.find(0)?.paused).toBe(false);
  w.advanceMicros(1n);
  sample(250);
  const first = w.connectDevPlayer("first"),
    second = w.connectDevPlayer("second");
  expect(w.admitted(first)).toBe(true);
  expect(w.line(second)).toMatchObject({ place: 1, total: 1, paused: true });
  sample(100);
  expect(w.admitted(second)).toBe(true);
});
