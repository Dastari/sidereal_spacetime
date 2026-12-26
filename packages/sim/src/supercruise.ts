import { cruiseBrakeM, CRUISE_BRAKE } from "./afterburner";
import { TRANSIT_SPEED } from "./flight-speeds";
import type { FlightEnvelope } from "./ifcs";
import { MAX_SPACE_COORDINATE_METERS, type SpacePoint } from "./spatial-cells";

export { TRANSIT_SPEED };
export const AUTO_TRANSIT_DISTANCE = 10_000;
/** Ticks a running field survives a pending flight or power solve (300 ms). */
export const TRANSIT_HOLD_TICKS = 6;
const trim = Math.PI / 60;
const dt = 0.05;
/** The farthest a field carries a ship in one step. */
export const TRANSIT_STEP_M = TRANSIT_SPEED * dt;
const THRUST_SECONDS = 3;
export const spoolSeconds = (cruise: number) =>
  cruise >= 199.99 ? 6 : cruise >= 149.99 ? 6.5 : 7;

// Use velocity as the phase clock, so a ship already cruising keeps its
// head start. The field starts gently at the powered drive's local ceiling.
function rampSpeed(speed: number, ceiling: number) {
  if (speed >= TRANSIT_SPEED) return TRANSIT_SPEED;
  if (ceiling <= 0) return 0;
  if (speed < ceiling) {
    const next = speed + (ceiling * dt) / THRUST_SECONDS;
    return next >= ceiling - 1e-8 ? ceiling : next;
  }
  const span = TRANSIT_SPEED - ceiling;
  const progress =
    Math.sqrt((speed - ceiling) / span) +
    dt / (spoolSeconds(ceiling) - THRUST_SECONDS);
  return progress >= 1 - 1e-10 ? TRANSIT_SPEED : ceiling + span * progress ** 2;
}
/** The field runs down in this time from full speed, as it ran up; less from a lower speed. */
export const SPOOL_DOWN_SECONDS = 3;
/** When power, drive or helm are lost it falls together in this time. */
export const DROP_SECONDS = 1;
/** The pilot or the autopilot ends the flight: the field runs down. Every other end falls together. */
export const LET_GO = "Let go";
/** How far the field has run up from ordinary cruise, 0 to 1. Its speed is the square of it. */
const runUp = (speed: number, ceiling: number) =>
  Math.sqrt(Math.max(0, speed - ceiling) / (TRANSIT_SPEED - ceiling));
function runDownSpeed(speed: number, ceiling: number, seconds: number) {
  if (speed <= ceiling) return speed;
  const left = runUp(speed, ceiling) - dt / seconds;
  return left <= 1e-9
    ? ceiling
    : ceiling + (TRANSIT_SPEED - ceiling) * left ** 2;
}
/** Metres until the field is down at ordinary cruise, summed over steps of 50 ms as it is flown. */
export function runDownM(
  speed: number,
  ceiling: number,
  seconds = SPOOL_DOWN_SECONDS,
) {
  const p = runUp(speed, ceiling),
    step = dt / seconds;
  return (
    seconds *
    (ceiling * p +
      (TRANSIT_SPEED - ceiling) * (p ** 3 / 3 + (p * step ** 2) / 6))
  );
}
type Flying = SpacePoint & { vx: number; vy: number; heading: number };
/** The speed from which the HUD says where the ship would stop, m/s. */
const STOP_MARK_MS = 15;
/** Where the ship comes out of supercruise, or to a stand, when the pilot lets go now. `field`: the speed
 * of the running field. In a slide the side jets have to stop the rest.
 * Undefined: too slow for a mark. */
export function letGoPoint(
  { x, y, vx, vy, heading }: Flying,
  ceiling: number,
  push: Pick<FlightEnvelope, "forward" | "reverse" | "left" | "right">,
  field?: number,
): SpacePoint | undefined {
  const ux = -Math.sin(heading),
    uy = Math.cos(heading);
  if (field !== undefined) {
    const m = runDownM(field, ceiling);
    return { x: x + ux * m, y: y + uy * m };
  }
  const speed = Math.hypot(vx, vy);
  if (speed < STOP_MARK_MS) return;
  const ahead = vx * ux + vy * uy,
    right = vx * uy - vy * ux,
    a =
      ahead > 0
        ? cruiseBrakeM(ahead, push.reverse, CRUISE_BRAKE.thrust, ahead / speed)
        : -cruiseBrakeM(-ahead, push.forward, 1, -ahead / speed),
    r =
      Math.sign(right) *
      cruiseBrakeM(
        Math.abs(right),
        right > 0 ? push.left : push.right,
        CRUISE_BRAKE.side,
        Math.abs(right) / speed,
      );
  return { x: x + ux * a + uy * r, y: y + uy * a - ux * r };
}
/** So long before it is too late to brake the pilot is told of a rock, s. */
export const ROCK_WARNING_S = 3;
/** The way of a ship in ordinary flight that has to be free of rocks: to where it stops when the pilot
 * lets go so many seconds from now. */
export function warnedWay(
  ship: Flying,
  ceiling: number,
  push: Parameters<typeof letGoPoint>[2],
  seconds = ROCK_WARNING_S,
): SpacePoint | undefined {
  const stop = letGoPoint(ship, ceiling, push);
  return (
    stop && { x: stop.x + ship.vx * seconds, y: stop.y + ship.vy * seconds }
  );
}
/** Seconds until the pilot has to let go to come out at this place, at full field speed only. Below zero:
 * the ship flies past it. Undefined: it does not lie on the way. */
export function letGoSeconds(
  ship: SpacePoint & { heading: number },
  goal: SpacePoint,
  ceiling: number,
  field: number,
): number | undefined {
  const dx = goal.x - ship.x,
    dy = goal.y - ship.y,
    away = Math.hypot(dx, dy);
  if (
    field < TRANSIT_SPEED ||
    Math.abs(courseError(ship.heading, dx, dy)) > trim
  )
    return;
  return (away - runDownM(field, ceiling)) / field;
}
/** So far ahead a ship has to know what stands in its way. */
export const transitLookM = (speed: number, ceiling: number, reverse: number) =>
  TRANSIT_STEP_M + runDownM(speed, ceiling) + cruiseBrakeM(ceiling, reverse);
export type TransitObstacle = SpacePoint & { radius: number; kind: string };
export type TransitCourse = {
  initialHeading: number;
  goalX?: number;
  goalY?: number;
  speed: number;
};
export function courseError(heading: number, dx: number, dy: number) {
  const d = Math.atan2(-dx, dy) - heading;
  return Math.atan2(Math.sin(d), Math.cos(d));
}
/** Integrate one fixed transit step. The field runs down so early that ordinary brakes stop the ship in
 * front of the first exclusion, and never ends in a jump of speed: `leaves` is the velocity the ship
 * has afterwards. Only what appears too close for that stops it at once: the swept segment always ends
 * before an exclusion, even at 10 km per tick. */
export function transitStep(
  position: SpacePoint & { heading: number },
  course: TransitCourse,
  ceiling: number,
  turn: number,
  radius: number,
  obstacles: readonly TransitObstacle[],
  {
    hold = false,
    ending = "",
    reverse = 0,
  }: {
    /** Keep the current field speed while a drive reading is briefly missing. */
    hold?: boolean;
    /** Why it ends: `LET_GO`, or the emergency in which it falls together. */
    ending?: string;
    /** What the ordinary brakes of the ship can do, m/s². */
    reverse?: number;
  } = {},
) {
  const { x, y } = position;
  // The nearest thing ahead that ends the flight.
  let room = Infinity,
    what = "";
  const limit = (d: number, r: string) => {
    if (d <= room) {
      room = Math.max(0, d);
      what = r;
    }
  };
  let heading =
    course.initialHeading +
    Math.max(
      -trim,
      Math.min(
        trim,
        position.heading - course.initialHeading + turn * trim * dt,
      ),
    );
  let lost = false;
  if (course.goalX !== undefined && course.goalY !== undefined) {
    const dx = course.goalX - x,
      dy = course.goalY - y;
    const angle = courseError(course.initialHeading, dx, dy);
    if (Math.abs(angle) > trim) lost = true;
    else {
      heading = course.initialHeading + angle;
      limit(Math.hypot(dx, dy), "Arrived");
    }
  }
  const ux = -Math.sin(heading),
    uy = Math.cos(heading);
  for (const [p, u] of [
    [x, ux],
    [y, uy],
  ])
    if (u !== 0)
      limit(
        (MAX_SPACE_COORDINATE_METERS - 1000 - Math.sign(u) * p) / Math.abs(u),
        "System edge",
      );
  for (const o of obstacles) {
    const dx = o.x - x,
      dy = o.y - y;
    const along = dx * ux + dy * uy;
    if (along <= 0) continue; // Always allow leaving a well.
    const across = dx * uy - dy * ux;
    const clearance = o.radius + radius;
    if (Math.abs(across) > clearance) continue;
    const entry = along - Math.sqrt(Math.max(0, clearance ** 2 - across ** 2));
    limit(entry - 1, o.kind);
  }
  const down = (seconds: number) =>
    runDownSpeed(course.speed, ceiling, seconds);
  let speed =
    ending && ending !== LET_GO
      ? down(DROP_SECONDS)
      : ending || lost
        ? down(SPOOL_DOWN_SECONDS)
        : hold
          ? course.speed
          : rampSpeed(course.speed, ceiling);
  const travel = (v: number) => ((v + course.speed) * dt) / 2,
    fits = (v: number) =>
      travel(v) +
        runDownM(v, ceiling) +
        cruiseBrakeM(Math.min(v, ceiling), reverse) <=
      room + 1e-6;
  const early = !fits(speed);
  if (early) {
    // The highest speed from which it still ends in time, but never harder than in an emergency.
    let low = Math.min(speed, down(DROP_SECONDS)),
      high = speed;
    if (fits(low))
      for (let i = 0; i < 40; i++) {
        const middle = (low + high) / 2;
        if (fits(middle)) low = middle;
        else high = middle;
      }
    speed = low;
  }
  const crash = room <= travel(speed),
    distance = crash ? room : travel(speed),
    reason = crash
      ? what
      : speed > ceiling
        ? ""
        : ending && ending !== LET_GO
          ? ending
          : early
            ? what
            : lost
              ? "Off course"
              : ending;
  return {
    x: x + ux * distance,
    y: y + uy * distance,
    heading,
    speed: reason ? 0 : speed,
    leaves: crash ? 0 : Math.min(speed, ceiling),
    reason,
  };
}
