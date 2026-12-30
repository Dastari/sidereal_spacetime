import { expect, test } from "vitest";
import * as world from "./index";
import { admitCall } from "./call-guard";
import { canConsume, requireSession } from "./auth";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";

function setup() {
  const w = createWorldTestContext();
  w.configureStarterPrefab();
  const { harness } = w;
  const claim = (player: TestSession, key = "a") =>
    harness.withReducerTx(player.auth, (ctx) =>
      world.claimGameplay(ctx, { pageKey: key.repeat(32) }),
    );
  const move = (player: TestSession) =>
    harness.withReducerTx(player.auth, (ctx) => {
      world.claimInputControl(ctx, {});
      world.setIntent(ctx, {
        sequence: 1n,
        dx: 1,
        dy: 0,
        sprint: false,
        throttle: 0,
        turn: 0,
      });
    });
  return { ...w, db: harness.db, claim, move };
}

test("first page wins across focus and character changes, independently per account", () => {
  const w = setup();
  const first = w.connectDevPlayer("pilot"),
    tab = w.reconnectDevPlayer(first),
    other = w.connectDevPlayer("other");
  w.claim(first);
  w.claim(other);
  expect(() => w.claim(tab, "b")).toThrow("Account already playing");
  // A grant-checked tool can still authenticate, without acquiring the game.
  w.harness.withReducerTx(tab.auth, (ctx) =>
    expect(requireSession(ctx).kind).toBe("development"),
  );
  const { characterId } = w.enterPlayer(first, "First Pilot");
  const second = w.enterPlayer(other, "Other Pilot");
  w.move(first);
  w.harness.withReducerTx(first.auth, (ctx) =>
    world.releaseInputControl(ctx, {}),
  );
  expect(() => w.move(tab)).toThrow("Account already playing");
  w.harness.withReducerTx(first.auth, (ctx) =>
    world.createCrewCharacter(ctx, {
      name: "New Pilot",
      appearanceJson: "{}",
      operationId: "second-pilot",
    }),
  );
  const selected = w.db.activeCharacterSession.owner.find(first.identity)!;
  expect(selected.characterId).not.toBe(characterId);
  const select = (session: TestSession) =>
    w.harness.withReducerTx(session.auth, (ctx) =>
      world.selectCharacter(ctx, {
        characterId,
        expectedRevision: selected.revision,
        operationId: "back-to-first",
      }),
    );
  expect(() => select(tab)).toThrow("Account already playing");
  select(first);
  w.disconnectPlayer(tab);
  expect(w.db.character.id.find(characterId)?.connected).toBe(true);
  expect(w.db.character.id.find(second.characterId)?.connected).toBe(true);
  expect(w.db.character.id.find(selected.characterId)?.connected).toBe(false);
});

test("same-page renewal drops old input and ignores stale commands and late close", () => {
  const w = setup();
  const old = w.connectDevPlayer("renew");
  w.claim(old);
  const { characterId } = w.enterPlayer(old, "Renew");
  const deferWalk = () =>
    w.harness.withReducerTx(w.operatorAuth, (ctx) =>
      ctx.db.input.characterId.update({
        ...ctx.db.input.characterId.find(characterId)!,
        walkDueMicros: 50_000n,
        walkOwedMicros: 30_000n,
      }),
    );
  w.move(old);
  deferWalk();
  const next = w.reconnectDevPlayer(old);
  w.claim(next);
  w.claim(next);
  expect(w.db.input.characterId.find(characterId)).toMatchObject({
    dx: 0,
    walkDueMicros: 0n,
    walkOwedMicros: 0n,
  });
  w.move(next);
  deferWalk();
  const before = w.db.input.characterId.find(characterId);
  expect(before?.dx).toBe(1);
  expect(() => w.claim(old)).toThrow();
  expect(() => w.move(old)).toThrow();
  expect(() =>
    w.harness.withReducerTx(old.auth, (ctx) =>
      world.fireWeapon(ctx, {
        itemId: "pistol",
        expectedRevision: 0n,
        operationId: "late-shot",
      }),
    ),
  ).toThrow("Active game authentication required");
  expect(() =>
    w.harness.withReducerTx(old.auth, (ctx) => world.signOutGame(ctx, {})),
  ).toThrow();
  w.disconnectPlayer(old);
  expect(w.db.input.characterId.find(characterId)).toEqual(before);
  expect(w.db.character.id.find(characterId)?.connected).toBe(true);
  expect(w.db.inputControl.characterId.find(characterId)?.connectionId).toBe(
    next.connectionId.toHexString(),
  );
});

test("proof refresh does not take the slot, and another proven socket cannot keep it alive", () => {
  const w = setup();
  const first = w.connectOidcPlayer("pilot", 10n, 2);
  const tab = w.connectOidcPlayer("pilot", 11n, 100);
  const bind = (player: TestSession, target = player) =>
    w.harness.withReducerTx(player.auth, (ctx) =>
      world.bindGameSession(ctx, {
        connectionId: target.connectionId.toHexString(),
      }),
    );
  expect(() => w.claim(first)).toThrow();
  bind(first);
  w.claim(first);
  const { characterId } = w.enterPlayer(first, "Proven Pilot");
  bind(tab);
  const refresh = w.connectOidcPlayer("pilot", 12n, 5);
  bind(refresh, first);
  w.disconnectPlayer(refresh);
  expect(() => w.claim(tab, "b")).toThrow("Account already playing");
  w.advanceMicros(3_000_000n);
  w.stepWorldTicks();
  w.claim(first);
  expect(w.db.character.id.find(characterId)?.connected).toBe(true);
  w.advanceMicros(3_000_000n);
  w.harness.withReducerTx(tab.auth, (ctx) =>
    expect(canConsume(ctx, first.identity)).toBe(false),
  );
  w.stepWorldTicks();
  expect(w.db.character.id.find(characterId)?.connected).toBe(false);
  w.claim(tab, "b");
  w.enterPlayer(tab, "Proven Pilot");
  w.disconnectPlayer(first);
  expect(w.db.character.id.find(characterId)?.connected).toBe(true);
});

test("a throttled claim cannot acknowledge admission without taking the slot", () => {
  const w = setup();
  const player = w.connectDevPlayer("throttled");
  w.harness.withReducerTx(player.auth, (ctx) => {
    for (let i = 0; i < 500; i++) {
      try {
        if (!admitCall(ctx, {})) return;
      } catch {
        // The first refusals still report the limit.
      }
    }
    throw Error("Expected the silent request limit");
  });
  expect(() => w.claim(player)).toThrow("Game admission delayed");
  expect(w.db.gameplayClient.owner.find(player.identity)).toBeFalsy();
});
