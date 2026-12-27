import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AimedPart } from "./aimed-part";
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Ray } from "@babylonjs/core/Culling/ray";
import type { PrefabMountArc } from "@sidereal/content/ship-prefab";
import { arcAllows } from "@sidereal/content/ship-mount-tiles";
import { turnMount } from "@sidereal/sim/ship-defense";

export type PilotMount = PrefabMountArc & {
  x: number;
  y: number;
  height: number;
};
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** The one arc rule: the weapon group's state and the aim readout both ask it. */
export const mountBears = (
  m: PilotMount,
  cursor: { x: number; y: number } | undefined,
) =>
  arcAllows(
    m,
    cursor ? Math.atan2(m.x - cursor.x, cursor.y - m.y) : m.boresightRad,
  );

// Picking rays are in the displayed ship's frame. Intersect the barrel plane
// separately for each pivot so a pitched camera and offset twin guns converge.
export function mountBearing(
  m: Pick<PilotMount, "x" | "y" | "height">,
  ray: Pick<Ray, "origin" | "direction">,
) {
  const { origin, direction } = ray;
  if (Math.abs(direction.y) < 1e-6) return;
  const t = (m.height - origin.y) / direction.y;
  if (!Number.isFinite(t) || t < 0) return;
  const dx = origin.x + t * direction.x - m.x;
  const dy = -origin.z - t * direction.z - m.y;
  if (!(dx * dx + dy * dy > 0.01)) return;
  return Math.atan2(-dx, dy);
}

/** The pointer as a ray in the frame of `root`. */
function pointerRay(
  scene: Scene,
  canvas: HTMLCanvasElement,
  root: TransformNode,
  pointer: { x: number; y: number },
) {
  const bounds = canvas.getBoundingClientRect(),
    engine = scene.getEngine(),
    scale = engine.getHardwareScalingLevel();
  if (bounds.width <= 0 || bounds.height <= 0 || !scene.activeCamera) return;
  return scene.createPickingRay(
    ((pointer.x - bounds.left) / bounds.width) *
      engine.getRenderWidth() *
      scale,
    ((pointer.y - bounds.top) / bounds.height) *
      engine.getRenderHeight() *
      scale,
    root.computeWorldMatrix(true),
    scene.activeCamera,
  );
}
/** The side of the ship the pointer is on, as a ship-local heading, seen from the middle of the ship or
 * from a place on it. */
export function pointerHeading(
  scene: Scene,
  canvas: HTMLCanvasElement,
  root: TransformNode,
  pointer: { x: number; y: number },
  from = { x: 0, y: 0 },
) {
  const ray = pointerRay(scene, canvas, root, pointer);
  return ray && mountBearing({ ...from, height: 1 }, ray);
}

export function createHelmAim() {
  let part: AimedPart | undefined;
  const aim = new Map<string, number>();
  const targets = new Map<string, { x: number; y: number }>();
  const aligned = new Map<string, number>();
  const allowed = new Set<string>();
  let lastScope: string | undefined,
    lastMounts: readonly PilotMount[] | undefined;
  function step(
    scope: string | undefined,
    mounts: readonly PilotMount[] | undefined,
    ray: Pick<Ray, "origin" | "direction"> | undefined,
    dt: number,
  ) {
    if (scope !== lastScope || !mounts?.length) aim.clear();
    else if (lastMounts !== mounts) {
      for (const key of aim.keys())
        if (!mounts.some((m) => "mount:" + m.mount === key)) aim.delete(key);
    }
    lastScope = scope;
    lastMounts = mounts;
    aligned.clear();
    targets.clear();
    allowed.clear();
    if (!mounts?.length) return;
    for (const m of mounts) {
      const key = "mount:" + m.mount;
      const target = ray ? mountBearing(m, ray) : m.boresightRad;
      if (target === undefined) continue;
      if (ray) {
        const t = (m.height - ray.origin.y) / ray.direction.y;
        targets.set(m.mount, {
          x: ray.origin.x + t * ray.direction.x,
          y: -ray.origin.z - t * ray.direction.z,
        });
      }
      const inside = mountBears(m, targets.get(m.mount));
      const limit = (m.arcDeg * Math.PI) / 360;
      const wanted = inside
        ? target
        : wrap(
            m.boresightRad + Math.sign(wrap(target - m.boresightRad)) * limit,
          );
      const prev = aim.get(key) ?? m.boresightRad;
      const heading =
        m.traverseDegPerS > 0 ? turnMount(m, prev, wanted, dt) : m.boresightRad;
      aim.set(key, heading);
      if (!inside) continue;
      allowed.add(m.mount);
      if (Math.abs(wrap(heading - target)) < 0.002)
        aligned.set(m.mount, heading);
    }
    return aim;
  }
  return {
    step,
    part: () => part?.part,
    bearing(id: string) {
      const point = targets.get(id),
        m = lastMounts?.find((m) => m.mount === id);
      if (point && m) return Math.atan2(m.x - point.x, point.y - m.y);
    },
    distance(id: string) {
      const point = targets.get(id),
        m = lastMounts?.find((m) => m.mount === id);
      if (point && m) return Math.hypot(point.x - m.x, point.y - m.y);
    },
    cursor: (mount: string) => targets.get(mount),
    track(
      scene: Scene,
      canvas: HTMLCanvasElement,
      root: TransformNode,
      pointer: { x: number; y: number } | undefined,
      scope: string | undefined,
      mounts: readonly PilotMount[] | undefined,
      dt: number,
      pick?: (ray: Ray) => AimedPart | undefined,
    ) {
      part = undefined;
      if (!mounts?.length || !pointer || !scene.activeCamera)
        return step(scope, mounts, undefined, dt);
      const ray = pointerRay(scene, canvas, root, pointer);
      part = ray && pick?.(ray);
      // The guns converge on the same picked fitting even at a shallow camera angle.
      return step(
        scope,
        ray && mounts,
        part
          ? {
              origin: new Vector3(part.x, ray!.origin.y, -part.y),
              direction: new Vector3(0, -1, 0),
            }
          : ray,
        dt,
      );
    },
    fire(scope: string, mount: string) {
      if (scope !== lastScope || !allowed.has(mount)) return;
      return aligned.get(mount) ?? "turning";
    },
  };
}
