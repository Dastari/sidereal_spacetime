/** Gantries of a station plan: walkways above the floor of a room, on tiles of 1 m, with their stairs. People walk
 * on them and below them (packages/sim/src/gantry.ts). Everything is in metres of the wing. */
import type { StationPoint, StationRect, StationSide } from "./station-plan";

/** Half a storey, over belts and pipes; or one storey, over people and machines. */
export type GantryHeight = 1.5 | 3;
export type GantryStairKind = "stair" | "steep" | "ladder";
export interface GantryStair {
  kind: GantryStairKind;
  rect: StationRect;
  /** The side it climbs towards. People step on at the other end. */
  up: StationSide;
}
export interface Gantry {
  id: string;
  wing: string;
  deck: number;
  room: string;
  heightM: GantryHeight;
  /** The walkways. They may overlap: a corner or a crossing is where two meet. */
  floors: StationRect[];
  stairs: GantryStair[];
  /** Control cabins of 3 by 3 m beside a walkway, with the door in the middle of `door`. */
  cabins?: { at: StationPoint; door: StationSide }[];
  /** Middle of each leg. */
  legs?: StationPoint[];
  /** Brackets on the wall, instead of legs: where, and the wall they hang on. */
  brackets?: { at: StationPoint; wall: StationSide; outM: 1 | 2 }[];
}
export const GANTRY_CABIN_M = 3;
/** Metres along the climb and across it. */
export const GANTRY_STAIRS: Record<
  GantryStairKind,
  { runM: (heightM: GantryHeight) => number; wideM: number }
> = {
  stair: { runM: (h) => (h === 3 ? 4 : 2), wideM: 2 },
  steep: { runM: (h) => (h === 3 ? 2 : 1), wideM: 1 },
  ladder: { runM: () => 1, wideM: 1 },
};

/** What a crane does again and again while it is on: goods from one crate of a factory line to another, each as
 * `<line design>/<store>`. Both stand on the cargo grid below it. */
export interface CraneOrder {
  from: string;
  to: string;
  /** Only this product; every factory good that the other crate takes without it. */
  goods?: string;
}
/** What one load may weigh, kg. */
export const CRANE_LOAD_KG = { bridge: 1000, jib: 300, arm: 80, dock: 2000 };
/** What it draws from the power of its room while it is under way. */
export const CRANE_POWER_KW = { bridge: 24, jib: 8, arm: 5, dock: 48 };

/** `bridge`: girders on two runways over a field. `jib`: an arm on a column. `arm`: a robot arm. `dock`: a portal
 * on rails before a berth. */
export type CraneKind = "bridge" | "jib" | "arm" | "dock";
export interface Crane {
  id: string;
  wing: string;
  deck: number;
  room: string;
  kind: CraneKind;
  /** Bridge: from runway to runway, and from one end of them to the other. Dock: along its rails. */
  field?: StationRect;
  /** Bridge and dock: the axis that the bridge travels on. */
  along?: "x" | "y";
  /** Jib and arm: the column. */
  at?: StationPoint;
  /** Pillars below the runways. */
  pillars?: StationPoint[];
  /** The control desk: a piece of furniture of its room, `<room>/crane.desk-<n>`. */
  desk?: string;
  /** What it does until somebody at the desk says otherwise. */
  orders?: CraneOrder[];
}
/** Top of the runway rails over the floor. */
export const CRANE_RAIL_M = 3.3;
export const JIB_REACH_M = 4;

/** The ship has one walkable deck. Suspended runway beams keep the old grid clear.
 * The door from the loaders' way opens under the service walk. */
export const HOLD_CRANE: Crane = {
  id: "hold-crane",
  wing: "ship",
  deck: 0,
  room: "hp",
  kind: "bridge",
  along: "x",
  field: [8, 3, 26, 9],
};
export const HOLD_GANTRY: Gantry = {
  id: "hold",
  wing: "ship",
  deck: 0,
  room: "hp",
  heightM: 3,
  floors: [[10, 1, 26, 2]],
  stairs: [{ kind: "steep", rect: [8, 1, 10, 2], up: "e" }],
  legs: [
    [10.2, 1.9],
    [14.6, 1.9],
    [19.4, 1.9],
    [25.8, 1.9],
  ],
};
/** Clearance from the corridor wall. */
export const HOLD_WALK_OFFSET_M = 0.375;
