/** Where a body on the ladder of a gantry is drawn: before its rungs, face to them, up and down. Presentation only. */
import { gantryLadder } from "@sidereal/sim/gantry";
import { stationToWing, wingToStation } from "@sidereal/sim/station-structure";
import type { StationWays } from "@sidereal/sim/station-ways";
import type { VoxelCrewLadder } from "./crew/crew-ladder";

/** Of the metre of the ladder: where its rungs are (`gantry.ladder.30`), and how far before them a body hangs. */
const RUNGS_AT_M = 0.9,
  AHEAD_M = 0.38,
  /** This part of the way at each end is a step to the ladder, or off it. */
  STEP = 0.14,
  UP = { n: [0, 1], e: [1, 0], s: [0, -1], w: [-1, 0] } as const;
const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
/** Along the metre of a ladder and up it, by how far a body is on its way, 0 to 1. */
export function ladderWay(t: number, heightM: number) {
  const hang = RUNGS_AT_M - AHEAD_M,
    on = smooth(t / STEP),
    off = smooth((t - 1 + STEP) / STEP);
  return {
    along: hang * on + (1 - hang) * off,
    up: heightM * Math.min(1, Math.max(0, (t - STEP) / (1 - 2 * STEP))),
    grip: Math.min(1, t / STEP, (1 - t) / STEP),
  };
}

export interface LadderPlace {
  /** Station frame, metres. */
  x: number;
  y: number;
  z: number;
  /** Turn of a body that looks at the rungs. */
  yaw: number;
  shown: VoxelCrewLadder;
}
/** For somebody at this height above the dock deck; undefined beside a ladder or under it. */
export function stationLadderAt(
  ways: StationWays,
  x: number,
  y: number,
  z: number,
): LadderPlace | undefined {
  for (const model of ways.gantries.values()) {
    const { gantry } = model,
      wing = ways.plan.wings.find(({ id }) => id === gantry.wing)!,
      on = gantryLadder(model, ...stationToWing(wing, [x, y]));
    if (!on) continue;
    const foot = (gantry.deck - ways.zeroDeck) * ways.plan.deckPitchM;
    if (Math.abs(foot + on.climbed * gantry.heightM - z) > 0.4) continue;
    const [x0, y0, x1, y1] = on.stair.rect,
      [ux, uy] = UP[on.stair.up],
      way = ladderWay(on.climbed, gantry.heightM),
      // From the middle of its tile.
      s = way.along - 0.5,
      mid = [(x0 + x1) / 2, (y0 + y1) / 2] as const,
      at = wingToStation(wing, [mid[0] + ux * s, mid[1] + uy * s]),
      from = wingToStation(wing, [mid[0], mid[1]]),
      to = wingToStation(wing, [mid[0] + ux, mid[1] + uy]);
    return {
      ...{ x: at[0], y: at[1], z: foot + way.up },
      yaw: -Math.atan2(to[0] - from[0], to[1] - from[1]),
      shown: {
        up: way.up,
        ahead: RUNGS_AT_M - way.along,
        grip: way.grip,
      },
    };
  }
  return undefined;
}
