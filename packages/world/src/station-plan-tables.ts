/**
 * Stations whose layout is a pinned plan file (#490). A row only names the plan
 * and its revision; the layout itself is never stored or sent. Live state of
 * other lanes (doors, lifts, stock, berths, drones) refers to `stationId` plus
 * the plan's own ids. Every base table is private.
 */
import { table, t } from "spacetimedb/server";
/** What of space somebody on a station sees (#797): `StationOutlook` as JSON. Written only by the
 * world step (station-outlook.ts). */
export const stationOutlook = table(
  { name: "station_outlook", public: false },
  {
    characterId: t.string().primaryKey(),
    stationId: t.string(),
    outlookJson: t.string(),
  },
);

/** Room membership and sight, without a dependency on every walking step (#1807). */
export const stationSight = table(
  { name: "station_sight", public: false },
  {
    characterId: t.string().primaryKey(),
    stationId: t.string(),
    deck: t.i32(),
    roomId: t.string().optional(),
    stamp: t.string(),
    roomsJson: t.string(),
    /** Rooms (JSON) in which others see this person, and what that holds for (#1858). An empty
     * stamp says: ask the exact position. */
    seenStamp: t.string().default(""),
    seenRoomsJson: t.string().default("[]"),
  },
);

/** A station placed in a system. It never moves. */
export const stationPlanHost = table(
  {
    name: "station_plan_host",
    public: false,
    indexes: [
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
    ],
  },
  {
    /** Also the `shipId` of everyone and everything aboard. */
    stationId: t.string().primaryKey(),
    planId: t.string(),
    planRevision: t.u32(),
    systemId: t.string(),
    name: t.string(),
    factionId: t.string(),
    /** World position of the plan's (0, 0), and the station's turn. */
    x: t.f64(),
    y: t.f64(),
    heading: t.f64(),
    /** off: nobody sees it | testers: only `station_tester` | public |
     * found: whoever has found it, `station_found` */
    stage: t.string(),
    revision: t.u64(),
    updatedMicros: t.u64(),
  },
);
/** Accounts that see a station before it is public. */
export const stationTester = table(
  { name: "station_tester", public: false },
  {
    owner: t.identity().primaryKey(),
    addedMicros: t.u64(),
    visitor: t.bool().default(false),
  },
);
/** Who has found a station of stage "found", or was told of it. The key is the owner and the station. */
export const stationFound = table(
  {
    name: "station_found",
    public: false,
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    key: t.string().primaryKey(),
    stationId: t.string(),
    foundMicros: t.u64(),
  },
);
/** A person on a station. Position is `character.local_x/local_y` in the
 * station frame; `character.ship_id` is the station id. */
export const stationVisit = table(
  {
    name: "station_visit",
    public: false,
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    stationId: t.string(),
    visitId: t.string(),
    deck: t.i32(),
    /** Height of the feet in the station frame; the dock deck is 0. Differs
     * from the deck's own height only on a stair or in a lift. */
    z: t.f64(),
    /** Plan link the person is on, or "". */
    linkId: t.string(),
    returnShipId: t.string(),
    returnX: t.f64(),
    returnY: t.f64(),
    /** Changes when the server puts the body somewhere: arrival, deck change. */
    revision: t.u64(),
    /** In a hangar that each ship has for itself: whose. "" in the part that everybody shares. */
    hangarId: t.string().default(""),
  },
);
export const visibleStationProjection = t.row("StationInView", {
  routes: t.array(
    t.object("StationRouteReport", {
      route: t.string(),
      lastRaid: t.i64(),
      previousRaid: t.i64(),
    }),
  ),
  stationId: t.string().primaryKey(),
  planId: t.string(),
  planRevision: t.u32(),
  systemId: t.string(),
  name: t.string(),
  factionId: t.string(),
  x: t.f64(),
  y: t.f64(),
  heading: t.f64(),
  stage: t.string(),
  revision: t.u64(),
  /** Visual finish only. A player can repaint a station without joining a faction. */
  paint: t.string(),
});
/** What the person may do on the station they are on. No row: a visitor. */
export const ownStationRoleProjection = t.row("StationRole", {
  characterId: t.string().primaryKey(),
  stationId: t.string(),
  /** staff: locks doors and closes gates. */
  role: t.string(),
});
export const ownStationVisitProjection = t.row("StationVisitStatus", {
  characterId: t.string().primaryKey(),
  stationId: t.string(),
  visitId: t.string(),
  deck: t.i32(),
  z: t.f64(),
  linkId: t.string(),
  returnShipId: t.string(),
  revision: t.u64(),
  hangarId: t.string(),
});
