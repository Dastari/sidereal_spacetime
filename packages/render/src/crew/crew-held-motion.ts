import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { blendProgress } from "./animation";
import { solveTwoBone } from "./voxel-ik";
import type { VoxelCrewMotion } from "./voxel-crew-clips";

// Offsets relative to the study's authored pose, in model metres, +Y up.
// Resolve the whole right chain before the support-hand solver runs. The prop
// stays parented to its animated grip throughout the transition.
const neutral = { lift: 0, side: 0, tilt: 0 };
const compact = {
  hip: { lift: -0.193, side: 0.075, tilt: -0.055 },
  aim: neutral,
  scoped: { lift: 0.047, side: 0.034, tilt: -0.025 },
};
const long = {
  hip: { lift: -0.15, side: 0.073, tilt: -0.04 },
  aim: neutral,
  scoped: { lift: 0.056, side: 0.025, tilt: -0.035 },
};

export function createHeldMotion(
  joints: ReadonlyMap<string, TransformNode>,
  root: TransformNode,
  model: TransformNode,
) {
  const upper = joints.get("upper_arm.R"),
    lower = joints.get("forearm.R"),
    end = joints.get("hand.R"),
    effector = joints.get("prop.R");
  if (!upper || !lower || !end || !effector) return;
  const head = joints.get("head");
  const chain = { root, upper, lower, end, effector };
  const local = new Matrix(),
    scratch = new Matrix(),
    goal = new Matrix(),
    position = new Vector3(),
    direction = new Vector3(),
    desired = new Vector3(),
    visor = new Vector3(),
    correction = Quaternion.Identity(),
    rotation = new Matrix();
  const handed = model.getScene().useRightHandedSystem ? 1 : -1;
  const shoulders = ["R", "L"].flatMap((side, i) => {
    const joint = joints.get("shoulder." + side);
    return joint
      ? [{ joint, offset: Quaternion.Identity(), turn: i ? -1 : 1 }]
      : [];
  });
  const saved = [upper, lower, end, ...shoulders.map((s) => s.joint)].map(
    (joint) => ({
      joint,
      rotation: joint.rotationQuaternion,
    }),
  );
  let applied = false,
    scoped = 0,
    reach = 0,
    lift = 0,
    side = 0,
    tilt = 0;
  return {
    restore() {
      if (!applied) return;
      for (const entry of saved)
        entry.joint.rotationQuaternion = entry.rotation;
      applied = false;
    },
    update(
      m: VoxelCrewMotion,
      cls: string | null,
      clip: string | undefined,
      dt: number,
    ) {
      if (
        !cls ||
        !clip ||
        !/^(pistol1h|pistol|smg|carbine|rifle|shotgun|heavy|beam|rail)$/.test(
          cls,
        ) ||
        !/\.(aim|shoot|idle_armed|walk_armed|run_armed)$/.test(clip)
      ) {
        scoped = reach = lift = side = tilt = 0;
        return;
      }
      const profile =
        cls === "pistol" || cls === "pistol1h" || cls === "smg"
          ? compact
          : long;
      // The authored carry already has distinct compact and long strides.
      const pose = m.holdPose ?? "scoped";
      const target = m.combat ? profile[pose] : neutral;
      const t = m.reducedMotion
        ? 1
        : -Math.expm1(-Math.min(0.1, Math.max(0, dt)) * 20);
      const upright = m.combat && !m.eva && pose === "scoped";
      scoped += ((upright ? 1 : 0) - scoped) * t;
      lift += (target.lift - lift) * t;
      side += (target.side - side) * t;
      tilt += (target.tilt - tilt) * t;
      const tracking = m.combat ? m.aimPoint : undefined;
      const point = clip.endsWith(".shoot") ? undefined : tracking;
      const bulky = profile === long || cls === "smg";
      reach += ((tracking && bulky ? 1 : 0) - reach) * t;
      if (
        !point &&
        Math.abs(lift) + Math.abs(side) + Math.abs(tilt) + reach < 0.0001
      )
        return;
      const world = model.computeWorldMatrix(true);
      world.invertToRef(scratch);
      chain.effector.computeWorldMatrix(true).multiplyToRef(scratch, local);
      local.getTranslationToRef(position);
      // Leave elbow travel for the support hand through the strafe stride.
      position.x -= handed * (side + reach * 0.05);
      position.y += lift;
      // Fold in towards the belt, stopping short of the chest on short rigs.
      position.z += Math.min(
        Math.max(0, -lift) * 0.65 + reach * 0.06,
        Math.max(0, -0.185 - position.z),
      );
      // The different prop clips place the hands at very different heights.
      // Use the moving head as a stable reference in the upright study rig.
      if (head && scoped > 0.0001) {
        head.computeWorldMatrix(true).getTranslationToRef(visor);
        Vector3.TransformCoordinatesToRef(visor, scratch, visor);
        const drop = !bulky ? 0.035 : cls === "smg" ? 0.05 : 0.12;
        position.y += (visor.y - drop - position.y) * scoped;
        if (bulky) {
          // The longer rail stock needs 15 mm more visor clearance during a sprint.
          const depth =
            cls === "rail"
              ? 0.495
              : /^(beam|carbine|heavy)$/.test(cls)
                ? 0.48
                : 0.42;
          position.x += (visor.x + handed * 0.05 - position.x) * scoped;
          position.z += (visor.z - depth - position.z) * scoped;
        }
      }
      // Aim from the animated grip, preserving its roll. The support hand
      // follows the corrected socket. Never bend back towards a near cursor.
      if (point) Vector3.TransformCoordinatesToRef(point, scratch, desired);
      Matrix.RotationXToRef(tilt, scratch);
      local.multiplyToRef(scratch, goal);
      if (point) {
        desired.subtractInPlace(position);
        Vector3.TransformNormalFromFloatsToRef(0, 0, -1, goal, direction);
        // The cursor can pass right through the model or turn faster than
        // the body. Taper the correction at both edges of the tracking cone
        // so crossing either boundary never snaps back to the authored pose.
        const distance = desired.length();
        const alignment = Vector3.Dot(
          direction.normalize(),
          desired.normalize(),
        );
        const weight =
          blendProgress(distance - 0.2, 0.5) *
          blendProgress(alignment - 0.45, 0.5);
        if (weight > 0) {
          Vector3.LerpToRef(direction, desired, weight, desired);
          Quaternion.FromUnitVectorsToRef(
            direction,
            desired.normalize(),
            correction,
          );
          correction.toRotationMatrix(rotation);
          goal.multiplyToRef(rotation, goal);
        }
      }
      goal.setTranslation(position);
      goal.multiplyToRef(world, scratch);
      for (const entry of saved)
        entry.rotation = entry.joint.rotationQuaternion;
      if (scoped > 0.0001 && bulky) {
        // Swing both clavicles forward to leave room for the head. Work in
        // the rig's parent frame so the model's handedness is applied once.
        const swing = (cls === "heavy" ? 0.8 : 0.58) * scoped;
        for (const { joint, offset, turn } of shoulders) {
          if (!joint.rotationQuaternion || !joint.parent) continue;
          joint.parent.getWorldMatrix().invertToRef(local);
          world.multiplyToRef(local, rotation);
          Vector3.TransformNormalFromFloatsToRef(0, 1, 0, rotation, direction);
          Quaternion.RotationAxisToRef(direction, turn * swing, correction);
          correction.multiplyToRef(joint.rotationQuaternion, offset);
          joint.rotationQuaternion = offset;
        }
      }
      applied = true;
      solveTwoBone(chain, scratch);
    },
  };
}
