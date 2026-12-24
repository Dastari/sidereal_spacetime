/** The part of the canvas that a thing covers, for what the HUD draws beside it. */
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";

/** x, y as on the deck, heights from its floor: from, to. */
export type SceneBox = readonly [
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
];
/** A box in the frame of the ship, in scene axes. */
export interface ObjectBounds {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
  /** Where its own frame stands and how it is turned. */
  at?: readonly [number, number, number];
  turn?: number;
}
export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Reads into the same few vectors: it runs for every picture. */
export function createScreenBounds(scene: Scene, shipRoot: TransformNode) {
  const place = new Matrix(),
    world = new Matrix(),
    corner = new Vector3(),
    out = new Vector3();
  return ({ min, max, at, turn }: ObjectBounds): ScreenRect | undefined => {
    const camera = scene.activeCamera,
      canvas = scene.getEngine().getRenderingCanvas();
    if (!camera || !canvas) return undefined;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (at) {
      Matrix.RotationYToRef(turn ?? 0, place);
      place.setTranslationFromFloats(at[0], at[1], at[2]);
      place.multiplyToRef(shipRoot.getWorldMatrix(), world);
    } else world.copyFrom(shipRoot.getWorldMatrix());
    world.multiplyToRef(scene.getTransformMatrix(), world);
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      corner.set(
        i & 1 ? max[0] : min[0],
        i & 2 ? max[1] : min[1],
        i & 4 ? max[2] : min[2],
      );
      Vector3.TransformCoordinatesToRef(corner, world, out);
      // A corner behind the eye would come out on the wrong side.
      if (!(out.z >= 0 && out.z <= 1)) return undefined;
      const x = ((out.x + 1) / 2) * w,
        y = ((1 - out.y) / 2) * h;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return x1 < 0 || y1 < 0 || x0 > w || y0 > h
      ? undefined
      : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
}
