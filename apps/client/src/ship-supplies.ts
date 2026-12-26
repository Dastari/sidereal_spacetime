import { SHOP_TERMS } from "@sidereal/content/shop-economy";
import {
  shipAmmoPrice,
  shipAmmoTypeOf,
} from "@sidereal/content/ship-ammunition";
import { suppliesNow, type SupplyRow } from "@sidereal/sim/station-economy";

/** What the station or depot that a ship lies at still has for it. Undefined: it sells without end. */
export const suppliesAt = (
  place: { planId: string; suppliesJson: string },
  nowMs: number,
) =>
  place.planId
    ? suppliesNow(
        place.planId,
        JSON.parse(place.suppliesJson) as SupplyRow[],
        BigInt(Math.floor(nowMs * 1000)),
        SHOP_TERMS,
      )
    : undefined;

/** What "Buy refill" gives here: the rounds that are missing, as far as the place has them, for the
 * price of those. The server does the same sum. */
export function refillHere(
  quote: number,
  needJson: string,
  supplies: ReadonlyMap<string, number> | undefined,
) {
  if (!supplies) return { quote, price: quote };
  let [here, wanted, price] = [0, 0, 0];
  for (const [id, rounds] of Object.entries(
    JSON.parse(needJson) as Record<string, number>,
  )) {
    const has = Math.min(rounds, supplies.get(id) ?? 0);
    here += has;
    wanted += rounds;
    price += has * shipAmmoPrice(shipAmmoTypeOf(id));
  }
  return here < wanted
    ? { quote, price, short: { here, wanted } }
    : { quote, price: quote };
}
