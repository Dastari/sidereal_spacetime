import type { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { WeaponFeel } from "@sidereal/content/weapon-feel";
import { createImpulse } from "./impulse";

/** Largest view shift however fast the weapon fires, metres. */
export const MAX_KICK_M = 0.09;

/**
 * A small nudge of the shooter's own view, backwards along the shot. It is a view offset for one
 * drawn frame: the pointer and the aim sent to the server are worked out without it.
 */
export function createCameraKick() {
  const x = createImpulse(),
    y = createImpulse(),
    z = createImpulse();
  return {
    push(kick: WeaponFeel["kick"], direction: Vector3) {
      const flat = Math.hypot(direction.x, direction.z) || 1;
      const settle = kick.settleS / 3;
      x.push((-direction.x / flat) * kick.metres, 0.01, settle, 1.6);
      y.push(kick.metres * 0.45, 0.01, settle, 1.6);
      z.push((-direction.z / flat) * kick.metres, 0.01, settle, 1.6);
    },
    /** Advance and write the offset. False while the view is at rest. */
    step(dt: number, out: Vector3) {
      out.set(x.step(dt), y.step(dt), z.step(dt));
      const length = out.length();
      if (length > MAX_KICK_M) out.scaleInPlace(MAX_KICK_M / length);
      return length > 0.0001;
    },
    reset() {
      x.reset();
      y.reset();
      z.reset();
    },
  };
}
export type CameraKick = ReturnType<typeof createCameraKick>;
