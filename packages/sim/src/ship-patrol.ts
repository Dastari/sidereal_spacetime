/**
 * The patrol of a station (#1224, wiki `Design/Features/Proposed/Computer-Flown Ships`): it comes when a
 * pirate deals with a ship near its station, tells the pirate to stop, and then shoots. Pure rules; the
 * server flies it (`packages/world/src/patrol-ships.ts`) with the helm of every computer captain. It has
 * orders against pirates and against nobody else, so no stray shot can turn it on a player.
 */
import { CAPTAIN } from "./ship-captain";

export const PATROL = {
  /** It answers a call this far from the middle of its station. */
  reachM: 6_000,
  /** The pirate has so long to stop, from the moment the patrol has it in sight. */
  warningS: 8,
  /** Nobody is so near that they see it appear, and it appears no nearer to its own station. */
  outOfSightM: 1_000,
  clearOfStationM: 1_200,
  /** On its way home it is gone when nobody has been this near for so long. */
  lostSightM: 1_000,
  lostSightS: 10,
  /** Two ships, and a new one in twelve hours for one that was lost. */
  ships: 2,
} as const;

export const PATROL_STAGES = [
  "coming",
  "warning",
  "attack",
  "home",
  "beaten",
] as const;
export type PatrolStage = (typeof PATROL_STAGES)[number];

export interface PatrolFacts {
  stage: PatrolStage;
  inStageS: number;
  /** For how long it has not been able to fly. 0: it flies. */
  stuckS: number;
  /** Share of its guns that still work, and of its main thrust. */
  guns: number;
  mains: number;
  loaded: boolean;
  /** The pirate, while it is there and has not given up. `threatens`: it warns or shoots at somebody. */
  pirate?: { threatens: boolean; farM: number };
}
export function nextPatrolStage(f: PatrolFacts): PatrolStage {
  if (f.stage === "beaten" || f.stuckS >= CAPTAIN.stuckS || f.mains <= 0)
    return "beaten";
  if (
    !f.pirate ||
    !f.loaded ||
    f.guns <= CAPTAIN.brokenShare ||
    f.mains <= CAPTAIN.brokenShare
  )
    return "home";
  const inSight = f.pirate.farM <= CAPTAIN.seesM;
  // Shots at a pirate that runs, but no hunt beyond what it sees.
  if (f.stage === "attack")
    return f.pirate.threatens || inSight ? "attack" : "home";
  if (!f.pirate.threatens) return "home";
  if (f.stage === "warning")
    return f.inStageS >= PATROL.warningS ? "attack" : "warning";
  return inSight ? "warning" : "coming";
}
