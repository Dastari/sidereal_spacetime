/** Plan stations (#490): where the character stands and how to come and go. */
import {
  STATION_ENTRY_RANGE_M,
  stationDistanceM,
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";

interface StationRow {
  stationId: string;
  planId: string;
  planRevision: number;
  name: string;
  x: number;
  y: number;
  heading: number;
}
export interface StationAction {
  kind: "enter" | "leave";
  stationId: string;
  label: string;
}
/** Metres from an arrival hatch where the way back is offered. */
const HATCH_REACH_M = 4;

/**
 * The stand-in for docking: from a ship near a station, or from beside one of
 * its collars. The server checks both again.
 */
export function stationAction(input: {
  /** Set while the character is on a station. */
  here?: { station: StationRow; deck: number; x: number; y: number };
  ship?: { x: number; y: number };
  stations: readonly StationRow[];
}): StationAction | undefined {
  const { here } = input;
  if (here) {
    const { station: row } = here,
      station = stationStructure(row.planId, row.planRevision);
    const near = station?.plan.berths.some((berth) => {
      if (
        berth.kind !== "collar" ||
        station.rooms.get(berth.room)?.deck !== here.deck
      )
        return false;
      const wing = station.plan.wings.find(({ id }) => id === berth.wing)!,
        [x, y] = wingToStation(wing, berth.at);
      return Math.hypot(x - here.x, y - here.y) <= HATCH_REACH_M;
    });
    return near
      ? {
          kind: "leave",
          stationId: row.stationId,
          label: "Return to your ship",
        }
      : undefined;
  }
  const { ship } = input;
  if (!ship) return undefined;
  const nearest = input.stations
    .map((row) => ({ row, distance: stationDistanceM(row, ship) }))
    .filter(({ distance }) => distance <= STATION_ENTRY_RANGE_M)
    .sort((a, b) => a.distance - b.distance)[0];
  return nearest
    ? {
        kind: "enter",
        stationId: nearest.row.stationId,
        label: `Go to ${nearest.row.name}`,
      }
    : undefined;
}
