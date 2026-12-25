import { describe, expect, it } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { materialWorth, rawWorth } from "@sidereal/content/item-sources";
import { STATION_ORDERS } from "@sidereal/content/station-orders";
import { type StockedShelf, tradedShelves } from "./station-economy";
import { newOrders, orderPay, orderWorth } from "./station-orders";

const shelves = (share: number): StockedShelf[] =>
  tradedShelves("keystone").map((s) => ({
    ...s,
    quantity: Math.floor(s.offer.full * share),
  }));
const ask = (
  share: number,
  present: Parameters<typeof newOrders>[1] = [],
  purse = 8_000,
  round = "r1",
) => newOrders(shelves(share), present, purse, round, inventoryDefinition);

describe("orders of a station", () => {
  it("asks only for ore and metal that is short, in full tens that fit one crate", () => {
    expect(ask(0.5)).toEqual([]);
    const orders = ask(0.2);
    expect(orders).toHaveLength(STATION_ORDERS.open);
    for (const { shelf, quantity, credits } of orders) {
      expect(["metal", "works"]).toContain(shelf.kind);
      expect(quantity % 10).toBe(0);
      expect(quantity).toBeLessThanOrEqual(
        Math.min(STATION_ORDERS.mostKg, shelf.offer.full * 0.8),
      );
      expect(credits).toBe(
        orderPay(inventoryDefinition(shelf.offer.definitionId), quantity),
      );
    }
  });
  it("asks for each thing one time and for no more than a quarter of the money", () => {
    const first = ask(0.2),
      present = first.map((o, i) => ({
        definitionId: o.shelf.offer.definitionId,
        credits: o.credits,
        open: i > 0,
      }));
    const next = ask(0.2, present);
    // One was taken, so there is one more place.
    expect(next).toHaveLength(1);
    expect(present.map((o) => o.definitionId)).not.toContain(
      next[0]!.shelf.offer.definitionId,
    );
    for (const purse of [0, 400, 1_000]) {
      const cost = ask(0.2, [], purse).reduce((n, o) => n + o.credits, 0);
      expect(cost).toBeLessThanOrEqual(purse / 4);
    }
  });
  it("never pays more than three quarters of what the goods are worth", () => {
    for (const { shelf } of ask(0, [], 1e6)) {
      const d = inventoryDefinition(shelf.offer.definitionId);
      expect(orderWorth(d)).toBeLessThanOrEqual(
        0.75 * (rawWorth(d) ?? materialWorth(d)!) + 1e-9,
      );
    }
  });
});
