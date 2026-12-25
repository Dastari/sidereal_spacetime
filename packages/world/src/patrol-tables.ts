import { table, t } from "spacetimedb/server";

/** The patrol of a station (#1224). No row: this station has none. Private. Written when a ship leaves
 * or comes home, never to count the time. */
export const stationPatrol = table(
  { name: "station_patrol" },
  {
    stationId: t.string().primaryKey(),
    on: t.bool(),
    /** Ships in stock at `stockMicros`. What was built since then follows from the time. */
    stock: t.u32(),
    stockMicros: t.u64(),
  },
);
/** A patrol ship on its way, or its wreck. Private. Written when its stage, the pirate or the part it
 * aims at changes, never per step. */
export const patrolShip = table(
  {
    name: "patrol_ship",
    indexes: [
      { accessor: "by_pirate", algorithm: "btree", columns: ["pirateShipId"] },
      { accessor: "by_helped", algorithm: "btree", columns: ["helpedShipId"] },
    ],
  },
  {
    shipId: t.string().primaryKey(),
    stationId: t.string(),
    /** `PatrolStage` */
    stage: t.string(),
    stageMicros: t.u64(),
    /** The pirate it deals with, or dealt with last. */
    pirateShipId: t.string(),
    /** The ship that needs help. */
    helpedShipId: t.string(),
    /** The part of the pirate it aims at, as in `ship_component_damage`. */
    aimAt: t.string(),
    /** Since when it cannot fly; 0: it flies. */
    stuckMicros: t.u64(),
    /** Since when nobody has been near; 0: somebody is. */
    aloneMicros: t.u64(),
  },
);
/** For everybody aboard the ship that needs help. */
export const ownPatrolNoticeProjection = t.row("PatrolNotice", {
  shipId: t.string().primaryKey(),
  name: t.string(),
  /** `PatrolStage` */
  stage: t.string(),
  stageMicros: t.u64(),
});
