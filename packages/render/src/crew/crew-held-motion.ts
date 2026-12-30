import { rigWorld } from "../shadow-transform-refresh";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { blendProgress } from "./animation";
import { createArmRaise, LONG_RAISE_S, RAISE_S } from "./crew-arm-raise";
import { createHeldLife } from "./crew-held-life";
import {
  clearAhead,
  heldAhead,
  heldRoom,
  heldTurn,
  type HeadProfile,
  type HeldRoom,
  type StockProfile,
} from "./crew-worn-profile";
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

/** How far to the right of the eyes a long weapon is held, metres. A heavy one goes further out, so
 * that it lies between the shoulder plates and not across the left one. */
const ASIDE = 0.05,
  HEAVY_ASIDE = 0.12;

/** As far up as a weapon is raised at a point that is close and high, radians. The head goes back
 * no further, so beyond this the stock would swing into it. */
const STEEPEST: Readonly<Record<string, number>> = { heavy: 0.5, smg: 0.58 },
  STEEPEST_REST = 0.68;

/** Time to hand the arms over once an aim ends, the same as the clips take to blend. */
const HANDOVER_S = 0.2;

export function createHeldMotion(
  joints: ReadonlyMap<string, TransformNode>,
  root: TransformNode,
  model: TransformNode,
  /** Room to leave for the headgear being worn; none for a bare head. */
  headgear?: () => HeadProfile,
  /** What the weapon in the hand takes up behind its grip. */
  stock?: () => StockProfile | undefined,
  /** How far below the horizon the eyes follow the weapon, radians. */
  sight?: () => number,
  /** How far the chest has been raised behind the weapon, taking the arms with it, radians. */
  braced?: () => number,
  /** What walks and turns on the deck; without it the weapon is held stock still. */
  body?: TransformNode,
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
  let fitted: { stock: StockProfile; gear: HeadProfile } | undefined,
    room: HeldRoom | undefined;
  /** Room for this stock in front of this head, worked out once for the pair. */
  const roomFor = (
    gear: HeadProfile | undefined,
    drop: number,
    bladed: boolean,
  ) => {
    const held = stock?.();
    if (!gear || !held) return;
    if (fitted?.stock !== held || fitted.gear !== gear) {
      fitted = { stock: held, gear };
      room = heldRoom(held, gear, drop, bladed);
    }
    return room;
  };
  const raise = createArmRaise(joints);
  const life = body && createHeldLife(body);
  /** An aim that ends sets out from where the weapon is shown. Returns how far it got. */
  const lowerWeapon = (dt: number) => {
    if (aiming) {
      aiming = false;
      since = shown ? 0 : HANDOVER_S;
      from.copyFrom(carried);
      for (const shoulder of shoulders) shoulder.swung = shoulder.angle;
    }
    since += Math.max(0, dt);
    return blendProgress(since, HANDOVER_S);
  };
  /** Where an aim that is ending set out from, in the model's frame, into `rotation`. */
  const origin = (world: Matrix) => {
    world.invertToRef(scratch);
    rigWorld(chest).multiplyToRef(scratch, scratch);
    from.multiplyToRef(scratch, rotation);
    return rotation;
  };
  /** Take the right hand, and the weapon in it, to the goal in the model's frame. */
  const reachGoal = (world: Matrix) => {
    goal.multiplyToRef(world, scratch);
    if (!applied)
      for (const entry of saved)
        entry.rotation = entry.joint.rotationQuaternion;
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
    rigWorld(chest).invertToRef(scratch);
    rigWorld(effector).multiplyToRef(scratch, carried);
  };
  return {
    /** On the way up to an aim. */
    get rising() {
      return aiming && raise.rising;
    },
    /** Both hands have been placed for the aim: bring them there from wherever they were. */
    finish(dt: number) {
      if (aiming) raise.ease();
      raise.note(dt);
    },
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
      /** Plays that clip. */
      driver?: AnimationGroup,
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
        life?.rest(m, dt);
        const eased = lowerWeapon(dt);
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
          if (m.eva || m.seated || m.reducedMotion) raise.forget();
          return;
        }
        // Another pose has the arms now. Lower the weapon to it from where it was.
        const world = rigWorld(model);
        world.invertToRef(scratch);
        rigWorld(chain.effector).multiplyToRef(scratch, local);
        Matrix.DecomposeLerpToRef(origin(world), local, eased, goal);
        for (const shoulder of shoulders)
          shoulder.angle = shoulder.swung * (1 - eased);
        reachGoal(world);
        return;
      }
      const fresh = !aiming;
      if (m.reducedMotion || m.eva) raise.forget();
      if (fresh)
        raise.begin(/^(pistol|heavy)/.test(cls) ? LONG_RAISE_S : RAISE_S);
      raise.step(dt);
      aiming = true;
      if (driver && raise.rising) {
        for (const entry of saved)
          entry.rotation = entry.joint.rotationQuaternion;
        applied = raise.pose(driver);
      }
      const profile =
        cls === "pistol" || cls === "pistol1h" || cls === "smg"
          ? compact
          : long;
      // The authored carry already has distinct compact and long strides.
      const pose = m.holdPose ?? "scoped";
      const target = profile[pose];
      const t =
        m.reducedMotion || fresh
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
      const along = untold && m.aimAlongFacing;
      steady += ((untold && !clip.endsWith(".shoot") ? 1 : 0) - steady) * t;
      const raised = braced?.() ?? 0;
      if (
        !point &&
        !along &&
        steady + raised < 0.0001 &&
        Math.abs(lift) + Math.abs(side) + Math.abs(tilt) + reach < 0.0001
      ) {
        raise.forget();
        shown = false;
        return;
      }
      const world = rigWorld(model);
      world.invertToRef(scratch);
      rigWorld(chain.effector).multiplyToRef(scratch, local);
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
      const level = !bulky ? 0.035 : cls === "smg" ? 0.05 : 0.12;
      const fit = bulky ? roomFor(gear, level, cls === "heavy") : undefined;
      let turned = 0;
      if (head && scoped > 0.0001) {
        rigWorld(head).getTranslationToRef(visor);
        Vector3.TransformCoordinatesToRef(visor, scratch, visor);
        const tipped = sight?.() ?? 0;
        if (bulky) {
          // It comes up and goes down with the eyes, square to the line of sight. Without a head
          // to measure it is held where both hands reach it.
          const aside = cls === "heavy" ? HEAVY_ASIDE : ASIDE,
            drop = fit?.drop ?? (cls === "heavy" ? 0.16 : level),
            depth = fit ? heldAhead(fit, tipped) : cls === "heavy" ? 0.46 : 0.5,
            c = Math.cos(tipped),
            s = Math.sin(tipped);
          const y = -drop * c - depth * s,
            z = drop * s - depth * c;
          position.x += (visor.x + handed * aside - position.x) * scoped;
          position.y += (visor.y + y - position.y) * scoped;
          position.z += (visor.z + z - position.z) * scoped;
          turned = heldTurn(aside, y, z, tipped, cls === "heavy");
        } else {
          // Lowered as the head tips down; brought up with the eyes as it tips back, or the chin
          // would swing into it.
          const drop = level + proud * 0.5 + Math.max(0, tipped) * 0.6;
          const held = stock?.();
          const c = Math.cos(tipped),
            s = Math.sin(tipped),
            up = tipped < 0;
          let depth = visor.z - position.z + proud * 0.5;
          if (!up) depth += tipped * 0.25;
          // How it lies to the line of sight, and what the head leaves free there.
          const down = up ? drop : drop * c - depth * s;
          let ahead = up ? depth : drop * s + depth * c;
          if (held && gear)
            ahead = Math.max(ahead, clearAhead(held, gear, down));
          position.y += (visor.y - down * c - ahead * s - position.y) * scoped;
          position.z += (visor.z + down * s - ahead * c - position.z) * scoped;
        }
      }
      if (life) {
        life.update(m, cls, dt, raise.rising);
        position.x += handed * life.offset.x;
        position.y += life.offset.y;
        position.z -= life.offset.z;
      }
      // Aim from the animated grip, preserving its roll. The support hand
      // follows the corrected socket. Never bend back towards a near cursor.
      if (point) Vector3.TransformCoordinatesToRef(point, scratch, desired);
      Matrix.RotationXToRef(tilt, scratch);
      local.multiplyToRef(scratch, goal);
      if (along || raised + steady > 0.0001) {
        Vector3.TransformNormalFromFloatsToRef(0, 0, -1, goal, direction);
        direction.normalize();
        const flat = Math.hypot(direction.x, direction.z);
        if (flat > 0.1) {
          const pitch = (Math.atan2(direction.y, flat) - raised) * (1 - steady);
          // The remote root already faces the accepted bearing. Remove the
          // sideways cant of the authored grip, preserving pitch and recoil.
          visor.copyFromFloats(
            along ? 0 : (direction.x / flat) * Math.cos(pitch),
            Math.sin(pitch),
            along ? -Math.cos(pitch) : (direction.z / flat) * Math.cos(pitch),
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
        // Only a turn to the side counts for a point above the barrel: the arms
        // come up to it, near and far.
        direction.normalize();
        const flat = Math.hypot(desired.x, desired.z),
          climb = Math.atan2(desired.y, flat),
          own = Math.asin(Math.max(-1, Math.min(1, direction.y))),
          ownFlat = Math.hypot(direction.x, direction.z),
          rises = climb > own && flat > 1e-4 && ownFlat > 1e-4;
        const distance = rises ? flat : desired.length();
        let alignment: number;
        if (rises) {
          alignment =
            (direction.x * desired.x + direction.z * desired.z) /
            (flat * ownFlat);
          desired.y =
            flat *
            Math.tan(
              Math.min(climb, Math.max(own, STEEPEST[cls] ?? STEEPEST_REST)),
            );
          desired.normalize();
        } else alignment = Vector3.Dot(direction, desired.normalize());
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
      if (life) {
        // It turns about its own barrel only, and was pointed from where it is held.
        Matrix.RotationZToRef(life.offset.cant, rotation);
        rotation.multiplyToRef(goal, goal);
      }
      goal.setTranslation(position);
      shown = true;
      // Swing both clavicles forward to leave room for the head.
      const usual = !bulky ? 0 : cls === "heavy" ? 0.8 : 0.58,
        // Further round than this a shoulder takes its hand away from the weapon again.
        most = cls === "heavy" ? 1.45 : cls === "smg" ? 0.9 : 1.05,
        // The left one stays back from a heavy weapon, or its plate would stand in the stock.
        spread = cls === "heavy" ? 0.05 : most;
      const swing = bulky ? usual + (most - usual) * turned : proud * 3;
      for (const shoulder of shoulders)
        shoulder.angle =
          scoped > 0.0001 && (bulky || proud > 0)
            ? shoulder.turn *
              scoped *
              Math.min(swing, shoulder.turn > 0 ? most : spread)
            : 0;
      reachGoal(world);
    },
  };
}
