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
import { ownPlayerPlace, PLACE_HELD_MICROS } from "./player-line";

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
  for (const player of [second, third]) {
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

test("both a seat and a waiting place survive reconnect until the three-minute deadline", () => {
  const w = setup();
  const first = w.connectDevPlayer("first"),
    second = w.connectDevPlayer("second"),
    third = w.connectDevPlayer("third");
  w.disconnectPlayer(first);
  w.disconnectPlayer(second);
  w.advanceMicros(PLACE_HELD_MICROS - 1n);
  const returned = w.reconnectDevPlayer(first),
    waiting = w.reconnectDevPlayer(second);
  expect(w.admitted(returned)).toBe(true);
  expect(w.place(waiting)).toBe(1);
  w.disconnectPlayer(waiting);
  w.advanceMicros(PLACE_HELD_MICROS);
  const late = w.reconnectDevPlayer(waiting);
  expect(w.place(late)).toBe(2);
  expect(w.place(third)).toBe(1);
  w.disconnectPlayer(returned);
  w.advanceMicros(PLACE_HELD_MICROS);
  w.stepWorldTicks();
  expect(w.admitted(third)).toBe(true);
  expect(w.place(late)).toBe(1);
  expect(w.place(w.reconnectDevPlayer(first))).toBe(2);
});

test("verified administrators and developers can enter even with admissions closed", () => {
  const w = setup(0);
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
