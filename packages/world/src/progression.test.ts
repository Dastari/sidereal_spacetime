import { beforeEach, expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
let station: { stationId: string; stationName: string } | undefined;
vi.mock("./ship-service-station", () => ({ serviceStation: () => station }));
import {
  learnTalent,
  noteActivity,
  ownProgressView,
  ownSkillsView,
  ownTalentsView,
  payBatch,
  payBatches,
  payExperience,
  payMapAreas,
  payShipDestroyed,
  payStationVisit,
  resetTalents,
} from "./progression";
import { EXPERIENCE } from "@sidereal/content/progression";
import { NO_EFFECTS } from "@sidereal/sim/progression";
import { effectsOf } from "./ability-state";

function table(primary: string, indexes: Record<string, string> = {}) {
  const rows = new Map<string, any>();
  const t: any = {
    rows,
    iter: () => [...rows.values()],
    insert: (r: any) => {
      if (rows.has(r[primary])) throw Error("duplicate " + r[primary]);
      rows.set(r[primary], r);
      return r;
    },
    [primary]: {
      find: (id: string) => rows.get(id),
      update: (r: any) => {
        if (!rows.has(r[primary])) throw Error("missing " + r[primary]);
        rows.set(r[primary], r);
      },
      delete: (id: string) => rows.delete(id),
    },
  };
  for (const [name, column] of Object.entries(indexes))
    t[name] = {
      filter: (v: any) =>
        [...rows.values()].filter((r) =>
          typeof v === "object" && v?.isEqual
            ? v.isEqual(r[column])
            : r[column] === v,
        ),
    };
  return t;
}
const id = (n: number) => Identity.fromString(String(n).repeat(64));
const S = 1_000_000n,
  HOUR = 3600n * S;

function world() {
  const mine = { by_character: "characterId" };
  const db: any = {
    character: table("id", { by_ship: "shipId", by_owner: "owner" }),
    ship: table("id"),
    characterVitals: table("characterId"),
    defensePlatform: table("shipId"),
    characterProgress: table("characterId"),
    characterSkill: table("key", mine),
    characterTalent: table("key", mine),
    characterActivity: table("characterId"),
    characterPastPay: table("characterId"),
    progressReceipt: table("key", mine),
    characterHullPlan: table("characterId"),
  };
  const ctx: any = {
    db,
    sender: id(1),
    timestamp: { microsSinceUnixEpoch: 480_000n * HOUR + 12n * HOUR },
  };
  const person = (name: string, account: number, shipId: string) =>
    db.character.insert({
      id: name,
      owner: id(account),
      shipId,
      connected: true,
    });
  const ship = (name: string, account: number) =>
    db.ship.insert({ id: name, owner: id(account) });
  person("me", 1, "mine");
  ship("mine", 1);
  return {
    ctx,
    db,
    person,
    ship,
    wait: (t: bigint) => (ctx.timestamp.microsSinceUnixEpoch += t),
    xp: (name = "me") =>
      Number(db.characterProgress.characterId.find(name)?.experience ?? 0n),
    earned: (name = "me", skill = "gunnery") =>
      Number(
        db.characterSkill.key.find(JSON.stringify([name, skill]))?.experience ??
          0n,
      ),
  };
}
const op = (n: number) => `operation-${n}`;
beforeEach(() => (station = undefined));

test("a character made before this release reads as level 1 with nothing changed", () => {
  const w = world();
  expect(ownProgressView(w.ctx)).toMatchObject([
    { characterId: "me", experience: 0n, treeRevision: 0n, gainSequence: 0n },
  ]);
  expect(ownSkillsView(w.ctx)).toEqual([]);
  expect(ownTalentsView(w.ctx)).toEqual([]);
  expect(effectsOf(w.db, "me")).toBe(NO_EFFECTS);
  expect(effectsOf(w.db, undefined)).toBe(NO_EFFECTS);
  expect(effectsOf({}, "me")).toBe(NO_EFFECTS);
  // Reading creates no rows.
  expect(w.db.characterProgress.rows.size).toBe(0);
});

test("batches pay more for the first of a recipe, and stop at the hourly limit", () => {
  const w = world(),
    batch = (recipe = "patch-kit") =>
      payBatch(
        w.ctx,
        "me",
        recipe,
        "patch kits made",
        w.ctx.timestamp.microsSinceUnixEpoch,
      );
  batch();
  expect(w.earned("me", "industry")).toBe(EXPERIENCE.firstBatch);
  batch();
  expect(w.earned("me", "industry")).toBe(
    EXPERIENCE.firstBatch + EXPERIENCE.batch,
  );
  for (let n = 0; n < 400; n++) batch();
  expect(w.earned("me", "industry")).toBe(EXPERIENCE.hourlyLimit);
  // A recipe that is new while nothing more is paid keeps its first reward for later.
  batch("repair-drone");
  w.wait(HOUR);
  batch("repair-drone");
  expect(w.earned("me", "industry")).toBe(
    EXPERIENCE.hourlyLimit + EXPERIENCE.firstBatch,
  );
  // Nobody to pay: the character is gone.
  payBatch(w.ctx, "deleted", "patch-kit", "patch kits made", 0n);
  expect(w.db.characterProgress.rows.size).toBe(1);
});

test("batches finished while nobody was there count towards the limit of their own hour", () => {
  const w = world(),
    now = w.ctx.timestamp.microsSinceUnixEpoch,
    pay = (count: number, ...hoursAgo: number[]) =>
      payBatches(
        w.ctx,
        "me",
        "patch-kit",
        "patch kits made",
        hoursAgo.map((h) => ({ atMicros: now - BigInt(h) * HOUR, count })),
        now,
      ),
    industry = () => w.earned("me", "industry");
  // Playing now fills part of this hour, and must not close the hours before it.
  payExperience(w.ctx, "me", { name: "x", skill: "gunnery", amount: 1000 });
  const writes = vi.spyOn(w.db.characterProgress.characterId, "update"),
    skill = vi.spyOn(w.db.characterSkill, "insert");
  pay(1000, 1, 2, 3);
  expect(industry()).toBe(3 * EXPERIENCE.hourlyLimit);
  expect(writes).toHaveBeenCalledTimes(1);
  expect(skill).toHaveBeenCalledTimes(1);
  expect(w.db.characterProgress.characterId.find("me")).toMatchObject({
    gainDeed: "Patch kits made × 3000",
    // The bonus of today was used up by playing.
    gainAmount: 3 * EXPERIENCE.hourlyLimit,
    hourPaid: 1000,
  });
  // A second machine reports the same hours: they are full, and this hour kept its own count.
  pay(1000, 1, 2, 3);
  expect(industry()).toBe(3 * EXPERIENCE.hourlyLimit);
  pay(1000, 0);
  expect(industry()).toBe(3 * EXPERIENCE.hourlyLimit + 200);
  pay(1000, 0);
  expect(industry()).toBe(3 * EXPERIENCE.hourlyLimit + 200);
  // Yesterday has its own daily bonus, once.
  const before = w.xp();
  pay(100, 24);
  pay(100, 25);
  pay(100, 26);
  expect(w.xp() - before).toBe(1500 + EXPERIENCE.dailyBonus);
  // Too long ago, or nothing done.
  pay(100, 7 * 24, 500);
  pay(0, 5);
  pay(NaN, 5);
  expect(w.xp() - before).toBe(1500 + EXPERIENCE.dailyBonus);
});

test("a machine pays for the first eight hours after its loader left, however long it works", () => {
  const w = world(),
    now = w.ctx.timestamp.microsSinceUnixEpoch,
    left = now - 60n * HOUR;
  payBatches(
    w.ctx,
    "me",
    "patch-kit",
    "patch kits made",
    Array.from({ length: 60 }, (_, h) => ({
      atMicros: left + BigInt(h) * HOUR + HOUR / 2n,
      count: 1000,
    })),
    left,
  );
  expect(EXPERIENCE.awayMs).toBe(8 * 3_600_000);
  expect(w.earned("me", "industry")).toBe(8 * EXPERIENCE.hourlyLimit);
  // Everything it finished later is too late, also for a recipe that would be new.
  payBatches(
    w.ctx,
    "me",
    "repair-drone",
    "repair drones made",
    [{ atMicros: now, count: 5 }],
    left,
  );
  expect(w.earned("me", "industry")).toBe(8 * EXPERIENCE.hourlyLimit);
  expect(w.db.progressReceipt.rows.size).toBe(1);
  // A hull plan is not earned asleep: only the first half hour counts.
  expect(w.db.characterHullPlan.characterId.find("me")).toMatchObject({
    planXpSinceUnlock: BigInt(EXPERIENCE.hourlyLimit),
    waysJson: JSON.stringify({ making: EXPERIENCE.hourlyLimit }),
  });
});

test("the order in which machines report changes nothing", () => {
  const totals = [
    [0, 1, 30, 31],
    [31, 30, 1, 0],
    [1, 31, 0, 30],
  ].map((order) => {
    const w = world(),
      now = w.ctx.timestamp.microsSinceUnixEpoch;
    for (const turn of [0, 1])
      for (const h of order)
        payBatches(
          w.ctx,
          "me",
          "patch-kit",
          "patch kits made",
          [{ atMicros: now - BigInt(h) * HOUR, count: 150 + turn }],
          now,
        );
    return [w.xp(), w.earned("me", "industry")];
  });
  expect(totals[0]).toEqual([
    4 * EXPERIENCE.hourlyLimit + 2 * EXPERIENCE.dailyBonus,
    4 * EXPERIENCE.hourlyLimit,
  ]);
  expect(totals[1]).toEqual(totals[0]);
  expect(totals[2]).toEqual(totals[0]);
});

test("a station pays on the first visit only, and the start berths never do", () => {
  const w = world(),
    me = { id: "me", shipId: "mine" };
  payStationVisit(w.ctx, me);
  station = { stationId: "service:shared-berths", stationName: "Berth depot" };
  payStationVisit(w.ctx, me);
  expect(w.xp()).toBe(0);
  station = { stationId: "s1", stationName: "Harbour" };
  payStationVisit(w.ctx, me);
  payStationVisit(w.ctx, me);
  w.wait(1000n * HOUR);
  payStationVisit(w.ctx, me);
  expect(w.earned("me", "exploration")).toBe(100);
  expect(w.xp()).toBe(200); // the daily bonus doubles the level's share
  expect(ownProgressView(w.ctx)[0]).toMatchObject({
    gainSequence: 1n,
    gainDeed: "First visit to Harbour",
    gainAmount: 200,
  });
});

test("new map areas pay an active player, and nobody who left the ship flying", () => {
  const w = world(),
    still = { dx: 0, dy: 0, turn: 0, throttle: 0 };
  payMapAreas(w.ctx, "me", 2);
  expect(w.xp()).toBe(0);
  noteActivity(w.ctx, "me", still, still);
  expect(w.db.characterActivity.rows.size).toBe(0);
  noteActivity(w.ctx, "me", still, { ...still, throttle: 1 });
  payMapAreas(w.ctx, "me", 2);
  expect(w.earned("me", "exploration")).toBe(10);
  w.wait(11n * 60n * S);
  payMapAreas(w.ctx, "me", 2);
  expect(w.earned("me", "exploration")).toBe(10);
  payMapAreas(w.ctx, "me", 0);
  // No more than the hourly limit, however fast the ship.
  noteActivity(w.ctx, "me", still, { ...still, turn: 1 });
  payMapAreas(w.ctx, "me", 5000);
  payMapAreas(w.ctx, "me", 5000);
  expect(w.earned("me", "exploration")).toBe(1200);
});

test("everyone aboard is paid once for a Sentinel, and a quick repeat pays nothing", () => {
  const w = world();
  w.person("mate", 2, "mine");
  w.person("elsewhere", 3, "other");
  w.person("asleep", 4, "mine").connected = false;
  w.person("dead", 5, "mine");
  w.db.characterVitals.insert({ characterId: "dead", health: 0 });
  w.ship("sentinel", 9);
  w.db.defensePlatform.insert({ shipId: "sentinel", id: "sentinel" });
  for (let n = 0; n < 2; n++) payShipDestroyed(w.ctx, "sentinel", "me", "S");
  expect(w.earned("me")).toBe(170);
  expect(w.earned("mate")).toBe(170);
  for (const name of ["elsewhere", "asleep", "dead"])
    expect(w.earned(name)).toBe(0);
  w.wait(HOUR);
  payShipDestroyed(w.ctx, "sentinel", "me", "S");
  expect(w.earned("me")).toBe(340);
});

test("your own ship, a crewmate's ship and a friend's ship again pay nothing", () => {
  const w = world();
  w.ship("spare", 1);
  payShipDestroyed(w.ctx, "spare", "me", "XL");
  payShipDestroyed(w.ctx, "mine", "me", "XL");
  w.person("friend", 2, "mine");
  w.ship("friend-ship", 2);
  payShipDestroyed(w.ctx, "friend-ship", "me", "XL");
  expect(w.xp()).toBe(0);
  // The friend steps off: their ships pay once a day, whichever ship it is.
  w.db.character.id.update({
    ...w.db.character.id.find("friend"),
    shipId: "friend-ship",
  });
  w.ship("friend-ship-2", 2);
  payShipDestroyed(w.ctx, "friend-ship", "me", "M");
  payShipDestroyed(w.ctx, "friend-ship-2", "me", "XL");
  expect(w.earned("me")).toBe(250);
  w.wait(24n * HOUR);
  payShipDestroyed(w.ctx, "friend-ship-2", "me", "XL");
  expect(w.earned("me")).toBe(750);
  // No attacker, no target, or a dead attacker: nothing.
  payShipDestroyed(w.ctx, "friend-ship", undefined, "S");
  payShipDestroyed(w.ctx, "gone", "me", "S");
  w.db.characterVitals.insert({ characterId: "me", health: 0 });
  w.wait(24n * HOUR);
  payShipDestroyed(w.ctx, "friend-ship", "me", "S");
  expect(w.earned("me")).toBe(750);
});

test("a kill pays at most six people", () => {
  const w = world();
  w.ship("target", 9);
  for (let n = 0; n < 8; n++) w.person("mate" + n, 2, "mine");
  payShipDestroyed(w.ctx, "target", "me", "S");
  expect(w.db.characterProgress.rows.size).toBe(6);
  expect(w.earned("me")).toBe(170);
});

test("one point at level 1 buys one node, and its effect works at once", () => {
  const w = world();
  const buy = (node: string, revision: bigint, n: number) =>
    learnTalent(w.ctx, {
      node,
      expectedRevision: revision,
      operationId: op(n),
    });
  buy("patch-up", 0n, 1);
  expect(ownTalentsView(w.ctx)).toEqual([{ node: "patch-up" }]);
  expect(effectsOf(w.db, "me").medkitHealth).toBe(0.3);
  // The same request again does nothing; a stale or forged one is refused.
  buy("patch-up", 0n, 1);
  expect(() => buy("cool-hands", 0n, 2)).toThrow(/changed/);
  expect(() => buy("cool-hands", 1n, 3)).toThrow(/no points left/);
  expect(() => buy("half-load+", 1n, 4)).toThrow(/not in the game/);
  expect(() => buy("constructor", 1n, 5)).toThrow(/Unknown/);
  expect(() =>
    learnTalent(w.ctx, {
      node: "cool-hands",
      expectedRevision: 1n,
      operationId: "x",
    }),
  ).toThrow(/operation/);
  expect(w.db.characterTalent.rows.size).toBe(1);
  // Level 2 brings the second point.
  payExperience(w.ctx, "me", { name: "t", skill: "gunnery", amount: 190 });
  buy("cool-hands", 1n, 6);
  expect(effectsOf(w.db, "me").gunHeat).toBeCloseTo(0.85);
});

test("reset gives every point back, keeps experience, and waits after a hit", () => {
  const w = world();
  const reset = (revision: bigint, n: number) =>
    resetTalents(w.ctx, { expectedRevision: revision, operationId: op(n) });
  expect(() => reset(0n, 1)).toThrow(/no spent points/);
  payExperience(w.ctx, "me", { name: "t", skill: "gunnery", amount: 50 });
  learnTalent(w.ctx, {
    node: "patch-up",
    expectedRevision: 0n,
    operationId: op(2),
  });
  w.db.characterVitals.insert({
    characterId: "me",
    health: 50,
    lastDamageMicros: w.ctx.timestamp.microsSinceUnixEpoch,
  });
  w.wait(10n * S);
  expect(() => reset(1n, 3)).toThrow("Take points back in 50 s");
  w.wait(50n * S);
  reset(1n, 4);
  reset(1n, 4);
  expect(ownTalentsView(w.ctx)).toEqual([]);
  expect(w.xp()).toBe(100);
  expect(w.earned("me")).toBe(50);
  learnTalent(w.ctx, {
    node: "cool-hands",
    expectedRevision: 2n,
    operationId: op(5),
  });
  expect(ownTalentsView(w.ctx)).toEqual([{ node: "cool-hands" }]);
});

test("another account and another character see and change nothing of mine", () => {
  const w = world();
  payExperience(w.ctx, "me", { name: "t", skill: "gunnery", amount: 50 });
  w.person("stranger", 2, "other");
  const theirs = { ...w.ctx, sender: id(2) };
  expect(ownProgressView(theirs)).toMatchObject([
    { characterId: "stranger", experience: 0n },
  ]);
  expect(ownSkillsView(theirs)).toEqual([]);
  expect(ownProgressView({ ...w.ctx, sender: id(7) })).toEqual([]);
  expect(() =>
    learnTalent(
      { ...w.ctx, sender: id(7) },
      { node: "patch-up", expectedRevision: 0n, operationId: op(1) },
    ),
  ).toThrow(/unavailable/);
});
