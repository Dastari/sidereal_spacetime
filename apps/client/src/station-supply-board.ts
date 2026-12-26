/** What the board of a station says about its supply ships (#1438), from the server's rows. */
import type { SupplyNow } from "@sidereal/content/station-supply-board";
import {
  DELIVERY_ROUTES,
  type DeliveryRoute,
} from "@sidereal/content/shop-economy";
import { inTime } from "./shop-trade";

let last: { key: string; list: readonly SupplyNow[] } | undefined;
/** The next ships, the first to come on top. The same list as before while no word on it changes. */
export function stationSuppliesNow(
  rows: Iterable<{
    route: string;
    arrivesMicros: bigint;
    loaded: boolean;
    news: string;
    brings: string;
  }>,
  now: number,
): readonly SupplyNow[] {
  const list = [...rows]
      .sort((a, b) => (a.arrivesMicros < b.arrivesMicros ? -1 : 1))
      .map(({ route, arrivesMicros, loaded, news, brings }): SupplyNow => ({
        route: route as DeliveryRoute,
        name: DELIVERY_ROUTES[route as DeliveryRoute].name,
        when: inTime(Number(arrivesMicros) / 1000 - now),
        ...((news === "lost" || news === "late") && { news }),
        ...(loaded && { brings: JSON.parse(brings) as string[] }),
      })),
    key = JSON.stringify(list);
  if (last?.key !== key) last = { key, list };
  return last.list;
}
