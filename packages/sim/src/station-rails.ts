/** How thick the walls and rails of a station are for a body, and the side of a stair. */
import type { StationPoint, StationSide } from "@sidereal/content/station-plan";
import type { DeckColliderSegment } from "./construction-collision";

export const STATION_WALL_HALF_M = 0.125;
export const RAIL_HALF_M = 0.06;
export const OUT: Record<StationSide, StationPoint> = {
  s: [0, -1],
  e: [1, 0],
  n: [0, 1],
  w: [-1, 0],
};

/** Halfway up a stair, or at the foot of a gantry, the walls of another floor take over, and one
 * of them may stand where this floor has a rail. On the steps a body stops where a wall would stop
 * it, or whoever brushes the rail is inside that wall on the next step (#2252). Beside the stair
 * the rail is as thin as any other. */
export function stairSide(
  side: StationSide,
  a: StationPoint,
  b: StationPoint,
): Pick<DeckColliderSegment, "a" | "b" | "halfWidthM"> {
  const shift = (STATION_WALL_HALF_M - RAIL_HALF_M) / 2,
    inward = ([x, y]: StationPoint): StationPoint => [
      x - OUT[side][0] * shift,
      y - OUT[side][1] * shift,
    ];
  return { a: inward(a), b: inward(b), halfWidthM: RAIL_HALF_M + shift };
}
