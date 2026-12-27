/** Ships that went on hitting a plan station after its last warning (#490). Private: a pilot sees
 * only the warning for their own ship, through `own_station_warnings`. */
import { table, t } from "spacetimedb/server";

/** A patrol or supply ship must survive long enough to finish the transmission. */
export const shipWitness = table(
  { name: "ship_witness", public: false },
  {
    id: t.string().primaryKey(),
    stationId: t.string(),
    shipId: t.string(),
    witnessId: t.string(),
    due: t.u64(),
    struck: t.string(),
  },
);
export const stationAttacker = table(
  {
    name: "station_attacker",
    public: false,
    indexes: [
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    /** `stationId/shipId`. */
    id: t.string().primaryKey(),
    stationId: t.string(),
    shipId: t.string(),
    /** When it became an attacker. */
    sinceMicros: t.u64(),
    untilMicros: t.u64(),
  },
);
/** What a station has said to a ship that hit it, until it is forgotten. Private: a pilot sees only their own ship's, through `own_station_cautions`. */
export const stationCaution = table(
  {
    name: "station_caution",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    /** `stationId/shipId`. */
    id: t.string().primaryKey(),
    stationId: t.string(),
    shipId: t.string(),
    /** 1: a friendly word, 2: stop, 3: the last warning. */
    step: t.u8(),
    /** When that was said. */
    saidMicros: t.u64(),
    /** The last hit. */
    hitMicros: t.u64(),
    /** What was hit, if it is not the station or a ship at its berth: "supply ship" (#1441). */
    struck: t.string().default(""),
  },
);
export const ownStationCautionProjection = t.row("OwnStationCautionRow", {
  stationId: t.string().primaryKey(),
  shipId: t.string(),
  step: t.u8(),
  saidMicros: t.u64(),
  struck: t.string(),
});
export const ownStationWarningProjection = t.row("StationWarning", {
  stationId: t.string().primaryKey(),
  shipId: t.string(),
  /** The last hit: the server's clock, for the countdown. */
  markMicros: t.u64(),
  /** From here on the guns may shoot. */
  hostileMicros: t.u64(),
  untilMicros: t.u64(),
  /** A gun of the station is switched on. */
  armed: t.bool(),
});
