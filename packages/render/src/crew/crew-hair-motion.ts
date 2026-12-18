import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import type { VoxelCrewMotion } from "./voxel-crew-clips";

/** These cuts have free lengths weighted to both hair joints in full and cap fits. */
const flowing = new Set([
  "hair.braids",
  "hair.long_ponytail",
  "hair.high_ponytail",
  "hair.twin_tails",
  "hair.long_curls",
  "hair.long_straight",
  "hair.long_wavy",
  "hair.shoulder_wavy",
  "groom.high_ponytail",
  "groom.twin_tails",
]);

export function flowingHair(style: string) {
  return flowing.has(style);
}

// Exact damped oscillator over one frame with a constant target. Each joint
// carries pitch and roll in the same response, with a softer spring at the tip.
function hairJoint(joint: TransformNode, damping: number, frequency: number) {
  const result = Quaternion.Identity();
  let sample: Quaternion | undefined;
  let pitch = 0,
    roll = 0,
    pitchRate = 0,
    rollRate = 0;
  return {
    restore() {
      if (sample && joint.rotationQuaternion === result)
        joint.rotationQuaternion = sample;
      sample = undefined;
    },
    reset() {
      pitch = roll = pitchRate = rollRate = 0;
    },
    step(dt: number, lift: number, sway: number) {
      const decay = Math.exp(-damping * dt);
      const c = decay * Math.cos(frequency * dt);
      const s = (decay * Math.sin(frequency * dt)) / frequency;
      const k = (damping * damping + frequency * frequency) * s;
      const x = pitch - lift,
        z = roll - sway;
      pitch = lift + (c + damping * s) * x + s * pitchRate;
      roll = sway + (c + damping * s) * z + s * rollRate;
      pitchRate = (c - damping * s) * pitchRate - k * x;
      rollRate = (c - damping * s) * rollRate - k * z;
      const q = joint.rotationQuaternion;
      if (!q || Math.abs(pitch) + Math.abs(roll) < 0.0001) return;
      // Local +Y runs down the strand. Negative pitch lifts it behind the head.
      sample = q;
      Quaternion.RotationYawPitchRollToRef(0, -pitch, -roll, result);
      q.multiplyToRef(result, result);
      joint.rotationQuaternion = result;
    },
  };
}

/** Add inertia to the baked gait. Sample deck-local yaw, so a moving ship
 * or a floating camera origin cannot drive the strand. */
export function createHairMotion(
  joints: ReadonlyMap<string, TransformNode>,
  root: TransformNode,
) {
  const upper = joints.get("hair.1"),
    lower = joints.get("hair.2");
  if (!upper || !lower) return;
  const tie = hairJoint(upper, 15, 17),
    tip = hairJoint(lower, 9, 12);
  const previous = Vector3.Zero();
  let yaw: number | undefined;
  let style: string | undefined;
  let pack = false;
  const reset = () => {
    yaw = undefined;
    tie.reset();
    tip.reset();
  };
  return {
    fit(next: string | undefined, packed: boolean) {
      if (style !== next || pack !== packed) reset();
      style = next;
      pack = packed;
    },
    restore() {
      tie.restore();
      tip.restore();
    },
    update(m: VoxelCrewMotion, dt: number) {
      if (!style) return;
      if (
        m.reducedMotion ||
        m.seated ||
        m.dead ||
        m.downed ||
        m.eva ||
        !(dt > 0 && dt <= 0.15 && Number.isFinite(root.rotation.y))
      ) {
        reset();
        return;
      }
      const delta = root.rotation.y - (yaw ?? root.rotation.y);
      const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
      if (
        yaw !== undefined &&
        (Vector3.DistanceSquared(previous, root.position) > 1 ||
          Math.abs(turn) > 1.4)
      )
        reset();
      const rate = yaw === undefined ? 0 : Math.max(-5, Math.min(5, turn / dt));
      yaw = root.rotation.y;
      previous.copyFrom(root.position);
      const pace = m.moving
        ? m.sprinting
          ? 1
          : WALK_SPEED_MPS / SPRINT_SPEED_MPS
        : 0;
      const travel =
        m.combat && Number.isFinite(m.travelYaw) ? m.travelYaw! : 0;
      // Keep the fitted arc over back gear. The authored clip still drives
      // vertical bounce while the tip trails the turn.
      const lift = pack ? 0 : 0.14 * pace * Math.max(0, Math.cos(travel));
      const sway =
        (0.045 * rate + 0.12 * pace * Math.sin(travel)) * (pack ? 0.4 : 1);
      tie.step(dt, 0.6 * lift, 0.55 * sway);
      tip.step(dt, 0.4 * lift, 0.65 * sway);
    },
  };
}
