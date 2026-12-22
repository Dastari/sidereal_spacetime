/** The E prompt at a station's outside airlocks (#490). The server checks all of it again. */
import {
  STATION_AIRLOCK,
  airlockFromInside,
  airlockFromOutside,
} from "@sidereal/sim/station-airlock";
import { hostedStation } from "@sidereal/sim/station-structure";

interface StationRow {
  stationId: string;
  planId: string;
  planRevision: number;
  systemId: string;
  name: string;
  x: number;
  y: number;
  heading: number;
}
export interface StationAirlockAction {
  kind: "airlock";
  stationId: string;
  label: string;
}
export function stationAirlockAction(input: {
  stations: Iterable<StationRow>;
  /** Set while the character walks on a station. */
  here?: { station: StationRow; deck: number; x: number; y: number };
  /** Set while they float in space. */
  body?: { systemId: string; x: number; y: number; vx: number; vy: number };
  /** They wear everything a space suit needs. */
  suited: boolean;
}): StationAirlockAction | undefined {
  const { here, body, suited } = input;
  const action = (row: StationRow, label: string): StationAirlockAction => ({
    kind: "airlock",
    stationId: row.stationId,
    label,
  });
  if (body) {
    for (const row of input.stations) {
      const plan = row.systemId === body.systemId && hostedStation(row)?.plan;
      if (!plan || !airlockFromOutside(plan, row, body)) continue;
      return action(
        row,
        Math.hypot(body.vx, body.vy) > STATION_AIRLOCK.maxSpeedMs
          ? "Slow down to use the airlock"
          : `Go into ${row.name}`,
      );
    }
    return;
  }
  const plan = here && hostedStation(here.station)?.plan;
  if (!plan || !airlockFromInside(plan, here)) return;
  return action(
    here.station,
    suited ? "Go out into space" : "Airlock: put on a sealed space suit first",
  );
}
