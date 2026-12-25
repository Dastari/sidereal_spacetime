import { expect, it } from "vitest";
import { every } from "@sidereal/content/test-every";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { SHOP_PRICES } from "@sidereal/content/shop-economy";
import { STATION_HAULS } from "@sidereal/content/station-hauls";
import { STATION_TRADE } from "@sidereal/content/station-trade";
import { giverShelf, haulCrate, haulMoney, haulOffers } from "./station-hauls";
import { tradedShelves } from "./station-economy";

/** All shelves of a station, filled to this share. */
const place = (planId: string, filled: number, purse = 8_000) => ({
  ...{ stationId: planId, purse },
  shelves: tradedShelves(planId).map((shelf) => ({
    ...shelf,
    quantity: Math.floor(shelf.offer.full * filled),
  })),
});
const none = () => 0;

it("a crate waits only while one station has plenty and the other has room", () => {
  const offers = (from: number, to: number, way = none, purse?: number) =>
    haulOffers(
      [place("keystone", from, purse), place("tumbe", to, purse)],
      way,
    ).filter((o) => o.fromStation === "keystone");
  expect(offers(1, 0.25).map((o) => [o.definitionId, o.quantity])).toEqual([
    ["iron-ingot", 200],
    ["iron-ingot", 70],
    ["glass", 40],
  ]);
  expect(offers(0.7, 0.25)).toEqual([]);
  expect(offers(1, 0.5)).toEqual([]);
  expect(offers(1, 0.25, () => 1_000_000)).toEqual([]);
  expect(offers(1, 0.25, none, 0)).toEqual([]);
});
it("breaking the seal never earns: the goods are cheaper at the counter, and bring less over there", () => {
  const keystone = place("keystone", 1),
    tumbe = place("tumbe", 1);
  every(
    Object.entries(STATION_HAULS.crates).map(([id, kg]) => [id, kg] as const),
    (id, sizes) => {
      const giver = [keystone, tumbe].flatMap(
          (p) => giverShelf(p.shelves, id) ?? [],
        )[0]!,
        pays = Object.values(STATION_TRADE).flatMap(
          ({ lacks }) => lacks[id]?.pays ?? [],
        )[0]!;
      for (const kg of sizes) {
        const { credits, deposit } = haulMoney(giver.offer.price, pays, kg);
        expect(credits).toBeGreaterThan(0);
        expect(deposit / kg).toBeGreaterThanOrEqual(
          giver.offer.price * SHOP_PRICES.ask.empty,
        );
        expect(deposit / kg).toBeGreaterThanOrEqual(pays);
        const crate = haulCrate(inventoryDefinition(id), kg)!;
        expect(crate.stacks.reduce((sum, s) => sum + s.quantity, 0)).toBe(kg);
      }
      // Somebody with the money of a new player can take one.
      expect(
        haulMoney(giver.offer.price, pays, sizes.at(-1)!).deposit,
      ).toBeLessThanOrEqual(500);
    },
  );
});
