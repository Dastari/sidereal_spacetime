import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";

/**
 * What a falling body lets go of: it slips out of the hand and comes to lie flat beside the feet.
 * Presentation only, the item stays where the server has it. Places are in the body's own frame,
 * metres: +X right, +Y up, -Z ahead, the floor at 0.
 */
const FALL_MPS2 = 9.8;
/** To the right and back, out from under the body whichever way that goes down. */
const THROWN = { x: 1.15, y: 0.6, z: 0.3 };
/** It turns across the way the body looks. */
const ACROSS_RAD = 1;
/** It bounces once: so high and so long. */
const BOUNCE = { heightM: 0.035, seconds: 0.16 };

export function createGunFall() {
  const from = new Vector3(),
    size = new Vector3(),
    turned = new Quaternion(),
    lying = new Quaternion(),
    at = new Vector3(),
    turn = new Quaternion(),
    shown = new Matrix();
  let since = 0,
    lands = 0,
    floor = 0;
  return {
    /** `now`: how it is held. `shape`: its corners in its own frame, three numbers each. */
    begin(now: Matrix, shape: Float32Array) {
      now.decompose(size, turned, from);
      // The flat side it has more of underneath already goes down.
      const side = Vector3.Right().applyRotationQuaternion(turned),
        up = side.y < 0 ? Vector3.Down() : Vector3.Up(),
        over = new Quaternion();
      Quaternion.FromUnitVectorsToRef(side, up, over);
      Quaternion.RotationAxis(Vector3.Up(), ACROSS_RAD)
        .multiply(over)
        .multiplyToRef(turned, lying);
      Matrix.ComposeToRef(size, lying, Vector3.ZeroReadOnly, shown);
      let lowest = Infinity;
      for (let i = 0; i < shape.length; i += 3) {
        Vector3.TransformCoordinatesFromFloatsToRef(
          shape[i],
          shape[i + 1],
          shape[i + 2],
          shown,
          at,
        );
        lowest = Math.min(lowest, at.y);
      }
      floor = (Number.isFinite(lowest) ? -lowest : 0) + 0.004;
      since = 0;
      lands =
        (THROWN.y +
          Math.sqrt(
            THROWN.y ** 2 + 2 * FALL_MPS2 * Math.max(0, from.y - floor),
          )) /
        FALL_MPS2;
    },
    step(dt: number) {
      since += dt;
    },
    get lies() {
      return since >= lands + BOUNCE.seconds;
    },
    /** Where it is now. */
    pose(): Matrix {
      const t = Math.min(since, lands),
        hop = Math.min(1, Math.max(0, (since - lands) / BOUNCE.seconds));
      at.copyFromFloats(
        from.x + THROWN.x * t,
        since < lands
          ? Math.max(floor, from.y + THROWN.y * t - (FALL_MPS2 / 2) * t * t)
          : floor + BOUNCE.heightM * 4 * hop * (1 - hop),
        from.z + THROWN.z * t,
      );
      Quaternion.SlerpToRef(turned, lying, lands > 0 ? t / lands : 1, turn);
      return Matrix.ComposeToRef(size, turn, at, shown);
    },
  };
}
