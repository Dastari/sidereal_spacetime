/** Private tables for ships at station berths (issue #490). Clients read the two filtered views. */
import { table, t } from "spacetimedb/server";

/** One ship's visit to one station: waiting, reserved, held or leaving. */
export const stationBerthClaim = table(
  {
    name: "station_berth_claim",
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    shipId: t.string().primaryKey(),
    stationId: t.string(),
    /** `<stationId>/<berthId>`, or `hold/<shipId>` while the ship waits. */
    berthKey: t.string().unique(),
    berthId: t.string(),
    /** A berth the pilot asked for by name; empty means any. */
    wantedBerthId: t.string(),
    entryId: t.string(),
    /** collar, gate, bay or cargo; empty while the ship waits. */
    kind: t.string(),
    characterId: t.string(),
    phase: t.string(),
    collarM: t.f64(),
    shiftM: t.f64(),
    /** Where the clamps took the ship, and its rest pose, in the station frame. */
    fromX: t.f64(),
    fromY: t.f64(),
    fromVx: t.f64(),
    fromVy: t.f64(),
    fromHeading: t.f64(),
    fromOmega: t.f64(),
    toX: t.f64(),
    toY: t.f64(),
    toHeading: t.f64(),
    moveSeconds: t.f64(),
    /** The collar is all the way out and people may use it. */
    collarOut: t.bool(),
    /** The ship's door was told to open for this visit. */
    doorOpened: t.bool(),
    queuedMicros: t.u64(),
    phaseMicros: t.u64(),
    expiresMicros: t.u64(),
    revision: t.u64(),
  },
);

/** Berths closed by traffic control. No row means open. */
export const stationBerthState = table(
  {
    name: "station_berth_state",
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    key: t.string().primaryKey(),
    stationId: t.string(),
    berthId: t.string(),
    closed: t.bool(),
    revision: t.u64(),
    updatedMicros: t.u64(),
  },
);

export const stationBerthProjection = t.row("StationBerthStatus", {
  key: t.string().primaryKey(),
  stationId: t.string(),
  berthId: t.string(),
  /** closed, or the phase of the ship that has the berth. */
  state: t.string(),
  /** Known once the ship is at the berth; a reservation names nobody. */
  shipId: t.string(),
  collarM: t.f64(),
  shiftM: t.f64(),
  phaseMicros: t.u64(),
  revision: t.u64(),
});

export const ownStationBerthProjection = t.row("OwnStationBerthStatus", {
  shipId: t.string().primaryKey(),
  stationId: t.string(),
  berthId: t.string(),
  entryId: t.string(),
  phase: t.string(),
  kind: t.string(),
  /** Fully extended, after the docked phase has begun. */
  collarOut: t.bool(),
  /** Place in the queue while waiting, from 1. */
  queue: t.u32(),
  collarM: t.f64(),
  shiftM: t.f64(),
  toX: t.f64(),
  toY: t.f64(),
  toHeading: t.f64(),
  moveSeconds: t.f64(),
  phaseMicros: t.u64(),
  expiresMicros: t.u64(),
  revision: t.u64(),
  /** The one berth that was asked for, or empty for any. */
  wantedBerthId: t.string(),
});

/** A hatch that people use as an airlock (issue #772). No row: both doors shut, air inside. */
export const stationHatch = table(
  {
    name: "station_hatch",
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    /** `<stationId>/<berthId>` */
    key: t.string().primaryKey(),
    stationId: t.string(),
    berthId: t.string(),
    /** open, venting, space or filling: `StationAirlockPhase`. */
    phase: t.string(),
    /** out or in */
    direction: t.string(),
    /** Who comes in from space; the others go out together. */
    characterId: t.string(),
    sinceMicros: t.u64(),
    /** Since when nobody keeps the inner door open; 0 while somebody does. */
    clearMicros: t.u64(),
    revision: t.u64(),
  },
);
export const stationHatchProjection = t.row("StationHatchStatus", {
  key: t.string().primaryKey(),
  stationId: t.string(),
  berthId: t.string(),
  phase: t.string(),
  direction: t.string(),
  sinceMicros: t.u64(),
  revision: t.u64(),
});

/**
 * Who may come into a ship's own hangar besides its owner, while the ship is down there. The owner has
 * a row too once they said into which of several hangars they go.
 */
export const hangarGuest = table(
  {
    name: "hangar_guest",
    public: false,
    indexes: [
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    /** `<shipId>/<characterId>` */
    id: t.string().primaryKey(),
    shipId: t.string(),
    characterId: t.string(),
    /** When they chose this hangar at its lock; 0 while they did not. */
    chosenMicros: t.u64(),
  },
);
const hangarGuestName = t.object("HangarGuestName", {
  characterId: t.string(),
  name: t.string(),
});
/** A hangar that the viewer may go into: of a ship of their own, or where they were let in. */
export const ownHangarProjection = t.row("OwnHangarStatus", {
  shipId: t.string().primaryKey(),
  stationId: t.string(),
  berthId: t.string(),
  shipName: t.string(),
  ownerName: t.string(),
  mine: t.bool(),
  /** The lock under this pad leads them into this one. */
  enters: t.bool(),
  /** Who else may go in. Only its owner reads this. */
  guests: t.array(hangarGuestName),
  entryId: t.string(),
  phase: t.string(),
  collarM: t.f64(),
  shiftM: t.f64(),
  toX: t.f64(),
  toY: t.f64(),
  toHeading: t.f64(),
  moveSeconds: t.f64(),
  phaseMicros: t.u64(),
  revision: t.u64(),
});
