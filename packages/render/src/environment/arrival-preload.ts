import { TRANSIT_SPEED } from "@sidereal/sim/supercruise";

/** Time before drop-out reserved for mesh builds and shader compilation. */
export const ARRIVAL_PRELOAD_SECONDS = 20;

/** A point to prepare, only near the end of the pilot's own guided run. The
 * caller picks from bodies this client already holds, never undisclosed ones. */
export function arrivalPreload(
  ship: { x: number; y: number },
  goal: { x: number; y: number } | undefined,
  transitSpeed: number | undefined,
) {
  if (!goal || transitSpeed === undefined) return;
  const distance = Math.hypot(goal.x - ship.x, goal.y - ship.y);
  return distance <= TRANSIT_SPEED * ARRIVAL_PRELOAD_SECONDS ? goal : undefined;
}
