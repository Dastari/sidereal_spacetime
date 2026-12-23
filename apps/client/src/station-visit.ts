/** The shuttle from a plan station (#772): offered at its berth boards. The server checks it again. */
import { SHUTTLE_LABEL, shuttleStop } from "@sidereal/sim/station-shuttle";
import { hostedStation } from "@sidereal/sim/station-structure";

interface StationRow {
  stationId: string;
  planId: string;
  planRevision: number;
}
export interface StationAction {
  kind: "leave";
  stationId: string;
  label: string;
}
export function stationAction(here: {
  station: StationRow;
  deck: number;
  x: number;
  y: number;
}): StationAction | undefined {
  const plan = hostedStation(here.station)?.plan;
  return plan && shuttleStop(plan, here)
    ? {
        kind: "leave",
        stationId: here.station.stationId,
        label: SHUTTLE_LABEL,
      }
    : undefined;
}
