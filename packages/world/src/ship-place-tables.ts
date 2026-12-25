/** Private rows that repeat slow facts of fast rows, so that views need not read the fast rows
 * (#512). Written only by ship-place.ts and ship-power.ts; the fast rows stay the authority. */
import { table, t } from "spacetimedb/server";

/** In which system a ship is. No row: read `ship_world_motion`. */
export const shipPlace = table(
  { name: "ship_place" },
  {
    shipId: t.string().primaryKey(),
    systemId: t.string(),
  },
);
/** In which map cell its exact position is. Its own row, because a ship in supercruise changes it
 * at every step. Written together with `ship_place`. */
export const shipCell = table(
  { name: "ship_cell" },
  { shipId: t.string().primaryKey(), cellX: t.i64(), cellY: t.i64() },
);
/** Goes up by one in every transaction that writes under its topic; see view-marks.ts. */
export const viewMark = table(
  { name: "view_mark" },
  { id: t.string().primaryKey(), mark: t.u64() },
);
/** Which systems exist. `world_system` also holds the tick of the last movement. */
export const systemPlace = table(
  { name: "system_place" },
  { id: t.string().primaryKey() },
);
/** What is within space discovery distance of a ship with players on it, or in sight of a player
 * on a station (their character id is the observer), as of the last committed step. Ids only, JSON. No row: measure it. */
export const spaceContacts = table(
  { name: "space_contacts" },
  {
    observerId: t.string().primaryKey(),
    systemId: t.string(),
    shipsJson: t.string(),
    /** Of these, the ships whose hatches can be read. */
    nearJson: t.string(),
    /** Bodies that are not on the chart. */
    bodiesJson: t.string(),
  },
);
/** From where the rocks around a ship with players on it are shown: a place the ship had, at most
 * `VICINITY_STEP_M` behind the true one. Rocks stand still, so nothing about them needs every step (#616).
 * No row: read the true position. */
export const shipVicinity = table(
  { name: "ship_vicinity" },
  {
    shipId: t.string().primaryKey(),
    systemId: t.string(),
    x: t.f64(),
    y: t.f64(),
  },
);
/** What the last power solve gave a ship, without its time and its changing figures.
 * No row: read `ship_power_state`. */
export const shipPowerLevel = table(
  { name: "ship_power_level" },
  {
    shipId: t.string().primaryKey(),
    instanceRevision: t.u64(),
    inputHash: t.string(),
    brownout: t.bool(),
    corePowered: t.bool(),
    /** Nothing generated and nothing stored. */
    dark: t.bool(),
    supplyJson: t.string(),
  },
);
