/** Firing thrusters of perceived ships from `visible_ship_exhaust`, for the remote exterior renderer
 * (presentation only; the server decides who is perceived). */
import { EXHAUST_LEVELS } from "@sidereal/sim/exhaust-levels";

export interface RemoteExhaustRow {
  shipId: string;
  sources: readonly string[];
  levels: ArrayLike<number>;
  redline: boolean;
}

/** How strong each firing jet of a ship is, 0 to 1, by flight source id. */
export const jetsOfExhaust = (row: RemoteExhaustRow): Map<string, number> =>
  new Map(
    row.sources.map((source, i) => [source, row.levels[i] / EXHAUST_LEVELS]),
  );

export const remoteExhaustByShip = (
  rows: Iterable<RemoteExhaustRow>,
): Map<string, Map<string, number>> =>
  new Map(Array.from(rows, (row) => [row.shipId, jetsOfExhaust(row)]));

/** Ships whose visible firing exhaust is flagged for cruise or overload tint (#398). */
export const remoteRedlineShips = (
  rows: Iterable<RemoteExhaustRow>,
): Set<string> =>
  new Set(Array.from(rows).flatMap((row) => (row.redline ? row.shipId : [])));
