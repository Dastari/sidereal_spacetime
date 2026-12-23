/** What the boards of a station say about its berths (#490), from the public view
 * of the docks. A reservation names nobody. */
import type { BerthNow } from "@sidereal/content/station-berth-board";
import { berthInfo } from "@sidereal/sim/station-docking";
import { hostedStation } from "@sidereal/sim/station-structure";

type Host = Parameters<typeof hostedStation>[0] & { stationId: string };
let last: { key: string; list: readonly BerthNow[] } | undefined;

/** The same list as before while nothing on a board has changed. */
export function stationBerthsNow(
  station: Host,
  rows: Iterable<{
    stationId: string;
    berthId: string;
    state: string;
    shipId: string;
  }>,
  /** Name of a ship the player can see. */
  shipName: (shipId: string) => string | undefined,
): readonly BerthNow[] | undefined {
  const plan = hostedStation(station)?.plan;
  if (!plan) return undefined;
  const here = [...rows]
    .filter(({ stationId }) => stationId === station.stationId)
    .map(({ berthId, state, shipId }) => ({
      berthId,
      state,
      shipName: (shipId && shipName(shipId)) || undefined,
    }));
  const key = JSON.stringify([
    station.stationId,
    station.planId,
    station.planRevision,
    here,
  ]);
  if (last?.key !== key) last = { key, list: berthInfo(plan, here) };
  return last.list;
}
