import { inventoryDefinition } from "@sidereal/content/inventory";
import { SHOP_TERMS } from "@sidereal/content/shop-economy";
import { lackAt, STATION_TRADE } from "@sidereal/content/station-trade";
import { shelvesOf, type EconomyAnswer } from "./economy-edit";
import {
  askMany,
  mostBought,
  mostTaken,
  openingPurse,
  payMany,
  type StockedShelf,
} from "./station-economy";
import {
  giverShelf,
  haulOffers,
  takerShelf,
  type HaulPlace,
} from "./station-hauls";
import { bulkWorth } from "./station-shops";
import { keptProducts } from "./economy-graph";

/** Work on copies. Every alternative starts from the same station snapshot. */
export function markets(stations: EconomyAnswer["stations"]): HaulPlace[] {
  return stations
    .map((s) => ({
      stationId: s.id,
      purse: s.purse ?? Number(openingPurse(0n, SHOP_TERMS).credits),
      shelves: s.shelves.flatMap(([shop, id, quantity]) => {
        const shelf = shelvesOf(s.planId, id).find(
          (row) => row.shop.id === shop,
        );
        return shelf && (shelf.kind === "works" || shelf.kind === "metal")
          ? [{ ...shelf, quantity }]
          : [];
      }),
    }))
    .filter((s) => s.shelves.length);
}
function sell(row: StockedShelf, units: number, purse: number) {
  const { definitionId, full, swing } = row.offer;
  const worth = bulkWorth(inventoryDefinition(definitionId), row.shop);
  if (!worth) return { count: 0, credits: 0 };
  const stock = { full, swing, quantity: row.quantity };
  const count = Math.floor(
    mostTaken(worth, stock, units, BigInt(purse), SHOP_TERMS),
  );
  return { count, credits: Number(payMany(worth, stock, count, SHOP_TERMS)) };
}
export function sellBill(places: HaulPlace[], bill: Record<string, number>) {
  return Math.max(
    0,
    ...places.map(({ shelves, purse }) => {
      let earned = 0;
      for (const [id, n] of Object.entries(bill)) {
        const shelf = shelves.find((s) => s.offer.definitionId === id);
        if (shelf) earned += sell(shelf, n, purse - earned).credits;
      }
      return earned;
    }),
  );
}

/** One outward and one return leg. Pick the most profitable single commodity
 * on each, in complete stacks. Never refill a shelf between purchases. */
export function tradeRun(
  places: HaulPlace[],
  wallet: number,
  capacity: (id: string) => number,
  open?: EconomyAnswer["hauls"],
) {
  const leg = (a: HaulPlace, b: HaulPlace, credits: number) => {
    let best = 0;
    for (const id of Object.keys(
      STATION_TRADE[b.shelves[0]!.shop.planId]?.lacks ?? {},
    )) {
      const from = giverShelf(a.shelves, id),
        to = takerShelf(b.shelves, id);
      if (!from || !to) continue;
      const stack = inventoryDefinition(id).maxStack ?? 1;
      const max = mostBought(
        from,
        from.quantity,
        capacity(id),
        credits,
        SHOP_TERMS,
      );
      const limit = sell(to, max, b.purse).count;
      let gain = 0,
        available = credits;
      for (let moved = 0; moved + stack <= limit; moved += stack) {
        const cost = askMany(from, from.quantity - moved, stack, SHOP_TERMS);
        if (cost > available) break;
        const sale = sell(
          { ...to, quantity: to.quantity + moved },
          stack,
          b.purse,
        );
        if (sale.credits <= cost) break;
        gain += sale.credits - cost;
        available -= cost;
      }
      best = Math.max(best, gain);
    }
    return best;
  };
  let profit = 0;
  for (const from of places)
    for (const to of places) {
      if (from === to) continue;
      const out = leg(from, to, wallet);
      profit = Math.max(profit, out + leg(to, from, wallet + out));
    }
  const best = (offers: NonNullable<EconomyAnswer["hauls"]>) =>
    Math.max(
      0,
      ...offers
        .filter(
          (h) => h.deposit <= wallet && h.quantity <= capacity(h.definitionId),
        )
        .map((h) => h.credits),
    );
  const haul = best(open ?? haulOffers(places, () => 0));
  // A second quote isolates a low fee from an absence of offers. Use
  // the same known stations, purse and contract terms, changing only stock.
  const stocked = places.map((place) => ({
    ...place,
    shelves: place.shelves.map((s) => ({
      ...s,
      quantity: lackAt(s.shop.planId, s.offer.definitionId) ? 0 : s.offer.full,
    })),
  }));
  return { profit, haul, possible: best(haulOffers(stocked, () => 0)) };
}

/** A staffed forge, one hour, buying inputs locally. Whole batches only.
 * Stop when stock, operating capital, demand, purse or time runs out. */
export function forge(places: HaulPlace[], wallet: number) {
  const id = "alloy-sheet",
    recipe = keptProducts().get(id)!.recipe!;
  const inputs = Object.entries(recipe.inputs);
  for (const place of places) {
    const to = place.shelves.find((s) => s.offer.definitionId === id);
    const sources = inputs.map(([key]) => giverShelf(place.shelves, key));
    if (!to || sources.some((s) => !s)) continue;
    const price = (n: number) =>
      inputs.reduce((value, [, each], i) => {
        const row = sources[i]!;
        return value + askMany(row, row.quantity, each * n, SHOP_TERMS);
      }, 0);
    const max = Math.min(
      Math.floor(3600 / recipe.seconds),
      ...inputs.map(([, each], i) => Math.floor(sources[i]!.quantity / each)),
    );
    let batches = Math.floor(
      sell(to, max * recipe.output, place.purse).count / recipe.output,
    );
    let low = 0;
    while (low < batches) {
      const middle = Math.ceil((low + batches) / 2);
      if (price(middle) > wallet) batches = middle - 1;
      else low = middle;
    }
    const gross = sell(to, batches * recipe.output, place.purse).credits;
    return { batches, gross, margin: gross - price(batches) };
  }
  return { batches: 0, gross: 0, margin: 0 };
}
