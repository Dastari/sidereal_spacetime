import { beforeEach, describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({ requireGame: () => {}, canReadGame: () => true }));
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { npcPlaces } from "@sidereal/sim/npc-places";
import { stationStructure } from "@sidereal/sim/station-structure";
import * as witness from "./station-witness";
import { seenAtLock, houseShot, houseStep, barred } from "./port-house";
import { leaveReactions } from "./rules/reactions";
import { KEYSTONE_PLAN, NELCYNDA_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { shopOffers, stationShop } from "@sidereal/content/station-shops";
import { stationSeatsInReach } from "@sidereal/sim/station-seats";
import { damageCharacter, stepDamage } from "./combat-damage";
import { ownContrabandOffers } from "./contraband";
import { buyContraband, sellContraband } from "./contraband-trade";
import {
  HIDDEN_CONTACTS,
  PATROL_SCAN_M,
  SCAN_FINDS,
  SCAN_LINES,
} from "./contraband-places";
import { useInventoryItem } from "./inventory-consumables";
import { dropItem } from "./inventory-operations";
import { ownLawCase, scan } from "./law";
import { answerLaw, leaveInterview } from "./law-answer";
import {
  itemDefinitionTestTables,
  lifecycleTestTables,
} from "./lifecycle-test-tables";
import { issuePersonalKit } from "./personal-kit";
import * as ways from "./station-ways";
import { beforeStationWalk, onStationLeave } from "./station-hooks";
import { stationSeatObject } from "./seat-reach";
import { buyShopItem } from "./station-shops";
import { stationPlaceOf } from "./station-visit";
import { figuresNow, ownSubstanceState, stepSubstances } from "./substances";

const BILGEFIRE = "contraband-bilgefire";
const STATION = "keystone-test";
const [SELLER, BUYER] = HIDDEN_CONTACTS.keystone!;
type At = [deck: number, x: number, y: number];
const deckOf = (room: string) =>
  KEYSTONE_PLAN.rooms.find((r) => r.id === room)!.deck;
const AT_SELLER: At = [deckOf(SELLER!.room), ...SELLER!.stand];
const AT_BUYER: At = [deckOf(BUYER!.room), ...BUYER!.stand];
/** Both sides of the arches, and a corner of the hall far from the patrol. */
const BEFORE: At = [2, 128.3, 105];
const BEHIND: At = [2, 128.3, 102];
const owner = Identity.fromString("1".repeat(64));

function table(primary: string, indexes: Record<string, string> = {}) {
  const rows = new Map<string, any>();
  const t: any = {
    rows,
    writes: 0,
    iter: () => [...rows.values()],
    count: () => BigInt(rows.size),
    insert: (r: any) => {
      if (rows.has(r[primary])) throw Error("duplicate " + r[primary]);
      t.writes++;
      rows.set(r[primary], { ...r });
      return r;
    },
    [primary]: {
      find: (id: any) => rows.get(id?.toHexString?.() ?? id) ?? null,
      update: (r: any) => {
        if (!rows.has(r[primary])) throw Error("missing " + r[primary]);
        t.writes++;
        rows.set(r[primary], { ...r });
        return r;
      },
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
function fixture() {
  const mine = { by_character: "characterId" };
  const db: any = {
    ...lifecycleTestTables(),
    ...itemDefinitionTestTables(),
    character: table("id", { by_ship: "shipId", by_owner: "owner" }),
    characterVitals: table("characterId"),
    characterProgress: table("characterId"),
    stationPlanHost: table("stationId"),
    stationVisit: table("characterId", { by_station: "stationId" }),
    stationTester: table("owner"),
    stationSectionPower: table("id", { by_station: "stationId" }),
    stationShopStock: table("id", { by_shop: "shopKey" }),
    stationShopState: table("shopKey"),
    stationEconomy: table("stationId"),
    stationStockChange: table("id"),
    droneArena: table("arenaId"),
    droneGroup: table("id", { by_arena: "arenaId" }),
    stationDrone: table("id", { by_arena: "arenaId", by_group: "groupId" }),
    droneScore: table("id", { by_arena: "arenaId" }),
    droneBoard: table("arenaId"),
    arenaFighter: table("characterId", { by_owner: "owner" }),
    witnessReport: table("id", {
      by_station: "stationId",
      by_character: "characterId",
    }),
    stationNotice: table("id", { by_group: "groupId", by_owner: "owner" }),
    stationCameraFault: table("id", { by_station: "stationId" }),
    stationCameraWatch: table("id", { by_station: "stationId" }),
    watchPerson: table("characterId", {
      by_owner: "owner",
      by_station: "stationId",
    }),
    evaBody: table("characterId"),
    evaAirlockCycle: table("characterId"),
    input: table("characterId"),
    combatAim: table("characterId"),
    combatAction: table("characterId"),
    couchSeat: table("characterId"),
    station: table("shipId"),
    constructionPilotSeat: table("characterId"),
    constructionFlightReview: table("characterId"),
    constructionInstance: table("id"),
    constructionLocation: table("characterId"),
    constructionFlightBinding: table("shipId"),
    tractorBeam: table("characterId"),
    medkitUse: table("characterId"),
    characterCurrency: table("id", mine),
    currencyChange: table("id", mine),
    inventoryItem: table("id", mine),
    inventoryContainer: table("id", {
      ...mine,
      by_ship: "shipId",
      by_parent_item: "parentItemId",
    }),
    inventoryItemMembership: table("itemId"),
    inventoryContainerScope: table("containerId"),
    inventoryContainerSlotPolicy: table("containerId"),
    inventoryState: table("characterId"),
    inventoryReceipt: table("id", mine),
    inventoryHotbar: table("id", mine),
    storageBinding: table("id", mine),
    weaponEnergy: table("itemId"),
    characterWallet: table("characterId"),
    stationCommerceReceipt: table("id", { by_actor: "actorId" }),
    armouryCopy: table("itemId", mine),
    itemRoll: table("itemId"),
    itemOrigin: table("eventKey"),
    itemRollChain: table("id"),
    shipComponentDamage: table("id", { by_ship: "shipId" }),
    itemBinding: table("itemId", mine),
    ship: table("id"),
    shipCargoContainer: table("id", { by_ship: "shipId" }),
    substanceState: table("characterId"),
    scanPass: table("id"),
    lawRecord: table("id"),
    lawCase: table("characterId", {
      by_owner: "owner",
      by_station: "stationId",
    }),
    contrabandDemand: table("id"),
    contrabandReach: table("characterId", { by_owner: "owner" }),
  };
  db.stationPlanHost.insert({
    stationId: STATION,
    planId: "keystone",
    planRevision: 3,
    stage: "testers",
  });
  let uuid = 0,
    op = 0;
  const ctx: any = {
    db,
    sender: owner,
    env: {},
    timestamp: { microsSinceUnixEpoch: 1_766_000_000_000_000n },
    newUuidV4: () => ({
      toString: () =>
        (Math.imul(++uuid, 0x9e3779b1) >>> 0).toString(16).padStart(8, "0") +
        "-0000-4000-8000-000000000000",
    }),
  };
  db.character.insert({
    id: "me",
    name: "Tester",
    owner,
    connected: true,
    shipId: STATION,
    localX: 0,
    localY: 0,
    sprinting: false,
  });
  db.stationVisit.insert({
    characterId: "me",
    owner,
    stationId: STATION,
    visitId: "v",
    deck: 2,
    z: 0,
    linkId: "",
    revision: 1n,
  });
  issuePersonalKit(ctx, "me");
  const f = {
    db,
    ctx,
    me: () => db.character.id.find("me"),
    stand([deck, x, y]: At) {
      db.character.id.update({ ...f.me(), localX: x, localY: y });
      db.stationVisit.characterId.update({
        ...db.stationVisit.characterId.find("me"),
        deck,
      });
    },
    /** World steps of 50 ms. */
    run(ms: number) {
      for (let t = 0; t < ms; t += 50) {
        f.skip(50);
        stepSubstances(ctx);
        beforeStationWalk(ctx, STATION);
      }
    },
    /** Time with no steps in it, as when the world sleeps. */
    skip(ms: number) {
      ctx.timestamp = {
        microsSinceUnixEpoch:
          ctx.timestamp.microsSinceUnixEpoch + BigInt(ms) * 1000n,
      };
    },
    args: () => ({
      expectedRevision: db.inventoryState.characterId.find("me").revision,
      operationId: `op-${++op}`,
    }),
    credits: () => Number(db.characterWallet.characterId.find("me")?.credits),
    pay(credits: number) {
      const old = db.characterWallet.characterId.find("me");
      const row = {
        characterId: "me",
        owner,
        credits: BigInt(credits),
        revision: (old?.revision ?? 0n) + 1n,
        updatedMicros: 0n,
      };
      if (old) db.characterWallet.characterId.update(row);
      else db.characterWallet.insert(row);
    },
    goods: () =>
      db.inventoryItem.iter().filter((i: any) => i.definitionId === BILGEFIRE),
    gear: () =>
      db.inventoryItem.iter().filter((i: any) => i.definitionId !== BILGEFIRE)
        .length,
    buy: (price = 20) =>
      buyContraband(ctx, {
        definitionId: BILGEFIRE,
        expectedPrice: BigInt(price),
        ...f.args(),
      }),
    sell: (price = 48) =>
      sellContraband(ctx, {
        itemId: f.goods()[0].id,
        expectedPrice: BigInt(price),
        ...f.args(),
      }),
    drink: () =>
      useInventoryItem(ctx, {
        itemId: f.goods()[0].id,
        targetItemId: "",
        ...f.args(),
      }),
    answer: (choice: string) => answerLaw(ctx, { choice, ...f.args() }),
    room: () => stationPlaceOf(ctx, "me")?.room,
    case: () => ownLawCase(ctx)[0] as any,
    /** Buy some and stand before the arches. */
    carry(n: number) {
      f.stand(AT_SELLER);
      for (let i = 0; i < n; i++) f.buy();
      f.stand(BEFORE);
      f.run(400);
    },
  };
  f.pay(1_000);
  return f;
}
let f: ReturnType<typeof fixture>;
/** Force a decision without changing the private authored defaults. */
function finds(arch: number, patrol: number) {
  vi.spyOn(SCAN_FINDS, "arch", "get").mockReturnValue(arch);
  vi.spyOn(SCAN_FINDS, "patrol", "get").mockReturnValue(patrol);
}
beforeEach(() => {
  vi.restoreAllMocks();
  // The station hooks can load before a partial module mock through factory lines.
  // Skip door and lift simulation during the long arrest timers.
  vi.spyOn(ways, "stepStationWaysFor").mockImplementation(() => {});
  f = fixture();
});

describe("the open port", () => {
  /** A shot of "me" that ends at this place. */
  const shotAt = ({ x, y }: { x: number; y: number }, targetId = "") => {
    const { localX, localY } = f.db.character.id.find("me");
    return [
      {
        ...{ targetId, point: [x, y] as [number, number] },
        distanceM: Math.hypot(x - localX, y - localY),
      },
    ];
  };
  const port = stationStructure(NELCYNDA_PLAN.id, NELCYNDA_PLAN.revision)!;
  const trader = npcPlaces(port).get("nelcynda.outpost-trader")!,
    workshop = npcPlaces(port).get("nelcynda.freight")!;
  beforeEach(() => {
    Object.assign(f.db, {
      ruleState: table("id", {
        by_station: "stationId",
        by_character: "characterId",
        by_owner: "owner",
      }),
    });
    Object.assign(f.db.stationPlanHost.stationId.find(STATION), {
      planId: port.plan.id,
      planRevision: port.plan.revision,
      stage: "public",
    });
    f.stand([trader.deck, ...trader.desks[0]!]);
  });
  it("trades at real desks with no arrest and no profit for walking to the next one", () => {
    const before = f.credits();
    f.run(400);
    expect(ownContrabandOffers(f.ctx)).toMatchObject([
      { sells: true, price: 48 },
    ]);
    f.buy(48);
    expect(() => f.sell(20)).toThrow("There is nothing here");
    f.stand([workshop.deck, ...workshop.desks[0]!]);
    f.run(400);
    expect(ownContrabandOffers(f.ctx)).toMatchObject([
      { sells: false, price: 20 },
    ]);
    f.sell(20);
    expect(f.goods()).toHaveLength(0);
    expect(f.credits()).toBe(before - 28);
    expect(f.case()).toBeUndefined();
  });
  it("needs an eyewitness to identify a shooter and a heavy in sight to stun them", () => {
    const eyes = vi.spyOn(witness, "witnesses").mockReturnValue([]),
      hit = shotAt(trader, "shop:" + trader.pieceId),
      stun = vi.fn(),
      step = () => {
        f.skip(500);
        houseStep(f.ctx, STATION, stun);
      };
    houseShot(f.ctx, "me", hit);
    expect(barred(f.ctx.db, "me", STATION)).toBe(false);
    eyes.mockReturnValueOnce([
      { id: trader.pieceId, kind: "keeper", x: trader.x, y: trader.y, yaw: 0 },
    ]);
    houseShot(f.ctx, "me", hit);
    step();
    expect(stun).not.toHaveBeenCalled();
    eyes.mockRestore();
    const guards = witness
      .eyesOn(f.ctx, STATION, port, trader.deck, [], witness.nowMs(f.ctx))
      .filter(({ kind }) => kind === "guard");
    expect(guards).toHaveLength(2);
    // Step into each posted guard's view. The second guard can see us too,
    // but a single witnessed shot only triggers one stun.
    for (const guard of guards) {
      f.stand([
        trader.deck,
        guard.x + Math.sin(guard.yaw),
        guard.y + Math.cos(guard.yaw),
      ]);
      expect(witness.witnesses(f.ctx, "me", false)).toContainEqual(guard);
      step();
      expect(stun).toHaveBeenCalledTimes(1);
    }
    expect(barred(f.ctx.db, "me", STATION)).toBe(true);
  });
  it("lets a heavy who is hit look round, blame only whom they see, and else ask who fired", () => {
    const heavy = witness
      .crewOn(port, trader.deck, 0)
      .find((w) => w.id === "post:heavy-1")!;
    const row = () => f.ctx.db.ruleState.iter()[0];
    // Too far away to be seen, and not where the loader or the fuel hand look.
    f.stand([trader.deck, 21, 24.4]);
    houseShot(f.ctx, "me", shotAt(heavy));
    expect(row()).toMatchObject({ state: "shout", speakerId: heavy.id });
    expect(barred(f.ctx.db, "me", STATION)).toBe(false);
    // Behind the back of both, five metres away.
    f.stand([trader.deck, 16.5, 8.6]);
    expect(witness.witnesses(f.ctx, "me", false)).toEqual([]);
    f.skip(500);
    houseShot(f.ctx, "me", shotAt({ x: heavy.x, y: heavy.y + 6 }));
    expect(barred(f.ctx.db, "me", STATION)).toBe(false);
    houseShot(f.ctx, "me", shotAt(heavy));
    expect(row()).toMatchObject({ state: "barred", speakerId: heavy.id });
  });
  it("keeps a witnessed lock dispute personal and bars only a witnessed shooter until departure", () => {
    const mine = trader.desks[0]!;
    seenAtLock(f.ctx, "me");
    expect(f.ctx.db.ruleState.iter()).toMatchObject([{ state: "shout" }]);
    houseShot(
      f.ctx,
      "me",
      shotAt({ x: 2 * mine[0] - trader.x, y: 2 * mine[1] - trader.y }, "wall"),
    );
    expect(barred(f.ctx.db, "me", STATION)).toBe(false);
    const targetId = "shop:" + trader.pieceId;
    expect(
      port.decks.get(trader.deck)!.blockers.some((b) => b.id === targetId),
    ).toBe(true);
    houseShot(f.ctx, "me", shotAt(trader, targetId));
    expect(barred(f.ctx.db, "me", STATION)).toBe(true);
    expect(() => f.buy(48)).toThrow("There is nothing here");
    f.run(400);
    expect(f.db.watchPerson.iter()).toHaveLength(0);
    expect(f.db.witnessReport.iter()).toHaveLength(0);
    leaveReactions(f.ctx, "me");
    expect(barred(f.ctx.db, "me", STATION)).toBe(true);
    leaveReactions(f.ctx, "me", true);
    expect(barred(f.ctx.db, "me", STATION)).toBe(false);
  });
});

describe("hidden places", () => {
  it("are where their furniture stands, with room to stand before them", () => {
    for (const c of HIDDEN_CONTACTS.keystone!) {
      const piece = KEYSTONE_FURNISH.rooms[c.room]!.find(
        ([kind, x, y]) =>
          kind === c.piece.kind && x === c.piece.at[0] && y === c.piece.at[1],
      );
      expect(piece, c.id).toBeTruthy();
      f.stand([deckOf(c.room), ...c.stand]);
      f.run(400);
      expect(ownContrabandOffers(f.ctx)).toEqual([
        expect.objectContaining({ place: c.place, sells: c.sells }),
      ]);
    }
  });
  it("are unknown to who is not right beside them", () => {
    const [deck, x, y] = AT_SELLER;
    for (const at of [[deck, x - 2, y], [deck, x, y + 6], BEFORE] as At[]) {
      f.stand(at);
      f.run(400);
      expect(ownContrabandOffers(f.ctx)).toEqual([]);
      expect(f.db.contrabandReach.rows.size).toBe(0);
      expect(() => f.buy()).toThrow("There is nothing here");
    }
  });
  it("sell and buy in one transaction each, six a day", () => {
    f.stand(AT_SELLER);
    for (let i = 0; i < 6; i++) f.buy();
    expect(f.goods()).toHaveLength(6);
    expect(f.credits()).toBe(880);
    expect(ownContrabandOffers(f.ctx)[0]).toMatchObject({ left: 0 });
    expect(() => f.buy()).toThrow("No more today");
    expect(() => f.sell()).toThrow("There is nothing here");
    f.stand(AT_BUYER);
    expect(() => f.sell(49)).toThrow("The price has changed");
    for (let i = 0; i < 6; i++) f.sell();
    expect(f.goods()).toHaveLength(0);
    expect(f.credits()).toBe(880 + 288);
    const kinds = f.db.stationCommerceReceipt
      .iter()
      .map((r: any) => [r.kind, Number(r.creditsDelta)]);
    expect(kinds).toHaveLength(12);
    expect(kinds).toContainEqual(["contraband-buy", -20]);
    expect(kinds).toContainEqual(["contraband-sell", 48]);
    f.skip(86_400_000);
    f.stand(AT_SELLER);
    f.buy();
  });
  it("do a repeated request once, and never sell on credit", () => {
    f.stand(AT_SELLER);
    const args = {
      definitionId: BILGEFIRE,
      expectedPrice: 20n,
      ...f.args(),
    };
    buyContraband(f.ctx, args);
    buyContraband(f.ctx, args);
    expect(f.goods()).toHaveLength(1);
    f.pay(19);
    expect(() => f.buy()).toThrow("Not enough credits");
    expect(f.credits()).toBe(19);
  });
});

describe("Bilgefire", () => {
  beforeEach(() => f.carry(4));
  const stun = () => figuresNow(f.ctx, "me").stun;
  it("boosts, then takes more than it gave, then is gone", () => {
    f.drink();
    expect(f.goods()).toHaveLength(3);
    // World steps around each change; the time between them passes at once.
    f.run(1_000);
    f.skip(88_000);
    f.run(900);
    expect(stun()).toBe(50);
    f.run(200);
    expect(stun()).toBe(-50);
    f.skip(238_000);
    f.run(1_800);
    expect(stun()).toBe(-50);
    f.run(200);
    expect(stun()).toBe(0);
    expect(f.db.substanceState.rows.size).toBe(0);
  });
  it("cannot be taken twice at once, and a second never ends a comedown", () => {
    f.drink();
    expect(() => f.drink()).toThrow("still works");
    f.skip(100_000);
    const before = f.db.substanceState.characterId.find("me");
    f.drink();
    const after = f.db.substanceState.characterId.find("me");
    expect(after.comedownUntilMicros - before.comedownUntilMicros).toBe(
      240_000_000n,
    );
    expect(stun()).toBe(-25);
    expect(f.goods()).toHaveLength(2);
  });
  it("goes on while the player is logged out", () => {
    f.drink();
    f.db.character.id.update({ ...f.me(), connected: false });
    f.skip(100_000);
    f.db.character.id.update({ ...f.me(), connected: true });
    expect(stun()).toBe(-50);
    const [row] = ownSubstanceState(f.ctx) as any[];
    // Moments of the server's clock, so the time away counts and no more.
    expect(row.comedownUntilMicros - row.startedMicros).toBe(330_000_000n);
  });
  it("brings no health back in the comedown, with one write for all of it", () => {
    f.drink();
    f.skip(91_000);
    damageCharacter(f.ctx, "me", 40);
    const health = () => f.db.characterVitals.characterId.find("me").health;
    const low = health();
    f.skip(6_000);
    stepDamage(f.ctx);
    const writes = f.db.characterVitals.writes;
    for (let i = 0; i < 40; i++) {
      f.skip(5_000);
      stepDamage(f.ctx);
    }
    expect(health()).toBe(low);
    expect(f.db.characterVitals.writes).toBe(writes);
    f.skip(60_000);
    stepSubstances(f.ctx);
    stepDamage(f.ctx);
    expect(health()).toBeGreaterThan(low);
  });
  it("ends with the death of who took it", () => {
    f.drink();
    damageCharacter(f.ctx, "me", 9_999);
    expect(f.db.substanceState.rows.size).toBe(0);
    expect(stun()).toBe(0);
  });
  it("cannot be taken in the arena, whose door ends a boost", () => {
    f.drink();
    const pit = KEYSTONE_PLAN.rooms.find(
      (r) =>
        r.id ===
        KEYSTONE_PLAN.fixtures.find((x) => x.kind === "drone-pad")!.room,
    )!;
    const [x0, y0, x1, y1] = pit.rect;
    f.stand([pit.deck, (x0 + x1) / 2, (y0 + y1) / 2]);
    f.run(400);
    expect(stun()).toBe(-50);
    f.skip(300_000);
    expect(() => f.drink()).toThrow("Not in the arena");
  });
});

describe("scans", () => {
  const cross = () => {
    f.stand(BEHIND);
    f.run(100);
    f.stand(BEFORE);
    f.run(100);
  };
  it("roll once for each passage, and not again for the same goods", () => {
    finds(0, 0);
    f.carry(3);
    cross();
    const pass = () => f.db.scanPass.id.find("me|arch");
    const first = pass();
    expect(first).toMatchObject({ load: 3 });
    f.run(3_000);
    for (let i = 0; i < 20; i++) cross();
    expect(pass()).toEqual(first);
    // More goods are another matter, and so is half an hour later.
    f.stand(AT_SELLER);
    f.run(100);
    f.buy();
    f.stand(BEFORE);
    f.run(100);
    f.stand(BEHIND);
    f.run(100);
    const next = pass();
    expect(next).toMatchObject({ load: 4 });
    // Fewer are not: selling one by one asks for no new roll.
    f.db.inventoryItem.id.delete(f.goods()[0].id);
    cross();
    expect(pass()).toEqual(next);
    f.skip(31 * 60_000);
    cross();
    expect(pass().load).toBe(3);
  });
  it("tell the player nothing when they find nothing", () => {
    finds(0, 0);
    f.carry(3);
    const before = JSON.stringify([
      ownLawCase(f.ctx),
      ownContrabandOffers(f.ctx),
    ]);
    cross();
    expect(f.db.scanPass.rows.size).toBe(1);
    expect(
      JSON.stringify([ownLawCase(f.ctx), ownContrabandOffers(f.ctx)]),
    ).toBe(before);
    expect(before).toBe("[[],[]]");
  });
  it("write nothing about a person with nothing to hide", () => {
    finds(1, 1);
    f.stand(BEFORE);
    f.run(200);
    cross();
    expect(f.db.scanPass.rows.size).toBe(0);
    expect(f.db.lawCase.rows.size).toBe(0);
    expect(f.db.itemRollChain.id.find(1)).toBeNull();
  });
  it("find about as often as they should", () => {
    f.stand(BEFORE);
    f.carry(1);
    let found = 0;
    for (let i = 0; i < 400; i++) {
      f.db.scanPass.rows.clear();
      f.db.lawCase.rows.clear();
      scan(f.ctx, f.me(), STATION, "arch");
      found += f.db.witnessReport.rows.size;
      f.db.witnessReport.rows.clear();
    }
    expect(found / 400).toBeGreaterThan(0.84);
    expect(found / 400).toBeLessThan(0.96);
  });
  it("by the patrol, roll once however long somebody stands beside a drone", () => {
    finds(0, 0);
    f.carry(2);
    f.stand([2, 134, 114]);
    f.run(2_000);
    const drone = f.db.stationDrone.iter()[0];
    expect(drone).toBeTruthy();
    f.stand([2, drone.x + 1.5, drone.y]);
    f.run(400);
    expect([...f.db.scanPass.rows.keys()]).toEqual(["me|patrol"]);
    const { link } = f.db.itemRollChain.id.find(1);
    f.run(20_000);
    expect(f.db.itemRollChain.id.find(1).link).toBe(link);
  });
  it("by the patrol, only of somebody a drone sees within its reach", () => {
    finds(0, 0);
    f.carry(2);
    f.stand([2, 134, 114]);
    f.run(100);
    const [one, ...others] = f.db.stationDrone.iter();
    for (const { id } of others) f.db.stationDrone.id.delete(id);
    /** Is somebody scanned who stands this far east of a drone that looks so? */
    const scanned = (metres: number, yaw: number) => {
      f.db.scanPass.rows.clear();
      for (let i = 0; i < 8; i++) {
        f.db.stationDrone.id.update({
          ...one,
          x: 134 - metres,
          y: 114,
          yaw,
          intent: "calm",
        });
        f.run(50);
      }
      return f.db.scanPass.rows.has("me|patrol");
    };
    const east = Math.PI / 2;
    expect(scanned(5, east)).toBe(true);
    expect(scanned(5, -east)).toBe(false);
    // Right beside it, it notices them all the same.
    expect(scanned(1.5, -east)).toBe(true);
    // It sees farther than it scans.
    expect(scanned(PATROL_SCAN_M + 1, east)).toBe(false);
  });
  it("cover the whole room, so that nobody walks round the arches", () => {
    const [line] = SCAN_LINES.keystone!;
    finds(1, 0);
    f.carry(1);
    f.stand([2, 145, line!.y + 1]);
    f.run(100);
    expect(f.case()).toBeUndefined();
    f.stand([2, 145, line!.y - 1]);
    f.run(100);
    expect(f.case()).toBeUndefined();
    f.run(3200);
    expect(f.case()).toMatchObject({ stage: "open", value: 40 });
  });
});

describe("arrest", () => {
  function caught(n = 1, goods = 2) {
    finds(1, 0);
    if (n > 1)
      f.db.lawRecord.insert({
        id: "security|me",
        characterId: "me",
        factionId: "security",
        finds: n - 1,
        lastFindMicros: f.ctx.timestamp.microsSinceUnixEpoch,
      });
    f.carry(goods);
    f.stand(BEFORE);
    scan(f.ctx, f.me(), STATION, "arch");
    f.skip(3000);
    f.run(250);
  }
  it("takes only the goods the first time, and warns", () => {
    const gear = f.gear();
    caught();
    expect(f.case()).toMatchObject({ finds: 1, fine: 0, waitMs: 0 });
    expect(() => f.answer("pay")).toThrow("does not offer");
    f.answer("hand-over");
    expect(f.goods()).toHaveLength(0);
    expect(f.gear()).toBe(gear);
    expect(f.case()).toBeUndefined();
    expect(f.credits()).toBe(960);
  });
  it("leaves goods acquired after the scan alone", () => {
    caught();
    const extra = { ...f.goods()[0], id: "unscanned-item" };
    f.db.inventoryItem.insert(extra);
    f.answer("hand-over");
    expect(f.goods()).toEqual([extra]);
  });
  it("fines a share the second time, once, with a receipt", () => {
    caught(2, 3);
    expect(f.case()).toMatchObject({ finds: 2, fine: 30, waitMs: 120_000 });
    expect(() => f.answer("hand-over")).toThrow("does not offer");
    const args = { choice: "pay", ...f.args() };
    answerLaw(f.ctx, args);
    answerLaw(f.ctx, args);
    expect(f.credits()).toBe(1_000 - 60 - 30);
    expect(
      f.db.stationCommerceReceipt
        .iter()
        .filter((r: any) => r.kind === "law-fine"),
    ).toEqual([expect.objectContaining({ creditsDelta: -30n })]);
    // The wallet says what each change was for.
    expect(
      f.db.currencyChange.iter().map((r: any) => [r.reason, r.delta]),
    ).toEqual([...Array(3).fill(["contraband-buy", -20n]), ["law-fine", -30n]]);
  });
  it("keeps the goods in the bag until the answer: not dropped, drunk or put away", () => {
    caught();
    // A real reducer rolls back whole when it throws; each try has its own world here.
    expect(() => f.drink()).toThrow("Answer the Common Watch first");
    f = fixture();
    caught();
    expect(() =>
      dropItem(f.ctx, { itemId: f.goods()[0].id, ...f.args() }),
    ).toThrow("Answer the Common Watch first");
    // Everything else in the bag is free to move.
    f = fixture();
    caught();
    const other = f.db.inventoryItem
      .iter()
      .find((i: any) => i.definitionId !== BILGEFIRE && !i.equipmentSlot);
    dropItem(f.ctx, { itemId: other.id, ...f.args() });
    // A station that is gone holds nobody to a case.
    f = fixture();
    caught();
    f.db.stationPlanHost.stationId.delete(STATION);
    expect(() => f.drink()).not.toThrow();
  });
  it("never takes a wallet below zero: who cannot pay may wait", () => {
    caught(3);
    f.pay(39);
    expect(() => f.answer("pay")).toThrow("wait instead");
    expect(f.credits()).toBe(39);
    expect(f.goods()).toHaveLength(2);
    f.answer("wait");
    expect(f.credits()).toBe(39);
    expect(f.goods()).toHaveLength(0);
    expect(f.room()).toBe("interview");
  });
  it("settles the case without moving the player when the wait ends", () => {
    const gear = f.gear();
    caught(2);
    f.answer("wait");
    f.run(60_000);
    expect(f.case()).toMatchObject({ stage: "waiting" });
    expect(f.case().waitLeftMs).toBeGreaterThan(58_000);
    expect(f.case().waitLeftMs).toBeLessThan(62_000);
    f.run(63_000);
    expect(f.case()).toBeUndefined();
    expect(f.room()).toBe("interview");
    expect(f.gear()).toBe(gear);
  });
  it("only gets someone up when they ask to leave", () => {
    const sit = () => {
      const room = stationPlaceOf(f.ctx, "me")!,
        steps = [-2, -1, 0, 1, 2],
        seat = steps
          .flatMap((dx) => steps.map((dy) => [dx, dy] as const))
          .flatMap(([dx, dy]) =>
            stationSeatsInReach(room.station, {
              deck: room.deck,
              x: room.x + dx,
              y: room.y + dy,
            }),
          )
          .find((at) => at.room === "interview")!;
      f.db.couchSeat.insert({
        characterId: "me",
        objectId: stationSeatObject(STATION, seat.id),
      });
    };
    caught(2);
    f.answer("wait");
    sit();
    leaveInterview(f.ctx);
    expect(f.db.couchSeat.count()).toBe(0n);
    expect(f.room()).toBe("security");
    f.answer("wait");
    sit();
    f.run(125_000);
    expect(f.case()).toBeUndefined();
    expect(f.db.couchSeat.count()).toBe(1n);
    expect(f.room()).toBe("interview");
  });
  it("counts no time logged out or while the server is down", () => {
    caught(2);
    f.answer("wait");
    f.run(10_000);
    const left = f.case().waitLeftMs;
    f.db.character.id.update({ ...f.me(), connected: false });
    f.run(30_000);
    f.skip(3_600_000);
    expect(f.case().waitLeftMs).toBe(left);
    f.db.character.id.update({ ...f.me(), connected: true });
    f.run(1_000);
    expect(f.case().waitLeftMs).toBeGreaterThan(left - 3_000);
    // And then it goes on to its end: nobody is stuck.
    f.run(left + 2_000);
    expect(f.room()).toBe("interview");
    expect(f.case()).toBeUndefined();
  });
  it("can be broken off, keeps the case, and takes up where it stopped", () => {
    caught(2);
    f.answer("wait");
    f.run(60_000);
    leaveInterview(f.ctx);
    expect(f.room()).toBe("security");
    expect(f.case()).toMatchObject({ stage: "open", fine: 20 });
    expect(f.case().waitLeftMs).toBeLessThan(62_000);
    f.answer("pay");
    expect(f.case()).toBeUndefined();
  });
  it("opens the case again for who dies or leaves the station", () => {
    caught(2);
    f.answer("wait");
    f.stand([2, 94, 52]);
    f.run(400);
    expect(f.case()).toMatchObject({ stage: "open" });
    f.stand(BEFORE);
    f.answer("wait");
    onStationLeave(f.ctx, "me", STATION);
    expect(f.case()).toMatchObject({ stage: "open" });
  });
  it("leaves visitors and staff free to walk out of the room", () => {
    f.stand([2, 119, 103]);
    f.run(400);
    expect(f.room()).toBe("interview");
    f.db.stationTester.rows.set(owner.toHexString(), { owner });
    f.stand([2, 119, 103]);
    f.run(400);
    expect(f.room()).toBe("interview");
  });
  it("shuts the hidden places to who walks away", () => {
    caught();
    f.stand(AT_SELLER);
    f.run(400);
    expect(ownContrabandOffers(f.ctx)).toEqual([]);
    expect(() => f.buy()).toThrow("Answer the Common Watch first");
    expect(() => f.answer("hand-over")).toThrow("Go to Security or Arrivals");
    f.stand(BEFORE);
    f.answer("hand-over");
    f.stand(AT_SELLER);
    f.buy();
  });
  it("never warns the drones of the Watch: goods are no attack", () => {
    caught(3);
    f.run(3_000);
    expect(f.db.watchPerson.characterId.find("me")?.stage ?? "").toBe("");
  });
});
it("closes the shops to who has not answered yet", () => {
  // The station is open to testers only, and shops serve who may know it.
  f.db.stationTester.rows.set(owner.toHexString(), { owner });
  finds(1, 0);
  f.carry(1);
  const shop = stationShop("weapons")!,
    layout = shopLayout(
      { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
      shop,
    )!,
    offer = shopOffers(shop).find((o) => o.definitionId === "power-cell")!,
    buy = () =>
      buyShopItem(f.ctx, {
        shopId: shop.id,
        definitionId: offer.definitionId,
        quality: offer.quality,
        quantity: 1,
        expectedUnitPrice: BigInt(offer.price),
        ...f.args(),
      });
  f.stand([layout.deck, ...layout.desks[0]!.at]);
  buy();
  f.stand(BEFORE);
  scan(f.ctx, f.me(), STATION, "arch");
  f.skip(3000);
  f.run(250);
  f.stand([layout.deck, ...layout.desks[0]!.at]);
  expect(buy).toThrow("Answer the Common Watch first");
});
