import {
  LET_GO,
  runDownM,
  SPOOL_DOWN_SECONDS,
  TRANSIT_SPEED,
} from "@sidereal/sim/supercruise";
import { advanceArrival, endArrival } from "./arrival-flight";
import type { TransitFlight, TransitRow } from "./supercruise";

type Context = Parameters<typeof advanceArrival>[0];

/** The guided destination comes from the authoritative flight. On a manual
 * run wait for release, then use the same run-down curve as the simulation.
 * Never scan arbitrary points along an uncommitted line. */
export function cruiseDestination({
  row,
  ship,
  ceiling,
}: Pick<TransitFlight, "row" | "ship" | "ceiling">) {
  if (row.reason || row.systemId !== ship.systemId) return;
  if (row.ending) {
    if (row.ending !== LET_GO) return;
    const d = runDownM(row.speed, ceiling);
    return {
      x: ship.x - Math.sin(ship.heading) * d,
      y: ship.y + Math.cos(ship.heading) * d,
      seconds: SPOOL_DOWN_SECONDS,
    };
  }
  if (row.goalX === undefined || row.goalY === undefined) return;
  const d = Math.hypot(row.goalX - ship.x, row.goalY - ship.y);
  if (d > 20 * TRANSIT_SPEED) return;
  return {
    x: row.goalX,
    y: row.goalY,
    seconds: Math.max(SPOOL_DOWN_SECONDS, d / TRANSIT_SPEED),
  };
}

export function cruiseArrival(
  ctx: Context,
  flight: TransitFlight,
  update?: TransitRow,
) {
  const { row } = flight;
  const { shipId, systemId } = row;
  const old = ctx.db.shipArrival?.shipId.find(shipId);
  if (old && old.mode !== "cruise") return;
  const target = !update?.reason && cruiseDestination(flight);
  if (!target) {
    if (old) endArrival(ctx, shipId);
    return;
  }
  // Freeze one estimate through run-down, even as the last few metres vary.
  const same =
    old &&
    old.systemId === systemId &&
    (row.ending === LET_GO
      ? Math.hypot(old.x - target.x, old.y - target.y) < 100
      : old.x === target.x && old.y === target.y);
  const phase = same
    ? {
        phaseStartedAtMicros: old.startMicros,
        phaseDurationMicros: old.plannedMicros,
      }
    : {
        phaseStartedAtMicros: ctx.timestamp.microsSinceUnixEpoch,
        phaseDurationMicros: BigInt(Math.round(target.seconds * 1e6)),
      };
  advanceArrival(
    ctx,
    shipId,
    "cruise",
    systemId,
    same ? old.x : target.x,
    same ? old.y : target.y,
    phase,
  );
}
