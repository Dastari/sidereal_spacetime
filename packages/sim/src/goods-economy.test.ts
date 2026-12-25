import { expect, it } from "vitest";
import { MATERIAL_MARKUP } from "@sidereal/content/goods-prices";
import { SHOP_PRICES } from "@sidereal/content/shop-economy";
import {
  INVENTORY_DEFINITIONS,
  type InventoryDefinition,
} from "@sidereal/content/inventory";
import {
  manufacturingCatalog,
  type Product,
} from "@sidereal/content/manufacturing";
import { materialWorth } from "@sidereal/content/item-sources";
import { isMadeOnly, shipPart } from "@sidereal/content/ship-part-items";
import {
  STATION_SHOPS,
  basePrice,
  itemLevelOf,
  shopOffers,
} from "@sidereal/content/station-shops";
import { askPrice, payPrice } from "./station-economy";
import { resaleWorth, shopTakesBack } from "./station-shops";

const catalog = manufacturingCatalog();
const definitions = new Map(INVENTORY_DEFINITIONS.map((d) => [d.id, d]));
const productOf = (d: InventoryDefinition) => {
  const part = shipPart(d.id);
  return part
    ? catalog.get("component:" + part.id)
    : (catalog.get("item:" + d.id) ?? catalog.get(d.id));
};
const material = (p: Product) =>
  materialWorth({ id: p.id.replace(/^(item|component):/, "") }) ??
  p.costCredits;
/** What a shop gives for one at the best moment, with none on its shelf, or nothing. */
function buyBack(d: InventoryDefinition | undefined, quality = "common") {
  if (!d || !STATION_SHOPS.some((shop) => shopTakesBack(shop, d))) return 0;
  const worth = resaleWorth(d, "shop", {
    quality: quality as "common",
    itemLevel: itemLevelOf(d.id) ?? 1,
  });
  return worth ? Number(payPrice(worth, { quantity: 0, full: 1 })) : 0;
}
/** The most credits one unit can bring: sold as it is, valued as material, or taken apart without
 * any loss, again and again. No real recycler returns this much, so it bounds every rule to come. */
const best = new Map<string, number>();
function worth(id: string): number {
  const known = best.get(id);
  if (known !== undefined) return known;
  const p = catalog.get(id)!;
  const item = definitions.get(id.replace(/^item:/, ""));
  const value = Math.max(buyBack(item), material(p), takenApart(p));
  best.set(id, value);
  return value;
}
const takenApart = (p: Product) =>
  p.recipe
    ? Object.entries(p.recipe.inputs).reduce(
        (sum, [id, units]) => sum + units * worth(id),
        0,
      ) / p.recipe.output
    : 0;

// A quartermaster (#716) sells for Chits, which nobody can buy, and binds what is sold.
const offers = STATION_SHOPS.filter((shop) => !("faction" in shop)).flatMap(
  (shop) => shopOffers(shop).map((offer) => ({ shop, offer })),
);

it("sells nothing below 1.25 times its material", () => {
  const cheap: string[] = [];
  let checked = 0;
  for (const d of INVENTORY_DEFINITIONS) {
    const p = productOf(d);
    // Ore and metal are the material itself, and no shop sells them.
    if (!p?.recipe || catalog.get(d.id)?.source) continue;
    // Nor does any shop sell the large ship parts, or take one.
    if (isMadeOnly(d.id)) continue;
    if (
      !p.id.includes(":") &&
      !offers.some((o) => o.offer.definitionId === d.id)
    )
      continue;
    checked++;
    const least = material(p) * MATERIAL_MARKUP;
    if (basePrice(d) < least)
      cheap.push(`${d.id}: ${basePrice(d)}, needs ${least.toFixed(1)}`);
  }
  expect(cheap).toEqual([]);
  expect(checked).toBeGreaterThan(1000);
  for (const { shop, offer } of offers) {
    const p = productOf(definitions.get(offer.definitionId)!);
    if (p?.recipe)
      expect(
        offer.price,
        `${shop.id} ${offer.definitionId}`,
      ).toBeGreaterThanOrEqual(material(p) * MATERIAL_MARKUP);
  }
});

it("leaves no way to earn by buying, recycling and selling", () => {
  expect(offers.length).toBeGreaterThan(500);
  expect(new Set(offers.map((o) => o.offer.quality)).size).toBeGreaterThan(1);
  const earning: string[] = [];
  for (const { shop, offer } of offers) {
    const d = definitions.get(offer.definitionId)!;
    const p = productOf(d);
    const back = buyBack(d, offer.quality);
    // The cheapest moment to buy, with shelves twice full, and the best one to sell.
    const least = askPrice({ shop, offer }, 2 * offer.full);
    expect(back / least, d.id).toBeLessThan(0.75);
    const most = Math.max(back, p ? takenApart(p) : 0);
    if (most >= least)
      earning.push(`${shop.id} ${d.id}: pays ${least}, gets ${most}`);
  }
  expect(earning).toEqual([]);
});

it("pays a maker at most 0.75 of the material, guns and ship parts included", () => {
  let checked = 0;
  for (const d of definitions.values()) {
    const p = productOf(d);
    if (!p?.recipe || !resaleWorth(d, "crafted", undefined, material(p)))
      continue;
    checked++;
    const legendary = { quality: "legendary", itemLevel: 20 } as const;
    const worth = resaleWorth(d, "crafted", legendary, material(p))!;
    expect(
      Number(payPrice(worth, { quantity: 0, full: 1 })),
      d.id,
    ).toBeLessThanOrEqual(material(p) * 0.75);
    expect(resaleWorth(d, "found")).toBe(resaleWorth(d, "found", undefined, 1));
  }
  expect(checked).toBeGreaterThan(500);
});
it("leaves no way to earn by making things from what shops sell", () => {
  const least = new Map<string, number>();
  for (const { shop, offer } of offers) {
    const p = productOf(definitions.get(offer.definitionId)!);
    if (p)
      least.set(
        p.id,
        Math.min(
          least.get(p.id) ?? Infinity,
          askPrice({ shop, offer }, 2 * offer.full),
        ),
      );
  }
  /** The cheapest way to one, bought or made. */
  const cost = (p: Product): number =>
    Math.min(
      least.get(p.id) ?? Infinity,
      p.recipe
        ? Object.entries(p.recipe.inputs).reduce(
            (sum, [id, n]) => sum + n * cost(catalog.get(id)!),
            0,
          ) / p.recipe.output
        : Infinity,
    );
  // A ready tool that costs far more than its two parts, so no shop may ever take one back.
  expect(resaleWorth(definitions.get("patch-kit")!, "shop")).toBeUndefined();
  for (const p of catalog.values()) {
    const d = definitions.get(p.id);
    // Stacks are not bought back today. This holds the prices ready for the day they are: by the
    // material in them, as metal is, because a stack mixes units of different origin.
    if (d && !p.setAside && least.has(p.id) && p.id !== "patch-kit")
      expect(
        Math.min(basePrice(d) * SHOP_PRICES.pay.empty, 0.75 * material(p)),
        p.id,
      ).toBeLessThan(cost(p));
  }
  // Single items and ship parts crafted from shop goods must also never turn a profit.
  for (const d of definitions.values()) {
    const p = productOf(d);
    if (!p?.recipe || p.setAside) continue;
    const makeCost = cost(p);
    if (!Number.isFinite(makeCost)) continue;
    const worth = resaleWorth(
      d,
      "crafted",
      { quality: "legendary", itemLevel: 20 },
      material(p),
    );
    if (worth)
      expect(
        Number(payPrice(worth, { quantity: 0, full: 1 })),
        d.id,
      ).toBeLessThan(makeCost);
  }
});

it("never sells crystals in any station shop", () => {
  const sold = new Set(offers.map(({ offer }) => offer.definitionId));
  expect(sold.has("phase-quartz")).toBe(false);
  expect(sold.has("phase-quartz-lattice")).toBe(false);
});
