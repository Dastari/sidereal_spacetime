/**
 * The security cameras of a compiled station (#728): where their eyes are, which
 * way they look now, and the walls each one can meet. Pure and cached.
 */
import {
  CAMERA_ARM_M,
  CAMERA_LENS_M,
  stationCameras,
  type StationCamera,
} from "@sidereal/content/station-cameras";
import type { PrefabBeamModel } from "./prefab-beam";
import { wingToStation, type CompiledStation } from "./station-structure";
import { cameraYaw, SIGHT, type Watcher } from "./watch-sight";

export interface CameraEye extends StationCamera {
  /** The lens, station frame. */
  x: number;
  y: number;
  /** The foot on the wall. */
  wallX: number;
  wallY: number;
  /** Away from the wall, and the middle of the swing: aim angles, radians. */
  wallYaw: number;
  yaw: number;
  swing: number;
}
const eyes = new WeakMap<CompiledStation, ReadonlyMap<string, CameraEye>>();
export function cameraEyes(
  station: CompiledStation,
): ReadonlyMap<string, CameraEye> {
  let list = eyes.get(station);
  if (!list) {
    const { plan } = station;
    list = new Map(
      stationCameras(plan.id, plan.revision).flatMap((c) => {
        const wing = plan.wings.find(({ id }) => id === c.wing);
        if (!wing || station.rooms.get(c.room)?.deck !== c.deck) return [];
        // Aim angles run clockwise, a wing turns counter-clockwise.
        const angle = (deg: number) => ((deg - wing.angleDeg) * Math.PI) / 180,
          [wallX, wallY] = wingToStation(wing, c.at),
          wallYaw = angle(c.wallDeg);
        return [
          [
            c.id,
            {
              ...c,
              wallX,
              wallY,
              x: wallX + Math.sin(wallYaw) * CAMERA_ARM_M,
              y: wallY + Math.cos(wallYaw) * CAMERA_ARM_M,
              wallYaw,
              yaw: angle(c.lookDeg),
              swing: (c.swingDeg * Math.PI) / 180,
            },
          ] as const,
        ];
      }),
    );
    eyes.set(station, list);
  }
  return list;
}
export const cameraWatcher = (c: CameraEye, now: number): Watcher => ({
  id: c.id,
  kind: "camera",
  x: c.x,
  y: c.y,
  yaw: cameraYaw(c, now),
});

/** The part of a deck's beam model inside a circle: a line of sight there costs
 * a few walls instead of all of them. */
export function beamAround(
  beam: PrefabBeamModel,
  x: number,
  y: number,
  rangeM: number,
): PrefabBeamModel {
  const off = (a: readonly number[], b: readonly number[]) => {
    const dx = b[0]! - a[0]!,
      dy = b[1]! - a[1]!,
      long = dx * dx + dy * dy,
      t = long
        ? Math.max(0, Math.min(1, ((x - a[0]!) * dx + (y - a[1]!) * dy) / long))
        : 0;
    return Math.hypot(a[0]! + dx * t - x, a[1]! + dy * t - y);
  };
  return {
    ...beam,
    segments: beam.segments.filter(({ a, b }) => off(a, b) <= rangeM),
    objects: beam.objects.filter(({ polygon }) =>
      polygon.some(
        (p, i) => off(p, polygon[(i + 1) % polygon.length]!) <= rangeM,
      ),
    ),
  };
}

/** Hits this near its middle break a camera; it hangs on the wall that would
 * otherwise have stopped the shot. */
const CAMERA_HIT_M = 0.4;
/** All values of a camera stand in `SIGHT.camera`. */
export const CAMERA_HEALTH = SIGHT.camera.health;
export const CAMERA_REPAIR_MS = SIGHT.camera.repairMs;
/** The camera a shot ends at, which came this far along its line. */
export function cameraInRay(
  station: CompiledStation,
  deck: number,
  from: readonly [number, number],
  angle: number,
  distanceM: number,
): CameraEye | undefined {
  const dx = Math.sin(angle),
    dy = Math.cos(angle);
  for (const c of cameraEyes(station).values()) {
    if (c.deck !== deck) continue;
    const rx = c.x - from[0],
      ry = c.y - from[1],
      along = rx * dx + ry * dy;
    if (
      Math.abs(rx * dy - ry * dx) <= CAMERA_HIT_M &&
      along > 0 &&
      Math.abs(along - distanceM) <= CAMERA_ARM_M + 0.4
    )
      return c;
  }
  return undefined;
}
export const CAMERA_RANGE_M = SIGHT.camera.rangeM * 1.25;
export { CAMERA_LENS_M };
