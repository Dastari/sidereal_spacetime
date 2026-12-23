/**
 * Where the Common Watch keeps a patrol on a station that ships with the game.
 * Metres on the wing's own grid, like the plan. The plan itself does not change.
 */
import type { StationPoint } from "./station-plan";

export interface WatchBeat {
  id: string;
  wing: string;
  deck: number;
  /** Rooms the patrol looks after. It never leaves them. */
  rooms: readonly string[];
  /** Drone types of `@sidereal/sim/drones`, one for each drone. */
  drones: readonly string[];
  level: number;
  /** The round they fly, corner after corner and back to the first. */
  round: readonly StationPoint[];
}

/** Rooms where a raised weapon is nothing to look at: people test and train there. */
export const WEAPON_ROOMS: Readonly<Record<string, readonly string[]>> = {
  keystone: ["arena", "range", "ready", "armoury", "gunsmith", "vacuum"],
};

export const WATCH_BEATS: Readonly<Record<string, readonly WatchBeat[]>> = {
  keystone: [
    {
      id: "arrivals",
      wing: "main",
      deck: 2,
      rooms: ["arrivals", "security"],
      drones: ["trooper", "trooper"],
      level: 5,
      round: [
        [117, 108.8],
        // West of the seats at the east end.
        [137.4, 108.8],
        [137.4, 117.2],
        [117, 117.2],
        // Back past the berth board, which stands across the west end.
        [128.5, 117.2],
        [128.5, 108.8],
      ],
    },
  ],
};
