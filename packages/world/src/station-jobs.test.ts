import { beforeEach, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({ requireGame: () => {}, canReadGame: () => true }));
import { CHIT_LIMIT } from "@sidereal/content/currencies";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { EXPERIENCE } from "@sidereal/content/progression";
import {
  JOB_BOARD_REACH_M,
  STATION_JOB_BOARDS,
} from "@sidereal/content/station-job-boards";
import { STATION_JOBS } from "@sidereal/content/station-jobs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { wingToStation } from "@sidereal/sim/station-structure";
import { lifecycleTestTables } from "./lifecycle-test-tables";
import {
  claimStationJob,
  dropStationJob,
  ownJobs,
  stepStationJobs,
  takeStationJob,
} from "./station-jobs";
import { changeMoney, ownCurrencies, ownCurrencyChanges } from "./wallet";

function table(primary: string, indexes: Record<string, string> = {}) {
  const rows = new Map<string, any>();
  const t: any = {
    iter: () => [...rows.values()],
    insert: (r: any) => {
      if (rows.has(r[primary])) throw Error("duplicate " + r[primary]);
      rows.set(r[primary], { ...r });
      return r;
    },
    [primary]: {
      find: (id: string) => rows.get(id) ?? null,
      update: (r: any) => rows.set(r[primary], { ...r }),
      delete: (id: string) => rows.delete(id),
    },
  };
  for (const [name, column] of Object.entries(indexes))
    t[name] = {
      filter: (v: any) =>
        [...rows.values()].filter((r) =>
          v?.isEqual ? v.isEqual(r[column]) : r[column] === v,
        ),
    };
  return t;
}
const owner = Identity.fromString("1".repeat(64));
const JOB = STATION_JOBS[0]!;
const CHITS = "chits:federation";
const MINUTE = 60_000_000n;

function fixture() {
  const mine = { by_character: "characterId" },
    system = { by_system: "systemId" };
  const db: any = {
    ...lifecycleTestTables(),
    character: table("id", { by_owner: "owner" }),
    characterVitals: table("characterId"),
    characterWallet: table("characterId"),
    characterCurrency: table("id", mine),
    currencyChange: table("id", mine),
    constructionPassengerVisit: table("characterId"),
    characterJob: table("id", { ...mine, by_state: "state" }),
    factionStance: table("key"),
    stationStanding: table("id"),
    stationPlanHost: table("stationId", system),
    stationVisit: table("characterId", { by_station: "stationId" }),
    stationSectionPower: table("id", { by_station: "stationId" }),
    stationShopState: table("shopKey"),
    stationCommerceReceipt: table("id", { by_actor: "actorId" }),
    fieldAsteroid: table("id", system),
    systemBody: table("id", system),
    bodyWorldMotion: table("bodyId"),
    stationInstance: table("stationId", system),
    defensePlatform: table("id"),
    evaBody: table("characterId"),
    constructionLocation: table("characterId"),
    gameShipAccess: table("shipId"),
    station: table("shipId"),
    shipWorldMotion: table("shipId"),
    characterProgress: table("characterId"),
    characterSkill: table("key", mine),
  };
  db.stationPlanHost.insert({
    stationId: "s1",
    stage: "public",
    planId: "keystone",
    planRevision: 3,
    systemId: "sol",
    x: 5_000,
    y: 9_000,
    heading: 0.4,
  });
  db.character.insert({ id: "me", owner, connected: true, shipId: "s1" });
  const ctx: any = {
    db,
    sender: owner,
    timestamp: { microsSinceUnixEpoch: MINUTE },
    env: {},
  };
  let op = 0;
  const args = () => ({ jobId: JOB.id, operationId: `op-${++op}` });
  /** Stand at the counter. */
  const dock = () => {
    const layout = shopLayout(
      { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
      stationShop(JOB.shopId)!,
    )!;
    const room = KEYSTONE_PLAN.rooms.find((r) => r.id === layout.rooms[0])!;
    const wing = KEYSTONE_PLAN.wings.find((w) => w.id === room.wing)!;
    const [localX, localY] = wingToStation(wing, layout.desks[0]!.at);
    db.character.id.update({
      ...db.character.id.find("me"),
      shipId: "s1",
      localX,
      localY,
    });
    db.constructionLocation.characterId.delete("me");
    db.stationVisit.characterId.update({
      characterId: "me",
      stationId: "s1",
      deck: room.deck,
      z: 0,
    });
  };
  /** Aboard a ship in space; at its helm unless told otherwise. */
  const board = (over: { helm?: string; commander?: string } = {}) => {
    db.stationVisit.characterId.delete("me");
    db.character.id.update({
      ...db.character.id.find("me"),
      shipId: "wren",
      localX: 0,
      localY: 0,
    });
    db.constructionLocation.characterId.update({
      characterId: "me",
      instanceId: "wren",
    });
    db.station.shipId.update({
      shipId: "wren",
      occupantId: over.helm ?? "me",
    });
    db.gameShipAccess.shipId.update({
      shipId: "wren",
      characterId: over.commander ?? "somebody",
      lifecycle: "active",
    });
  };
  const fly = (x: number, y: number, vx = 0, systemId = "sol") => {
    db.shipWorldMotion.shipId.update({
      shipId: "wren",
      systemId,
      x,
      y,
      vx,
      vy: 0,
    });
    stepStationJobs(ctx);
  };
  const job = () => ownJobs(ctx)[0] as any;
  const flyAll = () => {
    board();
    while (job().state === "active") fly(job().x, job().y);
  };
  const wait = (ms: number) =>
    (ctx.timestamp = {
      microsSinceUnixEpoch:
        ctx.timestamp.microsSinceUnixEpoch + BigInt(ms) * 1000n,
    });
  return { ctx, db, args, dock, board, fly, flyAll, job, wait };
}
const money = (f: ReturnType<typeof fixture>) => ({
  credits: f.db.characterWallet.characterId.find("me")?.credits ?? 0n,
  ...((ownCurrencies(f.ctx)[0] as object) ?? {}),
});
let f: ReturnType<typeof fixture>;
beforeEach(() => {
  f = fixture();
  f.dock();
});

it("hands out a patrol at the counter, and pays for it there once", () => {
  takeStationJob(f.ctx, f.args());
  expect(f.job()).toMatchObject({ state: "active", pointsDone: 0, points: 4 });
  expect(() => claimStationJob(f.ctx, f.args())).toThrow(/not finished/);
  f.flyAll();
  expect(f.job()).toMatchObject({ state: "done", pointsDone: 4 });
  // Not from the ship.
  expect(() => claimStationJob(f.ctx, f.args())).toThrow();
  expect(money(f).credits).toBe(0n);
  f.dock();
  const pay = f.args();
  claimStationJob(f.ctx, pay);
  const paid = {
    credits: BigInt(JOB.pay.credits),
    currency: CHITS,
    balance: BigInt(JOB.pay.chits),
    earned: BigInt(JOB.pay.chits),
  };
  expect(money(f)).toEqual(paid);
  // The same request again changes nothing; a new one is refused.
  claimStationJob(f.ctx, pay);
  expect(() => claimStationJob(f.ctx, f.args())).toThrow(/not finished/);
  f.wait(JOB.waitMs);
  expect(() => claimStationJob(f.ctx, f.args())).toThrow(/not finished/);
  expect(money(f)).toEqual(paid);
  expect(f.db.characterSkill.iter()).toMatchObject([
    { skill: "piloting", experience: BigInt(EXPERIENCE.patrol) },
  ]);
  expect(ownCurrencyChanges(f.ctx)).toMatchObject([
    { reason: "patrol", currency: "credits", delta: 600n },
    { reason: "patrol", currency: CHITS, delta: 20n },
  ]);
});
it("serves whoever stands at the board of the jobs, and nobody farther away", () => {
  const board = STATION_JOB_BOARDS.find((b) => b.shopId === JOB.shopId)!;
  const stand = (awayM: number) =>
    f.db.character.id.update({
      ...f.db.character.id.find("me"),
      localX: board.at[0],
      localY: board.at[1] - awayM,
    });
  stand(JOB_BOARD_REACH_M + 0.5);
  expect(() => takeStationJob(f.ctx, f.args())).toThrow(/Go to the counter/);
  stand(JOB_BOARD_REACH_M - 0.5);
  takeStationJob(f.ctx, f.args());
  expect(f.job().state).toBe("active");
});
it("counts the points in order, near and slow, in the ship the player flies", () => {
  takeStationJob(f.ctx, f.args());
  const first = f.job();
  const done = () => f.job().pointsDone;
  f.board();
  f.fly(first.x + 300, first.y);
  f.fly(first.x, first.y, 60);
  f.fly(first.x, first.y, 0, "elsewhere");
  // Somebody else's ship, with the player as a passenger.
  f.board({ helm: "pilot" });
  f.fly(first.x, first.y);
  expect(done()).toBe(0);
  f.db.constructionPassengerVisit.insert({ characterId: "me", shipId: "wren" });
  expect(ownJobs(f.ctx)).toEqual([]);
  f.db.constructionPassengerVisit.characterId.delete("me");
  expect(f.job()).toEqual(first);
  // Its commander aboard counts, whoever flies.
  f.board({ helm: "pilot", commander: "me" });
  f.fly(first.x, first.y);
  expect(done()).toBe(1);
  // Staying there does not count the next one.
  f.fly(first.x, first.y);
  expect(done()).toBe(1);
  // Outside in a suit nobody flies a ship.
  f.board();
  f.db.evaBody.insert({ characterId: "me" });
  f.fly(f.job().x, f.job().y);
  expect(done()).toBe(1);
  // Going back on the station keeps the patrol.
  f.db.evaBody.characterId.delete("me");
  f.dock();
  stepStationJobs(f.ctx);
  f.flyAll();
  expect(f.job().state).toBe("done");
});
it("gives one at a time, and the next after the wait, given up or not", () => {
  const take = f.args();
  takeStationJob(f.ctx, take);
  takeStationJob(f.ctx, take);
  expect(() => takeStationJob(f.ctx, f.args())).toThrow(/Finish the job/);
  dropStationJob(f.ctx, { jobId: JOB.id });
  expect(() => dropStationJob(f.ctx, { jobId: JOB.id })).toThrow(/no such/);
  f.wait(JOB.waitMs - 60_000);
  expect(() => takeStationJob(f.ctx, f.args())).toThrow(/ready in 1 min/);
  f.wait(60_000);
  takeStationJob(f.ctx, f.args());
  expect(f.job()).toMatchObject({ state: "active", pointsDone: 0 });
  // An unfinished patrol of yesterday is still there.
  f.wait(24 * 60 * 60_000);
  f.flyAll();
  f.dock();
  claimStationJob(f.ctx, f.args());
  expect(f.db.characterJob.iter()[0].paidCount).toBe(1);
});
it("deals with nobody at war, and pays once there is peace", () => {
  const war = () =>
    f.db.factionStance.insert({
      key: "p:me/f:federation",
      standing: 0,
      atWar: true,
    });
  war();
  expect(() => takeStationJob(f.ctx, f.args())).toThrow(/at war/);
  f.db.factionStance.key.delete("p:me/f:federation");
  takeStationJob(f.ctx, f.args());
  f.flyAll();
  f.dock();
  war();
  expect(() => claimStationJob(f.ctx, f.args())).toThrow(/at war/);
  f.db.factionStance.key.delete("p:me/f:federation");
  claimStationJob(f.ctx, f.args());
  expect(money(f).credits).toBe(600n);
});
it("keeps to the limit: what does not fit is paid in credits", () => {
  const me = f.db.character.id.find("me");
  const grant = (delta: bigint) =>
    changeMoney(f.ctx, me, {
      currency: CHITS,
      delta,
      reason: "grant",
      operationId: "g",
    });
  grant(BigInt(CHIT_LIMIT));
  expect(() => grant(1n)).toThrow(/cannot hold/);
  expect(() => grant(-2_001n)).toThrow(/Not enough Chits/);
  takeStationJob(f.ctx, f.args());
  f.flyAll();
  f.dock();
  claimStationJob(f.ctx, f.args());
  expect(money(f)).toMatchObject({
    credits: 600n + 20n * 25n,
    balance: BigInt(CHIT_LIMIT),
    earned: BigInt(CHIT_LIMIT + 20),
  });
});
it("moves a point away from a rock in its way", () => {
  takeStationJob(f.ctx, f.args());
  const { x, y } = f.job();
  dropStationJob(f.ctx, { jobId: JOB.id });
  f.wait(JOB.waitMs);
  f.db.fieldAsteroid.insert({ id: "r", systemId: "sol", x, y, radius: 40 });
  takeStationJob(f.ctx, f.args());
  expect(Math.hypot(f.job().x - x, f.job().y - y)).toBeGreaterThanOrEqual(
    40 + JOB.patrol.rockClearM,
  );
});
it("shows the latest changes only, newest first, and nothing to others", () => {
  const me = f.db.character.id.find("me");
  for (let i = 1; i <= 12; i++) {
    f.wait(1000);
    changeMoney(f.ctx, me, {
      currency: "credits",
      delta: BigInt(i),
      reason: "grant",
      operationId: `g${i}`,
    });
  }
  expect(ownCurrencyChanges(f.ctx).map((c) => c.delta)).toEqual(
    [12, 11, 10, 9, 8, 7, 6, 5].map(BigInt),
  );
  expect(f.db.currencyChange.iter()).toHaveLength(12);
  const other = { ...f.ctx, sender: Identity.fromString("2".repeat(64)) };
  expect(ownCurrencyChanges(other)).toEqual([]);
  expect(ownCurrencies(other)).toEqual([]);
  expect(ownJobs(other)).toEqual([]);
});

function robbery(credits = 2000n) {
  const { db } = f;
  db.stationDelivery = table("id");
  db.stationDeliveryShip = table("id");
  db.stationEconomy = table("stationId");
  db.stationStockChange = table("id");
  db.stationEconomy.insert({
    stationId: "s1",
    purse: credits,
    purseMicros: MINUTE,
    movements: 0n,
  });
  const id = JSON.stringify(["s1", "supply"]);
  db.stationDelivery.insert({
    id,
    stationId: "s1",
    route: "supply",
    lastRaid: MINUTE,
    previousRaid: 0n,
    loaded: true,
    arrivesMicros: 11n * MINUTE,
    funded: false,
  });
  return {
    id,
    purse: () => db.stationEconomy.stationId.find("s1").purse,
    patrol: { ...f.args(), jobId: "patrol-orion-quartermaster-supply" },
    escort: { ...f.args(), jobId: "escort-orion-quartermaster-supply" },
  };
}

it("reserves one patrol from the waiting purse, pays once and never invents chits", () => {
  const { patrol, purse, escort } = robbery();
  takeStationJob(f.ctx, patrol);
  takeStationJob(f.ctx, patrol);
  expect(purse()).toBe(1400n);
  expect(f.job()).toMatchObject({
    reserved: 600n,
    reason: "Supply ship robbed in the last 72 h.",
  });
  f.flyAll();
  f.dock();
  const claim = { ...patrol, operationId: "claim" };
  claimStationJob(f.ctx, claim);
  claimStationJob(f.ctx, claim);
  expect(money(f).credits).toBe(600n);
  expect(ownCurrencies(f.ctx)).toHaveLength(0);
  expect(purse()).toBe(1400n);
  expect(() => takeStationJob(f.ctx, escort)).toThrow(/no longer/);
});

it("rejects unaffordable and expired offers and returns unused pay", () => {
  const { patrol, escort, purse } = robbery(600n);
  expect(() => takeStationJob(f.ctx, escort)).toThrow(/no longer/);
  takeStationJob(f.ctx, patrol);
  expect(purse()).toBe(0n);
  dropStationJob(f.ctx, patrol);
  expect(purse()).toBe(600n);
  expect(f.db.stationDelivery.iter()[0].funded).toBe(false);
  f.wait(72 * 3600000);
  expect(() =>
    takeStationJob(f.ctx, { ...patrol, operationId: "expired" }),
  ).toThrow(/no longer/);
});

it("requires the pilot at both ends of the same actual approach for an escort", () => {
  const { id, escort, purse } = robbery();
  takeStationJob(f.ctx, escort);
  expect(purse()).toBe(1100n);
  f.board();
  const meet = () => f.fly(f.job().x, f.job().y);
  meet();
  expect(f.job().pointsDone).toBe(0);
  f.wait(9 * 60000);
  f.db.stationDeliveryShip.insert({
    id,
    arrivesMicros: 11n * MINUTE,
    sentMicros: 10n * MINUTE,
  });
  meet();
  meet();
  expect(f.job().pointsDone).toBe(1);
  f.wait(20000);
  meet();
  expect(f.job().state).toBe("done");
});
