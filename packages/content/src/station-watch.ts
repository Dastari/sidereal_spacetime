/**
 * Where the Common Watch keeps a patrol on a station that ships with the game. A plan that was
 * published in the game has its own (`StationPeople.beats`).
 * Metres on the wing's own grid, like the plan. The plan itself does not change.
 */
import type { StationPlan, StationPoint } from "./station-plan";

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
    {
      id: "vault",
      wing: "main",
      deck: 2,
      rooms: ["vault"],
      drones: ["trooper"],
      level: 5,
      round: [
        [65, 62],
        [81, 64],
      ],
    },
    {
      id: "office",
      wing: "main",
      deck: 3,
      rooms: ["office"],
      drones: ["trooper"],
      level: 5,
      round: [
        [85, 108],
        [121, 110],
      ],
    },
    {
      id: "quarters",
      wing: "main",
      deck: 3,
      rooms: ["quarters"],
      drones: ["trooper"],
      level: 5,
      round: [
        [85, 100],
        [84, 103],
      ],
    },
    {
      id: "traffic",
      wing: "main",
      deck: 3,
      rooms: ["traffic"],
      drones: ["trooper"],
      level: 5,
      round: [
        [121, 133],
        [129, 133],
      ],
    },
    {
      id: "hq",
      wing: "main",
      deck: 3,
      rooms: ["hq"],
      drones: ["trooper"],
      level: 5,
      round: [
        [90, 47],
        [96, 47],
      ],
    },
    {
      id: "plant",
      wing: "main",
      deck: 1,
      rooms: ["plant"],
      drones: ["trooper"],
      level: 5,
      round: [
        [171, 100],
        [177, 100],
      ],
    },
    {
      id: "shield",
      wing: "main",
      deck: 1,
      rooms: ["shield"],
      drones: ["trooper"],
      level: 5,
      round: [
        [172, 31],
        [178, 31],
      ],
    },
  ],
};
/** The patrols of drones on a station with this plan. */
export const stationBeats = ({
  id,
  people,
}: Pick<StationPlan, "id" | "people">): readonly WatchBeat[] =>
  people?.beats ?? (Object.hasOwn(WATCH_BEATS, id) ? WATCH_BEATS[id]! : []);
