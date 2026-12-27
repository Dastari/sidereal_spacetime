/**
 * Where the units of some goods come from (#2287). A shop buys what a player made at another price,
 * pays experience for it, and only that counts for a hull plan. Goods that are no items for a while,
 * at the Freight exchange or set aside for drones, are counted here, so that every unit comes back as
 * what it was.
 */
import { addBill } from "@sidereal/content/ship-materials";
import {
  CRAFTED_ITEM_SOURCE,
  SHOP_ITEM_SOURCE,
} from "@sidereal/sim/station-shops";

type Bill = Record<string, number>;

/** What stands in neither was found, or came out of a ship. */
export interface Origins {
  crafted: Bill;
  shop: Bill;
}
export const noOrigins = (): Origins => ({ crafted: {}, shop: {} });
export function addOrigins(to: Origins, more: Readonly<Origins>) {
  addBill(to.crafted, more.crafted);
  addBill(to.shop, more.shop);
}
/** As it is stored beside `goods`. Before #2287 that was a list of the goods of which any unit was made. */
export function readOrigins(json: string, goods: Readonly<Bill>): Origins {
  const stored = JSON.parse(json || "[]") as string[] | Origins;
  if (!Array.isArray(stored)) return stored;
  const crafted: Bill = {};
  for (const id of stored) if (goods[id]) crafted[id] = goods[id];
  return { crafted, shop: {} };
}
/** Take `part` out of `goods`: bought units go first, the work of the player last. Changes the first
 * two and returns the origins of the part. */
export function takeLot(
  goods: Bill,
  origins: Origins,
  part: Readonly<Bill>,
): Origins {
  const taken = noOrigins();
  for (const [id, n] of Object.entries(part)) {
    const left = (goods[id] ?? 0) - n,
      { [id]: crafted = 0 } = origins.crafted,
      { [id]: shop = 0 } = origins.shop,
      fromShop = Math.min(shop, n),
      fromCrafted = Math.max(0, crafted - Math.max(0, left));
    addBill(goods, { [id]: n }, -1);
    for (const [to, times] of [
      [origins, -1],
      [taken, 1],
    ] as const) {
      addBill(to.shop, { [id]: fromShop }, times);
      addBill(to.crafted, { [id]: fromCrafted }, times);
    }
  }
  return taken;
}
/** The origins of so many units that all come from one place. */
export const originsOf = (
  id: string,
  quantity: number,
  source?: string,
): Origins => ({
  crafted: source === CRAFTED_ITEM_SOURCE ? { [id]: quantity } : {},
  shop: source === SHOP_ITEM_SOURCE ? { [id]: quantity } : {},
});
/** So many units of one product, one lot for each origin. */
export function lotsOf(
  id: string,
  quantity: number,
  { crafted, shop }: Readonly<Origins>,
): { source?: string; quantity: number }[] {
  const made = Math.min(quantity, crafted[id] ?? 0),
    bought = Math.min(quantity - made, shop[id] ?? 0);
  return [
    { source: CRAFTED_ITEM_SOURCE, quantity: made },
    { source: SHOP_ITEM_SOURCE, quantity: bought },
    { quantity: quantity - made - bought },
  ].filter((lot) => lot.quantity > 0);
}
/** The same for a whole list. What is below zero, goods to take away, stands in the first bill. */
export function billsOf(
  goods: Readonly<Bill>,
  origins: Readonly<Origins>,
): { source?: string; goods: Bill }[] {
  const bills = new Map<string | undefined, Bill>([[undefined, {}]]);
  for (const [id, n] of Object.entries(goods))
    for (const { source, quantity } of n > 0
      ? lotsOf(id, n, origins)
      : [{ source: undefined, quantity: n }]) {
      const bill = bills.get(source) ?? {};
      bills.set(source, addBill(bill, { [id]: quantity }));
    }
  return [...bills].map(([source, goods]) => ({ source, goods }));
}
