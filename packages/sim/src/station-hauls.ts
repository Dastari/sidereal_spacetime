/** Which sealed crates wait for somebody to haul them (#1438). Pure; the numbers are
 * `@sidereal/content/station-hauls`. */
import {
  CARGO_CONTAINER_SPECS,
  type CargoContainerSizeClass,
} from "@sidereal/content/cargo-containers";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { SHOP_PRICES } from "@sidereal/content/shop-economy";
import { STATION_HAULS as RULES } from "@sidereal/content/station-hauls";
import { lackAt } from "@sidereal/content/station-trade";
import type { StockedShelf } from "./station-economy";

export interface HaulPlace {
  stationId: string;
  shelves: readonly StockedShelf[];
  /** What the shops there can pay now. */
  purse: number;
}
export interface HaulOffer {
  fromStation: string;
  toStation: string;
  definitionId: string;
  quantity: number;
  /** The fee. */
  credits: number;
  /** Paid at the start. It comes back with the fee. */
  deposit: number;
}

/** The shelf that sells these goods, and has most of them. */
export const giverShelf = (
  shelves: readonly StockedShelf[],
  definitionId: string,
) =>
  shelves
    .filter(
      ({ shop, offer }) =>
        offer.definitionId === definitionId &&
        offer.price > 0 &&
        !lackAt(shop.planId, definitionId),
    )
    .sort((a, b) => b.quantity - a.quantity)[0];
/** The shelf of a station that lacks them. */
export const takerShelf = (
  shelves: readonly StockedShelf[],
  definitionId: string,
) =>
  shelves.find(
    ({ shop, offer }) =>
      offer.definitionId === definitionId &&
      !!lackAt(shop.planId, definitionId),
  );

/** What it pays, and what has to be left behind for it. The deposit is never less than what the goods
 * cost at the counter or bring at the other end, so breaking the seal earns nothing. */
export function haulMoney(price: number, pays: number, quantity: number) {
  const dearest = Math.max(price * SHOP_PRICES.ask.empty, pays);
  return {
    credits: Math.floor(quantity * (pays - price) * RULES.gapShare + 1e-6),
    deposit: Math.ceil(quantity * dearest - 1e-6),
  };
}

const SIZES: readonly CargoContainerSizeClass[] = [
  "cargo-crate-half",
  "cargo-crate-flat",
  "cargo-crate-small",
  "cargo-crate-medium",
];
/** The smallest crate that holds them, and where each stack lies in it. */
export function haulCrate(
  { massKg, maxStack = 1, width, height }: InventoryDefinition,
  quantity: number,
) {
  const stacks = Math.ceil(quantity / maxStack);
  for (const sizeClass of SIZES) {
    const { gridWidth, gridHeight, maxMassKg } =
        CARGO_CONTAINER_SPECS[sizeClass],
      across = Math.floor(gridWidth / width);
    if (
      quantity * massKg > maxMassKg ||
      stacks > across * Math.floor(gridHeight / height)
    )
      continue;
    return {
      sizeClass,
      stacks: Array.from({ length: stacks }, (_, i) => ({
        x: (i % across) * width,
        y: Math.floor(i / across) * height,
        rotated: false,
        quantity: Math.min(maxStack, quantity - i * maxStack),
      })),
    };
  }
  return undefined;
}

/** All crates that stand ready now. `underWay`: what is on the way to a station already. */
export function haulOffers(
  places: readonly HaulPlace[],
  underWay: (stationId: string, definitionId: string) => number,
): HaulOffer[] {
  return places.flatMap((from) =>
    places.flatMap((to) =>
      from.stationId === to.stationId
        ? []
        : Object.entries(RULES.crates).flatMap(([definitionId, sizes]) => {
            const giver = giverShelf(from.shelves, definitionId),
              taker = takerShelf(to.shelves, definitionId),
              lack = taker && lackAt(taker.shop.planId, definitionId);
            if (
              !giver ||
              !taker ||
              !lack ||
              giver.quantity < giver.offer.full * RULES.giverShare
            )
              return [];
            // Keep at least the same share at the origin as the destination
            // can receive, even if the last standard load would cut into it.
            const room = Math.min(
              giver.quantity - Math.ceil(giver.offer.full * RULES.takerShare),
              taker.offer.full * RULES.takerShare -
                taker.quantity -
                underWay(to.stationId, definitionId),
            );
            // Wait for an hour of unmet use before packing a part load.
            const remainder = Math.floor(room);
            const loads =
              remainder < Math.min(...sizes) &&
              remainder >= Math.max(1, Math.round(lack.usesADay / 24))
                ? [remainder]
                : sizes;
            return loads.flatMap((quantity) => {
              const money = haulMoney(giver.offer.price, lack.pays, quantity);
              return quantity <= room &&
                money.credits > 0 &&
                money.credits <= to.purse
                ? [
                    {
                      fromStation: from.stationId,
                      toStation: to.stationId,
                      definitionId,
                      quantity,
                      ...money,
                    },
                  ]
                : [];
            });
          }),
    ),
  );
}
