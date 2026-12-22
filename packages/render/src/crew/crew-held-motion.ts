import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { blendProgress } from "./animation";
import type { HeadProfile } from "./crew-worn-profile";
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

/** Time to hand the arms over once an aim ends, the same as the clips take to blend. */
const HANDOVER_S = 0.2;

export function createHeldMotion(
  joints: ReadonlyMap<string, TransformNode>,
  root: TransformNode,
  model: TransformNode,
  /** Room to leave for the headgear being worn; none for a bare head. */
  headgear?: () => HeadProfile,
  /** How far below the horizon the eyes follow the weapon, radians. */
  sight?: () => number,
  /** How far the chest has been raised behind the weapon, taking the arms with it, radians. */
  braced?: () => number,
) {
  const upper = joints.get("upper_arm.R"),
    lower = joints.get("forearm.R"),
    end = joints.get("hand.R"),
    effector = joints.get("prop.R");
  if (!upper || !lower || !end || !effector) return;
  const head = joints.get("head"),
    chest = joints.get("chest") ?? model;
  const chain = { root, upper, lower, end, effector };
  const local = new Matrix(),
    scratch = new Matrix(),
    goal = new Matrix(),
    carried = new Matrix(),
    from = new Matrix(),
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
      ? [
          {
            joint,
            offset: Quaternion.Identity(),
            turn: i ? -1 : 1,
            angle: 0,
            swung: 0,
          },
        ]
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
    tilt = 0,
    steady = 0,
    /** The weapon was last shown away from its clip, at `carried` from the chest. */
    shown = false,
    aiming = false,
    since = 0;
  /** An aim that starts or ends sets out from where the weapon is shown. Returns how far it got. */
  const handOver = (to: boolean, dt: number) => {
    if (aiming !== to) {
      aiming = to;
      since = shown ? 0 : HANDOVER_S;
      from.copyFrom(carried);
      for (const shoulder of shoulders) shoulder.swung = shoulder.angle;
    }
    since += Math.max(0, dt);
    return blendProgress(since, HANDOVER_S);
  };
  /** Where an aim that is starting or ending set out from, in the model's frame, into `rotation`. */
  const origin = (world: Matrix) => {
    world.invertToRef(scratch);
    chest.computeWorldMatrix(true).multiplyToRef(scratch, scratch);
    from.multiplyToRef(scratch, rotation);
    return rotation;
  };
  /** Take the right hand, and the weapon in it, to the goal in the model's frame. */
  const reachGoal = (world: Matrix) => {
    goal.multiplyToRef(world, scratch);
    for (const entry of saved) entry.rotation = entry.joint.rotationQuaternion;
    for (const { joint, offset, angle } of shoulders) {
      if (!angle || !joint.rotationQuaternion || !joint.parent) continue;
      // Work in the rig's parent frame so the model's handedness is applied once.
      joint.parent.getWorldMatrix().invertToRef(local);
      world.multiplyToRef(local, rotation);
      Vector3.TransformNormalFromFloatsToRef(0, 1, 0, rotation, direction);
      Quaternion.RotationAxisToRef(direction, angle, correction);
      correction.multiplyToRef(joint.rotationQuaternion, offset);
      joint.rotationQuaternion = offset;
    }
    applied = true;
    solveTwoBone(chain, scratch);
    // Keep where the arm got to, as seen from the chest: a hand-over goes along with a body
    // that leans, and does not wait for a goal beyond its reach.
    chest.computeWorldMatrix(true).invertToRef(scratch);
    effector.computeWorldMatrix(true).multiplyToRef(scratch, carried);
  };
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
        !m.combat ||
        !cls ||
        !clip ||
        !/^(pistol1h|pistol|smg|carbine|rifle|shotgun|heavy|beam|rail)$/.test(
          cls,
        ) ||
        !/\.(aim|shoot|idle_armed|walk_armed|run_armed)$/.test(clip)
      ) {
        scoped = reach = lift = side = tilt = steady = 0;
        const eased = handOver(false, dt);
        if (
          !shown ||
          eased === 1 ||
          m.reducedMotion ||
          m.eva ||
          m.seated ||
          m.dead ||
          m.downed ||
          m.climbing
        ) {
          shown = false;
          return;
        }
        // Another pose has the arms now. Lower the weapon to it from where it was.
        const world = model.computeWorldMatrix(true);
        world.invertToRef(scratch);
        chain.effector.computeWorldMatrix(true).multiplyToRef(scratch, local);
        Matrix.DecomposeLerpToRef(origin(world), local, eased, goal);
        for (const shoulder of shoulders)
          shoulder.angle = shoulder.swung * (1 - eased);
        reachGoal(world);
        return;
      }
      const eased = m.reducedMotion ? 1 : handOver(true, dt);
      const profile =
        cls === "pistol" || cls === "pistol1h" || cls === "smg"
          ? compact
          : long;
      // The authored carry already has distinct compact and long strides.
      const pose = m.holdPose ?? "scoped";
      const target = profile[pose];
      const t = m.reducedMotion
        ? 1
        : -Math.expm1(-Math.min(0.1, Math.max(0, dt)) * 20);
      const upright = !m.eva && pose === "scoped";
      scoped += ((upright ? 1 : 0) - scoped) * t;
      lift += (target.lift - lift) * t;
      side += (target.side - side) * t;
      tilt += (target.tilt - tilt) * t;
      const tracking = m.aimPoint;
      const point = clip.endsWith(".shoot") ? undefined : tracking;
      const bulky = profile === long || cls === "smg";
      reach += ((tracking && bulky ? 1 : 0) - reach) * t;
      // Nobody can say what another crew member aims at: hold the barrel level.
      const untold = !m.eva && !tracking;
      steady += ((untold && !clip.endsWith(".shoot") ? 1 : 0) - steady) * t;
      const raised = braced?.() ?? 0;
      if (
        !point &&
        steady + raised < 0.0001 &&
        Math.abs(lift) + Math.abs(side) + Math.abs(tilt) + reach < 0.0001
      ) {
        shown = false;
        return;
      }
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
      const gear = headgear?.();
      // Only short or bulky weapons come up as high as the eyes.
      const proud = !gear
        ? 0
        : !bulky || /^(smg|heavy)$/.test(cls)
          ? Math.max(gear.chin, gear.brow)
          : gear.chin;
      if (head && scoped > 0.0001) {
        head.computeWorldMatrix(true).getTranslationToRef(visor);
        Vector3.TransformCoordinatesToRef(visor, scratch, visor);
        const drop =
          (!bulky ? 0.035 : cls === "smg" ? 0.05 : 0.12) + proud * 0.5;
        // Chin or brow swing out as the head tips to follow a steeper aim.
        const tipped = sight?.() ?? 0,
          // These two are already held out further, near the end of the support arm.
          clear =
            proud * (/^(carbine|rail)$/.test(cls) ? 0.2 : 0.5) +
            Math.abs(tipped) * 0.25;
        const dip = !bulky
          ? Math.max(0, tipped) * 0.6
          : cls === "heavy"
            ? // Its deep receiver swings up at the jaw as the barrel rises.
              Math.max(0, -tipped) * 1.1
            : 0;
        position.y += (visor.y - drop - dip - position.y) * scoped;
        if (bulky) {
          // The longer rail and beam stocks need 15 mm more visor clearance during a sprint.
          const depth = /^(rail|beam)$/.test(cls)
            ? 0.495
            : /^(carbine|heavy)$/.test(cls)
              ? 0.48
              : 0.42;
          position.x += (visor.x + handed * 0.05 - position.x) * scoped;
          position.z += (visor.z - depth - clear - position.z) * scoped;
        } else position.z -= clear * scoped;
      }
      // Aim from the animated grip, preserving its roll. The support hand
      // follows the corrected socket. Never bend back towards a near cursor.
      if (point) Vector3.TransformCoordinatesToRef(point, scratch, desired);
      Matrix.RotationXToRef(tilt, scratch);
      local.multiplyToRef(scratch, goal);
      if (raised + steady > 0.0001) {
        Vector3.TransformNormalFromFloatsToRef(0, 0, -1, goal, direction);
        direction.normalize();
        const flat = Math.hypot(direction.x, direction.z);
        if (flat > 0.1) {
          const pitch = (Math.atan2(direction.y, flat) - raised) * (1 - steady);
          visor.copyFromFloats(
            (direction.x / flat) * Math.cos(pitch),
            Math.sin(pitch),
            (direction.z / flat) * Math.cos(pitch),
          );
          Quaternion.FromUnitVectorsToRef(direction, visor, correction);
          correction.toRotationMatrix(rotation);
          goal.multiplyToRef(rotation, goal);
        }
      }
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
      if (eased < 1) {
        Matrix.DecomposeLerpToRef(origin(world), goal, eased, local);
        goal.copyFrom(local);
      }
      shown = true;
      // Swing both clavicles forward to leave room for the head.
      const swing = (!bulky ? 0 : cls === "heavy" ? 0.8 : 0.58) + proud * 3,
        // Further round than this a shoulder takes its hand away from the weapon again.
        most = cls === "heavy" ? 1.2 : cls === "smg" ? 0.9 : 1.05,
        spread = cls === "heavy" ? 0.9 : most;
      for (const shoulder of shoulders)
        shoulder.angle =
          shoulder.swung * (1 - eased) +
          (scoped > 0.0001 && (bulky || proud > 0)
            ? eased *
              shoulder.turn *
              scoped *
              Math.min(swing, shoulder.turn > 0 ? most : spread)
            : 0);
      reachGoal(world);
    },
  };
}
