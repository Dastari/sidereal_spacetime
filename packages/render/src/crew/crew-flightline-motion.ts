import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import type { VoxelCrewMotion } from "./voxel-crew-clips";

/** Secondary movement on the study's Y-up joints. The parent facing, seat,
 * flight pitch and foot chains belong to the existing movement controllers. */
export function flightlineMotion(joints: ReadonlyMap<string, TransformNode>) {
  const pelvis = joints.get("pelvis"),
    spine = joints.get("spine"),
    head = joints.get("head");
  if (!spine || !head) return;
  const scratch = Quaternion.Identity();
  const jointLayer = (joint: TransformNode) => {
    const offset = Quaternion.Identity();
    let sampled: Quaternion | undefined;
    return {
      apply(yaw: number, pitch: number, bank: number, parentFrame = false) {
        const q = joint.rotationQuaternion;
        if (!q) return;
        sampled = q;
        Quaternion.RotationYawPitchRollToRef(yaw, pitch, bank, scratch);
        if (parentFrame) scratch.multiplyToRef(q, offset);
        else q.multiplyToRef(scratch, offset);
        joint.rotationQuaternion = offset;
      },
      restore() {
        if (sampled && joint.rotationQuaternion === offset)
          joint.rotationQuaternion = sampled;
        sampled = undefined;
      },
    };
  };
  const neck = joints.get("neck");
  const collar = neck && jointLayer(neck);
  const torso = jointLayer(spine),
    gaze = jointLayer(head);
  // The unarmed sprint can bury the glove in a long fringe. Open each elbow
  // only at the crest of the forward swing, preserving the returning arm.
  const shoulders = ["shoulder.L", "shoulder.R"].flatMap((name) => {
    const joint = joints.get(name);
    return joint ? [jointLayer(joint)] : [];
  });
  const arms = ["L", "R"].flatMap((side) => {
    const upper = joints.get("upper_arm." + side),
      lower = joints.get("forearm." + side);
    return upper && lower
      ? [{ upper, side, swing: jointLayer(upper), bend: jointLayer(lower) }]
      : [];
  });
  // The study's pelvis translation lives below a -90° X root (local Z up).
  // Restore the sample before the animators write again, even on held poses.
  let sampledHeight: number | undefined;
  let roll = 0,
    glance = 0,
    drive = 0,
    momentum = 0,
    time = 0;
  const clamp = (n: number) =>
    Number.isFinite(n) ? Math.max(-1, Math.min(1, n)) : 0;
  return {
    restore() {
      torso.restore();
      collar?.restore();
      gaze.restore();
      for (const shoulder of shoulders) shoulder.restore();
      for (const arm of arms) {
        arm.swing.restore();
        arm.bend.restore();
      }
      if (pelvis && sampledHeight !== undefined)
        pelvis.position.z = sampledHeight;
      sampledHeight = undefined;
    },
    update(
      m: VoxelCrewMotion,
      dt: number,
      idle: boolean,
      fullBodyAction: boolean,
      freeRunWeight = 0,
      prone = 0,
      /** How far the head undoes the torso's pitch to stay level. */
      level = 0.7,
    ) {
      if (
        (m.reducedMotion && !prone) ||
        m.dead ||
        m.seated ||
        m.downed ||
        m.climbing ||
        m.hovering ||
        (!prone &&
          (fullBodyAction || m.eva?.cycling || m.eva?.phase === "maglocked"))
      ) {
        drive = momentum = roll = glance = 0;
        return;
      }
      const step = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0;
      time += step;
      // Difference of two exponential responses gives a short, reversible
      // weight shift without a fresh impulse every time a snapshot arrives.
      // It peaks at ~80 ms and settles to zero at any steady gait.
      const pace = m.moving
        ? m.sprinting
          ? 1
          : WALK_SPEED_MPS / SPRINT_SPEED_MPS
        : 0;
      if (m.eva) {
        drive = momentum = 0;
      } else if (
        Math.abs(momentum - pace) < 0.0001 &&
        Math.abs(drive - pace) < 0.0001
      ) {
        drive = momentum = pace;
      } else if (m.combat || m.crouching || m.carrying) {
        // Fade into an authored stance without a second braking impulse.
        const blend = -Math.expm1(-step * 20);
        drive += (pace - drive) * blend;
        momentum += (pace - momentum) * blend;
      } else {
        drive += (pace - drive) * -Math.expm1(-step * 21);
        momentum += (pace - momentum) * -Math.expm1(-step * 7);
      }
      const transfer = drive - momentum;
      if (pelvis && Math.abs(transfer) > 0.0001) {
        sampledHeight = pelvis.position.z;
        pelvis.position.z -= Math.abs(transfer) * 0.115;
      }
      // The prone pelvis turns an upright upper-body clip toward the deck.
      // Share the counter-rotation across the spine, gaze and both shoulders,
      // before the grip solver runs. Keep the authored leg thrust and roll.
      // Lift the helmet at the neck first so the chin clears the held prop.
      const neckLift = collar ? prone * 0.73 : 0;
      if (neckLift) collar?.apply(0, -neckLift, 0);
      const pitch = transfer * 0.41 - prone * 0.42;
      for (const shoulder of shoulders)
        if (prone) shoulder.apply(0, -prone * 0.88, 0, true);
      if (freeRunWeight > 0 && !m.eva)
        for (const arm of arms) {
          const rotation = arm.upper.rotationQuaternion;
          if (!rotation) continue;
          // The two upper arms share a forward X rotation on this rig.
          // Account for q and -q encoding the same orientation.
          const pitchX = rotation.w < 0 ? -rotation.x : rotation.x;
          const forward = Math.max(0, clamp((pitchX - 0.12) / 0.29));
          const ease = forward * forward * (3 - 2 * forward) * freeRunWeight;
          if (ease > 0) {
            arm.swing.apply(
              0,
              -0.33 * ease,
              (arm.side === "R" ? -0.12 : 0.12) * ease,
            );
            arm.bend.apply(0, -0.64 * ease, 0);
          }
        }
      // Lead changes of direction with the torso. Counter-rotate the head so
      // the gaze remains stable while crossing a deck or braking in free EVA.
      const bank = m.reducedMotion
        ? 0
        : m.eva
          ? clamp(m.eva.strafe) * 0.16 + clamp(m.eva.turn) * 0.11
          : m.moving
            ? clamp(Math.sin(m.travelYaw ?? 0)) *
              (m.combat ? 0.055 : m.sprinting ? 0.18 : 0.105)
            : 0;
      const look =
        idle && !m.combat && !m.moving && !m.eva
          ? 0.065 * Math.sin(time * 1.17) * Math.sin(time * 0.57)
          : 0;
      roll += (bank - roll) * -Math.expm1(-step * 9);
      glance += (look - glance) * -Math.expm1(-step * 7);
      if (Math.abs(roll) + Math.abs(pitch) > 0.0001)
        torso.apply(0, pitch, roll);
      if (Math.abs(roll) + Math.abs(glance) + Math.abs(pitch) > 0.0001)
        gaze.apply(
          glance,
          0.18 * glance - level * pitch - prone * 1.62 + neckLift,
          -0.66 * roll,
        );
    },
  };
}
