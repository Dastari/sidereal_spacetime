import { expect, it } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { SHOP_PRICES } from "@sidereal/content/shop-economy";
import { shipPartItemId } from "@sidereal/content/ship-part-items";
import { YARD, YARD_SHIPS } from "@sidereal/content/yard-ships";
import { tradedShelves } from "./station-economy";
import { bulkWorth, resaleWorth, SHOP_ITEM_SOURCE } from "./station-shops";
import {
  kilograms,
  yardRound,
  yardShip,
  yardWorksOn,
  type YardState,
} from "./station-yard";

const fresh = (): YardState[] =>
  YARD_SHIPS.map((prefabId, n) => ({
    ...{ prefabId, stock: 0, done: {}, waitsFor: [] },
    sinceMicros: BigInt(n),
  }));

it("builds a ship out of exactly its material, from shelves that are more than half full", () => {
  const shelves = tradedShelves("keystone").map((s) => ({
    ...s,
    quantity: s.offer.full,
  }));
  let yard = fresh();
  const first = yardWorksOn(yard)!.prefabId,
    { bill, massKg } = yardShip(first)!;
  const taken: Record<string, number> = {};
  let hours = 0;
  for (; !yard[0]!.stock && hours < 500; hours++) {
    // The metal ship and the players fill the shelves up again.
    if (hours % 24 === 0) for (const s of shelves) s.quantity = s.offer.full;
    const round = yardRound(yard, shelves, 9n)!;
    let kg = 0;
    for (const { shelf, units } of round.taken) {
      const { definitionId: id, full } = shelf.offer;
      shelf.quantity -= units;
      expect(shelf.quantity, id).toBeGreaterThanOrEqual(full * YARD.leaves);
      taken[id] = (taken[id] ?? 0) + units;
      kg += units;
    }
    expect(kg).toBeLessThanOrEqual(YARD.kgAnHour);
    yard = yard.map((y) => (y.prefabId === first ? round.state : y));
  }
  expect(taken).toEqual(bill);
  expect(kilograms(bill)).toBe(massKg);
  expect(hours).toBeGreaterThan(24);
  // With one ready it goes on to the next.
  expect(yard[0]).toMatchObject({ stock: 1, done: {} });
  expect(yardWorksOn(yard)!.prefabId).toBe(YARD_SHIPS[1]);
});
it("stops when the shelves are low, and says what it waits for", () => {
  const empty = tradedShelves("keystone").map((s) => ({ ...s, quantity: 0 }));
  const round = yardRound(fresh(), empty, 9n)!;
  expect(round.taken).toEqual([]);
  expect(round.state.waitsFor).toContain("iron-ingot");
  expect(round.state.stock).toBe(0);
});
it("asks what the pieces cost, so that taking a bought ship apart always loses", () => {
  for (const id of YARD_SHIPS) {
    const { prefab, bill, price } = yardShip(id)!;
    const parts = prefab.mounts.reduce((sum, { component }) => {
      const d = inventoryDefinition(shipPartItemId(component));
      return sum + Number(resaleWorth(d, SHOP_ITEM_SOURCE) ?? 0n);
    }, 0);
    const material = Object.entries(bill).reduce(
      (sum, [good, n]) => sum + n * bulkWorth(inventoryDefinition(good))!,
      0,
    );
    // Even if a part came back both whole and as material.
    expect(
      (parts + material) * SHOP_PRICES.pay.empty,
      prefab.name,
    ).toBeLessThan(price * 0.75);
    expect(parts, prefab.name).toBeLessThan(price);
  }
});
