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
import { MUZZLE_HEIGHT_M } from "./body";
import { bearing } from "./station-arena";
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
/** A camera that left its swing to look after somebody (#949). It is written only
 * when that begins or ends: where the head points in between follows from the
 * clock and from where the person is. Angles are measured from its wall. */
export interface CameraWatch {
  /** Where the head pointed at `atMs`. */
  fromYaw: number;
  /** Where they were last seen. */
  goalYaw: number;
  atMs: number;
  /** It has them in view. Otherwise it looks at that place for a while. */
  seen: boolean;
}
const turned = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** As far as the head of this camera turns to each side of its wall. */
export const cameraTurnLimit = (c: CameraEye) =>
  Math.max(
    SIGHT.camera.turnLimit,
    Math.abs(turned(c.yaw - c.wallYaw)) + c.swing,
  );
/** Towards a place, as far as the head turns. */
export function cameraTowards(
  c: CameraEye,
  at: { x: number; y: number },
): number {
  const limit = cameraTurnLimit(c),
    to = turned(bearing(at.x - c.x, at.y - c.y) - c.wallYaw);
  return Math.max(-limit, Math.min(limit, to));
}
/** Whether the head turns so far that it looks at a place. */
export const cameraReaches = (c: CameraEye, at: { x: number; y: number }) =>
  Math.abs(turned(bearing(at.x - c.x, at.y - c.y) - c.wallYaw)) <=
  cameraTurnLimit(c);
const turnOn = (from: number, to: number, ms: number) => {
  const most = (SIGHT.camera.turnRate * Math.max(0, ms)) / 1000;
  return Math.abs(to - from) <= most ? to : from + Math.sign(to - from) * most;
};
/** Where the head points, from its wall. `at`: the person, while in view. */
function watchingYaw(
  c: CameraEye,
  now: number,
  watch: CameraWatch | undefined,
  at?: { x: number; y: number },
): { yaw: number; swings: boolean } {
  const swing = turned(cameraYaw(c, now) - c.wallYaw);
  if (!watch) return { yaw: swing, swings: true };
  const ms = now - watch.atMs,
    goal = watch.seen && at ? cameraTowards(c, at) : watch.goalYaw,
    { holdMs } = SIGHT.camera;
  if (watch.seen || ms <= holdMs)
    return { yaw: turnOn(watch.fromYaw, goal, ms), swings: false };
  const yaw = turnOn(turnOn(watch.fromYaw, goal, holdMs), swing, ms - holdMs);
  return { yaw, swings: yaw === swing };
}
/** From its wall, as rows keep it. */
export const cameraHead = (
  c: CameraEye,
  now: number,
  watch?: CameraWatch,
  at?: { x: number; y: number },
) => watchingYaw(c, now, watch, at).yaw;
/** It is back in its swing: the row can go. */
export const cameraSwings = (c: CameraEye, now: number, watch: CameraWatch) =>
  watchingYaw(c, now, watch).swings;

export const cameraWatcher = (
  c: CameraEye,
  now: number,
  watch?: CameraWatch,
  at?: { x: number; y: number },
): Watcher => ({
  id: c.id,
  kind: "camera",
  x: c.x,
  y: c.y,
  yaw: watch ? c.wallYaw + cameraHead(c, now, watch, at) : cameraYaw(c, now),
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

/** A shot this near the middle of its head hits it. */
export const CAMERA_HIT_M = 0.4;
/** All values of a camera stand in `SIGHT.camera`. */
export const CAMERA_HEALTH = SIGHT.camera.health;
export const CAMERA_REPAIR_MS = SIGHT.camera.repairMs;
/** The first camera a shot meets, and how far along the floor that is. It hangs
 * above everybody's head, so the shot has to go up to it. */
export function cameraInRay(
  station: CompiledStation,
  deck: number,
  from: readonly [number, number],
  angle: number,
  maxDistanceM: number,
  /** Metres up for each metre along the floor. */
  slope: number,
  hangs: (cameraId: string) => boolean = () => true,
): { camera: CameraEye; distanceM: number } | undefined {
  const dx = Math.sin(angle),
    dy = Math.cos(angle),
    long = 1 + slope * slope,
    up = CAMERA_LENS_M - MUZZLE_HEIGHT_M;
  let first: { camera: CameraEye; distanceM: number } | undefined;
  for (const c of cameraEyes(station).values()) {
    if (c.deck !== deck) continue;
    const rx = c.x - from[0],
      ry = c.y - from[1],
      way = (rx * dx + ry * dy + up * slope) / long,
      past = rx * rx + ry * ry + up * up - way * way * long,
      inside = CAMERA_HIT_M ** 2 - past;
    if (way <= 0 || inside < 0) continue;
    const distanceM = Math.max(0, way - Math.sqrt(inside / long));
    if (distanceM < (first?.distanceM ?? maxDistanceM) && hangs(c.id))
      first = { camera: c, distanceM };
  }
  return first;
}
export const CAMERA_RANGE_M = SIGHT.camera.rangeM * 1.25;
export { CAMERA_LENS_M };
