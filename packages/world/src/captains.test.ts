import { expect, it, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import {
  CAPTAIN_RULES as rules,
  SHOP_TERMS,
  DELIVERY_ROUTES,
} from "@sidereal/content/shop-economy";
import { ENCOUNTERS } from "@sidereal/content/economy-private";
import { ACUBENS } from "@sidereal/content/star-systems";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { bulkWorth } from "@sidereal/sim/station-shops";
import {
  FUEL_DELIVERY,
  fuelPrice,
  SHIP_FUEL_ID,
} from "@sidereal/content/ship-fuel";
import { LACK_SHARE, STATION_TRADE } from "@sidereal/content/station-trade";
import {
  askMany,
  askTimes,
  payMany,
  tradedShelves,
} from "@sidereal/sim/station-economy";
import { allowance } from "@sidereal/sim/captain-trade";
import {
  moveStock,
  stepStationEconomy,
  stockedShelves,
} from "./station-economy";
import { DAY, budgetNow } from "./captain-accounts";
import { stepCaptains, type Captain } from "./captains";

const minute = 60_000_000n;
function month(players: number, seed: number, days: number) {
  let now = BigInt(seed) * DAY,
    writes = 0,
    extra = 0,
    trips = 0,
    pairs = 0,
    minPurse = Infinity,
    minStock = Infinity,
    stockSum = 0,
    samples = 0,
    priceSum = 0,
    priceSamples = 0,
    minReserve = Infinity,
    highest = 0,
    share = 0;
  const table = (key: string) => {
    const rows = new Map<string, any>();
    const write = (row: any) => {
      writes++;
      rows.set(row[key], row);
    };
    return {
      iter: () => rows.values(),
      insert: write,
      [key]: {
        find: (id: string) => rows.get(id) ?? null,
        update: write,
        delete: (id: string) => rows.delete(id),
      },
      by_delivery: { filter: () => [] },
    } as any;
  };
  const db = {
    pirateBase: table("id"),
    lastingSecretRow: table("id"),
    stationPlanHost: table("stationId"),
    stationShopStock: table("id"),
    stationEconomy: table("stationId"),
    stationShopState: table("shopKey"),
    stationDelivery: table("id"),
    stationTradeNews: table("stationId"),
    stationStockChange: table("id"),
    supplyStock: table("id"),
    merchantCaptain: table("id"),
    freighter: table("shipId"),
    factionPurse: table("id"),
  };
  const ctx: any = {
    db,
    get timestamp() {
      return { microsSinceUnixEpoch: now };
    },
  };
  db.pirateBase.insert({
    id: "gregale",
    on: true,
    ships: 1,
    stock: 2,
    stockMicros: now,
    restMicros: 0n,
    loot: 0,
  });
  db.lastingSecretRow.insert({
    id: 0,
    value: seed.toString(16).padStart(64, "0"),
  });
  const ports = Object.keys(STATION_TRADE);
  const name = (p: string) => p + "-" + seed;
  for (const planId of ports)
    db.stationPlanHost.insert({
      stationId: name(planId),
      systemId: planId === "tumbe" ? ACUBENS.id : "",
      planId,
      planRevision: 3,
      stage: "public",
      factionId: planId,
    });
  stepStationEconomy(ctx, undefined);
  stepCaptains(ctx, undefined);
  writes = 0;
  let dice = seed;
  const random = () =>
    (dice = (Math.imul(1664525, dice) + 1013904223) >>> 0) / 2 ** 32;
  for (let h = 0; h < 24 * days; h++) {
    for (let m = 0; m < 60; m += 10) {
      const before = now;
      now += 10n * minute;
      stepStationEconomy(ctx, before);
      const was = writes;
      const earlier = [...db.merchantCaptain.iter()] as Captain[];
      stepCaptains(ctx, before);
      const later = [...db.merchantCaptain.iter()] as Captain[];
      for (const leader of earlier) {
        if (leader.stage !== "flight" || leader.due <= now) continue;
        const held = later.find((c) => c.id === leader.id)!;
        if (held.due === leader.due) continue;
        // Waiting only changes the arrival time of a paid-up voyage, once.
        expect(held).toEqual({ ...leader, due: held.due });
        expect(leader.due - leader.since).toBe(BigInt(rules.journey) * minute);
        expect(held.due - leader.due).toBeGreaterThan(0n);
        expect(held.due - leader.due).toBeLessThanOrEqual(
          BigInt(ENCOUNTERS.wait) * minute,
        );
        const follower = later.filter(
          (c) =>
            c.stage === "flight" &&
            c.since === now &&
            c.from === leader.from &&
            c.stationId === leader.stationId &&
            c.due === held.due + BigInt(ENCOUNTERS.spacing) * 1_000_000n,
        );
        expect(follower).toHaveLength(1);
        expect(follower[0]!.quantity).toBeGreaterThan(0);
        pairs++;
      }
      extra += writes - was;
    }
    for (const plan of ports) {
      const stationId = name(plan),
        shelves = stockedShelves(ctx, stationId, plan);
      const shop = db.stationEconomy.stationId.find(stationId);
      minPurse = Math.min(minPurse, Number(shop.purse));
      const ordinary = shelves.filter(
        (s) => s.kind === "ordinary" && s.offer.price > 0,
      );
      if (ordinary.length) {
        const filled =
          ordinary.reduce((sum, s) => sum + s.quantity / s.offer.full, 0) /
          ordinary.length;
        minStock = Math.min(minStock, filled);
        stockSum += filled;
        samples++;
        for (const { offer, quantity } of ordinary) {
          const price = askTimes(
            quantity / offer.full,
            offer.swing,
            SHOP_TERMS,
          );
          highest = Math.max(highest, price);
          priceSum += price;
          priceSamples++;
        }
      }
      if (h % 24 === 17 || h % 24 === 18) {
        for (let i = 0; i < players && ordinary.length; i++) {
          const s = ordinary[Math.floor(random() * ordinary.length)]!;
          if (!s.quantity) continue;
          const spent = BigInt(askMany(s, s.quantity, 1, SHOP_TERMS));
          moveStock(ctx, stationId, {
            kind: "player-buy",
            ref: String(i),
            moves: [{ ...s, ware: s.offer, change: -1 }],
            spent,
          });
          s.quantity--;
        }
      }
    }
  }
  let losses = 0;
  const ledger = new Map<string, number>(),
    funds = new Map<string, bigint>();
  for (const event of db.stationStockChange.iter()) {
    if (event.kind === "freighter-lost") losses++;
    if (!event.kind.startsWith("captain-")) continue;
    const buy = event.kind === "captain-buy";
    if (buy) trips++;
    const plan = ports.find((p) => name(p) === event.stationId)!,
      other = ports.find((p) => p !== plan)!;
    let paid = 0n;
    for (const [shop, id, quality, change, left, made] of JSON.parse(
      event.goods,
    )) {
      if (made) continue;
      const shelf = tradedShelves(plan).find(
        (s) =>
          s.shop.id === shop &&
          s.offer.definitionId === id &&
          s.offer.quality === quality,
      )!;
      const before = left - change;
      if (buy) minReserve = Math.min(minReserve, left / shelf.offer.full);
      const k = [event.stationId, event.createdMicros / DAY, id].join("/");
      const total = (ledger.get(k) ?? 0) + Math.abs(change);
      ledger.set(k, total);
      if (id === SHIP_FUEL_ID) {
        const daily =
          (FUEL_DELIVERY.litres * 24) / DELIVERY_ROUTES.supply.everyHours;
        share = Math.max(share, total / daily);
        paid -= BigInt(fuelPrice(-change));
        continue;
      }
      const worth = bulkWorth(inventoryDefinition(id), shelf.shop)!;
      const bid = payMany(
        worth,
        { quantity: buy ? left : before, full: shelf.offer.full },
        Math.abs(change),
        SHOP_TERMS,
      );
      if (buy) {
        const price = BigInt(askMany(shelf, before, -change, SHOP_TERMS));
        if (bid > price) throw Error("Profitable immediate resale");
        paid -= price;
      } else {
        if (
          bid !== -BigInt(event.purseDelta) ||
          Number(bid) > 0.75 * worth * change + 1e-6
        )
          throw Error("Unfunded sale");
        paid += bid;
      }
      const limit = buy
        ? allowance(plan, other, id)
        : allowance(other, plan, id);
      share = Math.max(share, total / (limit * 3));
    }
    const balance = (funds.get(event.ref) ?? BigInt(rules.capital)) + paid;
    if (balance < 0n) throw Error("Overdrawn");
    funds.set(event.ref, balance);
  }
  const captains = [...db.merchantCaptain.iter()] as Captain[];
  for (const c of captains) {
    expect(c.credits).toBe(funds.get(c.id) ?? BigInt(rules.capital));
    expect(c.credits).toBeGreaterThanOrEqual(0n);
  }
  expect(captains).toHaveLength(6);
  if (days === 28) {
    expect(funds.size).toBe(captains.length);
    // A quiet first day can pass without a same-direction departure.
    expect(pairs).toBeGreaterThan(0);
  }
  expect(trips).toBeGreaterThan(0);
  expect(share).toBeLessThanOrEqual(1 / 3);
  // Only the traded lines have the captain reserve. Ordinary shelves also
  // experience raids, use by residents and store purchases without a reserve.
  expect(minReserve).toBeGreaterThanOrEqual(LACK_SHARE);
  expect(minStock).toBeGreaterThan(0);
  expect(stockSum / samples).toBeGreaterThan(0.35);
  expect(minStock).toBeLessThan(Infinity);
  expect(minPurse).toBeGreaterThan(0);
  expect(highest).toBeLessThanOrEqual(1.5);
  expect(extra / days).toBeLessThan(216);
  return {
    players,
    seed,
    trips,
    pairs,
    losses,
    share,
    minStock,
    minReserve,
    stock: stockSum / samples,
    price: priceSum / priceSamples,
    minPurse,
    highest,
    rows: writes / days,
    extra: extra / days,
  };
}

it(
  "keeps stock and player trade through a quiet day",
  () => month(0, 131, 1),
  30000,
);
it.runIf(process.env.CAPTAIN_MONTH)(
  "measures 28 days, three populations and seeds",
  () => {
    for (const players of [0, 1, 10])
      for (const seed of [131, 503, 947])
        console.log(JSON.stringify(month(players, seed, 28)));
  },
  600000,
);
it("pulls faction funds back toward normal and bounds shop buyback", () => {
  for (const balance of [0, 2 * rules.normal]) {
    const drift = budgetNow({ balance, since: 0n }, 28n * DAY);
    expect(Math.abs(drift - rules.normal)).toBeLessThan(rules.normal / 20);
  }
  for (let quantity = 0; quantity <= 200; quantity++)
    expect(
      payMany(100, { quantity, full: 100 }, 1, SHOP_TERMS),
    ).toBeLessThanOrEqual(75n);
});
