/** Ships that fired near a plan station or hit it (#490). Private: a pilot sees
 * only the warning for their own ship, through `own_station_warnings`. */
import { table, t } from "spacetimedb/server";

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
    /** First offence of this fight. */
    sinceMicros: t.u64(),
    untilMicros: t.u64(),
  },
);
/** Ships that were warned of a stray shot near a station, for as long as a second one would count.
 * Private: a pilot sees only their own ship's, through `own_station_cautions`. */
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
    warnedMicros: t.u64(),
  },
);
export const ownStationCautionProjection = t.row("OwnStationCautionRow", {
  stationId: t.string().primaryKey(),
  shipId: t.string(),
  warnedMicros: t.u64(),
});
export const ownStationWarningProjection = t.row("StationWarning", {
  stationId: t.string().primaryKey(),
  shipId: t.string(),
  /** The last offence: the server's clock, for the countdown. */
  markMicros: t.u64(),
  /** From here on the guns may shoot. */
  hostileMicros: t.u64(),
  untilMicros: t.u64(),
  /** A gun of the station is switched on. */
  armed: t.bool(),
});
