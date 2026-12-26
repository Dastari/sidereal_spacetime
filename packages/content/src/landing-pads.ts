/**
 * How large landing pads, their bays and the hangars below them are. The sizes follow the hull plans of
 * the blueprint size classes, not the ships that exist: every ship that can be built in a class fits,
 * whatever stands on the outside of it. Larger ships than the largest pad dock at collars.
 */
import { G, type MountSizeId } from "./construction-grammar";
import { sideGunLengthM } from "./ship-mount-tiles";

export const LANDING_PAD_CLASSES = ["S", "M", "L"] as const;
export type LandingPadClass = (typeof LANDING_PAD_CLASSES)[number];

export const LANDING_PAD = {
  /** Clear between the farthest thing that can stand on a ship and the edge of the opening (m). */
  clearM: 1,
  /** Floor of the bay round the opening, for people and crates (m). */
  bayEdgeM: 3,
  /** Floor of the hangar round the plate (m). */
  hangarEdgeM: 4,
  /** How far the longest engine that a hull plan allows stands out behind it (m). */
  engineM: {
    SM: 2.75,
    MD: 4.63,
    LG: 5.75,
    XL: 8.25,
    XXL: 8.25,
  } satisfies Record<MountSizeId, number>,
  /** The highest gun on its mount, over the roof of a ship (m). */
  roofGunM: 5.7,
  /** Decks that the bay and the hangar are high: a ship with that gun flies in, and clears the hatch
   * when it is down. */
  bayStoreys: 2,
  hangarStoreys: 3,
} as const;

/** Guns of any size may stand on any straight side of any hull. */
const SIDE_GUN_M = sideGunLengthM("LG");
const even = (m: number) => 2 * Math.ceil(m / 2 - 1e-9);

export interface LandingPadSize {
  /** The largest hull of the class with the longest parts on every side, bow to stern and across. */
  shipM: readonly [long: number, wide: number];
  padM: readonly [long: number, wide: number];
  bayM: readonly [long: number, wide: number];
  hangarM: readonly [long: number, wide: number];
}
/** Undefined for a class that no pad takes. */
export function landingPadSize(size: string): LandingPadSize | undefined {
  const pad = LANDING_PAD_CLASSES.find((id) => id === size);
  if (!pad) return undefined;
  const { maxCells, maxMount } = G.blueprintSizeClasses[pad],
    { clearM, bayEdgeM, hangarEdgeM, engineM } = LANDING_PAD,
    shipM = [
      maxCells[0] + SIDE_GUN_M + Math.max(SIDE_GUN_M, engineM[maxMount]),
      maxCells[1] + 2 * SIDE_GUN_M,
    ] as const,
    padM = [even(shipM[0] + 2 * clearM), even(shipM[1] + 2 * clearM)] as const,
    grown = (edge: number) => [padM[0] + 2 * edge, padM[1] + 2 * edge] as const;
  return { shipM, padM, bayM: grown(bayEdgeM), hangarM: grown(hangarEdgeM) };
}
/** This ship flies into landing bays; a larger one docks at collars only. */
export const landsOnPads = (shipClass: string) =>
  shipClass === "XS" || !!landingPadSize(shipClass);
