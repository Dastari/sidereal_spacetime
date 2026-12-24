/** Firing thrusters of perceived ships from `visible_actuator_exhaust`, grouped per ship for the
 * remote exterior renderer (presentation only; the server decides who is perceived). */
export interface RemoteExhaustRow {
  shipId: string;
  sourceId: string;
  throttle: number;
  redline?: boolean;
}

export function remoteExhaustByShip(
  rows: Iterable<RemoteExhaustRow>,
): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!Number.isFinite(r.throttle) || r.throttle <= 0) continue;
    let ship = out.get(r.shipId);
    if (!ship) out.set(r.shipId, (ship = new Map()));
    ship.set(r.sourceId, Math.min(1, r.throttle));
  }
  return out;
}

/** Ships whose visible firing exhaust is flagged for cruise or overload tint (#398). */
export function remoteRedlineShips(
  rows: Iterable<RemoteExhaustRow>,
): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    if (r.redline && Number.isFinite(r.throttle) && r.throttle > 0)
      out.add(r.shipId);
  }
  return out;
}
