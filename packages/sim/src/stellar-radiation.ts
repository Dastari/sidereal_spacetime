/** The radiation round a star (#1716), as a place that harms: when a ship is told and what follows is in
 * `area-hazards.ts`, the same for all of them. It wears down the shields of a ship, faster the nearer, and
 * when they are gone, deep inside, its outside parts. */
import type { Hazard } from "./area-hazards";

export const STAR_RADIATION = {
  /** Outside parts wear within this share of the reach, one after the other. */
  deep: 0.5,
  /** Share of its full health that a part loses at once, right over a yellow star. */
  wearShare: 0.03,
} as const;

export interface RadiatingStar {
  id: string;
  x: number;
  y: number;
  reachM: number;
  perS: number;
  intensity?: number;
  rim?: number;
}
/** From 0 at the ring to 1 right over the star. It begins gently. */
export const radiationShare = (metres: number, reachM: number) =>
  Math.max(0, 1 - metres / reachM) ** 2;

/** `perS` was found for the whole field of a Wayfarer, which has so much hull, and at a time when radiation
 * kept shields from recharging. So the load has a floor as large as what its generators give back: it runs
 * empty in the same time as before, and better shields hold longer. */
const HULL_M2 = 942,
  FLOOR = 0.0625,
  /** The floor comes in over this share of the way inwards. */
  RIM = 0.05;
export function starHazard({
  id,
  x,
  y,
  reachM,
  perS,
  intensity = 1,
  rim = RIM,
}: RadiatingStar): Hazard {
  const own = perS / HULL_M2,
    most = own + FLOOR,
    near = (depthM: number) => radiationShare(reachM - depthM, reachM);
  return {
    id,
    depth: (at) => reachM - Math.hypot(at.x - x, at.y - y),
    share: (depthM) =>
      depthM <= 0
        ? 0
        : (own * near(depthM) + FLOOR * Math.min(1, depthM / (reachM * rim))) /
          most,
    wear: (depthM) =>
      depthM > reachM * (1 - STAR_RADIATION.deep)
        ? intensity *
          STAR_RADIATION.wearShare *
          near(depthM) *
          Math.max(0.25, Math.min(2, perS / 60))
        : 0,
    harm: { kind: "radiation", perM2S: most * intensity, edge: 0 },
  };
}
