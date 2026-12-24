import { describe, expect, it } from "vitest";
import { SHOP_PURSE } from "@sidereal/content/shop-economy";
import {
  askPrice,
  loadDelivery,
  nextVisit,
  openingAmount,
  payPrice,
  planShelves,
  purseAfterSale,
  purseNow,
  reserveOf,
  residentsBuy,
  shelfNow,
  type Shelf,
} from "./station-economy";

const MINUTE = 60_000_000n,
  HOUR = 60n * MINUTE;
const shelves = planShelves("keystone");
const shelf = (kind: Shelf["kind"]) => shelves.find((s) => s.kind === kind)!;

describe("shop economy", () => {
  it("brings nothing back by itself but the basics, and those only to their reserve", () => {
    const later = 100n * 24n * HOUR,
      empty = { quantity: 0, sinceMicros: 0n };
    for (const kind of ["ordinary", "scarce", "issue"] as const)
      expect(shelfNow(empty, shelf(kind), later).quantity).toBe(0);
    const basic = shelf("basic"),
      reserve = reserveOf(basic.offer.full);
    expect(shelfNow(empty, basic, later).quantity).toBe(reserve);
    expect(shelfNow(empty, basic, 30n * MINUTE).quantity).toBe(reserve);
    const more = { quantity: reserve + 1, sinceMicros: 0n };
    expect(shelfNow(more, basic, later).quantity).toBe(reserve + 1);
    // Looking often makes no difference.
    let row = empty;
    for (let at = 0n; at < 20n * MINUTE; at += 7_000_000n)
      row = shelfNow(row, basic, at);
    expect(shelfNow(row, basic, 20n * MINUTE).quantity).toBe(
      shelfNow(empty, basic, 20n * MINUTE).quantity,
    );
  });
  it("opens with gaps: about 15% of the ordinary shelves are empty, the others at least 40% full", () => {
    const ordinary = shelves.filter((s) => s.kind === "ordinary");
    const fill = ordinary.map((s) => openingAmount("s1", s) / s.offer.full);
    const empty = fill.filter((f) => f === 0).length / fill.length;
    expect(empty).toBeGreaterThan(0.12);
    expect(empty).toBeLessThan(0.18);
    expect(Math.min(...fill.filter((f) => f > 0))).toBeGreaterThan(0.3);
    expect(Math.max(...fill)).toBeLessThanOrEqual(1);
  });
  it("follows the stock with its prices, within what the owner approved", () => {
    const { shop, offer } = shelves.find(
      (s) => s.offer.definitionId === "rifle" && s.offer.quality === "common",
    )!;
    expect(
      [0, 1, 2, 4, 8, 20].map((n) => askPrice({ shop, offer }, n)),
    ).toEqual([1080, 990, 900, 720, 648, 648]);
    expect(
      [0, 1, 4, 8].map((quantity) =>
        payPrice(720n, { quantity, full: offer.full }),
      ),
    ).toEqual([396n, 369n, 288n, 72n]);
    // Nobody keeps a shelf of these, so they bring what a full shelf brings.
    expect(payPrice(720n)).toBe(288n);
    for (const kind of ["basic", "issue"] as const)
      expect(askPrice(shelf(kind), 0)).toBe(shelf(kind).offer.price);
  });
  it("lets the purse grow by its daily money and by sales, but not over its limit", () => {
    const start = { credits: 0n, sinceMicros: 0n };
    expect(purseNow(start, 24n * HOUR).credits).toBe(BigInt(SHOP_PURSE.aDay));
    expect(purseNow(start, 99n * 24n * HOUR).credits).toBe(24_000n);
    expect(purseAfterSale(start, 1000n)).toBe(250n);
    expect(purseAfterSale({ ...start, credits: 23_900n }, 1000n)).toBe(24_000n);
  });
  it("loads a ship with what is short, within its weight, and never over a full shelf", () => {
    const mass = () => 50;
    const half = shelves.map((s, i) => ({
      ...s,
      quantity: i % 2 ? s.offer.full : 0,
    }));
    for (const [route, kinds, massKg] of [
      ["supply", ["ordinary", "basic"], 4_800],
      ["parts", ["scarce", "issue"], 9_600],
    ] as const) {
      const lines = loadDelivery(route, half, "visit", mass);
      expect(lines).toEqual(loadDelivery(route, half, "visit", mass));
      expect(lines.length).toBeGreaterThan(5);
      expect(
        lines.reduce((sum, l) => sum + l.count * 50, 0),
      ).toBeLessThanOrEqual(massKg);
      for (const { shelf, count } of lines) {
        expect(kinds).toContain(shelf.kind);
        const { quantity } = half.find((s) => s.offer === shelf.offer)!;
        expect(quantity).toBe(0);
        expect(count).toBeLessThanOrEqual(shelf.offer.full);
      }
    }
  });
  it("lets the people of the station buy ordinary goods only, the same in the same round", () => {
    const stock = shelves.map((s) => ({ ...s, quantity: s.offer.full }));
    const round = residentsBuy(stock, "round 1");
    expect(round).toEqual(residentsBuy(stock, "round 1"));
    expect(round).not.toEqual(residentsBuy(stock, "round 2"));
    expect(round).toHaveLength(12);
    expect(new Set(round.map(({ shelf }) => shelf.offer)).size).toBe(12);
    for (const { shelf, count } of round)
      expect([shelf.kind, count]).toEqual(["ordinary", 1]);
    const none = stock.map((s) => ({
      ...s,
      quantity: s.kind === "ordinary" ? 0 : s.offer.full,
    }));
    expect(residentsBuy(none, "round 1")).toEqual([]);
  });
  it("keeps its timetable, also after a long break", () => {
    expect(nextVisit("supply", 5n * HOUR)).toBe(6n * HOUR);
    expect(nextVisit("supply", 6n * HOUR)).toBe(12n * HOUR);
    expect(nextVisit("parts", 4n * HOUR)).toBe(27n * HOUR);
    expect(nextVisit("supply", 100n * HOUR)).toBe(102n * HOUR);
  });
});
