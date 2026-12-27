import {
  DELIVERY_ROUTES,
  ROUTE_SAFETY as settings,
  type DeliveryRoute,
} from "@sidereal/content/shop-economy";
import { DELIVERY_SHIP } from "./station-delivery-ship";

type History = { lastRaid: bigint; previousRaid: bigint };
const HOUR = 3_600_000_000n;
/** Two incidents suffice. A second one keeps the route dangerous until the older one expires. */
export function routeDanger(row: History, now: bigint) {
  const recent = (at: bigint, hours: number) =>
    at > 0n && now >= at && now - at < BigInt(hours) * HOUR;
  if (!settings.enabled || !recent(row.lastRaid, settings.memoryHours))
    return "Quiet";
  return recent(row.lastRaid, settings.dangerHours) ||
    recent(row.previousRaid, settings.memoryHours)
    ? "Dangerous"
    : "Watched";
}

/** Shared forecast at the counter. The reducer checks again with server time and money. */
export function routeOffer(
  row: History & {
    route: string;
    funded: boolean;
    arrivesMicros: bigint;
    loaded: boolean;
  },
  escort: boolean,
  now: bigint,
  purse: bigint,
) {
  if (row.funded || routeDanger(row, now) === "Quiet") return;
  const credits = escort ? settings.escort : settings.patrol;
  if (BigInt(credits) > purse) return;
  const seconds = Number(row.arrivesMicros - now) / 1e6;
  if (
    escort &&
    (!row.loaded ||
      seconds <= DELIVERY_SHIP.noticeSeconds ||
      seconds > settings.escortMinutes * 60)
  )
    return;
  const ship = DELIVERY_ROUTES[row.route as DeliveryRoute].name;
  const twice =
    row.previousRaid > 0n &&
    now - row.previousRaid < BigInt(settings.memoryHours) * HOUR;
  const reason = twice
    ? `Two ${ship.toLowerCase()}s robbed in ${settings.memoryHours} h.`
    : `${ship} robbed in the last ${settings.memoryHours} h.`;
  return { reason, credits };
}
