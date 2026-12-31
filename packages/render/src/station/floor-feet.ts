/** Where the things in a station room stand, read from their corners. No Babylon here. */
import type { StationPoint } from "@sidereal/content/station-plan";

/**
 * Where something stands: a point in it and how far it reaches from there to
 * every side, in equal steps from its own direction on. Round things stay round.
 */
export interface StationFoot {
  at: StationPoint;
  turn: number;
  reach: number[];
}
/** What is lower is a mat or a print; what hangs higher does not stand. */
const LOWEST_M = 0.35,
  FOOT_M = 0.2,
  /** Corners nearer to each other than this belong to one leg. */
  LEG_M = 0.5;

/** The feet of something from its corners (x, up, -y), from the first one on. */
export function stationFoot(
  corners: readonly number[],
  first: number,
  turn: number,
): StationFoot | undefined {
  const low: StationPoint[] = [];
  let top = 0;
  for (let i = first; i < corners.length; i += 3) {
    top = Math.max(top, corners[i + 1]!);
    if (corners[i + 1]! <= FOOT_M) low.push([corners[i]!, -corners[i + 2]!]);
  }
  if (top < LOWEST_M || !low.length) return;
  return footOf(low, turn);
}

/** The feet of a deck on legs high over the floor: light comes in below it, so
 * each leg has its own shade and not the whole deck. */
export function stationLegs(
  corners: readonly number[],
  first: number,
  turn: number,
): StationFoot[] {
  const legs: StationPoint[][] = [];
  for (let i = first; i < corners.length; i += 3) {
    if (corners[i + 1]! > FOOT_M) continue;
    const point: StationPoint = [corners[i]!, -corners[i + 2]!],
      near = legs.filter((leg) =>
        leg.some(([x, y]) => Math.hypot(x - point[0], y - point[1]) < LEG_M),
      );
    for (const leg of near) legs.splice(legs.indexOf(leg), 1);
    legs.push([...near.flat(), point]);
  }
  return legs.map((leg) => footOf(leg, turn));
}

function footOf(low: readonly StationPoint[], turn: number): StationFoot {
  const at: StationPoint = [
      low.reduce((sum, [x]) => sum + x, 0) / low.length,
      low.reduce((sum, [, y]) => sum + y, 0) / low.length,
    ],
    far = Math.max(...low.map(([x, y]) => Math.hypot(x - at[0], y - at[1]))),
    sides = far > 1 ? 16 : 8,
    reach = Array.from({ length: sides }, (_, i) => {
      const angle = turn + (i / sides) * 2 * Math.PI,
        [c, s] = [Math.cos(angle), Math.sin(angle)];
      let most = -Infinity;
      for (const [x, y] of low)
        most = Math.max(most, (x - at[0]) * c + (y - at[1]) * s);
      return most;
    });
  return { at, turn, reach };
}
