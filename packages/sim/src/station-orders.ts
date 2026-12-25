/** What a station orders from players (#1438). Pure; the numbers are `@sidereal/content/station-orders`. */
import { hash01 } from "@sidereal/content/construction-grammar";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { SHOP_PRICES } from "@sidereal/content/shop-economy";
import type { StationShop } from "@sidereal/content/station-shops";
import { STATION_ORDERS as RULES } from "@sidereal/content/station-orders";
import type { Shelf, StockedShelf } from "./station-economy";
import { bulkWorth } from "./station-shops";

type Place = Pick<StationShop, "planId">;
/** Credits for one kilogram, in parts of one: the best that this shop ever pays, mostly three quarters
 * of the material in it. */
export const orderWorth = (d: InventoryDefinition, shop?: Place) =>
  (bulkWorth(d, shop) ?? 0) * SHOP_PRICES.pay.empty;
export const orderPay = (
  d: InventoryDefinition,
  quantity: number,
  shop?: Place,
) => Math.floor(orderWorth(d, shop) * quantity + 1e-6);

export interface StationOrder {
  shelf: Shelf;
  quantity: number;
  credits: number;
}
const isBulk = ({ kind }: Shelf) => kind === "metal" || kind === "works";
/** An order nobody has taken goes away when the goods came some other way. */
export const stillShort = ({ quantity, offer }: StockedShelf) =>
  quantity < offer.full * RULES.shortShare;

/** What to ask for now, beside the orders there are. The emptiest shelves come first, with some luck
 * in it, so that it is not always the same goods. */
export function newOrders(
  shelves: readonly StockedShelf[],
  present: readonly { definitionId: string; credits: number; open: boolean }[],
  /** What the shops can pay now, without what they have set aside for taken orders. */
  purse: number,
  /** Names the round: the same round always asks for the same. */
  round: string,
  definitionOf: (id: string) => InventoryDefinition | undefined,
): StationOrder[] {
  const setAside = present.reduce(
      (sum, o) => sum + (o.open ? 0 : o.credits),
      0,
    ),
    asked = new Set(present.map((o) => o.definitionId));
  let places = RULES.open - present.filter((o) => o.open).length,
    money =
      (purse + setAside) * RULES.purseShare -
      present.reduce((sum, o) => sum + o.credits, 0);
  return shelves
    .filter(
      (shelf) =>
        isBulk(shelf) &&
        !shelf.shop.closed &&
        !asked.has(shelf.offer.definitionId) &&
        stillShort(shelf),
    )
    .map((shelf) => ({
      shelf,
      turn:
        shelf.quantity / shelf.offer.full +
        hash01(round, shelf.shop.id, shelf.offer.definitionId),
    }))
    .sort((a, b) => a.turn - b.turn)
    .flatMap(({ shelf }) => {
      const { definitionId, full } = shelf.offer,
        d = definitionOf(definitionId),
        quantity =
          Math.floor(
            Math.min(full - shelf.quantity, RULES.mostKg) / RULES.stepKg,
          ) * RULES.stepKg,
        credits = d ? orderPay(d, quantity, shelf.shop) : 0;
      if (places < 1 || credits < 1 || credits > money) return [];
      places--;
      money -= credits;
      return [{ shelf, quantity, credits }];
    });
}
