import { describe, expect, it } from "vitest";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  SHOP_RESTOCK_MS,
  shopOffers,
  STATION_SHOPS,
  stationShop,
} from "@sidereal/content/station-shops";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import {
  canReachShop,
  quotePurchase,
  resalePrice,
  shelfNow,
  shopTakesBack,
} from "./station-shops";

const shop = stationShop("weapons")!;
const def = (id: string) => INVENTORY_DEFINITIONS.find((d) => d.id === id)!;
const period = BigInt(SHOP_RESTOCK_MS) * 1000n;
const quote = (over: Partial<Parameters<typeof quotePurchase>[0]> = {}) =>
  quotePurchase({
    shop,
    open: true,
    definitionId: "rifle",
    quantity: 1,
    expectedUnitPrice: 720n,
    shelf: undefined,
    credits: 1000n,
    nowMicros: 0n,
    ...over,
  });

describe("shop rules", () => {
  it("refills in batches, never past a full shelf, and keeps part of a period", () => {
    const offer = { full: 10, batch: 3 };
    expect(shelfNow(undefined, offer, 5n).quantity).toBe(10);
    const row = { quantity: 2, sinceMicros: 0n };
    expect(shelfNow(row, offer, period - 1n)).toEqual(row);
    expect(shelfNow(row, offer, period * 2n + 7n)).toEqual({
      quantity: 8,
      sinceMicros: period * 2n,
    });
    expect(shelfNow(row, offer, period * 99n).quantity).toBe(10);
    expect(shelfNow({ quantity: 2, sinceMicros: 9n }, offer, 0n).quantity).toBe(
      2,
    );
  });
  it("prices on the server's list and refuses everything else", () => {
    expect(quote()).toMatchObject({ ok: true, total: 720n });
    const reason = (over: Parameters<typeof quote>[0]) => {
      const q = quote(over);
      return q.ok ? "ok" : q.reason;
    };
    expect(reason({ expectedUnitPrice: 1n })).toBe("price-changed");
    expect(reason({ credits: 719n })).toBe("too-expensive");
    expect(reason({ quantity: 5, credits: 99999n })).toBe("sold-out");
    for (const quantity of [0, -1, 1.5, NaN, 21])
      expect(reason({ quantity })).toBe("bad-quantity");
    expect(reason({ definitionId: "drink-tea" })).toBe("not-sold");
    expect(reason({ open: false })).toBe("closed");
  });
  it("never pays more for an item than any shop asks for it", () => {
    for (const s of STATION_SHOPS)
      for (const offer of shopOffers(s)) {
        const back = resalePrice(def(offer.definitionId), "shop");
        if (back !== undefined) expect(back < BigInt(offer.price)).toBe(true);
      }
  });
  it("does not buy back what the game hands out free", () => {
    expect(resalePrice(def("scanner"), "created")).toBeUndefined();
    expect(resalePrice(def("scanner"), undefined)).toBeUndefined();
    expect(resalePrice(def("scanner"), "shop")).toBeGreaterThan(0n);
    expect(resalePrice(def("wardrobe-suit-helmet"), "created")).toBeUndefined();
    expect(resalePrice(def("ammo-mag-carbine"), "shop")).toBeUndefined();
    expect(shopTakesBack(shop, def("rifle"))).toBe(true);
    expect(shopTakesBack(shop, def("wrench"))).toBe(false);
    expect(shopTakesBack(stationShop("kiosk-1")!, def("medkit"))).toBe(false);
  });
  it("serves at the desk or at the display that holds the item", () => {
    const layout = shopLayout(KEYSTONE_PLAN, shop)!;
    const desk = layout.desks[0]!.at,
      shown = layout.displays.find(
        (d) => Math.hypot(d.at[0] - desk[0], d.at[1] - desk[1]) > 5,
      )!;
    expect(canReachShop(layout, { room: "guns", at: desk }, "rifle")).toBe(
      true,
    );
    expect(canReachShop(layout, { room: "promw", at: desk })).toBe(false);
    const there = { room: "guns", at: shown.at };
    expect(canReachShop(layout, there, shown.definitionId)).toBe(true);
    expect(canReachShop(layout, there)).toBe(false);
  });
});
