import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { VoxelCrewMotion } from "./voxel-crew-clips";

/** Secondary movement on the study's Y-up joints. The parent facing, seat,
 * flight pitch and foot chains belong to the existing movement controllers. */
export function flightlineMotion(joints: ReadonlyMap<string, TransformNode>) {
  const spine = joints.get("spine"),
    head = joints.get("head");
  if (!spine || !head) return;
  const scratch = Quaternion.Identity();
  const jointLayer = (joint: TransformNode) => {
    const offset = Quaternion.Identity();
    let sampled: Quaternion | undefined;
    return {
      apply(yaw: number, pitch: number, bank: number) {
        const q = joint.rotationQuaternion;
        if (!q) return;
        sampled = q;
        Quaternion.RotationYawPitchRollToRef(yaw, pitch, bank, scratch);
        q.multiplyToRef(scratch, offset);
        joint.rotationQuaternion = offset;
      },
      restore() {
        if (sampled && joint.rotationQuaternion === offset)
          joint.rotationQuaternion = sampled;
        sampled = undefined;
      },
    };
  };
  const torso = jointLayer(spine),
    gaze = jointLayer(head);
  let roll = 0,
    glance = 0,
    time = 0;
  const clamp = (n: number) =>
    Number.isFinite(n) ? Math.max(-1, Math.min(1, n)) : 0;
  return {
    restore() {
      torso.restore();
      gaze.restore();
    },
    update(m: VoxelCrewMotion, dt: number, idle: boolean, oneShot: boolean) {
      if (
        m.reducedMotion ||
        m.dead ||
        m.seated ||
        m.downed ||
        m.climbing ||
        m.hovering ||
        oneShot ||
        m.eva?.cycling ||
        m.eva?.phase === "maglocked"
      ) {
        roll = glance = 0;
        return;
      }
      const step = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0;
      time += step;
      // Lead changes of direction with the torso. Counter-rotate the head so
      // the gaze remains stable while crossing a deck or braking in free EVA.
      const bank = m.eva
        ? clamp(m.eva.strafe) * 0.16 + clamp(m.eva.turn) * 0.11
        : m.moving && m.combat
          ? clamp(Math.sin(m.travelYaw ?? 0)) * 0.055
          : 0;
      const look =
        idle && !m.combat && !m.moving && !m.eva
          ? 0.065 * Math.sin(time * 1.17) * Math.sin(time * 0.57)
          : 0;
      roll += (bank - roll) * -Math.expm1(-step * 9);
      glance += (look - glance) * -Math.expm1(-step * 7);
      if (Math.abs(roll) > 0.0001) torso.apply(0, 0, roll);
      if (Math.abs(roll) + Math.abs(glance) > 0.0001)
        gaze.apply(glance, 0.18 * glance, -0.66 * roll);
    },
  };
}
