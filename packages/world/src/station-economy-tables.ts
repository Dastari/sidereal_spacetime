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
    captainTotals: t.string().default(""),
  },
);
/** One design that the yard of a station builds and sells (`@sidereal/sim/station-yard`). */
export const stationYard = table(
  {
    name: "station_yard",
    public: false,
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    /** JSON [stationId, prefabId]. */
    id: t.string().primaryKey(),
    stationId: t.string(),
    prefabId: t.string(),
    /** Finished and for sale. */
    stock: t.u32(),
    /** Material worked into the next one: `{"iron-ingot":120}`. */
    doneJson: t.string(),
    /** JSON list of the goods that the last hour lacked. */
    waitsForJson: t.string(),
    sinceMicros: t.i64(),
  },
);
/** What the caller sees of it at the counter of the yard. */
export const visibleYardShipProjection = t.row("VisibleYardShip", {
  id: t.string().primaryKey(),
  prefabId: t.string(),
  stock: t.u32(),
  /** Kilograms worked into the next one. */
  doneKg: t.u32(),
  waitsForJson: t.string(),
});
/** A ship of the player at this station, as the yard looks at it. */
export const ownYardOfferProjection = t.row("OwnYardOffer", {
  shipId: t.string().primaryKey(),
  name: t.string(),
  berthId: t.string(),
  /** What the yard pays for it when its shops have that much. */
  credits: t.u64(),
  damaged: t.bool(),
  /** Empty crates in its hold, which go with it. */
  crates: t.u32(),
  /** Why the yard does not take it now. */
  refusal: t.string(),
});
/** One shared manifest for the public suppliers. A loading debits all its
 * bins atomically in one write. No history, no row for an unused good. */
export const supplyStock = table(
  { name: "supply_stock", public: false },
  { id: t.string().primaryKey(), stockJson: t.string() },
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
    /** Cargo lines the supplier could not fill. Empty string for legacy visits. */
    short: t.string().default(""),
    /** An actual ship took over this visit, even if it went back to sleep. */
    flown: t.bool().default(false),
    safeTrips: t.u32().default(0),
    robbedLast: t.bool().default(false),
    lastRaid: t.i64().default(0n),
    previousRaid: t.i64().default(0n),
    /** The most recent incident has already funded one job. */
    funded: t.bool().default(false),
  },
);
/** What a station had of the goods that others trade with it (#1441), as its last supply ship saw it. */
export const stationTradeNews = table(
  { name: "station_trade_news", public: false },
  {
    stationId: t.string().primaryKey(),
    /** When the ship left. */
    seenMicros: t.i64(),
    /** JSON {definitionId: units on the shelf}. */
    stockJson: t.string(),
  },
);
/** That, of the other stations, for whoever stands in a shop. */
export const visibleTradeNewsProjection = t.row("VisibleTradeNewsRow", {
  stationId: t.string().primaryKey(),
  planId: t.string(),
  name: t.string(),
  seenMicros: t.i64(),
  stockJson: t.string(),
});
/** Every movement of stock and of the purse, one row for each event. Never changed or deleted. */
export const stationStockChange = table(
  { name: "station_stock_change", public: false },
  {
    /** JSON [stationId, number]. */
    id: t.string().primaryKey(),
    stationId: t.string(),
    /** opening | new-goods | supply | parts | metal | residents | works | yard | ship-called |
     * freighter-lost (its goods are gone) | freighter-late (ref: the arrival it had before) | player-buy | player-sell | ship-buy | developer */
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
/** What somebody changed about a good in developer mode (#876), as factors on the numbers of the game
 * (`@sidereal/content/economy-factors`). A good without a row is as the game was written. */
export const economyFactor = table(
  { name: "economy_factor", public: false },
  {
    definitionId: t.string().primaryKey(),
    price: t.f64(),
    stock: t.f64(),
    swing: t.f64(),
    comes: t.f64(),
    goes: t.f64(),
  },
);
/** One row from the first change on: names the state of those, so that nobody reads them for nothing. */
export const economyState = table(
  { name: "economy_state", public: false },
  {
    id: t.u32().primaryKey(),
    /** The operation that made it. */
    key: t.string(),
    changedMicros: t.i64(),
  },
);
export const visibleEconomyProjection = t.row("VisibleEconomyRow", {
  definitionId: t.string().primaryKey(),
  price: t.f64(),
  stock: t.f64(),
  swing: t.f64(),
});
