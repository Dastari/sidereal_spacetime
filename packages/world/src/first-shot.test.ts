import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class extends Error {},
    Range: class {
      constructor(
        readonly from: unknown,
        readonly to: { value: bigint },
      ) {}
    },
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});
import { FIRST_SHOT, HIT_DIRECTION } from "@sidereal/content/first-shot";
import { ownStruckView, stepStruck, takeStrike } from "./first-shot";

const owner = Identity.fromString("1".repeat(64));
const ms = (n: number) => BigInt(n) * 1000n;
const T0 = ms(1_000_000);

function world() {
  const rows = new Map<string, any>();
  let looked = 0;
  const db: any = {
    character: {
      by_owner: { filter: () => [{ id: "me", owner, connected: true }] },
      id: { find: (id: string) => ({ id, owner, connected: true }) },
    },
    combatAction: { characterId: { find: () => undefined } },
    characterStruck: {
      iter: () => {
        throw Error("never look at every row");
      },
      insert: (r: any) => rows.set(r.characterId, r),
      characterId: {
        find: (id: string) => rows.get(id),
        update: (r: any) => rows.set(r.characterId, r),
        delete: (id: string) => rows.delete(id),
      },
      by_expiry: {
        filter: (range: any) => {
          const due = [...rows.values()].filter(
            (r) => r.expiresMicros <= range.to.value,
          );
          looked += due.length;
          return due;
        },
      },
    },
  };
  const ctx: any = {
    db,
    sender: owner,
    timestamp: { microsSinceUnixEpoch: T0 },
  };
  return {
    ctx,
    rows,
    looked: () => looked,
    at: (n: number) => (ctx.timestamp = { microsSinceUnixEpoch: T0 + ms(n) }),
    hit: (id: string, hidden: boolean, damage = 80, byPerson = true) =>
      takeStrike(ctx, id, {
        damage,
        health: 100,
        lastHurtMicros: 0n,
        byPerson,
        strike: { angle: 0, space: false, hidden },
      }),
  };
}

test("the person hit learns the side and nothing of who, how far or which rule", () => {
  const seen = (hidden: boolean) => {
    const w = world();
    w.hit("me", hidden, 20);
    return ownStruckView(w.ctx);
  };
  expect(seen(true)).toEqual([
    { characterId: "me", hitMicros: T0, sides: 1, space: false },
  ]);
  expect(seen(false)).toEqual(seen(true));
});

test("nobody learns of the hits on others", () => {
  const w = world();
  w.hit("somebody", true);
  expect(ownStruckView(w.ctx)).toEqual([]);
});

test("a row goes the same time after the last hit, whatever the rule said", () => {
  for (const hidden of [true, false]) {
    const w = world();
    w.hit("me", hidden);
    w.at(400);
    w.hit("me", hidden);
    w.at(400 + HIT_DIRECTION.keptMs - 1);
    stepStruck(w.ctx);
    expect(w.rows.size).toBe(1);
    expect(w.looked()).toBe(0);
    w.at(400 + HIT_DIRECTION.keptMs);
    stepStruck(w.ctx);
    expect(w.rows.size).toBe(0);
  }
  // The rule never outlives the row that carries it.
  expect(HIT_DIRECTION.keptMs).toBeGreaterThan(FIRST_SHOT.lastsMs);
});

test("a drone's shot counts in full, also while the rule holds", () => {
  const w = world();
  expect(w.hit("me", true)).toBe(50);
  expect(w.hit("me", false, 80, false)).toBe(80);
});

test("burning from the attack shares the limit and shows no side", () => {
  const w = world();
  w.hit("me", true);
  const before = w.rows.get("me");
  const burn = (byPerson: boolean) =>
    takeStrike(w.ctx, "me", {
      damage: 5,
      health: 50,
      lastHurtMicros: T0,
      byPerson,
    });
  expect(burn(true)).toBe(0);
  expect(burn(false)).toBe(5);
  expect(w.rows.get("me")).toBe(before);
  w.at(FIRST_SHOT.lastsMs);
  expect(burn(true)).toBe(5);
});
