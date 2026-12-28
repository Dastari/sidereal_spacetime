/**
 * "Dock for me" and "Undock for me": a station with docking control flies a ship into the berth it keeps
 * for it, and out of it until it is clear of the others, through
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
  DOCK_PILOT,
  dockCommand,
  dockRun,
  gateAhead,
  undockCommand,
  type DockCommand,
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
export type Definition = Required<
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
  const way = wayAt(ctx, shipId, claim);
  if (!way) return;
  const { x, y } = way.run.fit.pose,
    [goalX, goalY] = stationToWorld(poseOf(way.host), [x, y]);
  return { ...way, claim, x: goalX, y: goalY };
}
/** The gate in the world that a ship at this place has to fly through on its way in, if any. */
export function gateOnTheWay({ host, plan, run }: Way, ship: ShipMotionRow) {
  const at = worldToStation(poseOf(host), [ship.x, ship.y]);
  return gateAhead(plan, run, at)
    ? stationToWorld(poseOf(host), run.gate!.at)
    : undefined;
}
type Way = NonNullable<ReturnType<typeof wayAt>>;
/** A way at something that stands still, which need not be a station with docking control. */
interface Run {
  readonly host: Parameters<typeof poseOf>[0];
  readonly run: DockRun;
}
/** The way between this berth and the turning point in front of it, for this ship. */
function wayAt(
  ctx: Context,
  shipId: string,
  at: { stationId: string; berthId: string },
) {
  const host = ctx.db.stationPlanHost.stationId.find(at.stationId),
    plan = host && stationStructureFor(ctx.db, host)?.plan,
    binding = shipPrefabBinding(ctx.db, shipId),
    profile = binding && shipDockingProfile(binding),
    fit = plan && profile && fitOf(plan, at, profile),
    run = fit && dockRun(plan, fit, binding!.eva.radiusM, profile);
  if (host && run)
    return { host, plan: plan!, run, control: hasDockingControl(plan!) };
}
/** The berth that holds this ship or that it is just leaving, the gate it leaves by, and the place where
 * it is let go. */
export function berthBehind(ctx: Context, shipId: string) {
  const claim = berthClaimOf(ctx.db, shipId),
    way =
      /^(docked|releasing|rising|departing)$/.test(claim?.phase ?? "") &&
      wayAt(ctx, shipId, claim!);
  if (!claim || !way) return;
  const { gate, away } = way.run,
    [x, y] = stationToWorld(poseOf(way.host), away[0]!);
  return {
    ...{ ...way, claim, x, y },
    gate: gate?.bothWays && stationToWorld(poseOf(way.host), gate.at),
  };
}

/** Other ships and rocks near the way, in the station frame. Ships at their berths have their own
 * room, which the way leaves free. */
function inTheWay(
  ctx: Context,
  { host, run }: Run,
  ship: ShipMotionRow,
  solid: readonly RouteObstacle[],
  ignore?: (shipId: string) => boolean,
) {
  const found = [...solid];
  let seen = 0;
  for (const other of shipMotionsIn(ctx.db, ship.systemId)) {
    if (++seen > 128) break;
    if (
      other.shipId === ship.shipId ||
      Math.hypot(other.x - ship.x, other.y - ship.y) > AHEAD_M * 2 ||
      berthHoldsShip(berthClaimOf(ctx.db, other.shipId)?.phase ?? "") ||
      ignore?.(other.shipId)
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
    { motion, at, obstacles } = sightOf(ctx, ahead, ship, definition, solid);
  const towards = (gate: boolean) => {
    const by = (leg?: StationPoint) =>
        dockCommand(run, motion, definition.envelope, leg, gate),
      way = past(run, at, by, obstacles);
    return {
      ...way,
      waits:
        way.waits ||
        (way.command.stage === "in" &&
          obstructed(ctx, host, run.fit, ship.shipId, run.radiusM)),
    };
  };
  const { command, waits, gate } = byGate(ctx, order, towards);
  return {
    ...asked(ahead, ship, motion, definition, command, waits),
    gate: gate && !command.passed,
  };
}
/** The way to the next point, or around whoever stands there. In the gate and at the berth it waits. */
function past<C extends DockCommand>(
  run: DockRun,
  at: StationPoint,
  by: (leg?: StationPoint) => C,
  obstacles: readonly RouteObstacle[],
) {
  const command = by();
  if (!blocked(at, command.to, obstacles)) return { command, waits: false };
  const leg =
    command.stage === "in" ||
    command.stage === "out" ||
    command.stage === "gate"
      ? undefined
      : aroundIt(run, at, command.to, obstacles);
  return { command: leg ? by(leg) : command, waits: !leg };
}
/** The order keeps the gate until the ship is through. Does somebody stand in it, or a while where the
 * ship has to line up for it, then it goes past beside it. */
function byGate<W extends { command: DockCommand; waits: boolean }>(
  ctx: Context,
  { legX, stillMicros }: AutopilotOrder,
  towards: (gate: boolean) => W,
) {
  const gate = legX !== undefined,
    way = towards(gate),
    long =
      stillMicros > 0n &&
      ctx.timestamp.microsSinceUnixEpoch - stillMicros >= DOCK_PILOT.gateMicros;
  return gate &&
    way.waits &&
    way.command.stage !== "out" &&
    (long || way.command.stage === "gate")
    ? { ...towards(false), gate: false }
    : { ...way, gate };
}
/** The same to any place with a way of its own, without the berths of a big station. */
export function flyRun(
  ctx: Context,
  way: Run,
  ship: ShipMotionRow,
  definition: Definition,
  solid: readonly RouteObstacle[],
  by: {
    readonly command: typeof dockCommand;
    readonly ignore: (shipId: string) => boolean;
  },
) {
  const { motion, at, obstacles } = sightOf(
    ...([ctx, way, ship, definition, solid, by.ignore] as const),
  );
  let command = by.command(way.run, motion, definition.envelope),
    waits = blocked(at, command.to, obstacles);
  if (waits && command.stage !== "in" && command.stage !== "out") {
    const leg = aroundIt(way.run, at, command.to, obstacles);
    if (leg) command = by.command(way.run, motion, definition.envelope, leg);
    waits = !leg;
  }
  return asked(way, ship, motion, definition, command, waits);
}
/** The same on the way out. Undefined: the station or its berth is gone. */
export function undockSteering(
  ctx: Context,
  order: AutopilotOrder,
  ship: ShipMotionRow,
  definition: Definition,
  solid: readonly RouteObstacle[],
) {
  const [stationId, berthId] = order.dock.split("/"),
    way = wayAt(ctx, ship.shipId, { stationId: stationId!, berthId: berthId! });
  if (!way) return;
  const { run } = way,
    { motion, at, obstacles } = sightOf(ctx, way, ship, definition, solid),
    // Others that left may still stand there, or on the way to it.
    free = run.away.filter(([x, y]) =>
      obstacles.every((o) => Math.hypot(o.x - x, o.y - y) >= o.radius),
    ),
    away = free.find((to) => !blocked(at, to, obstacles)) ?? free[0];
  const { command, waits, gate } = byGate(ctx, order, (gate) =>
    past(
      ...([run, at] as const),
      (leg) =>
        undockCommand(run, motion, definition.envelope, away, leg, !gate),
      obstacles,
    ),
  );
  return {
    ...asked(way, ship, motion, definition, command, waits),
    ...{ gate, clear: command.clear },
  };
}
/** The ship and what is near its way, in the station frame. */
function sightOf(
  ctx: Context,
  way: Run,
  ship: ShipMotionRow,
  definition: Definition,
  solid: readonly RouteObstacle[],
  ignore?: (shipId: string) => boolean,
) {
  const { vx, vy } = toCenterOfMassMotion(ship, definition.mass),
    motion = motionInStation(poseOf(way.host), { ...ship, vx, vy }),
    at: StationPoint = [motion.x, motion.y];
  return { motion, at, obstacles: inTheWay(ctx, way, ship, solid, ignore) };
}
/** What the physics gets: a velocity and a heading in the world. */
function asked(
  { host }: Run,
  ship: ShipMotionRow,
  motion: ReturnType<typeof motionInStation>,
  definition: Definition,
  command: { vx: number; vy: number; heading: number },
  waits: boolean,
) {
  const station = poseOf(host),
    speed = Math.hypot(command.vx, command.vy),
    most = waits ? 0 : Math.min(1, definition.speed.forward / (speed || 1)),
    [x, y] = rotate([command.vx * most, command.vy * most], station.heading);
  return {
    waits,
    /** It waits, or it does not come from the spot. */
    still:
      waits ||
      (Math.hypot(motion.vx, motion.vy) < 0.15 && Math.abs(ship.omega) < 0.02),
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
