import { tunedRow } from "./economy-factors";
// Clients animate the same shift, but learn nothing about current power or reports.
export const cameraShift = tunedRow(
  "station-locks",
  "Locks",
  { deskSeconds: 360, breakSeconds: 45 },
  {
    deskSeconds: ["Camera shift", "s", 5, 3600],
    breakSeconds: ["Camera break", "s", 1, 600],
  },
  true,
);
export const lockRules = tunedRow(
  "station-locks",
  "Locks",
  {
    newLevel: 1,
    warningSeconds: 10,
    memorySeconds: 120,
    walkSpeed: 2,
    reportSeconds: 3,
    searchSeconds: 16,
    heardSeconds: 8,
    escortM: 1.8,
    guardSeconds: 3,
    standingLoss: 2,
    warningDebt: 5,
    standingMinutes: 60,
    standingGain: 1,
    jobGain: 2,
    refillMinutes: 60,
    repairMinutes: 15,
    uses: 24,
    cutGrade: 3,
    expert: 10,
    stepMs: 2100,
    jitterMs: 800,
    speedBonus: 0.35,
    cutMs: 4500,
    autoMs: 6500,
    cutNoise: 60,
    noise: 6,
    mistakeNoise: 18,
    windowMs: 900,
    xp: 6,
    // A terminal consumes the entire tool. Forty fully rewarded uses train rank 4.
    terminalXp: 250,
    copySeconds: 600,
    controlSeconds: 60,
    release: 30,
    cardHours: 24,
  },
  {
    newLevel: ["Escort through level", "level", 0, 20],
    warningSeconds: ["Warning time", "s", 8, 60],
    memorySeconds: ["Remember warnings", "s", 15, 600],
    walkSpeed: ["Walking pace for warnings", "m/s", 1, 6],
    searchSeconds: ["Search time", "s", 3, 120],
    heardSeconds: ["Follow noise", "s", 1, 60],
    escortM: ["Escort reach", "m", 1, 2, 1],
    reportSeconds: ["Witness radio delay", "s", 1, 30],
    guardSeconds: ["Guard response", "s", 1, 10],
    standingLoss: ["Standing lost", "points", 1, 10],
    warningDebt: ["Skip first warning above debt", "points", 0, 100],
    standingMinutes: ["Standing recovery interval", "min", 1, 1440],
    standingGain: ["Standing recovered per interval", "points", 1, 100],
    jobGain: ["Standing recovered per job", "points", 1, 100],
    refillMinutes: ["Empty locker refill", "min", 1, 1440],
    repairMinutes: ["Door lock repair", "min", 1, 1440],
    uses: ["Tool life", "uses", 1, 500],
    cutGrade: ["Cut up to grade", "grade", 1, 4],
    expert: ["Expert engineering", "rank", 1, 100],
    stepMs: ["Pulse delay", "ms", 500, 4000],
    jitterMs: ["Pulse variation", "ms", 100, 2000],
    speedBonus: ["Expert speed bonus", "share", 0, 0.8, 2],
    cutMs: ["Cutting time per stage", "ms", 2000, 20000],
    autoMs: ["Automatic time per stage", "ms", 3000, 30000],
    cutNoise: ["Cutter range", "m", 10, 120],
    noise: ["Tool range", "m", 1, 20],
    mistakeNoise: ["Mistake range", "m", 1, 50],
    windowMs: ["Pulse tolerance", "ms", 500, 3000],
    xp: ["Bypass experience", "XP", 1, 50],
    terminalXp: ["Terminal experience", "XP", 1, 1000],
    copySeconds: ["Copied card life", "s", 30, 3600],
    controlSeconds: ["Computer controls", "s", 10, 300],
    release: ["Release time", "s", 5, 300],
    cardHours: ["Issued card life", "h", 1, 168],
  },
  false,
);

/**
 * What the panels of a station follow: the state of the station, and of the place behind a door.
 * Signs, boards and wall screens read this one table, on a station and later on a ship.
 */

/** What goes on now. `notice`: something is closed or late. `alert`: something happened in one part.
 * `evacuation`: everybody out. */
export type StationLevel = "normal" | "notice" | "alert" | "evacuation";
export const STATION_LEVELS: readonly StationLevel[] = [
  "normal",
  "notice",
  "alert",
  "evacuation",
];

export type PlaceState =
  | "open"
  | "way-out"
  | "staff"
  | "private"
  | "restricted"
  | "in-use"
  | "closed"
  | "no-power"
  | "locked"
  | "cycling"
  | "no-air"
  | "danger";

export interface PlaceLook {
  /** The highest that is true is shown, alone. */
  rank: number;
  /** Colour, words and picture say it together: nobody needs to see red. */
  color: string;
  word: string;
  short: string;
  /** A picture or mark of the sign atlas. */
  mark: string;
  /** A filled plate. What is open stays quiet. */
  loud: boolean;
}
const GREEN = "#46d17a",
  AMBER = "#f2b52c",
  RED = "#ff5148",
  GREY = "#b9c3cf";
export const PLACE_LOOKS: Record<PlaceState, PlaceLook> = {
  open: {
    ...{ rank: 0, color: GREEN, word: "OPEN", short: "OPEN" },
    ...{ mark: "tick", loud: false },
  },
  "way-out": {
    ...{ rank: 1, color: GREEN, word: "WAY OUT", short: "EXIT" },
    ...{ mark: "run", loud: false },
  },
  private: {
    ...{ rank: 2, color: AMBER, word: "PRIVATE", short: "PRIVATE" },
    ...{ mark: "icon-key", loud: false },
  },
  restricted: {
    rank: 7.5,
    color: RED,
    word: "RESTRICTED",
    short: "STOP",
    mark: "warn",
    loud: true,
  },
  staff: {
    ...{ rank: 2, color: AMBER, word: "CREW ONLY", short: "CREW" },
    ...{ mark: "icon-key", loud: false },
  },
  "in-use": {
    ...{ rank: 3, color: "#8fd0ff", word: "IN USE", short: "IN USE" },
    ...{ mark: "hourglass", loud: false },
  },
  closed: {
    ...{ rank: 4, color: GREY, word: "CLOSED", short: "CLOSED" },
    ...{ mark: "no-entry", loud: true },
  },
  "no-power": {
    ...{ rank: 5, color: AMBER, word: "NO POWER", short: "NO POWER" },
    ...{ mark: "icon-bolt", loud: true },
  },
  locked: {
    ...{ rank: 6, color: RED, word: "LOCKED", short: "LOCKED" },
    ...{ mark: "icon-lock", loud: true },
  },
  cycling: {
    ...{ rank: 7, color: AMBER, word: "PLEASE WAIT", short: "WAIT" },
    ...{ mark: "cycle", loud: true },
  },
  "no-air": {
    ...{ rank: 8, color: RED, word: "NO AIR", short: "NO AIR" },
    ...{ mark: "icon-helmet", loud: true },
  },
  danger: {
    ...{ rank: 9, color: RED, word: "DANGER", short: "DANGER" },
    ...{ mark: "warn", loud: true },
  },
};
/** One line only: the worst of what is true. */
export const worstPlace = (states: Iterable<PlaceState>): PlaceState => {
  let worst: PlaceState = "open";
  for (const state of states)
    if (PLACE_LOOKS[state].rank > PLACE_LOOKS[worst].rank) worst = state;
  return worst;
};

/** A place that a guide may name, and why nobody can go there now. */
export interface ClosedPlace {
  /** Id of a room, a lift or a berth. */
  place: string;
  why: PlaceState;
}
export interface StationNow {
  level: StationLevel;
  /** Rooms that no way may lead through. */
  danger: readonly string[];
  closed: readonly ClosedPlace[];
  /** Server milliseconds at which it became so. */
  sinceMs: number;
  /** Only practice: the panels say so. */
  drill: boolean;
}
/** Whoever stands this near to it may use it, metres. */
export const DRILL_REACH_M = 2.6;
/** Metres of the panel that starts a drill: width, height, and clear floor under it. */
export const DRILL_PANEL = { width: 1.7, height: 0.96, foot: 0.96 } as const;
export const STATION_AT_REST: StationNow = {
  level: "normal",
  danger: [],
  closed: [],
  sinceMs: 0,
  drill: false,
};
