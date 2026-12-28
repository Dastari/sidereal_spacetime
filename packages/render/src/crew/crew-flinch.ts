import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";

/**
 * A body that is struck gives way and comes back. The blow bends the trunk and the head over
 * whatever they do at that moment, so somebody who runs, aims or sits goes on doing it. Presentation
 * only: the body's place never moves.
 */

/** How far each part turns for a blow of strength 1, radians, and which follows late. */
const PARTS = [
  { name: "spine", bend: 0.13, late: false },
  { name: "chest", bend: 0.17, late: false },
  { name: "neck", bend: 0.1, late: true },
  { name: "head", bend: 0.2, late: true },
] as const;
/** The trunk turns away from the side that was struck by this part of its bend. */
const TWIST = 0.55;
/** Swings per second and how fast they die out: once over, once a little back, and still. */
const SWING = 2 * Math.PI * 1.75,
  DAMPING = 0.62,
  /** The head hangs behind by this much of a frame's way, as a half-life in seconds. */
  LATE_S = 0.045;
/** Peak of such a swing for one unit of its first speed. */
const PEAK =
  Math.exp((-DAMPING * Math.acos(DAMPING)) / Math.sqrt(1 - DAMPING * DAMPING)) /
  SWING;
/** Several pellets or shots at once never fold a body further than this. */
const MOST = 1.9;

/** How fast the rest of a blow leaves a body that goes down, per second. */
const LIMP = 9;

/** One axis of the swing. */
class Swing {
  x = 0;
  v = 0;
  push(to: number) {
    this.v += to / PEAK;
  }
  step(dt: number) {
    // Small even steps: a slow picture must not make it stronger.
    for (let left = dt; left > 0; left -= 1 / 120) {
      const s = Math.min(left, 1 / 120);
      this.v += (-SWING * SWING * this.x - 2 * DAMPING * SWING * this.v) * s;
      this.x += this.v * s;
    }
    this.x = Math.max(-MOST, Math.min(MOST, this.x));
  }
}

export function createCrewFlinch(
  joints: ReadonlyMap<string, TransformNode>,
  root: TransformNode,
) {
  const parts = PARTS.flatMap((part) => {
    const joint = joints.get(part.name);
    return joint
      ? [
          {
            ...part,
            joint,
            own: null as Quaternion | null,
            now: new Quaternion(),
          },
        ]
      : [];
  });
  const x = new Swing(),
    z = new Swing(),
    twist = new Swing(),
    late = { x: 0, z: 0, twist: 0 };
  const axis = new Vector3(),
    turn = new Quaternion(),
    inverse = new Matrix(),
    frame = new Matrix();
  let bent = false,
    /** The last blow, in the body's own frame, and how long ago it was. */
    last: { x: number; z: number; ago: number } | undefined;
  return {
    /** Struck from the other side of `way`, the way the blow goes, in the world. */
    hit(way: Vector3, strength = 1) {
      Vector3.TransformNormalToRef(
        way,
        root.computeWorldMatrix(true).invertToRef(inverse),
        axis,
      );
      const length = Math.hypot(axis.x, axis.z);
      if (!(length > 1e-6)) return;
      const dx = axis.x / length,
        dz = axis.z / length;
      last = { x: dx, z: dz, ago: 0 };
      x.push(dx * strength);
      z.push(dz * strength);
      // The shoulder that is struck goes back; from ahead or behind it is now one, now the other.
      const side = Math.abs(dx) > 0.35 ? Math.sign(dx) : twist.x > 0 ? -1 : 1;
      twist.push(side * strength * TWIST);
    },
    /** The push of its own gun: straight back, more with the shoulder the stock lies on. */
    kick(strength: number) {
      if (!(strength > 0)) return;
      z.push(strength);
      twist.push(strength * TWIST);
    },
    /** Which way the body goes down after a blow just now: on its back, on its face, or as it likes. */
    get falls(): "back" | "front" | undefined {
      if (!last || last.ago > 1 || Math.abs(last.z) < 0.5) return undefined;
      // The body looks to -Z, so a blow that goes to +Z came from ahead.
      return last.z > 0 ? "back" : "front";
    },
    get bent() {
      return bent;
    },
    /** Before the clips pose the body anew. */
    restore() {
      if (!bent) return;
      for (const part of parts) part.joint.rotationQuaternion = part.own;
      bent = false;
    },
    /** After the clips, before the hands are put on what they hold. A `limp` body gives way no more:
     * what is left of a blow runs out while it goes down. */
    step(dt: number, still: boolean, limp = false) {
      if (last) last.ago += dt;
      if (limp)
        for (const swing of [x, z, twist]) {
          swing.x *= Math.exp(-dt * LIMP);
          swing.v = 0;
        }
      if (still) {
        for (const swing of [x, z, twist]) swing.x = swing.v = 0;
        late.x = late.z = late.twist = 0;
        return;
      }
      if (!limp) for (const swing of [x, z, twist]) swing.step(dt);
      const k = -Math.expm1((-Math.LN2 * dt) / LATE_S);
      late.x += (x.x - late.x) * k;
      late.z += (z.x - late.z) * k;
      late.twist += (twist.x - late.twist) * k;
      if (
        Math.abs(x.x) + Math.abs(z.x) + Math.abs(late.x) + Math.abs(late.z) <
        0.004
      )
        return;
      const world = root.computeWorldMatrix(true);
      for (const part of parts) {
        const { joint } = part,
          by = part.late ? late : { x: x.x, z: z.x, twist: twist.x };
        part.own = joint.rotationQuaternion;
        if (!joint.parent || !part.own) continue;
        (joint.parent as TransformNode)
          .computeWorldMatrix(true)
          .invertToRef(inverse);
        world.multiplyToRef(inverse, frame);
        // About the level axis across the blow, so that the top goes along with it.
        axis.set(by.z, part.late ? 0 : by.twist, -by.x);
        const angle = axis.length() * part.bend;
        if (angle < 1e-4) {
          part.now.copyFrom(part.own);
        } else {
          Vector3.TransformNormalToRef(axis, frame, axis);
          Quaternion.RotationAxisToRef(axis.normalize(), angle, turn);
          turn.multiplyToRef(part.own, part.now);
        }
        joint.rotationQuaternion = part.now;
        joint.computeWorldMatrix(true);
      }
      bent = true;
    },
  };
}
