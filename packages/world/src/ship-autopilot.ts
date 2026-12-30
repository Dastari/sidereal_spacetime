import { mayAboard } from "./ship-crew-access";
/**
 * The autopilot of a ship (wiki `Systems/Flight and IFCS`, "Autopilot"). Whoever may fly the ship
 * gives the order at the helm. From then on the world step steers with the ship's own thrusters,
 * whoever sits where, until one of the reasons below ends it. The rules of flight are the pilot's
 * (`packages/sim/src/autopilot.ts`); the order gives nobody a right to anything.
 */
import { flightComputerOnline, releaseOfflineFlight } from "./flight-computer";
import { isHelmBroken } from "./helm-damage";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  canNavigate,
  freeStop,
  guidance,
  meetingPlace,
  NOBODY_FLIES,
  pastRocks,
  ROCK_ROOM_M,
  routeLeg,
  type RouteObstacle,
  type SolidPlace,
} from "@sidereal/sim/autopilot";
import { DOCK_PILOT, canDockItself } from "@sidereal/sim/dock-pilot";
import {
  GATE_LANE_M,
  gateApproach,
  gateKeepOut,
  gateRadiusM,
  gateToWorld,
  gateWait,
  inGate,
} from "@sidereal/sim/jump-gate";
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import { cruiseBrakeM } from "@sidereal/sim/afterburner";
import { compiledCruiseSpeed } from "@sidereal/sim/flight-definition";
import {
  MAX_SPACE_COORDINATE_METERS,
  SPACE_DISCOVERY_RADIUS_METERS,
} from "@sidereal/sim/spatial-cells";
import { rotate } from "@sidereal/sim/eva";
import { stationHullModel, stationWayOut } from "@sidereal/sim/station-hull";
import { AUTO_TRANSIT_DISTANCE, courseError } from "@sidereal/sim/supercruise";
import { firstRockAhead } from "./rock-ahead";
import { activeCharacterFor } from "./active-character";
import {
  fieldRocksAlong,
  massiveFieldRocksAlong,
  rockInCircle,
  rocksOnTheWay,
} from "./asteroid-fields";
import { isDead } from "./combat-damage";
import type { resolveShipFlightDefinition } from "./construction-flight-resolver";
import type world from "./index";
import * as inputControl from "./input-control";
import { isShipInAnyGate } from "./jump-drive";
import {
  isOwnStation,
  ownStationKnownTo,
  ownStationRadiusM,
  ownStationsIn,
} from "./own-station";
import {
  isShipOutOfFuel,
  pilotHoldsHelm,
  pilotRefusal,
} from "./pilot-intent-guard";
import type { ShipMotionRow } from "./shared-world";
import { ownWorldAdmission } from "./shared-world-views";
import {
  endedOrder,
  endShipAutopilot,
  heldByAutopilot,
  type AutopilotOrder,
} from "./ship-autopilot-order";
import {
  berthAhead,
  berthBehind,
  dockSteering,
  gateOnTheWay,
  undockSteering,
} from "./ship-dock-pilot";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, shipMotionsIn } from "./ship-motion";
import { isRunningDark } from "./ship-running-dark";
import { wakeShip } from "./ship-rest";
import { radiatingStars } from "./star-radiation";
import { harmfulAreas } from "./zones";
import { suspendShipShields } from "./ship-shields";
import { giantById, giantsAlong, sightPastGiants } from "./giant-asteroids";
import { giantKnownTo } from "./giant-discovery";
import { endField } from "./supercruise";
import { berthHoldsShip } from "@sidereal/sim/station-docking";
import { berthClaimOf, isShipClamped } from "./station-berths";
import { leaveStationBerth } from "./station-docking";
import { lockAhead, lockOf, lockSteering } from "./own-station-docking";
import { poseOf, stationKnownTo } from "./station-plan-host";
import { stationStructureFor } from "./station-plans";
import { knownGates, lookOf } from "./transit-gate";
import { STEP_MICROS, stepStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Definition = ReturnType<typeof resolveShipFlightDefinition>;

/** What ends it by itself. Change the numbers and `takenOver`, `missing` and `aboard` below. */
export const AUTOPILOT = {
  /** Wait briefly for a new engine compile, never for lost computer power. */
  lostMicros: 2_000_000n,
  /** Nobody aboard for this long: brake and end. Long enough to reload the page. */
  aloneMicros: 20_000_000n,
  /** Supercruise runs that end early before it gives up, and the pause between them. */
  attempts: 3,
  retryMicros: 1_000_000n,
  /** Braking to a stop takes no longer; then it lets go. */
  stopMicros: 120_000_000n,
  /** Free space it leaves to stations, gates and guard platforms, beyond both hulls. */
  clearanceM: 120,
  /** A leg around something counts as flown this close to its end. */
  legM: 40,
  /** How far beyond its braking distance it looks for rocks and other ships. */
  aheadM: 300,
  /** A ship that is slower than this lies there; a faster one is met where the two ways cross. */
  liesMs: 2,
  /** Still in the same spot after so long, it gives up: something holds the ship. */
  spotM: 15,
  spotMicros: 20_000_000n,
  /** No nearer to its goal after so long, it gives up: it only flies to and fro. */
  nearerM: 50,
  nearerMicros: 180_000_000n,
} as const;

/** Something else has the ship. */
function takenOver(
  ctx: Context,
  shipId: string,
  docked: (ctx: Context, shipId: string) => boolean,
) {
  const { db } = ctx;
  if (isOwnStation(db, shipId)) return "A station stays where it is";
  if (docked(ctx, shipId)) return "Docked";
  if (isShipInAnyGate(db, shipId)) return "A jump gate has the ship";
  const drive = db.shipJumpDrive.shipId.find(shipId);
  if (drive && !["standby", "cooldown"].includes(drive.phase))
    return "The jump drive has the ship";
  const queue = db.shipBuildQueue.shipId.find(shipId);
  // Drones that repair do not stop a flight; drones that change the ship do.
  if (
    queue?.status === "active" &&
    !(JSON.parse(queue.stepsJson) as { repair?: unknown }[]).every(
      (step) => !!step.repair,
    )
  )
    return "The ship is being changed";
  return "";
}
/** What it needs to fly and does not have. */
function missing(
  ctx: Context,
  shipId: string,
  definition: Definition,
  docks: boolean,
) {
  if (isShipOutOfFuel(ctx, shipId)) return "No fuel";
  if (definition.status !== "ready") return "Engines not ready";
  const { computer, envelope, actuators } = definition;
  if (!computer.installed || !computer.powered)
    return "No working helm computer";
  if (docks)
    return canDockItself(envelope) ? "" : "Thrusters missing on one side";
  return canNavigate({
    ...envelope,
    cruiseSpeed: compiledCruiseSpeed(actuators),
  })
    ? ""
    : "Engines missing";
}
function aboard(ctx: Context, shipId: string) {
  for (const person of ctx.db.character.by_ship.filter(shipId))
    if (
      person.connected &&
      !isDead(ctx, person.id) &&
      !ctx.db.evaBody.characterId.find(person.id)
    )
      return true;
  return false;
}

const radiusOf = (db: Context["db"], shipId: string) =>
  shipPrefabBinding(db, shipId)?.eva.radiusM ?? 30;
/** Everything solid that stands still and that the owner knows of, and the radiation of stars. Planets
 * are scenery. A hazard that already holds the ship is ignored so the ship flies directly toward its target. */
function inTheWay(
  db: Context["db"],
  systemId: string,
  shipId: string,
  /** The station it flies into, if any. */
  exceptStation?: string,
  /** Where the ship is now: a radiating star that already holds it is not avoided or pushed out of. */
  ship?: { x: number; y: number },
  /** Where it is and where it wants to: a harmful area that holds one of them cannot be flown round. */
  ends: readonly { x: number; y: number }[] = [],
): (RouteObstacle & SolidPlace)[] {
  const owner = db.ship.id.find(shipId)?.owner;
  if (!owner) return [];
  const own = radiusOf(db, shipId),
    found: (RouteObstacle & SolidPlace)[] = [];
  const add = (at: { x: number; y: number }, theirs: number) =>
    found.push({
      x: at.x,
      y: at.y,
      hullM: theirs,
      radius: own + theirs + AUTOPILOT.clearanceM,
    });
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    if (host.stationId === exceptStation) continue;
    if (host.stage === "off" || !stationKnownTo(db, host, owner)) continue;
    const station = stationStructureFor(db, host);
    if (!station) continue;
    const pose = poseOf(host);
    add(pose, stationHullModel(station).radiusM);
    // Between its wings the straight way may lead into a wall.
    found.at(-1)!.wayOut = (from, goal, outM) => {
      const inside = ({ x, y }: typeof goal) =>
          rotate([x - pose.x, y - pose.y], -pose.heading),
        way = stationWayOut(station, inside(from), inside(goal), own, outM);
      if (!way) return undefined;
      const [dx, dy] = rotate(way, pose.heading);
      return { x: pose.x + dx, y: pose.y + dy };
    };
  }
  for (const gate of knownGates(db, systemId, owner))
    add(gate, gateRadiusM(lookOf(gate)));
  for (const station of ownStationsIn(db, systemId))
    if (
      station.shipId !== shipId &&
      station.shipId !== exceptStation &&
      ownStationKnownTo(db, station.shipId, owner)
    )
      add(station.motion, ownStationRadiusM(db, station.shipId));
  // Explicit rule (#3169): when the ship is already inside a radiating star, do not detour around
  // it, push the goal out of it, or back out to its nearest edge; take the direct route toward the
  // destination while still avoiding real solids and unrelated hazards ahead.
  for (const { x, y, reachM } of radiatingStars(db, systemId))
    if (!ship || Math.hypot(ship.x - x, ship.y - y) > reachM)
      found.push({ x, y, hullM: reachM, radius: own + reachM });
  // Same rule for continuous harmful zones: any zone already containing the ship (or its goal) is
  // skipped, while unrelated harmful zones ahead remain obstacles.
  if (ends.length)
    for (const { x, y, radius } of harmfulAreas(db, systemId, ends))
      found.push({ x, y, hullM: radius, radius: own + radius });
  for (const berth of db.defensePlatformBerth.iter())
    if (
      berth.shipId !== shipId &&
      shipMotionOf<ShipMotionRow>(db, berth.shipId)?.systemId === systemId
    )
      add(berth, radiusOf(db, berth.shipId));
  return found;
}

/** Rocks on the way to this point. On a way that supercruise takes only the massive ones count, and all
 * of them; else every rock that the ship could reach before it can stop. */
function rocksAhead(
  db: Context["db"],
  systemId: string,
  own: number,
  ship: { x: number; y: number },
  to: { x: number; y: number },
  brakeM: number,
): RouteObstacle[] {
  const far = Math.hypot(to.x - ship.x, to.y - ship.y),
    // Those beside the way count too: a leg round one rock may not lead into the next.
    wide = own + 60;
  const rocks =
    far >= AUTO_TRANSIT_DISTANCE
      ? massiveFieldRocksAlong(db, systemId, ship, to, wide)
      : rocksOnTheWay(
          ...([db, systemId, ship, to] as const),
          brakeM + AUTOPILOT.aheadM,
          wide,
        );
  return pastRocks(rocks, own);
}

/** Other ships and wrecks around this place. Those at a berth belong to their station. One that runs
 * dark stays secret until somebody aboard could see it. */
function* shipsNear(
  db: Context["db"],
  ship: ShipMotionRow,
  at: { x: number; y: number },
  reachM: number,
) {
  for (const other of shipMotionsIn<ShipMotionRow>(db, ship.systemId)) {
    const { shipId, x, y } = other;
    if (
      shipId === ship.shipId ||
      Math.hypot(x - at.x, y - at.y) > reachM ||
      isShipClamped(db, shipId) ||
      (Math.hypot(x - ship.x, y - ship.y) > SPACE_DISCOVERY_RADIUS_METERS &&
        isRunningDark(db, shipId))
    )
      continue;
    const lies = Math.hypot(other.vx, other.vy) < AUTOPILOT.liesMs;
    yield { other, lies, hullM: radiusOf(db, shipId) };
  }
}
/** Loose rocks of the system, outside its fields. They drift when something has pushed them. */
function* looseRocksNear(
  db: Context["db"],
  systemId: string,
  at: { x: number; y: number },
  reachM: number,
) {
  for (const other of db.bodyWorldMotion.by_system.filter(systemId)) {
    if (Math.hypot(other.x - at.x, other.y - at.y) > reachM) continue;
    const body = db.systemBody.id.find(other.bodyId);
    if (body?.kind !== "asteroid") continue;
    const lies = Math.hypot(other.vx, other.vy) < AUTOPILOT.liesMs;
    yield { other, lies, hullM: body.radius };
  }
}
/** The same rule as for the rocks of a field, with whatever moves where it will be by then. */
function movingAhead(
  db: Context["db"],
  ship: ShipMotionRow,
  own: number,
  brakeM: number,
) {
  const found: (RouteObstacle & { ship: boolean })[] = [],
    reachM = brakeM + AUTOPILOT.aheadM;
  for (const { other, lies, hullM } of [
    ...shipsNear(db, ship, ship, reachM),
    ...looseRocksNear(db, ship.systemId, ship, reachM),
  ]) {
    const at = lies ? other : meetingPlace(ship, other);
    if (at)
      found.push({
        x: at.x,
        y: at.y,
        radius: hullM + own + ROCK_ROOM_M,
        ship: "shipId" in other,
      });
  }
  return found;
}
const wider = (o: RouteObstacle) => ({ ...o, radius: o.radius + ROCK_ROOM_M });
const OUTSIDE = "Stopped outside the asteroid. Fly in by hand.";
const NO_STOP = "No safe stop outside the asteroid";
function surveyedGiantAt(
  db: Context["db"],
  ship: ShipMotionRow,
  pilot: string,
  at: { x: number; y: number },
  pad = 0,
) {
  return giantsAlong(db, ship.systemId, at, at, pad).some(
    ({ row }) =>
      Math.hypot(at.x - row.x, at.y - row.y) <= row.radius + pad &&
      giantKnownTo(db, ship, pilot, row),
  );
}

/** A free place for this goal, beside whatever the pilot can know stands there.
 * Braking and obstacle avoidance still use the complete server geometry. */
function placeToStop(
  db: Context["db"],
  ship: ShipMotionRow,
  pilot: string,
  wanted: { x: number; y: number },
) {
  const { systemId, shipId } = ship,
    own = radiusOf(db, shipId),
    visible = sightPastGiants(db, systemId, () => ship, true),
    solid: SolidPlace[] = [
      ...inTheWay(db, systemId, shipId, undefined, ship),
      ...keptFree(db, systemId, shipId),
      ...fieldRocksAlong(
        ...([db, systemId, wanted, wanted, own + 100] as const),
      )
        .filter((rock) => {
          const giant = giantById(db, rock.id);
          return giant
            ? giantKnownTo(db, ship, pilot, giant.row)
            : !visible || visible(rock);
        })
        .map(({ x, y, radius }) => ({ x, y, hullM: radius })),
    ];
  for (const { other, lies, hullM } of [
    ...shipsNear(db, ship, wanted, own + 200),
    ...looseRocksNear(db, systemId, wanted, own + 1_000),
  ])
    // Only what the eye reaches: a goal that moves would tell of a far ship nobody has seen. The
    // flight looks again on the way and stops beside whatever lies there (#2098).
    if (
      lies &&
      Math.hypot(other.x - ship.x, other.y - ship.y) <=
        SPACE_DISCOVERY_RADIUS_METERS &&
      (!visible || visible(other))
    )
      solid.push({ x: other.x, y: other.y, hullM });
  return freeStop(ship, wanted, solid, own);
}

/** How each ship gets on with its order. Only remembered, never stored: after a restart it counts anew. */
const progress = new Map<
  string,
  {
    x: number;
    y: number;
    at: bigint;
    left: number;
    near: bigint;
    flown: bigint;
  }
>();
/** A late world step still advances just three 60 Hz physics substeps. Count only
 * steps we actually steer, sampling the position once per second of flight. */
function makesNoWay(order: AutopilotOrder, ship: ShipMotionRow) {
  if (order.stage === "Queueing") {
    progress.delete(ship.shipId);
    return false;
  }
  const old = progress.get(ship.shipId);
  if (!old) {
    if (progress.size >= 512) progress.clear();
    const { x, y } = ship,
      left = Math.hypot(order.goalX - x, order.goalY - y);
    progress.set(ship.shipId, { x, y, at: 0n, left, near: 0n, flown: 0n });
    return false;
  }
  old.flown += STEP_MICROS;
  if (old.flown % 1_000_000n) return false;
  if (Math.hypot(ship.x - old.x, ship.y - old.y) > AUTOPILOT.spotM) {
    old.x = ship.x;
    old.y = ship.y;
    old.at = old.flown;
  }
  const left = Math.hypot(order.goalX - ship.x, order.goalY - ship.y);
  if (left < old.left - AUTOPILOT.nearerM) {
    old.left = left;
    old.near = old.flown;
  }
  return (
    old.flown - old.at >= AUTOPILOT.spotMicros ||
    old.flown - old.near >= AUTOPILOT.nearerMicros
  );
}

/** Where ships come out of the gates. */
function keptFree(db: Context["db"], systemId: string, shipId: string) {
  const owner = db.ship.id.find(shipId)?.owner;
  return owner
    ? knownGates(db, systemId, owner).flatMap((gate) =>
        gateKeepOut(gate, lookOf(gate)),
      )
    : [];
}

/** The gate whose waiting place, before the light, is this goal. */
function gateAhead(
  db: Context["db"],
  systemId: string,
  shipId: string,
  goal: { x: number; y: number },
) {
  const owner = db.ship.id.find(shipId)?.owner,
    away = (at: { x: number; y: number }) =>
      Math.hypot(at.x - goal.x, at.y - goal.y);
  if (!owner) return;
  for (const gate of knownGates(
    db,
    systemId,
    owner,
    (at) => away(at) < gateRadiusM(undefined),
  )) {
    const look = lookOf(gate);
    if (look && away(gateWait(gate, look)) < 1) return { gate, look };
  }
}
/** The next leg to a gate: round it to its front, then up the middle. Undefined: straight to the light.
 * Who finds a ship at the light stops behind it, and behind all that wait there already. */
function gateLeg(
  { gate, look }: NonNullable<ReturnType<typeof gateAhead>>,
  ship: { x: number; y: number },
  solid: readonly RouteObstacle[],
  waiting: readonly (RouteObstacle & { ship?: boolean })[],
): { x: number; y: number; hold?: string } | undefined {
  const wait = gateWait(gate, look),
    to = gateApproach(gate, look, ship);
  if (to.x === wait.x && to.y === wait.y) {
    let place = wait,
      back = look.waitM,
      hold = "Waiting for a turn";
    for (let i = 0; i < waiting.length; i++) {
      const there = waiting.find(
        (o) => Math.hypot(o.x - place.x, o.y - place.y) < o.radius,
      );
      if (!there) break;
      if (!there.ship) hold = "Rock in the gate lane";
      back = there.radius + 1 - inGate(gate, there).along;
      place = gateToWorld(gate, [GATE_LANE_M, -back]);
    }
    return place === wait ? undefined : { ...place, hold };
  }
  // Its own halves are gone round by the legs themselves.
  const others = solid.filter(
    ({ x, y }) => Math.hypot(x - gate.x, y - gate.y) > gateRadiusM(look),
  );
  return routeLeg(ship, to, others) ?? to;
}

const NO_HELM = "The autopilot needs a powered helm";
/** Whoever may fly the ship, at its helm, with nothing else that has the ship. */
function mayOrder(
  ctx: Context,
  sequence: bigint,
  docked: (ctx: Context, shipId: string) => boolean,
) {
  const { db } = ctx,
    actor = pilotAt(ctx, sequence),
    { shipId } = actor,
    motion = shipMotionOf<ShipMotionRow>(db, shipId),
    admission = db.worldAdmission.characterId.find(actor.id);
  if (
    !motion ||
    admission?.shipId !== shipId ||
    admission.systemId !== motion.systemId
  )
    throw new SenderError(NO_HELM);
  if (!pilotHoldsHelm(ctx, actor.id, shipId, true))
    throw new SenderError(pilotRefusal(ctx, actor.id, NO_HELM));
  const taken = takenOver(ctx, shipId, docked);
  if (taken) throw new SenderError(`No autopilot now: ${taken}`);
  // It goes round rocks, and knows no way through tunnels.
  if (giantsAlong(db, motion.systemId, motion, motion, 0).length)
    throw new SenderError("Fly out of the asteroid by hand first");
  return { actor, shipId, motion };
}
function giveOrder(
  ctx: Context,
  { actor, shipId, motion }: ReturnType<typeof mayOrder>,
  goal: { x: number; y: number },
  sequence: bigint,
  rest: Pick<AutopilotOrder, "stage" | "dock"> &
    Partial<Pick<AutopilotOrder, "leaves" | "legX" | "legY" | "reason">>,
) {
  const { db } = ctx;
  // It turns to the new goal when the field it is in has run down.
  if (!endField(db, shipId)) db.shipTransit.shipId.delete(shipId);
  const row: AutopilotOrder = {
    ...{ shipId, active: true, systemId: motion.systemId },
    ...{ goalX: goal.x, goalY: goal.y, legX: undefined, legY: undefined },
    ...{ reason: "", orderedBy: actor.id },
    stageMicros: ctx.timestamp.microsSinceUnixEpoch,
    ...{ attempts: 0, retryMicros: 0n, lostMicros: 0n, aloneMicros: 0n },
    ...{ stillMicros: 0n, leaves: false, ...rest },
  };
  if (db.shipAutopilot.shipId.find(shipId)) db.shipAutopilot.shipId.update(row);
  else db.shipAutopilot.insert(row);
  progress.delete(shipId);
  letGoOfStick(ctx, actor.id, sequence);
  wakeShip(db, shipId);
}

/** Start it, or give it a new goal. Only from the helm, by whoever may fly the ship. */
export function startAutopilot(
  ctx: Context,
  {
    goalX,
    goalY,
    sequence,
  }: { goalX: number; goalY: number; sequence: bigint },
  docked: (ctx: Context, shipId: string) => boolean,
) {
  const order = mayOrder(ctx, sequence, docked),
    { shipId, motion } = order;
  if (
    ![goalX, goalY].every(
      (n) => Number.isFinite(n) && Math.abs(n) <= MAX_SPACE_COORDINATE_METERS,
    )
  )
    throw new SenderError("That point is outside this system");
  // A point inside a station, a rock or another ship, or in the way of a gate: stop beside it.
  const wanted = { x: goalX, y: goalY },
    goal = gateAhead(ctx.db, motion.systemId, shipId, wanted)
      ? wanted
      : placeToStop(ctx.db, motion, order.actor.id, wanted),
    outside = surveyedGiantAt(ctx.db, motion, order.actor.id, wanted);
  if (
    outside &&
    surveyedGiantAt(
      ctx.db,
      motion,
      order.actor.id,
      goal,
      radiusOf(ctx.db, shipId),
    )
  )
    throw new SenderError(NO_STOP);
  giveOrder(ctx, order, goal, sequence, {
    stage: "Aligning",
    dock: "",
    reason: outside ? OUTSIDE : "",
  });
}
/** "Dock for me": the docking control of a station takes the ship into the berth it keeps for it. The
 * same rights as any order; the station decides about the berth as always. */
export function startDocking(
  ctx: Context,
  { sequence }: { sequence: bigint },
  docked: (ctx: Context, shipId: string) => boolean,
) {
  const order = mayOrder(ctx, sequence, docked),
    berth = berthAhead(ctx, order.shipId);
  if (!berth || berth.host.systemId !== order.motion.systemId)
    throw new SenderError("Ask the station for a berth first");
  if (!berth.control)
    throw new SenderError("This station has no docking control");
  const [legX, legY] = gateOnTheWay(berth, order.motion) ?? [];
  giveOrder(ctx, order, berth, sequence, {
    ...{ stage: "Docking", dock: berth.claim.berthKey, legX, legY },
  });
}
/** The same at a station that a player owns, to the lock with the shortest way. */
export function startLockDocking(
  ctx: Context,
  { sequence, stationId }: { sequence: bigint; stationId: string },
  docked: (ctx: Context, shipId: string) => boolean,
) {
  const order = mayOrder(ctx, sequence, docked),
    { dock, ...goal } = lockAhead(ctx, order.actor, order.motion, stationId);
  giveOrder(ctx, order, goal, sequence, { stage: "Docking", dock });
}
/** "Undock for me": the same service on the way out. The station lets the ship go as always, flies it
 * straight out until it is clear of the others, and gives it back to the pilot. */
export function startUndocking(
  ctx: Context,
  { sequence, operationId }: { sequence: bigint; operationId: string },
) {
  // The clamps have the ship, and are about to let go.
  const order = mayOrder(ctx, sequence, () => false),
    berth = berthBehind(ctx, order.shipId);
  if (!berth) throw new SenderError("Your ship is not docked");
  if (!berth.control)
    throw new SenderError("This station has no docking control");
  // Somebody who stopped halfway out may ask again: the station has let go already.
  if (berth.claim.phase === "docked") leaveStationBerth(ctx, { operationId });
  const [legX, legY] = berth.gate || [];
  giveOrder(ctx, order, berth, sequence, {
    ...{ stage: "Undocking", leaves: true, legX, legY },
    dock: `${berth.claim.stationId}/${berth.claim.berthId}`,
  });
}
/** The Stop button at the helm. The ship keeps its way on, as when a pilot lets go. */
export function stopAutopilot(ctx: Context, sequence: bigint) {
  const actor = pilotAt(ctx, sequence);
  if (endShipAutopilot(ctx.db, actor.shipId, "Stopped"))
    letGoOfStick(ctx, actor.id, sequence);
}
function pilotAt(ctx: Context, sequence: bigint) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !inputControl.recordInput(ctx, actor.id, sequence))
    throw new SenderError("Take helm control first");
  const seat = ctx.db.station.shipId.find(actor.shipId);
  if (
    !seat?.operational ||
    seat.occupantId !== actor.id ||
    !mayAboard(
      ctx,
      actor.id,
      actor.shipId,
      "fly",
      ctx.timestamp.microsSinceUnixEpoch,
    ) ||
    isDead(ctx, actor.id)
  )
    throw new SenderError("Occupy the helm first");
  return actor;
}
function letGoOfStick(ctx: Context, characterId: string, sequence: bigint) {
  const input = ctx.db.input.characterId.find(characterId);
  if (input)
    ctx.db.input.characterId.update({
      ...input,
      ...{ sequence, throttle: 0, turn: 0, dx: 0, sprint: false, brake: false },
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
}

/** Slower than this it is as good as at rest: a bump of a parked ship is no reason for an order. */
const DRIFTS = { speedMs: 0.02, turnRad: 0.002 };

/** The orders of this world step, for the physics. */
export function autopilotStep(
  ctx: Context,
  docked: (ctx: Context, shipId: string) => boolean,
  online = (id: string) => flightComputerOnline(ctx, id),
) {
  const { db } = ctx,
    orders = new Map<string, AutopilotOrder>();
  if (db.shipAutopilot.count() > 0n)
    for (const row of [...db.shipAutopilot.by_active.filter(true)]) {
      if (!online(row.shipId)) releaseOfflineFlight(ctx, row.shipId);
      else orders.set(row.shipId, row);
    }
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const save = (row: AutopilotOrder) => {
    db.shipAutopilot.shipId.update(row);
    if (row.active) orders.set(row.shipId, row);
    else orders.delete(row.shipId);
    if (!row.active || row.stage === "Stopping") progress.delete(row.shipId);
    return row;
  };
  const stopping = (order: AutopilotOrder, reason: string) =>
    save({
      ...order,
      ...{ stage: "Stopping", reason, stageMicros: now },
      ...{ legX: undefined, legY: undefined },
    });
  return {
    ordered: (shipId: string) => orders.has(shipId),
    /** It still wants the supercruise field it opened. */
    holdsField: (shipId: string) => {
      const order = orders.get(shipId);
      return !!order && order.stage !== "Stopping";
    },
    /** Nobody flies this ship and it has no order, but it moves: with power, a flight computer and jets
     * on every side it brakes to a stop, as an order of its own. A dead ship drifts on, and one that
     * leaves its berth drifts clear first: at rest there it would keep the berth. */
    leftAlone(ship: ShipMotionRow, definition: Definition) {
      const { shipId, systemId } = ship;
      if (
        (Math.hypot(ship.vx, ship.vy) < DRIFTS.speedMs &&
          Math.abs(ship.omega) < DRIFTS.turnRad) ||
        !online(shipId) ||
        isHelmBroken(db, shipId) ||
        missing(ctx, shipId, definition, false) ||
        missing(ctx, shipId, definition, true) ||
        berthClaimOf(db, shipId)?.phase === "departing" ||
        takenOver(ctx, shipId, docked)
      )
        return;
      const row: AutopilotOrder = {
        ...{ shipId, active: true, systemId, goalX: ship.x, goalY: ship.y },
        ...{ legX: undefined, legY: undefined, stage: "Stopping" },
        ...{ reason: NOBODY_FLIES, orderedBy: "", stageMicros: now },
        ...{ attempts: 0, retryMicros: 0n, lostMicros: 0n, aloneMicros: 0n },
        ...{ dock: "", stillMicros: 0n, leaves: false },
      };
      if (db.shipAutopilot.shipId.find(shipId)) save(row);
      else {
        db.shipAutopilot.insert(row);
        orders.set(shipId, row);
      }
      wakeShip(db, shipId);
      return { throttle: 0, turn: 0, sprint: false };
    },
    /** The controls of this step. Undefined: it has no hand on the ship now. */
    steer(ship: ShipMotionRow, definition: Definition, inField: boolean) {
      let order = orders.get(ship.shipId);
      if (!order) return;
      if (
        isHelmBroken(db, ship.shipId) ||
        (definition.status === "ready" &&
          (!definition.computer.installed || !definition.computer.powered))
      ) {
        save(endedOrder(order, "No working helm computer"));
        return;
      }
      // Doors shut, collar back, or up with the pad: until then it waits.
      if (
        order.leaves &&
        berthHoldsShip(berthClaimOf(db, order.shipId)?.phase ?? "")
      )
        return;
      const { shipId } = order,
        taken =
          ship.systemId !== order.systemId
            ? "The ship is in another system"
            : takenOver(ctx, shipId, docked);
      if (taken) return void save(endedOrder(order, taken));
      const lost = missing(ctx, shipId, definition, !!order.dock);
      if (lost || definition.status !== "ready") {
        if (!order.lostMicros) save({ ...order, lostMicros: now });
        else if (now - order.lostMicros >= AUTOPILOT.lostMicros)
          save(endedOrder(order, lost));
        return;
      }
      if (order.lostMicros) order = save({ ...order, lostMicros: 0n });
      if (order.stage !== "Stopping" && stepStarts(now, 500_000n)) {
        const alone = !aboard(ctx, shipId);
        if (alone !== order.aloneMicros > 0n)
          order = save({ ...order, aloneMicros: alone ? now : 0n });
        if (alone && now - order.aloneMicros >= AUTOPILOT.aloneMicros)
          order = stopping(order, "Nobody aboard");
      }
      const still = { throttle: 0, turn: 0, sprint: false };
      if (order.stage === "Stopping") {
        if (
          (ship.vx === 0 && ship.vy === 0 && ship.omega === 0) ||
          now - order.stageMicros >= AUTOPILOT.stopMicros
        )
          save(endedOrder(order, order.reason));
        return still;
      }
      if (inField) return { throttle: 1, turn: 0, sprint: true };
      if (order.dock) {
        const { dock } = order,
          lock = lockOf(order),
          solid = inTheWay(
            ...([db, ship.systemId, shipId] as const),
            lock?.stationId ?? dock.split("/")[0],
            ship,
          ),
          way = lock
            ? lockSteering(ctx, order, ship, definition, solid)
            : order.leaves
              ? undockSteering(ctx, order, ship, definition, solid)
              : dockSteering(ctx, order, ship, definition, solid);
        if (!way && docked(ctx, shipId))
          return void save(endedOrder(order, "Docked"));
        if (!way && lock) {
          stopping(order, "The lock is no longer free");
          return still;
        }
        if (!way) {
          stopping(order, `Berth ${dock.split("/")[1]} is no longer kept`);
          return still;
        }
        if ("clear" in way && way.clear) {
          stopping(order, "Clear of the station");
          return still;
        }
        const stage = way.waits
            ? "Waiting"
            : order.leaves
              ? "Undocking"
              : "Docking",
          since = way.still ? order.stillMicros || now : 0n;
        if (since && now - since >= DOCK_PILOT.patienceMicros) {
          stopping(order, "The way is blocked");
          return still;
        }
        const passed =
          order.legX !== undefined && "gate" in way && !way.gate
            ? { legX: undefined, legY: undefined }
            : undefined;
        if (since !== order.stillMicros || stage !== order.stage || passed)
          save({ ...order, stage, stillMicros: since, ...passed });
        return { ...still, desired: way.desired };
      }
      // Its last supercruise run ended before the goal.
      const field = db.shipTransit.shipId.find(shipId);
      if (field) db.shipTransit.shipId.delete(shipId);
      if (field && heldByAutopilot(field)) {
        if (field.reason !== "Arrived") {
          if (order.attempts >= AUTOPILOT.attempts) {
            stopping(order, `The way is blocked · ${field.reason}`);
            return still;
          }
          order = save({ ...order, retryMicros: now + AUTOPILOT.retryMicros });
        } else order = save({ ...order, attempts: 0 });
      }
      const goal = { x: order.goalX, y: order.goalY },
        own = radiusOf(db, shipId);
      const retry = order.stage === "Waiting";
      if (retry && !stepStarts(now, AUTOPILOT.retryMicros)) return still;
      if (retry || makesNoWay(order, ship)) {
        const rock = rockInCircle(
          ...([db, ship.systemId, ship, own + ROCK_ROOM_M] as const),
        );
        if (!gateAhead(db, ship.systemId, shipId, goal)) {
          stopping(order, rock ? "A rock is in the way" : "The way is blocked");
          return still;
        }
        // Keep the gate order, brake and plan again from here on the next try.
        const close = movingAhead(db, ship, own, 0).find(
          (o) => Math.hypot(ship.x - o.x, ship.y - o.y) <= o.radius,
        );
        if (!retry || rock || close) {
          const reason =
            rock || (close && !close.ship)
              ? "Rock in the way"
              : close
                ? "Ship in the way"
                : "Rechecking gate approach";
          if (!retry || reason !== order.reason) {
            progress.delete(shipId);
            save({
              ...order,
              stage: "Waiting",
              stageMicros: now,
              reason,
              legX: undefined,
              legY: undefined,
            });
          }
          return still;
        }
        order = save({
          ...order,
          stage: "Aligning",
          stageMicros: now,
          reason: "",
        });
      }
      const envelope = {
        ...definition.envelope,
        cruiseSpeed: compiledCruiseSpeed(definition.actuators),
      };
      const look = () => {
        const { systemId } = ship,
          brakeM = cruiseBrakeM(Math.hypot(ship.vx, ship.vy), envelope.reverse),
          ships = movingAhead(db, ship, own, brakeM),
          near = (to: { x: number; y: number }) => [
            ...rocksAhead(db, systemId, own, ship, to, brakeM),
            ...ships,
          ],
          ahead = near(goal),
          solid = [
            ...inTheWay(db, systemId, shipId, undefined, ship, [ship, goal]),
            ...ahead,
          ],
          gate = gateAhead(db, systemId, shipId, goal),
          outside = !gate && surveyedGiantAt(db, ship, order!.orderedBy, goal);
        // Adjust on first sight of the giant, or when a ship now occupies the goal.
        if (
          !gate &&
          (outside ||
            ships.some(
              (o) => Math.hypot(o.x - goal.x, o.y - goal.y) < o.radius,
            ))
        ) {
          const { x, y } = placeToStop(db, ship, order!.orderedBy, goal);
          if (
            outside &&
            surveyedGiantAt(db, ship, order!.orderedBy, { x, y }, own)
          ) {
            order = stopping(order!, NO_STOP);
            return;
          }
          if (x !== goal.x || y !== goal.y) {
            order = save({
              ...order!,
              goalX: x,
              goalY: y,
              ...(outside
                ? { reason: OUTSIDE, legX: undefined, legY: undefined }
                : {}),
            });
            progress.delete(shipId);
            Object.assign(goal, { x, y });
          }
        }
        const next: { x: number; y: number; hold?: string } | undefined = gate
          ? gateLeg(gate, ship, solid, ahead)
          : routeLeg(ship, goal, solid);
        if (gate) {
          const reason = next?.hold ?? "";
          if (order!.reason !== reason) order = save({ ...order!, reason });
        }
        const { legX, legY } = order!;
        // A leg stays as it is until it is flown or no longer needed. The last one to a gate is flown
        // to its end, so that the bow points at the light.
        const keep =
          legX !== undefined &&
          Math.hypot(legX - ship.x, legY! - ship.y) > AUTOPILOT.legM &&
          // A ship that moves would switch the way round it on and off: it has to be well clear.
          Boolean(next || gate || routeLeg(ship, goal, ships.map(wider)));
        // The leg itself may lead into a rock or a ship that was not in sight before.
        const leg = keep ? { x: legX!, y: legY! } : next,
          round = leg && routeLeg(ship, leg, near(leg));
        if (round) {
          // A ship that moves shifts the way round it a little each time: no new row for that.
          if (
            legX !== undefined &&
            Math.hypot(round.x - legX, round.y - legY!) < 10
          )
            return;
          order = save({ ...order!, legX: round.x, legY: round.y });
          return;
        }
        if (!next && legX === undefined) return;
        if (keep) return;
        if (next?.x !== legX || next?.y !== legY)
          order = save({ ...order!, legX: next?.x, legY: next?.y });
      };
      const checking = stepStarts(now, 200_000n);
      if (checking || retry) look();
      if (order.stage === "Stopping") return still;
      const target = () =>
        order!.legX === undefined ? goal : { x: order!.legX, y: order!.legY! };
      const flown = guidance(ship, target(), envelope);
      // After a field it still flies at cruise and close to its goal: the cruise brakes, not the
      // retro engines alone, which would carry it far beyond.
      const forward =
          ship.vy * Math.cos(ship.heading) - ship.vx * Math.sin(ship.heading),
        left = Math.hypot(target().x - ship.x, target().y - ship.y);
      const steering =
        flown.stage === "Cruising" &&
        (left <= cruiseBrakeM(forward, envelope.reverse) ||
          // A leg around a rock may still leave the current braking path obstructed.
          (checking &&
            forward > SHIP_FLIGHT_SPEED.forward &&
            firstRockAhead(db, ship, definition)) ||
          (order.stage === "Braking" &&
            forward > SHIP_FLIGHT_SPEED.forward * 1.05))
          ? { ...flown, stage: "Braking" as const, throttle: 0, sprint: false }
          : flown;
      if (steering.stage === "Arrived" && order.legX === undefined) {
        stopping(order, order.reason || "Arrived");
        return still;
      }
      // The one leg that it flies to its very end: the queue before a gate.
      const stage = steering.stage === "Arrived" ? "Queueing" : steering.stage;
      const to = target();
      if (
        steering.stage === "Cruising" &&
        now >= order.retryMicros &&
        Math.hypot(to.x - ship.x, to.y - ship.y) >= AUTO_TRANSIT_DISTANCE &&
        Math.abs(courseError(ship.heading, to.x - ship.x, to.y - ship.y)) <
          Math.PI / 60
      ) {
        look();
        const { x, y } = target();
        if (x === to.x && y === to.y) {
          db.shipTransit.insert({
            ...{ shipId, systemId: ship.systemId },
            ...{ characterId: "", connectionId: "" },
            initialHeading: ship.heading,
            ...{ goalX: x, goalY: y, reason: "", holdTicks: 0, ending: "" },
            speed: Math.max(
              0,
              ship.vy * Math.cos(ship.heading) -
                ship.vx * Math.sin(ship.heading),
            ),
          });
          order = save({ ...order, attempts: order.attempts + 1 });
          suspendShipShields(ctx, shipId);
        }
      }
      // The power supply follows cruise at once; the display can wait a second.
      if (
        stage !== order.stage &&
        ((stage === "Cruising") !== (order.stage === "Cruising") ||
          now - order.stageMicros >= 1_000_000n)
      )
        save({ ...order, stage, stageMicros: now });
      const { throttle, turn, sprint } = steering;
      return { throttle, turn, sprint };
    },
  };
}

/** For everybody aboard: where the ship flies by itself, or why it stopped. */
export function ownShipAutopilot(ctx: ReadContext) {
  const admitted = ownWorldAdmission(ctx)[0],
    row = admitted && ctx.db.shipAutopilot.shipId.find(admitted.shipId);
  if (!row || row.systemId !== admitted.systemId) return [];
  const { shipId, active, goalX, goalY, stage, reason } = row,
    hits = ctx.db.shipDefense.shipId.find(shipId);
  return [
    {
      ...{ shipId, active, goalX, goalY, stage, reason },
      struckUntilMicros: active && hits?.attacker ? hits.untilMicros : 0n,
    },
  ];
}
