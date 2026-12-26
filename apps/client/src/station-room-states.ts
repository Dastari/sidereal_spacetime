/** What the map says of a room (#1816, #1808): the same as the sign at its door, and no more. The
 * server tells it to whoever is on the station, and says nothing about staff rooms. */
import type { StationMapRoomState } from "@sidereal/canvas-ui/station-map";
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  PLACE_LOOKS,
  worstPlace,
  type PlaceState,
} from "@sidereal/content/station-panels";
import type { DbConnection } from "@sidereal/net";
import { hostedStation } from "@sidereal/sim/station-structure";
import type { StationSpot } from "./station-arena";

/** The row of `own_station_state`. */
interface StateRow {
  readonly level: string;
  readonly danger: readonly string[];
  readonly closed: readonly { readonly place: string; readonly why: string }[];
}
const ICONS: Partial<Record<PlaceState, StationMapRoomState["icon"]>> = {
  "in-use": "clock",
  closed: "close",
  "no-power": "bolt",
  locked: "lock",
  cycling: "refresh",
  "no-air": "oxygen",
  danger: "warning",
};
const known = new WeakMap<StateRow, ReadonlyMap<string, StationMapRoomState>>();

/** Rooms in a state worth a mark, made once for each row: the map asks in every frame. */
export function stationRoomStates(
  row: StateRow | undefined,
  plan: StationPlan,
) {
  if (!row) return undefined;
  const old = known.get(row);
  if (old) return old;
  const why = new Map(row.closed.map(({ place, why }) => [place, why])),
    danger = new Set(
      row.level === "alert" || row.level === "evacuation" ? row.danger : [],
    ),
    states = new Map<string, StationMapRoomState>();
  for (const { id } of plan.rooms) {
    const doors = plan.doors.filter(
        ({ a, b, kind }) => kind !== "window" && (a === id || b === id),
      ),
      found: PlaceState[] = [],
      own = why.get(id);
    if (own)
      found.push(Object.hasOwn(ICONS, own) ? (own as PlaceState) : "closed");
    // One locked door does not lock a room that has another.
    if (doors.length && doors.every((door) => why.get(door.id) === "locked"))
      found.push("locked");
    if (danger.has(id)) found.push("danger");
    const state = worstPlace(found),
      icon = ICONS[state],
      { word, color } = PLACE_LOOKS[state];
    if (icon)
      states.set(id, {
        icon,
        color,
        label: word[0] + word.slice(1).toLowerCase(),
      });
  }
  known.set(row, states);
  return states;
}

/** Of the station the player walks on. */
export function roomStatesHere(
  db: Pick<DbConnection["db"], "ownStationState">,
  spot: StationSpot | undefined,
) {
  const station = spot && hostedStation(spot.station);
  if (!station) return undefined;
  for (const row of db.ownStationState.iter())
    if (row.stationId === spot.station.stationId)
      return stationRoomStates(row, station.plan);
}
