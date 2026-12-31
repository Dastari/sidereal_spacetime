import { tunedRow } from "./economy-factors";

/** Marks that stay and glass that breaks, on since the owner approved the look (#3024, #3025).
 * The developer setting 0 stops new hits; what is already broken stays until it is mended. */
export const BATTLE_MARKS = tunedRow(
  "battle-marks",
  "Battle marks",
  {
    enabled: 1,
    room: 48,
    side: 100,
    hullHz: 3,
    mergeM: 0.075,
    markSeconds: 1200,
    paneSeconds: 300,
    retrySeconds: 15,
    glass: 1,
    kits: 1,
  },
  {
    enabled: ["Record hits and break glass", "on", 0, 1],
    room: ["Marks per room", "marks", 1, 200],
    side: ["Marks per hull side", "marks", 1, 400],
    hullHz: ["Hull mark updates per side", "Hz", 1, 10],
    mergeM: ["Merge nearby hits", "m", 0, 0.5, 3],
    markSeconds: ["Station refinishing", "s", 1, 7200],
    paneSeconds: ["Station reglazing", "s", 1, 3600],
    retrySeconds: ["Retry obstructed reglazing", "s", 1, 300],
    glass: ["Replace one pane", "glass", 1, 20],
    kits: ["Refinish a surface", "kits", 1, 10],
  },
);
