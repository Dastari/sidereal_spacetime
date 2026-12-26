/**
 * Private tables of the large cargo bays (issue #490). Clients read the two filtered views.
 *
 * A crate is always the row in `ship_cargo_container` with its contents. These rows only say what the
 * station does with it, so dropping one of them never loses a crate: it stays at the place it left.
 */
import { table, t } from "spacetimedb/server";

const byStation = {
  accessor: "by_station",
  algorithm: "btree",
  columns: ["stationId"],
} as const;
const byOwner = {
  accessor: "by_owner",
  algorithm: "btree",
  columns: ["owner"],
} as const;

/** The owner gave this crate to the bay: out of the ship, or (`load`) from the station into it. */
export const stationCargoRelease = table(
  { name: "station_cargo_release", indexes: [byStation, byOwner] },
  {
    containerId: t.string().primaryKey(),
    stationId: t.string(),
    bayId: t.string(),
    shipId: t.string(),
    owner: t.identity(),
    load: t.bool(),
    /** Why it still waits: a `CargoWait`. */
    note: t.string(),
    queuedMicros: t.u64(),
    revision: t.u64(),
    /** Empty for beam-only transfers. The server keeps the exact confirmed slot. */
    destination: t.string().default(""),
    craneSpeed: t.f64().default(0),
  },
);

/** A crate in a beam. One crate has one beam, and one emitter holds one crate. */
export const stationBeamJob = table(
  {
    name: "station_beam_job",
    indexes: [
      byStation,
      byOwner,
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
    ],
  },
  {
    containerId: t.string().primaryKey(),
    /** `<stationId>/<emitterId>`. */
    emitterKey: t.string().unique(),
    stationId: t.string(),
    bayId: t.string(),
    emitterId: t.string(),
    shipId: t.string(),
    owner: t.identity(),
    load: t.bool(),
    sizeClass: t.string(),
    /** Seconds along the way out of the hold at `markMicros`; it goes on by `heading` from there. */
    atSeconds: t.f64(),
    markMicros: t.u64(),
    heading: t.i32(),
    startedMicros: t.u64(),
    /** Where it stands in the hold, and the middle of the ship's door, in the station frame. */
    holdX: t.f64(),
    holdY: t.f64(),
    holdZ: t.f64(),
    holdTurn: t.f64(),
    doorX: t.f64(),
    doorY: t.f64(),
    /** Its place in the hold as a row of `ship_cargo_container`. */
    deckId: t.string(),
    deckX: t.f64(),
    deckY: t.f64(),
    deckTurns: t.u8(),
    /** Its slot on the landing zone: lower left corner. */
    slotX: t.f64(),
    slotY: t.f64(),
    slotTurns: t.u8(),
    revision: t.u64(),
    craneSpeed: t.f64().default(0),
  },
);

/** A crate that stands at the station: on the landing zone, on a cargo lift, or in the store. */
export const stationCrate = table(
  {
    name: "station_crate",
    indexes: [
      byStation,
      byOwner,
      { accessor: "by_place", algorithm: "btree", columns: ["place"] },
    ],
  },
  {
    containerId: t.string().primaryKey(),
    stationId: t.string(),
    bayId: t.string(),
    owner: t.identity(),
    /** landing, lift or store. On a lift the crate's row already names the place it goes to. */
    place: t.string(),
    liftId: t.string(),
    /** To the store, when on a lift. */
    down: t.bool(),
    /** When the lift may take it, or has brought it. */
    readyMicros: t.u64(),
    revision: t.u64(),
  },
);

/** Crates that can be seen in a cargo bay: in a beam, or on the landing zone. */
export const visibleStationCargoProjection = t.row("StationCargoStatus", {
  containerId: t.string().primaryKey(),
  stationId: t.string(),
  bayId: t.string(),
  sizeClass: t.string(),
  /** beam, landing or lift. */
  place: t.string(),
  slotX: t.f64(),
  slotY: t.f64(),
  slotTurns: t.u8(),
  /** The way of a crate in a beam, as in `station_beam_job`. */
  emitterId: t.string(),
  holdX: t.f64(),
  holdY: t.f64(),
  holdZ: t.f64(),
  holdTurn: t.f64(),
  doorX: t.f64(),
  doorY: t.f64(),
  atSeconds: t.f64(),
  markMicros: t.u64(),
  heading: t.i32(),
  craneSpeed: t.f64(),
  revision: t.u64(),
});

/** The viewer's own crates at a station's cargo bay, and those they released. */
export const ownStationCargoProjection = t.row("OwnStationCargoStatus", {
  containerId: t.string().primaryKey(),
  stationId: t.string(),
  bayId: t.string(),
  label: t.string(),
  sizeClass: t.string(),
  /** ship, beam, landing, lift or store. */
  place: t.string(),
  released: t.bool(),
  load: t.bool(),
  note: t.string(),
  queuedMicros: t.u64(),
  revision: t.u64(),
});
