/** The shop economy of a station (#997): the purse of its shops, the ships that bring goods, and
 * the record of every movement. All tables are private. */
import { table, t } from "spacetimedb/server";

/** One row for each station with shops. It exists from the moment the shelves were set up. */
export const stationEconomy = table(
  { name: "station_economy", public: false },
  {
    stationId: t.string().primaryKey(),
    /** What the shops can pay to players, credits. */
    purse: t.u64(),
    /** Up to when the daily money has been counted. */
    purseMicros: t.i64(),
    /** Movements so far: the number in the id of the latest record. */
    movements: t.u64(),
    /** Which goods have a shelf row, as `goodsKey` names them. A release with new goods changes it. */
    goodsKey: t.string().default(""),
  },
);
/** The next visit of one ship. */
export const stationDelivery = table(
  { name: "station_delivery", public: false },
  {
    /** JSON [stationId, route]. */
    id: t.string().primaryKey(),
    stationId: t.string(),
    route: t.string(),
    arrivesMicros: t.i64(),
    /** False until the ship has left with its goods. */
    loaded: t.bool(),
    /** JSON list of [shopId, definitionId, quality, count]. */
    goods: t.string(),
  },
);
/** Every movement of stock and of the purse, one row for each event. Never changed or deleted. */
export const stationStockChange = table(
  { name: "station_stock_change", public: false },
  {
    /** JSON [stationId, number]. */
    id: t.string().primaryKey(),
    stationId: t.string(),
    /** opening | new-goods | supply | parts | ship-called | player-buy | player-sell */
    kind: t.string(),
    /** The character who bought or sold, the account that called the ship, or empty. */
    actorId: t.string(),
    /** The receipt of the sale or the visit of the ship. */
    ref: t.string(),
    /** JSON list of [shopId, definitionId, quality, change, left]. What the station made of its
     * basics since the last change is a line of its own with `made` at the end. `left` is null for
     * goods that got no shelf. */
    goods: t.string(),
    /** Change of the purse by this event, and what it held after it. The money that comes in
     * over the day is only in the second. */
    purseDelta: t.i64(),
    purse: t.u64(),
    createdMicros: t.i64(),
  },
);
