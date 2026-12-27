import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { VoxelCrewEva } from "./voxel-crew-clips";

/**
 * A body afloat is loose: arms and legs drift, each in its own time, and hang behind when the pack
 * pushes the trunk. Laid over the flight clips, which hold the body flat. Presentation only.
 */

/** Seconds until the limbs are loose after a deck, and until they are gathered again. */
const LOOSE_S = 0.35,
  GATHER_S = 0.12;
/** Swings of the legs per second when the trunk is pushed, and how fast they die out. */
const SWING = 2 * Math.PI * 0.62,
  DAMPING = 0.42;
/** How far the legs hang behind for a full push, radians: sideways, turning, and braking. */
const BEHIND = { strafe: 0.26, turn: 0.32, brake: 0.42 };
/** Under full thrust ahead the limbs trail and drift this much. */
const TRAILING = 0.3;

type Limb = {
  name: string;
  /** Rest and drift about the body's own right (x) and up (y) axis, radians; and one drift's seconds. */
  x: number;
  dx: number;
  dy: number;
  every: number;
  /** Whether it hangs behind with the legs, and how much of the brake it takes. */
  sways: number;
  brake: number;
  arm: boolean;
};
const both = (side: "L" | "R", late: number): Limb[] => {
  const out = side === "R" ? 1 : -1;
  const limb = (
    name: string,
    x: number,
    dx: number,
    dy: number,
    every: number,
    o: Partial<Limb> = {},
  ): Limb => ({
    name: `${name}.${side}`,
    x,
    dx,
    dy: dy * out,
    every: every * late,
    sways: 0,
    brake: 0,
    arm: false,
    ...o,
  });
  return [
    limb("thigh", 0.16, 0.13, 0.05, 5.3, { sways: 0.7, brake: 1 }),
    limb("shin", -0.36, 0.17, 0, 4.1, { sways: 0.5, brake: -1.1 }),
    limb("upper_arm", 0.05, 0.16, 0.12, 4.7, { arm: true }),
    limb("forearm", -0.08, 0.15, 0.05, 3.6, { arm: true }),
  ];
};
const LIMBS = [...both("L", 1), ...both("R", 1.17)];

export function createCrewFloat(
  joints: ReadonlyMap<string, TransformNode>,
  root: TransformNode,
) {
  const limbs = LIMBS.flatMap((limb, i) => {
    const joint = joints.get(limb.name);
    return joint
      ? [
          {
            ...limb,
            joint,
            starts: i * 2.4 + (root.uniqueId % 17),
            own: null as Quaternion | null,
            now: new Quaternion(),
          },
        ]
      : [];
  });
  let time = 0,
    loose = 0,
    armsLoose = 0,
    trail = 0,
    side = 0,
    sideV = 0,
    brake = 0,
    brakeV = 0,
    shown = false;
  const axis = new Vector3(),
    turn = new Quaternion(),
    inverse = new Matrix(),
    frame = new Matrix();
  const ease = (from: number, to: number, halfLife: number, dt: number) =>
    from + (to - from) * -Math.expm1((-Math.LN2 * dt) / halfLife);
  return {
    /** Before the clips pose the body anew. */
    restore() {
      if (!shown) return;
      for (const limb of limbs)
        if (limb.joint.rotationQuaternion === limb.now)
          limb.joint.rotationQuaternion = limb.own;
      shown = false;
    },
    /** After the clips. `eva` only while the body really floats; hands that hold something keep still. */
    step(dt: number, eva: VoxelCrewEva | undefined, handsFree: boolean) {
      loose = ease(loose, eva ? 1 : 0, eva ? LOOSE_S : GATHER_S, dt);
      if (loose < 0.002) {
        loose = armsLoose = side = sideV = brake = brakeV = 0;
        return;
      }
      time += dt;
      armsLoose = ease(armsLoose, handsFree ? 1 : 0, 0.15, dt);
      trail = ease(trail, Math.max(0, eva?.forward ?? 0), 0.2, dt);
      // The legs swing past where they hang and come back, as anything heavy on a string.
      const toSide = eva
          ? -(eva.strafe * BEHIND.strafe + eva.turn * BEHIND.turn)
          : 0,
        toBrake = Math.max(0, -(eva?.forward ?? 0)) * BEHIND.brake;
      for (let left = dt; left > 0; left -= 1 / 120) {
        const s = Math.min(left, 1 / 120);
        sideV +=
          (SWING * SWING * (toSide - side) - 2 * DAMPING * SWING * sideV) * s;
        side += sideV * s;
        brakeV +=
          (SWING * SWING * (toBrake - brake) - 2 * DAMPING * SWING * brakeV) *
          s;
        brake += brakeV * s;
      }
      const drifts = 1 - (1 - TRAILING) * Math.min(1, trail);
      const world = root.computeWorldMatrix(true);
      for (const limb of limbs) {
        const { joint } = limb;
        limb.own = joint.rotationQuaternion;
        if (!joint.parent || !limb.own) continue;
        // A body that holds something out is tense down to its feet.
        const much = loose * (limb.arm ? armsLoose : 0.2 + 0.8 * armsLoose),
          t = ((time + limb.starts) * 2 * Math.PI) / limb.every;
        // Two waves that never meet again, so that nothing repeats.
        const wave = (Math.sin(t) + 0.6 * Math.sin(t * 0.618 + 1.3)) / 1.6,
          other = (Math.sin(t * 0.81 + 2) + 0.6 * Math.sin(t * 0.47)) / 1.6;
        axis.set(
          (limb.x + limb.dx * wave) * drifts + brake * limb.brake,
          limb.dy * (0.6 + other) * drifts + side * limb.sways,
          0,
        );
        const angle = axis.length() * much;
        if (angle < 1e-4) {
          limb.now.copyFrom(limb.own);
        } else {
          (joint.parent as TransformNode)
            .computeWorldMatrix(true)
            .invertToRef(inverse);
          world.multiplyToRef(inverse, frame);
          Vector3.TransformNormalToRef(axis, frame, axis);
          Quaternion.RotationAxisToRef(axis.normalize(), angle, turn);
          turn.multiplyToRef(limb.own, limb.now);
        }
        joint.rotationQuaternion = limb.now;
        joint.computeWorldMatrix(true);
      }
      shown = true;
    },
  };
}
