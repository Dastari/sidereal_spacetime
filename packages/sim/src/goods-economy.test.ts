import { expect, it } from "vitest";
import { MATERIAL_MARKUP } from "@sidereal/content/goods-prices";
import {
  INVENTORY_DEFINITIONS,
  type InventoryDefinition,
} from "@sidereal/content/inventory";
import {
  manufacturingCatalog,
  type Product,
} from "@sidereal/content/manufacturing";
import { shipPart } from "@sidereal/content/ship-part-items";
import {
  SHOP_SELL_SHARE,
  STATION_SHOPS,
  basePrice,
  itemLevelOf,
  shopOffers,
} from "@sidereal/content/station-shops";
import { resalePrice, shopTakesBack } from "./station-shops";

const catalog = manufacturingCatalog();
const definitions = new Map(INVENTORY_DEFINITIONS.map((d) => [d.id, d]));
const productOf = (d: InventoryDefinition) => {
  const part = shipPart(d.id);
  return part
    ? catalog.get("component:" + part.id)
    : (catalog.get("item:" + d.id) ?? catalog.get(d.id));
};
/** Material and energy in one unit. A ship part lists its shop price as cost, so count its parts. */
function material(p: Product): number {
  const { recipe } = p;
  if (!recipe) return p.costCredits;
  const parts = Object.entries(recipe.inputs).reduce(
    (sum, [id, units]) => sum + units * catalog.get(id)!.costCredits,
    0,
  );
  return (parts + recipe.energyKj / 1000) / recipe.output;
}
/** What the highest-paying shop gives for one, or nothing. */
function buyBack(d: InventoryDefinition | undefined, quality = "common") {
  if (!d || !STATION_SHOPS.some((shop) => shopTakesBack(shop, d))) return 0;
  return Number(
    resalePrice(d, "shop", {
      quality: quality as "common",
      itemLevel: itemLevelOf(d.id) ?? 1,
    }) ?? 0n,
  );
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
  expect(SHOP_SELL_SHARE).toBe(0.4);
  expect(offers.length).toBeGreaterThan(500);
  expect(new Set(offers.map((o) => o.offer.quality)).size).toBeGreaterThan(1);
  const earning: string[] = [];
  for (const { shop, offer } of offers) {
    const d = definitions.get(offer.definitionId)!;
    const p = productOf(d);
    const back = buyBack(d, offer.quality);
    // Selling it back returns 40 %, whatever shop sells it and whatever shop takes it.
    expect(back, d.id).toBeLessThanOrEqual(
      Math.ceil(offer.price * SHOP_SELL_SHARE),
    );
    const most = Math.max(back, p ? takenApart(p) : 0);
    if (most >= offer.price)
      earning.push(`${shop.id} ${d.id}: pays ${offer.price}, gets ${most}`);
  }
  expect(earning).toEqual([]);
});
