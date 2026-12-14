import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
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
  const chain = { root, upper, lower, end, effector };
  const local = new Matrix(),
    scratch = new Matrix(),
    goal = new Matrix(),
    position = new Vector3(),
    direction = new Vector3(),
    desired = new Vector3(),
    correction = Quaternion.Identity(),
    rotation = new Matrix();
  const saved = [upper, lower, end].map((joint) => ({
    joint,
    rotation: joint.rotationQuaternion,
  }));
  let applied = false,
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
        reach = lift = side = tilt = 0;
        return;
      }
      const profile =
        cls === "pistol" || cls === "pistol1h" || cls === "smg"
          ? compact
          : long;
      // The authored carry already has distinct compact and long strides.
      const target =
        m.combat && !m.sprinting ? profile[m.holdPose ?? "aim"] : neutral;
      const t = m.reducedMotion
        ? 1
        : -Math.expm1(-Math.min(0.1, Math.max(0, dt)) * 20);
      lift += (target.lift - lift) * t;
      side += (target.side - side) * t;
      tilt += (target.tilt - tilt) * t;
      const tracking = m.combat && !m.sprinting ? m.aimPoint : undefined;
      const point = clip.endsWith(".shoot") ? undefined : tracking;
      const twoHands = profile === long || cls === "smg";
      reach += ((tracking && twoHands ? 1 : 0) - reach) * t;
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
      position.x += side + reach * 0.05;
      position.y += lift;
      // Fold in towards the belt, stopping short of the chest on short rigs.
      position.z += Math.min(
        Math.max(0, -lift) * 0.65 + reach * 0.06,
        Math.max(0, -0.185 - position.z),
      );
      // Aim from the animated grip, preserving its roll. The support hand
      // follows the corrected socket. Never bend back towards a near cursor.
      if (point) Vector3.TransformCoordinatesToRef(point, scratch, desired);
      Matrix.RotationXToRef(tilt, scratch);
      local.multiplyToRef(scratch, goal);
      if (point) {
        desired.subtractInPlace(position);
        Vector3.TransformNormalFromFloatsToRef(0, 0, -1, goal, direction);
        if (
          desired.lengthSquared() > 0.16 &&
          Vector3.Dot(direction.normalize(), desired.normalize()) > 0.75
        ) {
          Quaternion.FromUnitVectorsToRef(direction, desired, correction);
          correction.toRotationMatrix(rotation);
          goal.multiplyToRef(rotation, goal);
        }
      }
      goal.setTranslation(position);
      goal.multiplyToRef(world, scratch);
      for (const entry of saved)
        entry.rotation = entry.joint.rotationQuaternion;
      applied = true;
      solveTwoBone(chain, scratch);
    },
  };
}
