/**
 * Where the security cameras of a station hang (#728): a list beside the plan,
 * like the Watch's rounds, so that a camera more or less does not change the
 * layout. Metres on the wing's own grid. They cover the ways in and out and the
 * goods, not every corner: blind spots are on purpose.
 */
import list from "./station-keystone-cameras.v1.json";
import { stationBaseRevisionFor } from "./station-base-revision";
import type { StationPoint } from "./station-plan";

export interface StationCamera {
  id: string;
  wing: string;
  deck: number;
  room: string;
  /** On the face of the wall, below the lens. */
  at: StationPoint;
  /** Away from the wall, clockwise from north, degrees. */
  wallDeg: number;
  /** Middle of the swing, clockwise from north, degrees. */
  lookDeg: number;
  /** Half of the swing, degrees. */
  swingDeg: number;
  /** One way and back. */
  periodMs: number;
}
/** From the wall to the lens, and its height above the floor. */
export const CAMERA_ARM_M = 0.42;
export const CAMERA_LENS_M = 2.7;

export const STATION_CAMERAS: Readonly<
  Record<string, { planRevision: number; cameras: readonly StationCamera[] }>
> = {
  keystone: list as unknown as {
    planRevision: number;
    cameras: StationCamera[];
  },
};
export const stationCameras = (
  planId: string,
  planRevision: number,
  baseRevision?: number,
): readonly StationCamera[] => {
  if (!Object.hasOwn(STATION_CAMERAS, planId)) return [];
  const entry = STATION_CAMERAS[planId]!;
  const fallback = baseRevision ?? stationBaseRevisionFor(planId, planRevision);
  // An older plan that no longer ships loads as the one that does, and so do its cameras.
  return (fallback ?? planRevision) <= entry.planRevision ? entry.cameras : [];
};
