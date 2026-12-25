import { table, t } from "spacetimedb/server";

/** Whether supply ships really fly near players (#1441). No row: they are only scenery at the
 * station, as before. */
export const freighterSwitch = table(
  { name: "freighter_switch" },
  { id: t.string().primaryKey(), on: t.bool() },
);
/** A supply ship that flies near a player, or its wreck. Private. Its goods stay in
 * `station_delivery` until they are on the shelves or lost. Never written per step. */
export const freighter = table(
  {
    name: "freighter",
    indexes: [
      { accessor: "by_delivery", algorithm: "btree", columns: ["deliveryId"] },
    ],
  },
  {
    shipId: t.string().primaryKey(),
    deliveryId: t.string(),
    stationId: t.string(),
    /** The arrival it flies for, as in `station_delivery`. */
    arrivesMicros: t.i64(),
    /** hauling | fleeing | leaving (a depot has its goods) | beaten */
    stage: t.string(),
    stageMicros: t.i64(),
    /** The ship it flees from. */
    threatShipId: t.string(),
    /** Since when it cannot fly; 0: it flies. */
    stuckMicros: t.i64(),
    /** Since when no player has been near; 0: somebody is. */
    aloneMicros: t.i64(),
  },
);
/** What has happened to the ship of one visit, until that visit is over. Private. */
export const freighterTrip = table(
  { name: "freighter_trip" },
  {
    /** The id of the delivery. */
    id: t.string().primaryKey(),
    /** The visit that it is about. */
    arrivesMicros: t.i64(),
    /** For the shops. lost: the ship before this one never came. late: this one was held up. */
    news: t.string(),
    /** JSON of its damage while nobody is near; empty: whole. */
    damage: t.string(),
  },
);
