import type { StationMotion } from "../packages/sim/src/station-docking";
import { nearestAlong, pointAlong } from "../packages/sim/src/station-lanes";
import type { StationPoint } from "../packages/content/src/station-plan";

/** Seconds that a reading may count as old. A ship at rest sends no new ones, and must still start. */
const OLDEST_S = 4;

/** A command takes one trip to arrive, and the stick then stays there until the next one has made its trip. */
export const HELD = 2;

/**
 * What a pilot does by hand: nose towards a point ahead on the line and against the drift, slower near
 * the end. `lateS` is the age of the reading. The pilot steers from where the ship is by now, and the
 * less they know of that, the gentler: a hard turn on an old reading overshoots, and the correction
 * after it too, until the ship spins at full rate.
 */
export function steer(
  seen: StationMotion,
  line: readonly StationPoint[],
  cruise: number,
  align: number,
  lateS = 0,
) {
  const late = Math.max(0, Math.min(OLDEST_S, lateS)),
    ship = {
      ...seen,
      x: seen.x + seen.vx * late,
      y: seen.y + seen.vy * late,
      heading: seen.heading + seen.omega * late,
    },
    calm = 1 / (1 + 3 * late);
  const at: StationPoint = [ship.x, ship.y],
    end = line.at(-1)!,
    left = Math.hypot(end[0] - at[0], end[1] - at[1]),
    speed = Math.min(cruise / (1 + late), Math.max(2, left / 5));
  const { at: aim } = pointAlong(line, nearestAlong(line, at).along + 14);
  const far = Math.hypot(aim[0] - at[0], aim[1] - at[1]) || 1,
    x = (aim[0] - at[0]) / far - (0.5 * ship.vx) / speed,
    y = (aim[1] - at[1]) / far - (0.5 * ship.vy) / speed;
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  // Where the nose will point once the turn is stopped.
  const error = wrap(
    (left < 6 ? align : Math.atan2(-x, y)) - ship.heading - ship.omega * 0.4,
  );
  return {
    turn: Math.max(-1, Math.min(1, error * 1.8 * calm)),
    throttle: (speed * Math.max(0, Math.cos(error))) / 30,
  };
}
