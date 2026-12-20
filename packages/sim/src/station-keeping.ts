import { DT, type Motion } from "./index";
import { SYSTEM_SPACE_LIMITS } from "./system-space";

/** Sealed keeper of an unmanned platform. It carries its own cell, so battle
 * damage, an empty tank or a dead bus cannot leave the hull spinning away.
 * The effective mass only applies to contacts and to the keeper itself. */
export const STATION_KEEPING = Object.freeze({
  massFactor: 100,
  accelerationMps2: 2,
  angularAccelerationRadps2: 1.5,
  returnSpeedMps: 12,
  returnTurnRadps: 0.3,
  /** Beyond this the platform brakes and holds where it is. Never fly a heavy
   * hull home through traffic; an operator restores the berth explicitly. */
  leashM: 2000,
});
export interface StationBerth {
  x: number;
  y: number;
  heading: number;
}
const clamp = (n: number, limit: number) =>
  Math.max(-limit, Math.min(limit, n));

/** One bounded velocity kick per world tick, towards the berth pose. Position
 * stays with the contact solver. Motion and berth share one reference point. */
export function stationKeepingKick(
  motion: Motion,
  berth: StationBerth,
  seconds = DT * SYSTEM_SPACE_LIMITS.substeps,
) {
  const k = STATION_KEEPING;
  const dx = berth.x - motion.x,
    dy = berth.y - motion.y,
    distance = Math.hypot(dx, dy);
  // sqrt(a * d) needs half the available braking, leaving reserve for a shove.
  const speed =
    distance > 0.02 && distance <= k.leashM
      ? Math.min(
          k.returnSpeedMps,
          distance / 2,
          Math.sqrt(k.accelerationMps2 * distance),
        )
      : 0;
  let dvx = (speed && (dx / distance) * speed) - motion.vx,
    dvy = (speed && (dy / distance) * speed) - motion.vy;
  const change = Math.hypot(dvx, dvy),
    available = k.accelerationMps2 * seconds;
  if (change > available) {
    dvx *= available / change;
    dvy *= available / change;
  }
  const error = Math.atan2(
    Math.sin(berth.heading - motion.heading),
    Math.cos(berth.heading - motion.heading),
  );
  const turn =
    Math.abs(error) > 0.001 ? clamp(error / 2, k.returnTurnRadps) : 0;
  return {
    vx: motion.vx + dvx,
    vy: motion.vy + dvy,
    omega:
      motion.omega +
      clamp(turn - motion.omega, k.angularAccelerationRadps2 * seconds),
  };
}
