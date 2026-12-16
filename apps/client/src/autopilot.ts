import { gameplayIntent } from "@sidereal/canvas-ui";
import { CRUISE_SPEED_FACTOR, straightCruise } from "@sidereal/sim/ifcs";
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";

type Fix = { x: number; y: number };
type Motion = Fix & { heading: number; omega: number; vx: number; vy: number };
export type RouteStage =
  "Aligning" | "Cruising" | "Approach" | "Braking" | "Arrived";
export const cruiseSpeed = SHIP_FLIGHT_SPEED.forward * CRUISE_SPEED_FACTOR;

/** Point-to-point pilot inputs only. Physics and the seat lease stay on the server. */
export function guidance(ship: Motion, goal: Fix, deceleration: number) {
  const dx = goal.x - ship.x,
    dy = goal.y - ship.y;
  const distance = Math.hypot(dx, dy);
  const speed = Math.hypot(ship.vx, ship.vy);
  const drift = Math.atan2(-dx, dy) - ship.heading;
  const error = Math.atan2(Math.sin(drift), Math.cos(drift));
  const command = (
    stage: RouteStage,
    turn = 0,
    throttle = 0,
    sprint = false,
  ) => ({ stage, turn, throttle, sprint });
  if (
    !Number.isFinite(distance + speed + error + ship.omega + deceleration) ||
    deceleration <= 0
  )
    return command("Braking");
  if (distance < 4) return command(speed < 0.45 ? "Arrived" : "Braking");
  const turn = Math.max(-1, Math.min(1, error * 1.55 - ship.omega * 0.39));
  // Settle accurately before spooling up. Close in, tolerate a small cross-track
  // error so the pilot never chases a moving bearing directly over the mark.
  const tolerance =
    speed < 2 && distance > 50 ? 0.003 : Math.max(0.018, 1.5 / distance);
  if (Math.abs(error) > tolerance || Math.abs(ship.omega) > 0.033)
    return command("Aligning", turn);
  // Reserve margin for sampling delay and lateral correction. Throttle is a fraction
  // of the currently requested velocity envelope, never an impulse.
  const wanted = Math.min(
    cruiseSpeed,
    Math.sqrt(0.92 * Math.min(8, deceleration) * Math.max(0, distance - 2)),
    (distance - 1) * 0.56,
  );
  if (
    wanted > SHIP_FLIGHT_SPEED.forward &&
    straightCruise(ship, { sprint: true, turn: 0, throttle: 1 })
  )
    return command("Cruising", 0, wanted / cruiseSpeed, true);
  return command(
    "Approach",
    0,
    Math.min(1, wanted / SHIP_FLIGHT_SPEED.forward),
  );
}

export function createAutopilot() {
  let target: (Fix & { scope: string }) | undefined,
    lease: string | undefined,
    stage: RouteStage | undefined,
    requestedSpeed = 0;
  function cancel() {
    lease = undefined;
    stage = undefined;
    requestedSpeed = 0;
  }
  return {
    get active() {
      return !!lease;
    },
    get requestedSpeed() {
      return requestedSpeed;
    },
    get stage() {
      return stage;
    },
    get waypoint() {
      return target;
    },
    set(scope: string, point: Fix | undefined) {
      cancel();
      target =
        point &&
        [point.x, point.y].every(
          (x) => Number.isFinite(x) && Math.abs(x) <= 1e9,
        )
          ? { scope, x: point.x, y: point.y }
          : undefined;
    },
    cancel,
    toggle(scope: string, relation: string | undefined) {
      if (lease || !relation || !target || scope !== target.scope) {
        cancel();
        return;
      }
      lease = relation;
      stage = "Aligning";
    },
    step(
      scope: string,
      relation: string | undefined,
      ship: Motion | undefined,
      brake: number,
      interrupt: boolean,
    ) {
      if (!lease) return;
      if (
        interrupt ||
        lease !== relation ||
        target?.scope !== scope ||
        !ship ||
        !(brake > 0)
      ) {
        cancel();
        return;
      }
      const result = guidance(ship, target, brake);
      requestedSpeed =
        result.throttle *
        (result.sprint ? cruiseSpeed : SHIP_FLIGHT_SPEED.forward);
      stage = result.stage;
      if (stage === "Arrived") lease = undefined;
      return result;
    },
  };
}

// Windows own the keyboard while open. Only leaving active gameplay or
// taking over the controls interrupts an already engaged route.
export function flightInput(
  keys: Set<string>,
  seated: boolean,
  interior: boolean,
  suspended: boolean,
  windowOpen: boolean,
) {
  const blocked = suspended || windowOpen;
  if (blocked) keys.clear();
  const intent = gameplayIntent(keys, seated, interior, blocked);
  return {
    blocked,
    intent,
    interrupt: suspended || !!intent.turn || !!intent.throttle,
  };
}
