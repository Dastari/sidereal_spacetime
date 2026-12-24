import "@babylonjs/core/Culling/ray";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Matrix, type Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { worldToShip } from "@sidereal/sim/eva";
import { projectSphere } from "./space-projection";

/**
 * A camera that follows nobody (#876). Its pose is in world metres, so it keeps its place when the
 * scene moves its origin to another ship or station.
 */
export interface FreeCameraPose {
  /** What it looks at. `z` is the height above the plane that ships fly in. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly alpha: number;
  readonly beta: number;
  /** Half of the height of the view at that point, metres. */
  readonly halfExtent: number;
}
/** Asked once for each frame. */
export type FreeCamera = (seconds: number) => FreeCameraPose;
interface Origin {
  readonly x: number;
  readonly y: number;
  readonly heading: number;
}

export function aimFreeCamera(
  camera: ArcRotateCamera,
  origin: Origin,
  pose: FreeCameraPose,
) {
  camera.target.set(pose.x - origin.x, pose.z, origin.y - pose.y);
  camera.alpha = pose.alpha;
  camera.beta = pose.beta;
  camera.radius = pose.halfExtent / Math.tan(camera.fov / 2);
}
/** Where on the deck of the vessel at the origin the camera looks: its rooms open there. */
export const freeCameraOnDeck = (
  origin: Origin,
  pose: Pick<FreeCameraPose, "x" | "y">,
) => worldToShip({ vx: 0, vy: 0, omega: 0, ...origin }, [pose.x, pose.y]);

export interface FreeCameraView {
  /** Where the vessel that is built in full is drawn in this frame. */
  origin(): { x: number; y: number };
  /** What the camera shows now, so a free one can start from there. */
  pose(): FreeCameraPose;
  /** A world place on screen: fractions of the picture, and the size of `radiusM` there. */
  project(
    x: number,
    y: number,
    z?: number,
    radiusM?: number,
  ): { x: number; y: number; size: number } | undefined;
  /** The world place at height `z` under a point of the page. */
  ground(
    clientX: number,
    clientY: number,
    z?: number,
  ): { x: number; y: number } | undefined;
}
export function createFreeCameraView(
  scene: Scene,
  camera: ArcRotateCamera,
  canvas: HTMLCanvasElement,
  origin: Origin,
): FreeCameraView {
  return {
    origin: () => ({ x: origin.x, y: origin.y }),
    pose: () => ({
      x: origin.x + camera.target.x,
      y: origin.y - camera.target.z,
      z: camera.target.y,
      alpha: camera.alpha,
      beta: camera.beta,
      halfExtent: camera.radius * Math.tan(camera.fov / 2),
    }),
    project: (x, y, z = 0, radius = 0) =>
      projectSphere(
        scene.getTransformMatrix(),
        camera.getProjectionMatrix().m[5],
        { x: x - origin.x, y: z, z: origin.y - y, radius },
      ),
    ground(clientX, clientY, z = 0) {
      const rect = canvas.getBoundingClientRect();
      const { origin: from, direction } = scene.createPickingRay(
        clientX - rect.left,
        clientY - rect.top,
        Matrix.Identity(),
        camera,
      );
      return onPlane(from, direction, z, origin);
    },
  };
}
export function onPlane(
  from: Pick<Vector3, "x" | "y" | "z">,
  direction: Pick<Vector3, "x" | "y" | "z">,
  z: number,
  origin: Origin,
) {
  const t = (z - from.y) / direction.y;
  return t > 0 && Number.isFinite(t)
    ? {
        x: origin.x + from.x + direction.x * t,
        y: origin.y - (from.z + direction.z * t),
      }
    : undefined;
}
