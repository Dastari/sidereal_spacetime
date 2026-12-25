import { MAX_SPACE_COORDINATE_METERS, type SpacePoint } from "./spatial-cells";

export const TRANSIT_SPEED = 200_000;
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
/** Integrate one fixed transit step. Field speed is never a rigid body velocity.
 * The swept segment ends before the first exclusion, even at 10 km per tick. */
export function transitStep(
  position: SpacePoint & { heading: number },
  course: TransitCourse,
  ceiling: number,
  turn: number,
  radius: number,
  obstacles: readonly TransitObstacle[],
  /** Keep the current field speed while a drive reading is briefly missing. */
  hold = false,
) {
  const { x, y } = position;
  const speed = hold ? course.speed : rampSpeed(course.speed, ceiling);
  let distance = ((speed + course.speed) * dt) / 2;
  let reason = "";
  const limit = (d: number, r: string) => {
    if (d <= distance) {
      distance = Math.max(0, d);
      reason = r;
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
  if (course.goalX !== undefined && course.goalY !== undefined) {
    const dx = course.goalX - x,
      dy = course.goalY - y;
    const angle = courseError(course.initialHeading, dx, dy);
    if (Math.abs(angle) > trim) limit(0, "Off course");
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
  return {
    x: x + ux * distance,
    y: y + uy * distance,
    heading,
    speed: reason ? 0 : speed,
    reason,
  };
}
