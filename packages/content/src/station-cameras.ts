/**
 * Where the security cameras of a station hang (#728): a list beside the plan,
 * like the Watch's rounds, so that a camera more or less does not change the
 * layout. Metres on the wing's own grid. They cover the ways in and out and the
 * goods, not every corner: blind spots are on purpose.
 */
import list from "./station-keystone-cameras.v1.json";
import { stationBaseRevisionFor } from "./station-base-revision";
import type { CameraLook } from "./camera-looks";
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
  /** Its picture looks different from those of the station. */
  look?: CameraLook;
}
/** From the wall to the lens, and its height above the floor. */
export const CAMERA_ARM_M = 0.42;
export const CAMERA_LENS_M = 2.7;

export const STATION_CAMERAS: Readonly<
  Record<string, { planRevision: number; cameras: readonly StationCamera[] }>
> = {
  nelcynda: {
    planRevision: 3,
    cameras: [
      {
        id: "pier-eva",
        wing: "core",
        deck: 2,
        room: "pier",
        at: [54.82, 87],
        wallDeg: 270,
        lookDeg: 285,
        swingDeg: 12,
        periodMs: 9600,
      },
      {
        id: "pier-collar",
        wing: "core",
        deck: 2,
        room: "pier",
        at: [51, 90.82],
        wallDeg: 180,
        lookDeg: 165,
        swingDeg: 12,
        periodMs: 8500,
      },
    ],
  },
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
  if (planId === "nelcynda" && (fallback ?? planRevision) === 2) return [];
  // An older plan that no longer ships loads as the one that does, and so do its cameras.
  return (fallback ?? planRevision) <= entry.planRevision ? entry.cameras : [];
};
/** What a picture is called: the place, and which of its cameras when there are several. */
export function cameraNames(
  rooms: readonly { id: string; name: string }[],
  cameras: readonly Pick<StationCamera, "id" | "room">[],
): ReadonlyMap<string, string> {
  return new Map(
    cameras.map(({ id, room }) => {
      const name = rooms.find((r) => r.id === room)?.name ?? "",
        all = cameras.filter((c) => c.room === room);
      return [
        id,
        all.length > 1
          ? `${name} ${all.findIndex((c) => c.id === id) + 1}`
          : name,
      ];
    }),
  );
}
