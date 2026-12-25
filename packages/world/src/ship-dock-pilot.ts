/**
 * "Dock for me": a station with docking control flies a ship into the berth it keeps for it, through
 * the autopilot of the ship (wiki `Systems/Flight and IFCS`, "Docking control"). The way is worked out in
 * `packages/sim/src/dock-pilot.ts`, the order is held by `ship-autopilot.ts`, and the clamps take the
 * ship by the same rule as a ship flown by hand. This file changes nothing: it looks and advises.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import {
  hasDockingControl,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { routeLeg, type RouteObstacle } from "@sidereal/sim/autopilot";
import {
  crossesRect,
  dockCommand,
  dockRun,
  type DockRun,
} from "@sidereal/sim/dock-pilot";
import { rotate } from "@sidereal/sim/eva";
import { toCenterOfMassMotion } from "@sidereal/sim/flight-frame";
import {
  berthHoldsShip,
  motionInStation,
  stationToWorld,
  worldToStation,
} from "@sidereal/sim/station-docking";
import { nearbyFieldRocksForMover } from "./asteroid-fields";
import type { resolveShipFlightDefinition } from "./construction-flight-resolver";
import type world from "./index";
import type { ShipMotionRow } from "./shared-world";
import type { AutopilotOrder } from "./ship-autopilot-order";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionsIn } from "./ship-motion";
import { berthClaimOf, shipDockingProfile } from "./station-berths";
import { fitOf, obstructed } from "./station-docking";
import { poseOf } from "./station-plan-host";
import { stationStructureFor } from "./station-plans";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Definition = Required<
  Pick<
    ReturnType<typeof resolveShipFlightDefinition>,
    "mass" | "envelope" | "speed"
  >
>;

/** Room it leaves to other ships and rocks beyond both hulls, and how far ahead it looks (m). */
const ROOM_M = 8,
  AHEAD_M = 250;

/** The berth that is kept for this ship, and the way in. */
export function berthAhead(ctx: Context, shipId: string) {
  const claim = berthClaimOf(ctx.db, shipId);
  if (claim?.phase !== "assigned") return;
  const host = ctx.db.stationPlanHost.stationId.find(claim.stationId),
    plan = host && stationStructureFor(ctx.db, host)?.plan,
    binding = shipPrefabBinding(ctx.db, shipId),
    fit = plan && binding && fitOf(plan, claim, shipDockingProfile(binding)),
    run = fit && dockRun(plan, fit, binding.eva.radiusM);
  if (!host || !run) return;
  const [x, y] = stationToWorld(poseOf(host), [run.fit.pose.x, run.fit.pose.y]);
  return { claim, host, run, x, y, control: hasDockingControl(plan) };
}

/** Other ships and rocks near the way, in the station frame. Ships at their berths have their own
 * room, which the way leaves free. */
function inTheWay(
  ctx: Context,
  { host, run }: NonNullable<ReturnType<typeof berthAhead>>,
  ship: ShipMotionRow,
  solid: readonly RouteObstacle[],
) {
  const found = [...solid];
  let seen = 0;
  for (const other of shipMotionsIn(ctx.db, ship.systemId)) {
    if (++seen > 128) break;
    if (
      other.shipId === ship.shipId ||
      Math.hypot(other.x - ship.x, other.y - ship.y) > AHEAD_M * 2 ||
      berthHoldsShip(berthClaimOf(ctx.db, other.shipId)?.phase ?? "")
    )
      continue;
    const theirs = shipPrefabBinding(ctx.db, other.shipId)?.eva.radiusM ?? 30;
    found.push({ ...other, radius: run.radiusM + theirs + ROOM_M });
  }
  const speed = Math.hypot(ship.vx, ship.vy) || 1;
  for (const rock of nearbyFieldRocksForMover(ctx.db, ship.systemId, {
    ...{ id: ship.shipId, x: ship.x, y: ship.y },
    nextX: ship.x + (ship.vx / speed) * AHEAD_M,
    nextY: ship.y + (ship.vy / speed) * AHEAD_M,
    boundRadius: run.radiusM + ROOM_M,
  }))
    found.push({ ...rock, radius: run.radiusM + rock.radius + ROOM_M });
  return found.map(({ x, y, radius }) => {
    const at = worldToStation(poseOf(host), [x, y]);
    return { x: at[0], y: at[1], radius };
  });
}

/** Something stands in front of the ship on its way to this point. */
function blocked(
  from: StationPoint,
  to: StationPoint,
  obstacles: readonly RouteObstacle[],
) {
  const far = Math.hypot(to[0] - from[0], to[1] - from[1]);
  if (far < 0.5) return false;
  const d = [(to[0] - from[0]) / far, (to[1] - from[1]) / far] as const;
  return obstacles.some((o) => {
    const x = o.x - from[0],
      y = o.y - from[1],
      along = x * d[0] + y * d[1];
    return (
      along > 0 &&
      along < Math.min(far, AHEAD_M) + o.radius &&
      Math.abs(x * d[1] - y * d[0]) < o.radius
    );
  });
}

/** What the ship should do in this step. Undefined: its berth is gone. */
export function dockSteering(
  ctx: Context,
  order: AutopilotOrder,
  ship: ShipMotionRow,
  definition: Definition,
  solid: readonly RouteObstacle[],
) {
  const ahead = berthAhead(ctx, ship.shipId);
  if (!ahead || ahead.claim.berthKey !== order.dock) return;
  const { host, run } = ahead,
    station = poseOf(host),
    { vx, vy } = toCenterOfMassMotion(ship, definition.mass),
    motion = motionInStation(station, { ...ship, vx, vy }),
    at: StationPoint = [motion.x, motion.y],
    obstacles = inTheWay(ctx, ahead, ship, solid);
  let command = dockCommand(run, motion, definition.envelope),
    waits = false;
  if (command.stage === "in" || command.stage === "out")
    waits =
      blocked(at, command.to, obstacles) ||
      (command.stage === "in" &&
        obstructed(ctx, host, run.fit, ship.shipId, run.radiusM));
  else if (blocked(at, command.to, obstacles)) {
    const leg = aroundIt(run, at, command.to, obstacles);
    if (leg) command = dockCommand(run, motion, definition.envelope, leg);
    else waits = true;
  }
  const speed = Math.hypot(command.vx, command.vy),
    most = waits ? 0 : Math.min(1, definition.speed.forward / (speed || 1)),
    [x, y] = rotate([command.vx * most, command.vy * most], station.heading);
  return {
    waits,
    /** It waits, or it does not come from the spot. */
    still: waits || (Math.hypot(vx, vy) < 0.15 && Math.abs(ship.omega) < 0.02),
    desired: {
      ...{ vx: x, vy: y },
      heading: (waits ? motion.heading : command.heading) + station.heading,
    },
  };
}
function aroundIt(
  run: DockRun,
  at: StationPoint,
  to: StationPoint,
  obstacles: readonly RouteObstacle[],
): StationPoint | undefined {
  const leg = routeLeg(
    { x: at[0], y: at[1] },
    { x: to[0], y: to[1] },
    obstacles,
  );
  return leg && !crossesRect(at, [leg.x, leg.y], run.around)
    ? [leg.x, leg.y]
    : undefined;
}
