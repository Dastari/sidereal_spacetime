import { METAL_A_DAY } from "@sidereal/content/shop-metal";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  CAPTAIN_RULES as rules,
  SHOP_TERMS,
} from "@sidereal/content/shop-economy";
import {
  FUEL_RULES,
  fuelPrice,
  SHIP_FUEL_ID,
  FUEL_DELIVERY,
} from "@sidereal/content/ship-fuel";
import {
  LACK_SHARE,
  lackAt,
  STATION_TRADE,
} from "@sidereal/content/station-trade";
import {
  deliveryAmount,
  askMany,
  mostBought,
  mostTaken,
  payMany,
  type StockedShelf,
} from "./station-economy";
import { giverShelf, takerShelf, haulCrate } from "./station-hauls";
import { bulkWorth } from "./station-shops";
import { DELIVERY_ROUTES } from "@sidereal/content/shop-economy";

export interface Market {
  planId: string;
  stock: StockedShelf[];
  purse: bigint;
  used: Record<string, number>;
}
export type Temper = "careful" | "greedy" | "brave";

/** Both ends share the smaller of scheduled daily supply and demand. For
 * manufactured exports with no supply target use demand and protect reserves. */
export function allowance(from: string, to: string, item: string) {
  const cargo = STATION_TRADE[from]?.has[item] ?? METAL_A_DAY[item];
  const supply =
    cargo === undefined
      ? Infinity
      : (deliveryAmount(item, cargo) * 24) / DELIVERY_ROUTES.metal.everyHours;
  return Math.floor(Math.min(supply, lackAt(to, item)?.usesADay ?? 0) / 3);
}
export function bid(port: Market, item: string, quantity: number) {
  const shelf = takerShelf(port.stock, item);
  if (!shelf) return;
  const worth = bulkWorth(inventoryDefinition(item), shelf.shop);
  if (!worth) return;
  const at = { ...shelf.offer, quantity: shelf.quantity };
  if (mostTaken(worth, at, quantity, port.purse, SHOP_TERMS) < quantity) return;
  const paid = payMany(worth, at, quantity, SHOP_TERMS);
  return paid > 0n ? { shelf, paid } : undefined;
}

/** A price check, never a promise of payment. Another trader may get there first. */
export function bestLoad(
  from: Market,
  to: Market,
  capital: bigint,
  small: boolean,
  temper: Temper,
  danger: boolean,
) {
  if (temper === "careful" && danger) return;
  const fuel = from.stock.find((s) => s.offer.definitionId === SHIP_FUEL_ID);
  const litres = Math.ceil(rules.litres * FUEL_RULES.use);
  const fuelLimit = Math.floor(
    (deliveryAmount(SHIP_FUEL_ID, FUEL_DELIVERY.litres) * 24) /
      DELIVERY_ROUTES.supply.everyHours /
      3,
  );
  if (
    !fuel ||
    litres + (from.used[SHIP_FUEL_ID] ?? 0) > fuelLimit ||
    fuel.quantity - litres < Math.ceil(fuel.offer.full * LACK_SHARE)
  )
    return;
  const burn = fuelPrice(litres);
  const candidates = Object.keys(STATION_TRADE[to.planId]?.lacks ?? {}).flatMap(
    (item) => {
      const shelf = giverShelf(from.stock, item);
      if (!shelf) return [];
      const room =
        allowance(from.planId, to.planId, item) -
        Math.max(from.used[item] ?? 0, to.used[item] ?? 0);
      const limit = Math.min(
        room,
        small ? Math.min(rules.load, rules.small) : rules.load,
        shelf.quantity - Math.ceil(shelf.offer.full * LACK_SHARE),
      );
      const quantity = mostBought(
        shelf,
        shelf.quantity,
        limit,
        Number(capital) - burn,
        SHOP_TERMS,
      );
      if (!quantity || !haulCrate(inventoryDefinition(item), quantity))
        return [];
      const offer = bid(to, item, quantity);
      if (!offer) return [];
      const cost = BigInt(
        askMany(shelf, shelf.quantity, quantity, SHOP_TERMS) + burn,
      );
      const profit = offer.paid - cost;
      if (
        profit <= 0n ||
        cost > capital ||
        (danger && temper === "greedy" && profit < BigInt(rules.guard))
      )
        return [];
      return [{ item, quantity, shelf, fuel, litres, cost, profit }];
    },
  );
  return candidates.sort((a, b) => Number(b.profit - a.profit))[0];
}
