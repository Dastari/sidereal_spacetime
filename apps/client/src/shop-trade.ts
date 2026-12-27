/** What a shop's window says about its stock, from the server's rows (#998). */
import type { ShopTrade } from "@sidereal/canvas-ui/shop-trade";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  SHOP_TERMS,
  DELIVERY_ROUTES,
  type DeliveryRoute,
  SHOP_PRICES,
  supplierOf,
} from "@sidereal/content/shop-economy";
import {
  type ShopOffer,
  shopModels,
  shopOffers,
  STATION_SHOPS,
  type StationShop,
  wareKey,
} from "@sidereal/content/station-shops";
import { lackAt, STATION_TRADE } from "@sidereal/content/station-trade";
import { nameText } from "@sidereal/canvas-ui/kit";
import { bulkOffers } from "@sidereal/sim/station-shops";
import type { DbConnection } from "@sidereal/net";
import {
  parseCargo,
  payMany,
  purseNow,
  routeOf,
} from "@sidereal/sim/station-economy";

/** "in 2 h 10 min". */
export function inTime(ms: number): string {
  const minutes = Math.ceil(ms / 60_000),
    hours = Math.floor(minutes / 60),
    rest = minutes % 60;
  return minutes <= 0
    ? "now"
    : `in ${[hours && `${hours} h`, rest && `${rest} min`].filter(Boolean).join(" ")}`;
}
/** "3 h ago". */
const agoText = (ms: number) =>
  ms < 5 * 60_000
    ? "just now"
    : ms < 3_600_000
      ? `${Math.round(ms / 60_000)} min ago`
      : `${Math.round(ms / 3_600_000)} h ago`;

export interface TradeNow {
  view: ShopTrade;
  /** The ship that is meant, for a tester who calls it. */
  route?: DeliveryRoute;
  stationId?: string;
  /** What another station gives for one kilogram, and how old that is. */
  news(definitionId: string): string | undefined;
  /** Units of one good on that ship. */
  coming(offer: ShopOffer): number;
  origin(offer: ShopOffer): string | undefined;
}
export function tradeOf(
  { db }: DbConnection,
  shop: StationShop,
  left: (offer: ShopOffer) => number,
  now: number,
): TradeNow {
  const offers = shopOffers(shop);
  const routes = new Set(offers.map((o) => routeOf(shop, o)));
  const local = (json: string) =>
    new Map(
      parseCargo(json)
        .filter(([shopId]) => shopId === shop.id)
        .map(([, definitionId, quality, count]) => [
          wareKey({ definitionId, quality }),
          count,
        ]),
    );
  const ships = [...db.visibleStationDeliveries.iter()]
    .filter((d) => routes.has(d.route as DeliveryRoute))
    .sort((a, b) => Number(a.arrivesMicros - b.arrivesMicros))
    .map((d) => ({
      ...d,
      cargo: local(d.goods),
      missing: d.short && local(d.short),
    }));
  const next = ships[0];
  const purse = [...db.visibleStationPurse.iter()][0];
  const sections = [...new Set(offers.map((o) => o.section))].map((name) => {
    const of = offers.filter((o) => o.section === name);
    return {
      name,
      filled:
        of.reduce((sum, o) => sum + Math.min(1, left(o) / o.full), 0) /
        of.length,
    };
  });
  const lacks = bulkOffers(shop).filter(({ definitionId }) =>
      lackAt(shop.planId, definitionId),
    ),
    others = [...(db.visibleTradeNews?.iter() ?? [])];
  return {
    news: (definitionId) => {
      for (const { planId, name, seenMicros, stockJson } of others) {
        const lack = lackAt(planId, definitionId),
          buyer =
            lack &&
            STATION_SHOPS.filter((s) => s.planId === planId)
              .flatMap(bulkOffers)
              .find((o) => o.definitionId === definitionId);
        if (!buyer) continue;
        const { [definitionId]: quantity = 0 } = JSON.parse(
            stockJson,
          ) as Record<string, number>,
          each =
            Number(
              payMany(
                (lack.pays / SHOP_PRICES.pay.empty) * 1_000,
                { ...buyer, quantity },
                1,
                SHOP_TERMS,
              ),
            ) / 1_000;
        return `${nameText(name)} paid ${each.toFixed(1)} a kg ${agoText(now - Number(seenMicros) / 1000)}.`;
      }
    },
    view: {
      captainNews: next?.captainNews,
      lacks: {
        goods: lacks.flatMap(
          (o) => inventoryDefinition(o.definitionId)?.name ?? [],
        ),
        at:
          others.find(({ planId }) =>
            lacks.some(
              (o) => o.definitionId in (STATION_TRADE[planId]?.has ?? {}),
            ),
          )?.name ?? "",
      },
      ship: next && {
        name: DELIVERY_ROUTES[next.route as DeliveryRoute].name,
        when: inTime(Number(next.arrivesMicros) / 1000 - now),
        brings: next.loaded ? next.cargo.size : undefined,
        news:
          next.news === "lost" || next.news === "late" ? next.news : undefined,
      },
      short: shopModels(shop)
        .filter(({ definitionId }) =>
          offers.every((o) => o.definitionId !== definitionId || !left(o)),
        )
        .flatMap((o) => inventoryDefinition(o.definitionId)?.name ?? []),
      wanted: sections
        .filter((s) => s.filled < 0.6)
        .sort((a, b) => a.filled - b.filled)
        .map((s) => s.name),
      purse:
        purse &&
        Number(
          purseNow(purse, BigInt(Math.floor(now * 1000)), SHOP_TERMS).credits,
        ),
    },
    route: next?.route as DeliveryRoute | undefined,
    stationId: next?.stationId,
    coming: (offer) => next?.cargo.get(wareKey(offer)) ?? 0,
    origin: (offer) => {
      const ship = ships.find((d) => d.route === routeOf(shop, offer));
      if (!ship?.missing) return;
      const key = wareKey(offer);
      const reason = ship.missing.has(key)
        ? "store ran out"
        : ship.news === "lost"
          ? "last ship lost"
          : ship.news === "late" && ship.cargo.has(key)
            ? "ship delayed"
            : ship.cargo.has(key)
              ? "on the way"
              : ship.loaded
                ? "not in this load"
                : "awaiting dispatch";
      return supplierOf(offer).name + " · " + reason;
    },
  };
}
