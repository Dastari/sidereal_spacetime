import { table, t } from "spacetimedb/server";

/** Which vessels are stations that a player owns. Such a vessel never moves; where it stands is its
 * motion row, whose it is its access row. Any number per character. */
export const ownStation = table(
  { name: "own_station", public: false },
  {
    shipId: t.string().primaryKey(),
    /** Non-unique btree index keeping the original accessor name `characterId` so
     * upgrading from `.unique()` migrates in place without wiping rows. */
    characterId: t.string().index("btree"),
    /** As they were called when they placed it. Here, so that the map does not follow every step of them. */
    ownerName: t.string(),
    /** Legacy yard ID. Empty on fabricated stations. */
    soldBy: t.string(),
    createdMicros: t.i64(),
    /** One emergency ascent between periods of full supply. */
    padReserveSpent: t.bool().default(false),
  },
);
/** For the map and the target window: what the caller's own station, a pass, or sight tells them. Its name
 * is on the hull, and the lock says whose it is. */
export const visibleOwnStationProjection = t.row("VisibleOwnStation", {
  shipId: t.string().primaryKey(),
  name: t.string(),
  ownerName: t.string(),
  systemId: t.string(),
  x: t.f64(),
  y: t.f64(),
  heading: t.f64(),
  mine: t.bool(),
  /** The owner has let the caller in. */
  welcome: t.bool(),
});
/** Whom the owner has let in. Only the owner sees them. */
export const ownStationGuestProjection = t.row("OwnStationGuest", {
  id: t.string().primaryKey(),
  shipId: t.string(),
  characterId: t.string(),
  name: t.string(),
  /** May also use the storages and machines. */
  uses: t.bool(),
});
/** What the counter of the yard or helm says about placing or selling a station of one's own. */
export const ownStationOfferProjection = t.row("OwnStationOffer", {
  id: t.string().primaryKey(),
  stationId: t.string(),
  systemId: t.string(),
  /** Origin of the helm preview or the yard taking a station back. */
  x: t.f64(),
  y: t.f64(),
  /** JSON list of what a new station keeps away from (`StationBlock`). */
  blocksJson: t.string(),
  /** Reserved for placement refusals. */
  refusal: t.string(),
  /** Their own station id when selling at a yard; empty when placing a core from a helm. */
  ownId: t.string(),
  pays: t.u64(),
  /** Why it is not taken back now. */
  saleRefusal: t.string(),
});

/** One unread report for an attack, even when several ships joined in. */
export const stationAttackReport = table(
  {
    name: "station_attack_report",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    id: t.string().primaryKey(),
    shipId: t.string(),
    characterId: t.string(),
    startedMicros: t.i64(),
  },
);

export const ownStationAttackProjection = t.row("OwnStationAttack", {
  id: t.string().primaryKey(),
  shipId: t.string(),
  startedMicros: t.i64(),
});
