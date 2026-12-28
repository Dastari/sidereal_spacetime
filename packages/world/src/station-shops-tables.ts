/**
 * Live state of station shops (#490, #244). What a shop carries and asks is
 * content (`@sidereal/content/station-shops`). All base tables are private.
 */
import { table, t } from "spacetimedb/server";

/** What is on each shelf of the shops (#997). */
export const stationShopStock = table(
  {
    name: "station_shop_stock",
    public: false,
    indexes: [
      { accessor: "by_shop", algorithm: "btree", columns: ["shopKey"] },
    ],
  },
  {
    /** JSON [stationId, shopId, definitionId, quality]. */
    id: t.string().primaryKey(),
    /** JSON [stationId, shopId]. */
    shopKey: t.string(),
    definitionId: t.string(),
    quality: t.string(),
    quantity: t.u32(),
    /** Basics: since when the station fills up its reserve. */
    sinceMicros: t.i64(),
  },
);
/** A shop somebody shut (or opened again). */
export const stationShopState = table(
  { name: "station_shop_state", public: false },
  {
    /** JSON [stationId, shopId]. */
    shopKey: t.string().primaryKey(),
    open: t.bool(),
    changedBy: t.string(),
    updatedMicros: t.i64(),
  },
);
/** Last explicit selection, scoped to one character at one station (#2131). */
export const stationDeliveryChoice = table(
  { name: "station_delivery_choice", public: false },
  { id: t.string().primaryKey(), shipId: t.string() },
);
/** Heavy goods that were paid for and wait at the Freight exchange. */
export const stationFreight = table(
  {
    name: "station_freight",
    public: false,
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    /** JSON [characterId, stationId, definitionId, quality]. */
    id: t.string().primaryKey(),
    characterId: t.string(),
    stationId: t.string(),
    definitionId: t.string(),
    /** Goods are not items yet while they wait; this is what they become. */
    quality: t.string(),
    quantity: t.u32(),
    updatedMicros: t.i64(),
    grade: t.u8().default(1),
  },
);
/** Marks `station_freight` rows that hold crafted units so withdrawing keeps the #1081 resale cap. */
export const stationFreightOrigin = table(
  { name: "station_freight_origin", public: false },
  {
    /** Matches `station_freight.id`. */
    freightId: t.string().primaryKey(),
    source: t.string(),
    /** Units of the row that were crafted (#2287). 0 in a row from before that: all of them. */
    crafted: t.u32().default(0),
    /** Mined or recovered units. The remaining units are shop stock. */
    salvaged: t.u32().default(0),
  },
);
export const ownStationFreightProjection = t.row("OwnFreightGoods", {
  id: t.string().primaryKey(),
  stationId: t.string(),
  definitionId: t.string(),
  quality: t.string(),
  quantity: t.u32(),
  grade: t.u8(),
});
/** A shop this player can be served at. */
export const visibleStationShopProjection = t.row("VisibleStationShop", {
  id: t.string().primaryKey(),
  stationId: t.string(),
  planId: t.string(),
  shopId: t.string(),
  open: t.bool(),
  /** This player tests the station and may ask for test credits. */
  testCredits: t.bool(),
});
export const visibleShopShelfProjection = t.row("VisibleShopShelf", {
  id: t.string().primaryKey(),
  shopId: t.string(),
  definitionId: t.string(),
  quality: t.string(),
  quantity: t.u32(),
  sinceMicros: t.i64(),
});
/** The purse of the shops here. */
export const visibleStationPurseProjection = t.row("ShopPurse", {
  stationId: t.string().primaryKey(),
  credits: t.u64(),
  sinceMicros: t.i64(),
});
/** The next visit of a ship that brings goods. */
export const visibleStationDeliveryProjection = t.row(
  "VisibleStationDelivery",
  {
    id: t.string().primaryKey(),
    stationId: t.string(),
    route: t.string(),
    arrivesMicros: t.i64(),
    loaded: t.bool(),
    /** JSON list of [shopId, definitionId, quality, count], only for the shops in this room. */
    goods: t.string(),
    /** lost: the ship before this one never came (#1441). late: this one was held up. */
    news: t.string(),
    captainNews: t.string(),
    captainDueMicros: t.i64(),
    lastRaid: t.i64(),
    previousRaid: t.i64(),
    funded: t.bool(),
    /** JSON list: the kinds of goods for all shops of the station, most first, for the board (#1438). */
    brings: t.string(),
    /** Unfilled lines for the shops in this room only. */
    short: t.string(),
  },
);
/** Goods in the docked ships of the caller that shops buy (#1241). */
export const ownCargoResaleOfferProjection = t.row("OwnCargoResaleOffer", {
  itemId: t.string().primaryKey(),
  shipId: t.string(),
  containerName: t.string(),
  definitionId: t.string(),
  quality: t.string(),
  /** Before the state of the shelf. */
  credits: t.u64(),
  /** Why it cannot be sold from there; empty on the cargo grid. */
  refusal: t.string(),
});
/** Ore and metal that the caller has here, in the docked ships and on them, by the kilogram (#924). */
export const ownBulkOfferProjection = t.row("OwnBulkOffer", {
  definitionId: t.string().primaryKey(),
  /** What can be sold now. */
  quantity: t.u32(),
  /** Where it lies when none of it is on a cargo grid; empty otherwise. */
  refusal: t.string(),
  /** Room for more of it in crates on the cargo grid, when a shop here sells it (#1441). */
  room: t.u32(),
});
/** What something the player carries is worth to a shop. It pays a share of that, by what is on its
 * shelf; the browser works that out by the same rule. */
export const ownResaleOfferProjection = t.row("OwnResaleOffer", {
  itemId: t.string().primaryKey(),
  credits: t.u64(),
});
