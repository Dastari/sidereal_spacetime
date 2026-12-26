import { t, table } from "spacetimedb/server";

/** Something of a station that nobody can use now, by id: a room, a door, a stair or a lift. Only what
 * everybody at its door may know. */
export const stationClosedPlace = t.object("StationClosedPlace", {
  place: t.string(),
  /** A `PlaceState` (content, station-panels.ts). */
  why: t.string(),
});
const told = {
  stationId: t.string().primaryKey(),
  /** normal | notice | alert | evacuation */
  level: t.string(),
  /** The level before this one: an evacuation that is over is called off. */
  before: t.string(),
  /** Rooms that no way leads through. */
  danger: t.array(t.string()),
  closed: t.array(stationClosedPlace),
  sinceMs: t.f64(),
  drill: t.bool(),
};
/** What goes on at a station. No row: nothing ever did. Written only when something changes. */
export const stationState = table(
  { name: "station_state", public: false },
  {
    ...told,
    /** Who said so: drill | story | power | developer. Another cannot take it back. */
    by: t.string(),
    /** It ends by itself then; 0: not by itself. */
    untilMs: t.f64(),
  },
);
export const ownStationStateProjection = t.row("OwnStationStateRow", told);
