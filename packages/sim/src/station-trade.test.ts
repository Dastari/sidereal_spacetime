import { OPENING_STOCK } from "@sidereal/content/economy-private";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  DELIVERY_LEAD_HOURS,
  DELIVERY_ROUTES,
  type DeliveryRoute,
} from "@sidereal/content/shop-economy";
import { repairPrice } from "@sidereal/content/station-shops";
import { LACK_SHARE, STATION_TRADE } from "@sidereal/content/station-trade";
import { expect, it } from "vitest";
import {
  askMany,
  askTimes,
  type DeliveryLine,
  loadDelivery,
  mostBought,
  mostTaken,
  openingAmount,
  payMany,
  residentsBuy,
  type Shelf,
  tradedShelves,
  worksRound,
  workshopRound,
} from "./station-economy";
import { bulkWorth } from "./station-shops";

const massOf = (id: string) => inventoryDefinition(id).massKg;
/** A station that lives on by its real rules, hour after hour. */
function place(planId: string) {
  const shelves = tradedShelves(planId).map((shelf) => ({
      ...shelf,
      quantity: openingAmount(planId, shelf, OPENING_STOCK),
    })),
    aboard = new Map<DeliveryRoute, DeliveryLine[]>();
  const row = ({ shop, offer }: Shelf) =>
      shelves.find((s) => s.shop === shop && s.offer === offer)!,
    of = (id: string) =>
      shelves.find(
        ({ kind, offer }) =>
          offer.definitionId === id && (kind === "metal" || kind === "works"),
      )!,
    worth = (id: string) => bulkWorth(inventoryDefinition(id), of(id).shop)!,
    shelf = (id: string) => ({
      quantity: of(id).quantity,
      full: of(id).offer.full,
    });
  return {
    of,
    hour(h: number) {
      for (const route of Object.keys(DELIVERY_ROUTES) as DeliveryRoute[]) {
        const { everyHours, offsetHours } = DELIVERY_ROUTES[route],
          comes = (at: number) => (at - offsetHours + 240) % everyHours === 0;
        if (comes(h))
          for (const { shelf, count } of aboard.get(route) ?? []) {
            const to = row(shelf);
            to.quantity += Math.max(
              0,
              Math.min(count, to.offer.full - to.quantity),
            );
          }
        if (comes(h + DELIVERY_LEAD_HOURS))
          aboard.set(
            route,
            loadDelivery(route, shelves, `${route}${h}`, massOf),
          );
      }
      for (const { shelf, count } of residentsBuy(shelves, `${h}`))
        row(shelf).quantity -= count;
      for (const round of [workshopRound, worksRound])
        for (const { shelf, change } of round(shelves))
          row(shelf).quantity += change;
    },
    /** What ten more cost, or give, with so many moved already. */
    asks: (id: string, moved: number) =>
      askMany(of(id), of(id).quantity - moved, 10),
    pays: (id: string, moved: number) =>
      Number(
        payMany(
          worth(id),
          { ...shelf(id), quantity: of(id).quantity + moved },
          10,
        ),
      ),
    buy(id: string, units: number) {
      const credits = askMany(of(id), of(id).quantity, units);
      of(id).quantity -= units;
      return credits;
    },
    sell(id: string, units: number) {
      expect(mostTaken(worth(id), shelf(id), units, 8_000n)).toBe(units);
      const credits = Number(payMany(worth(id), shelf(id), units));
      of(id).quantity += units;
      return credits;
    },
  };
}
type Place = ReturnType<typeof place>;
/** The best that a trader can carry: ten kilograms after ten of what still earns something. */
function trip(from: Place, to: Place, goods: string[], holdKg: number) {
  const load = new Map(goods.map((id) => [id, 0]));
  for (let kg = 0; kg < holdKg; kg += 10) {
    const [best] = goods
      .filter((id) => from.of(id).quantity >= load.get(id)! + 10)
      .map((id) => ({
        id,
        gain: to.pays(id, load.get(id)!) - from.asks(id, load.get(id)!),
      }))
      .sort((a, b) => b.gain - a.gain);
    if (!best || best.gain < 1) break;
    load.set(best.id, load.get(best.id)! + 10);
  }
  let gain = 0;
  for (const [id, kg] of load)
    if (kg) gain += to.sell(id, kg) - from.buy(id, kg);
  return gain;
}

it("gives a trader between Keystone and Tumbe a day's pay, and not more however often they fly", () => {
  /** Fuel for one way there and back in a small ship, generously. */
  const FUEL = 200;
  const DAYS = 14;
  const earned = (holdKg: number, everyHours: number) => {
    const keystone = place("keystone"),
      tumbe = place("tumbe");
    let sum = 0;
    for (let h = 1; h <= DAYS * 24; h++) {
      keystone.hour(h);
      tumbe.hour(h);
      if (h % everyHours) continue;
      sum += trip(
        keystone,
        tumbe,
        Object.keys(STATION_TRADE.tumbe!.lacks),
        holdKg,
      );
      sum += trip(
        tumbe,
        keystone,
        Object.keys(STATION_TRADE.keystone!.lacks),
        holdKg,
      );
      sum -= FUEL;
    }
    return sum / DAYS;
  };
  // One trip a day in a small ship is worth it. An hour of patrols pays 1,400.
  expect(earned(600, 24)).toBeGreaterThan(400);
  for (const [hold, hours] of [
    [1_200, 24],
    [3_000, 12],
    [12_000, 24],
    [12_000, 4],
  ] as const)
    expect(earned(hold, hours), `${hold} every ${hours}`).toBeLessThan(1_000);
});
it("costs the same by the kilogram in one go or in two, and never more than the money", () => {
  const { of } = place("tumbe"),
    iron = of("iron-ingot");
  const whole = askMany(iron, 2_000, 900),
    halves = askMany(iron, 2_000, 400) + askMany(iron, 1_600, 500);
  expect(halves - whole).toBeGreaterThanOrEqual(0);
  expect(halves - whole).toBeLessThanOrEqual(1);
  const most = mostBought(iron, 2_000, 900, 3_000);
  expect(askMany(iron, 2_000, most)).toBeLessThanOrEqual(3_000);
  expect(askMany(iron, 2_000, most + 1)).toBeGreaterThan(3_000);
});
it("mends a ship at Tumbe for the ordinary price, and still dearer than the counter pays", () => {
  for (const [id, price] of [
    ["iron-ingot", 5],
    ["glass", 9],
  ] as const) {
    const { shop, offer } = place("tumbe").of(id);
    expect(repairPrice(shop, offer)).toBe(price);
    expect(offer.price).toBeGreaterThan(price);
    // On every shelf, so taking repair material out of a ship and selling it is a loss.
    for (let filled = 0; filled <= 2; filled += 0.05)
      expect(price * askTimes(filled), `${id} ${filled}`).toBeGreaterThan(
        Number(
          payMany(
            bulkWorth(inventoryDefinition(id), shop)! * 1_000,
            { quantity: filled * 100, full: 100 },
            1,
          ),
        ) / 1_000,
      );
  }
});
it("leaves what repairs need on the shelves, with no trader at all", () => {
  const tumbe = place("tumbe");
  for (let h = 1; h <= 14 * 24; h++) {
    tumbe.hour(h);
    for (const id of Object.keys(STATION_TRADE.tumbe!.lacks)) {
      const { quantity, offer } = tumbe.of(id);
      expect(quantity, `${id} ${h}`).toBeGreaterThanOrEqual(
        Math.floor(offer.full * LACK_SHARE),
      );
    }
  }
  // One reactor takes 600.
  expect(tumbe.of("iron-ingot").quantity).toBeGreaterThanOrEqual(600);
});
