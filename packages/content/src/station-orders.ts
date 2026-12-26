import { tunedRow } from "./economy-factors";
/**
 * Goods that a station asks for because its own shelves lack them (#1438). Nothing here sets a price:
 * an order pays what an empty shelf pays for each kilogram, from the first to the last.
 */
export const STATION_ORDERS = tunedRow(
  "station-orders",
  "Shop orders",
  {
    /** A shelf below this share of a full one is short. */
    shortShare: 0.5,
    /** Orders on the board of one station that nobody has taken. */
    open: 4,
    /** All orders of a station together, taken ones as well, may cost this share of its purse. */
    purseShare: 0.25,
    /** One order fits into one medium crate, in full tens. */
    mostKg: 300,
    stepKg: 10,
    /** Time to bring it, as long as from one supply ship to the next. */
    hours: 6,
    /** One that came too late stands in the log until it is put away, or this long. */
    lateHours: 24,
  },
  {
    shortShare: ["Order below", "share", 0.01, 1, 3],
    open: ["Open orders", "orders", 1, 32],
    purseShare: ["Budget per station", "share", 0.01, 1, 3],
    mostKg: ["Largest order", "kg", 1, 300],
    stepKg: ["Order increment", "kg", 1, 100],
    hours: ["Delivery window", "h", 1, 168],
  },
  false,
);
/** An order in the quest log is `order:<its id>`. */
export const ORDER_QUEST = "order:";
