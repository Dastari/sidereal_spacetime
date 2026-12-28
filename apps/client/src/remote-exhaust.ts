/** Firing thrusters of perceived ships from `visible_ship_exhaust`, for the remote exterior renderer
 * (presentation only; the server decides who is perceived). */
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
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

/** The strongest visible nozzle of a fitting. No plume means no measurement. */
export function thrustByMount(row?: RemoteExhaustRow | null) {
  const output = new Map<string, number>();
  if (row)
    for (const [source, throttle] of jetsOfExhaust(row)) {
      const mount = prefabSourceMountId(source);
      if (!mount || !Number.isFinite(throttle)) continue;
      const id = "mount:" + mount;
      output.set(id, Math.max(output.get(id) ?? 0, throttle));
    }
  return output;
}

export const remoteExhaustByShip = (
  rows: Iterable<RemoteExhaustRow>,
): Map<string, Map<string, number>> =>
  new Map(Array.from(rows, (row) => [row.shipId, jetsOfExhaust(row)]));

/** Ships whose visible firing exhaust is flagged for cruise or overload tint (#398). */
export const remoteRedlineShips = (
  rows: Iterable<RemoteExhaustRow>,
): Set<string> =>
  new Set(Array.from(rows).flatMap((row) => (row.redline ? row.shipId : [])));
