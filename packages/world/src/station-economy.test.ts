import { routeDanger } from "@sidereal/sim/route-danger";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import { ACUBENS } from "@sidereal/content/star-systems";
import { captured, stockAt, cargoValue } from "./pirate-loot";
import { withEconomyFactors } from "@sidereal/content/economy-factors";
import { stationShop, shopOffers } from "@sidereal/content/station-shops";
import {
  DEPOT_IDS,
  DEPOT_PLAN,
  PUMP_ID,
} from "@sidereal/content/service-depots";
import { SHIP_FUEL_A_VISIT, SHIP_FUEL_ID } from "@sidereal/content/ship-fuel";
import { planShelves, tradedShelves } from "@sidereal/sim/station-economy";
import {
  callDelivery,
  moveStock,
  setUpShelves,
  shopPurse,
  stepStationEconomy,
} from "./station-economy";

const MINUTE = 60_000_000n,
  DAY = 24n * 60n * MINUTE;
function table(primary: string) {
  const rows = new Map<string, any>();
  return {
    iter: () => [...rows.values()],
    insert: (r: any) => {
      if (rows.has(r[primary])) throw Error("duplicate " + r[primary]);
      rows.set(r[primary], r);
    },
    [primary]: {
      find: (id: string) => rows.get(id) ?? null,
      update: (r: any) => rows.set(r[primary], r),
      delete: (id: string) => rows.delete(id),
    },
  } as any;
}
let ctx: any, now: bigint;
beforeEach(() => {
  now = 500n * DAY + 5n * MINUTE;
  ctx = {
    db: {
      stationPlanHost: table("stationId"),
      stationShopStock: table("id"),
      stationEconomy: table("stationId"),
      stationDelivery: table("id"),
      supplyStock: table("id"),
      stationTradeNews: table("stationId"),
      stationStockChange: table("id"),
    },
    get timestamp() {
      return { microsSinceUnixEpoch: now };
    },
  };
  ctx.db.stationPlanHost.insert({ stationId: "s1", planId: "keystone" });
});
const step = (by = MINUTE) => {
  const before = now;
  now += by;
  stepStationEconomy(ctx, before);
};
const idOf = (shopId: string, definitionId: string, quality = "common") =>
  JSON.stringify(["s1", shopId, definitionId, quality]);
const recordsOf = (stationId: string) =>
  ctx.db.stationStockChange
    .iter()
    .filter((r: any) => r.stationId === stationId);
const records = () => recordsOf("s1");
const kinds = () => records().map((r: any) => r.kind);
const rifle = () => {
  const shop = stationShop("weapons")!;
  const offer = shopOffers(shop).find((o) => o.definitionId === "rifle")!;
  return { shop, offer, ware: offer };
};
const supplyOnItsWay = () =>
  ctx.db.stationDelivery.id.find(JSON.stringify(["s1", "supply"]))?.loaded;
const left = (id: string) => ctx.db.stationShopStock.id.find(id)?.quantity;

describe("shop economy on the server", () => {
  it("turns only captured shop cargo into reserve ships without raising the active limit", () => {
    const base = {
      id: "gregale",
      on: true,
      ships: 1,
      stock: 2,
      stockMicros: now,
      restMicros: 0n,
      loot: 0,
      gearMisses: 0,
    };
    const first = captured(base, now, 2900);
    expect(first).toMatchObject({ stock: 2, loot: 2900 });
    const second = captured(first, now, 100);
    expect(stockAt(second, now + DAY)).toMatchObject({ stock: 3 });
    expect(captured(second, now + DAY, 50000)).toMatchObject({
      ships: 1,
      stock: 4,
    });
    expect(
      cargoValue(DEPOT_PLAN, [["freight", "sealed-order", "common", 1]]),
    ).toBe(0);
  });
  it("settles an unseen depot visit once and protects the next nine loads and any flown visit", () => {
    const db = ctx.db,
      id = JSON.stringify([ACUBENS.depot.id, "supply"]);
    db.pirateBase = table("id");
    db.pirateBase.insert({
      id: "gregale",
      on: true,
      ships: 1,
      stock: 2,
      stockMicros: now,
      restMicros: 0n,
      loot: 0,
    });
    const writes = vi.spyOn(db.pirateBase.id, "update");
    db.lastingSecretRow = table("id");
    db.lastingSecretRow.insert({ id: 0, value: "ac".repeat(32) });
    step();
    const delivery = () => db.stationDelivery.id.find(id);
    const trips = () =>
      recordsOf(ACUBENS.depot.id).filter(
        (r: any) => r.kind === "freighter-lost",
      );
    for (let i = 0; i < 9; i++) step(DAY / 4n);
    expect(trips()).toHaveLength(0);
    expect(writes).not.toHaveBeenCalled();
    // Repeat until the fixed seed's first successful draw.
    for (let i = 0; i < 120 && !trips().length; i++) step(DAY / 4n);
    expect(trips()).toHaveLength(1);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(delivery()).toMatchObject({ safeTrips: 0, robbedLast: true });
    const lost = delivery();
    expect(lost.arrivesMicros - now).toBeGreaterThan(DAY / 4n);
    expect(routeDanger(lost, now)).toBe("Dangerous");
    expect(routeDanger(lost, now + DAY)).toBe("Watched");
    expect(routeDanger(lost, now + 3n * DAY)).toBe("Quiet");
    withEconomyFactors({ "setting:route-safety:enabled": { price: 0 } }, () =>
      expect(routeDanger(lost, now)).toBe("Quiet"),
    );
    expect(db.pirateBase.id.find("gregale").stock).toBeGreaterThan(2);
    for (let i = 0; i < 9; i++) step(DAY / 4n);
    for (let i = 0; i < 100; i++) {
      db.stationDelivery.id.update({ ...delivery(), flown: true });
      step(DAY / 4n);
    }
    expect(trips()).toHaveLength(1);
    expect(writes).toHaveBeenCalledTimes(1);
  });
  it("writes one supplier row per nonempty loading on a quiet day, none between visits", () => {
    const stock = ctx.db.supplyStock;
    step();
    const writes = vi.spyOn(stock.id, "update");
    const visits = vi.spyOn(ctx.db.stationDelivery.id, "update");
    step();
    expect(writes).not.toHaveBeenCalled();
    for (let h = 0; h < 24; h++) step(60n * MINUTE);
    // Four supply visits per destination plus loading and unloading both daily routes.
    expect(visits).toHaveBeenCalledTimes(4 * (1 + DEPOT_IDS.size) + 4);
    const loads = visits.mock.calls.filter(
      ([row]: any) => row.loaded && row.goods !== "[]",
    );
    expect(writes.mock.calls.length).toBe(loads.length);
    expect(writes.mock.calls.length).toBeGreaterThanOrEqual(
      4 * (1 + DEPOT_IDS.size),
    );
    expect(writes.mock.calls.length).toBeLessThanOrEqual(
      6 + 4 * DEPOT_IDS.size,
    );
    expect(stock.iter()).toHaveLength(1);
  });
  it("limits simultaneous departures and keeps the old loading rule when switched off", () => {
    const fuel = () =>
      ctx.db.stationDelivery
        .iter()
        .filter((d: any) => d.route === "supply")
        .flatMap((d: any) => JSON.parse(d.goods))
        .filter((line: any) => line[1] === SHIP_FUEL_ID);
    withEconomyFactors(
      { "setting:origin-fuel:capacity": { price: 1 / 6 } },
      () => step(),
    );
    expect(fuel()).toHaveLength(1);
    expect(
      ctx.db.stationDelivery
        .iter()
        .some((d: any) => d.short.includes(SHIP_FUEL_ID)),
    ).toBe(true);
    const before = ctx.db.supplyStock.iter();
    withEconomyFactors({ "setting:origins:enabled": { price: 0 } }, () =>
      step(DAY / 4n),
    );
    expect(fuel()).toHaveLength(1 + DEPOT_IDS.size);
    expect(ctx.db.supplyStock.iter()).toEqual(before);
  });
  it("runs a week of ships, and the records account for every unit and credit", () => {
    // Everything sold on the first day, so the ships have work.
    step();
    const all = planShelves("keystone");
    moveStock(ctx, "s1", {
      kind: "player-buy",
      ref: "r",
      spent: 10_000n,
      moves: all
        .filter((s) => s.kind !== "basic")
        .map(({ shop, offer }) => ({
          shop,
          offer,
          ware: offer,
          change: -left(idOf(shop.id, offer.definitionId, offer.quality)),
        })),
    });
    for (let i = 0; i < 7 * 24 * 60; i++) step();
    expect(kinds().filter((k: string) => k === "supply")).toHaveLength(28);
    expect(kinds().filter((k: string) => k === "parts")).toHaveLength(7);
    expect(kinds().filter((k: string) => k === "metal")).toHaveLength(7);
    // The last supply ship took along what traders ask for (#1441).
    const [news] = ctx.db.stationTradeNews.iter();
    expect(now - news.seenMicros).toBeLessThan(DAY / 4n);
    expect(Object.keys(JSON.parse(news.stockJson)).sort()).toEqual([
      "polymer-resin",
      "water-ice",
    ]);
    // One round of the station's people an hour. In the first ones everything is sold out.
    const rounds = kinds().filter((k: string) => k === "residents").length;
    expect(rounds).toBeGreaterThan(155);
    expect(rounds).toBeLessThanOrEqual(169);
    // Sold out of nearly everything, the station made goods itself with what the ships brought.
    const made = records().filter((r: any) => r.kind === "workshops");
    expect(made.length).toBeGreaterThan(20);
    const sums = new Map<string, number>();
    for (const { goods } of records())
      for (const [shopId, id, quality, change] of JSON.parse(goods)) {
        const key = idOf(shopId, id, quality);
        sums.set(key, (sums.get(key) ?? 0) + change);
      }
    for (const row of ctx.db.stationShopStock
      .iter()
      .filter((r: any) => r.shopKey.includes('"s1"')))
      expect(sums.get(row.id), row.id).toBe(row.quantity);
    const ordinary = all.filter((s) => s.kind === "ordinary");
    const back = ordinary.filter(({ shop, offer }) =>
      left(idOf(shop.id, offer.definitionId, offer.quality)),
    );
    expect(back.length / ordinary.length).toBeGreaterThan(0.5);
    for (const { shop, offer } of all)
      expect(
        left(idOf(shop.id, offer.definitionId, offer.quality)),
      ).toBeLessThanOrEqual(offer.full);
  });
  it("fills an empty depot in open space by the supply ship, with rounds and fuel", () => {
    step();
    const [depot] = DEPOT_IDS;
    const shelves = tradedShelves(DEPOT_PLAN);
    const shelf = (id: string) =>
      ctx.db.stationShopStock.id.find(
        JSON.stringify([depot, "depot", id, "common"]),
      )!;
    expect(shelves.map((s) => s.offer.definitionId)).toContain(SHIP_FUEL_ID);
    for (const { offer } of shelves)
      ctx.db.stationShopStock.id.update({
        ...{ ...shelf(offer.definitionId), quantity: 0, sinceMicros: now },
      });
    // Before the ship only the basics come back, and those to a quarter.
    for (let i = 0; i < 60; i++) step();
    const missing = shelves.filter((s) => s.kind !== "basic");
    expect(missing.length).toBeGreaterThan(2);
    for (const { offer } of missing)
      expect(shelf(offer.definitionId).quantity).toBe(0);
    // The first ship was loaded before that. The next brings a quarter of everything.
    for (let i = 0; i < 12 * 60; i++) step();
    for (const { offer } of missing)
      expect(shelf(offer.definitionId).quantity).toBeGreaterThanOrEqual(
        Math.ceil(offer.full / 4),
      );
    expect(shelf(SHIP_FUEL_ID).quantity).toBeGreaterThanOrEqual(6_000);
    // Nobody lives there, and no other ship comes.
    for (let i = 0; i < 24 * 60; i++) step();
    expect(new Set(recordsOf(depot!).map((r: any) => r.kind))).toEqual(
      new Set(["opening", "supply"]),
    );
  });
  it("fills the pumps of a station by the supply ship only, also what was sold after it was loaded", () => {
    step();
    const pump = idOf(PUMP_ID, SHIP_FUEL_ID);
    // Everything is sold while the ship is on its way.
    for (let i = 0; i < 12 * 60 && !supplyOnItsWay(); i++) step();
    ctx.db.stationShopStock.id.update({
      ...{ ...ctx.db.stationShopStock.id.find(pump), quantity: 0 },
      sinceMicros: now,
    });
    const came = () => kinds().filter((k: string) => k === "supply").length;
    const before = came();
    while (came() === before) {
      expect(left(pump)).toBe(0);
      step();
    }
    expect(left(pump)).toBe(SHIP_FUEL_A_VISIT);
  });
  it("takes the shelves of a running station over once, also those that moved to another shop", () => {
    const EMITTER = "part.shield-emitter.md";
    const old = (shopId: string, definitionId: string, quantity: number) =>
      ctx.db.stationShopStock.insert({
        id: idOf(shopId, definitionId),
        shopKey: JSON.stringify(["s1", shopId]),
        definitionId,
        quality: "common",
        quantity,
        sinceMicros: now - 11n * MINUTE,
      });
    old("weapons", "rifle", 0);
    old("guns-and-shields", EMITTER, 0);
    old("a-shop-that-is-gone", "rifle", 2);
    setUpShelves(ctx, "s1", "keystone");
    // One delivery of the old kind had come since.
    expect(left(idOf("weapons", "rifle"))).toBe(1);
    expect(left(idOf("ship-hall", EMITTER))).toBe(1);
    expect(left(idOf("guns-and-shields", EMITTER))).toBeUndefined();
    expect(left(idOf("a-shop-that-is-gone", "rifle"))).toBe(2);
    const before = JSON.stringify(ctx.db.stationShopStock.iter(), (_, v) =>
      typeof v === "bigint" ? `${v}` : v,
    );
    now += DAY;
    setUpShelves(ctx, "s1", "keystone");
    expect(kinds()).toEqual(["opening"]);
    expect(
      JSON.stringify(ctx.db.stationShopStock.iter(), (_, v) =>
        typeof v === "bigint" ? `${v}` : v,
      ),
    ).toBe(before);
  });
  it("gives new goods a shelf row, also when the first look of a release was lost", () => {
    step();
    const id = idOf("weapons", "rifle");
    // As a release leaves it that did not know the rifle yet.
    ctx.db.stationShopStock.id.delete(id);
    ctx.db.stationEconomy.stationId.update({
      ...ctx.db.stationEconomy.stationId.find("s1"),
      goodsKey: "older",
    });
    step();
    expect(left(id)).toBeDefined();
    expect(kinds()).toEqual(["opening", "new-goods"]);
    step();
    expect(kinds()).toHaveLength(2);
  });
  it("pays from the purse only what is in it, and changes nothing otherwise", () => {
    setUpShelves(ctx, "s1", "keystone");
    const sell = (paid: bigint) =>
      moveStock(ctx, "s1", {
        kind: "player-sell",
        ref: "r",
        paid,
        moves: [{ ...rifle(), change: 1 }],
      });
    sell(7_000n);
    expect(shopPurse(ctx, "s1", now)).toBe(1_000n);
    expect(() => sell(1_001n)).toThrow(/no money left/);
    expect(kinds()).toEqual(["opening", "player-sell"]);
    now += DAY;
    expect(shopPurse(ctx, "s1", now)).toBe(9_000n);
  });
  it("lets a called ship come within minutes, with goods aboard", () => {
    step();
    const { arrivesMicros } = ctx.db.stationDelivery
      .iter()
      .find((d: any) => d.route === "parts");
    expect(arrivesMicros - now).toBeGreaterThan(60n * MINUTE);
    callDelivery(ctx, "s1", "parts", "tester");
    for (let i = 0; i < 3; i++) step();
    expect(kinds()).toEqual(["opening", "ship-called", "parts"]);
    expect(records()[1].actorId).toBe("tester");
    expect(JSON.parse(records()[2].goods).length).toBeGreaterThan(0);
    expect(() => callDelivery(ctx, "s1", "nothing", "")).toThrow(
      /No such ship/,
    );
  });
});
