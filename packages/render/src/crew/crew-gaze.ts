import { rigWorld } from "../shadow-transform-refresh";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";

/** Largest turn of the head from the chest, radians: to a side, downward, and back. */
const SIDE = 1.15;
const DOWN = 0.55;
/** Collars and packs rise behind the head, so it hardly tips back at all. */
const BACK = 0.06;
/** A target further round than this is behind the body: stop following it. */
const LOST = 2.1;
const NECK = 0.4;
/** A leaning body never drops the face further than this below the way it is going. */
const DROOP = 0.12;
/** Rig metres the head comes forward off the neck per radian it tips back from the chest, so a
 * helmet keeps clear of a pack that rises behind it. */
const JUT = 0.38;
/** Behind a weapon the chest comes up to this lean, so the head can be level without going back. */
const BRACE = 0.06;

/** Share of an upward aim that the chest takes, and both shoulders with it: with a stock, and with
 * a sidearm, whose short reach would otherwise leave it under a chin that swings forward. */
const ARCH = 0.6,
  ARCH_SIDEARM = 1;
/** Rig metres the head comes forward to a stock at the shoulder, clear of the pack behind it. */
const PEER = 0.035;

export type GazeInput = {
  dt: number;
  /** The head is free: on deck, upright and no full-body action playing. */
  free: boolean;
  /** Standing with nothing to do; glances about now and then. */
  idle: boolean;
  /** Where the body is still turning to, radians left of the way the hips face. */
  ahead: number;
  /** World-space point to look at. */
  point?: Vector3;
  /** The body is upright on a deck, so its lean must not take the eyes with it. */
  level: boolean;
  /** Behind a weapon: the eye line follows its aim, level unless there is a point to aim at. */
  aiming: boolean;
  aim?: Vector3;
  /** 1 with a stock at the cheek, 0 with a weapon held out in front. */
  stock: number;
  /** On top of all of this, radians left, down and to the side: somebody who talks. */
  nod?: Readonly<{ yaw: number; pitch: number; roll: number }>;
};

/** Turns neck and head toward a point, into a turn, or idly around. Presentation only. */
export function createCrewGaze(
  joints: ReadonlyMap<string, TransformNode>,
  seed: number,
) {
  const neck = joints.get("neck"),
    head = joints.get("head"),
    chest = joints.get("chest");
  if (!neck || !head || !chest) return;
  const below = ["root", "pelvis", "spine"].flatMap((n) => joints.get(n) ?? []);
  const layers = [neck, head].map((joint, i) => ({
    joint,
    share: i ? 1 - NECK : NECK,
    pose: new Quaternion(),
    raw: null as Quaternion | null,
  }));
  const baseQ = new Quaternion(),
    chestQ = new Quaternion(),
    neckQ = new Quaternion(),
    headQ = new Quaternion(),
    back = new Quaternion(),
    ahead = Vector3.Zero(),
    across = Vector3.Zero(),
    chestPose = new Quaternion(),
    seat = head.position.clone();
  let moved = false,
    chestRaw: Quaternion | null = null;
  /** How much of the levelling applies, and how much of it belongs to a weapon. */
  const upright = { x: 0, v: 0 },
    sighting = { x: 0, v: 0 };
  /** Radians a rig-space turn points the face below the horizon. */
  const droop = (q: Quaternion, face: Vector3) => {
    ahead.copyFrom(face).applyRotationQuaternionInPlace(q);
    return Math.atan2(-ahead.y, Math.hypot(ahead.x, ahead.z));
  };
  /** Tip a joint back about the cross axis of the way `ahead` faces, under this parent. */
  const tipBack = (parent: Quaternion, pose: Quaternion, angle: number) => {
    const n = Math.hypot(ahead.x, ahead.z) || 1;
    across.copyFromFloats(-ahead.z / n, 0, ahead.x / n);
    Quaternion.RotationAxisToRef(across, angle, back);
    parent.conjugateToRef(turn);
    turn.multiplyInPlace(back).multiplyInPlace(parent);
    turn.multiplyToRef(pose, pose);
  };
  // Which way each joint calls forward, from the pose the rig is built in.
  for (const n of [...below, chest])
    chestQ.multiplyInPlace(n.rotationQuaternion!);
  const chestFace = new Vector3(0, 0, -1).applyRotationQuaternionInPlace(
      chestQ.conjugate(),
    ),
    headFace = new Vector3(0, 0, -1).applyRotationQuaternionInPlace(
      chestQ
        .multiply(neck.rotationQuaternion!)
        .multiply(head.rotationQuaternion!)
        .conjugate(),
    );
  const turn = new Quaternion(),
    to = Vector3.Zero(),
    at = Vector3.Zero();
  const inverse = chest.getWorldMatrix().clone();
  const yaw = { x: 0, v: 0 },
    pitch = { x: 0, v: 0 };
  const ease = (s: typeof yaw, goal: number, halfLife: number, dt: number) => {
    const y = (2 * Math.LN2) / halfLife,
      d = s.x - goal,
      j = s.v + d * y,
      e = Math.exp(-y * dt);
    s.x = goal + (d + j * dt) * e;
    s.v = (s.v - j * y * dt) * e;
  };
  // A small repeatable generator, so a crowd does not look round in step.
  let state = (Math.imul(seed + 1, 0x9e3779b1) ^ 0x5bd1e995) >>> 0;
  const random = () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
    return ((state ^ (state >>> 13)) >>> 0) / 0x100000000;
  };
  let wait = 1.6 + 3 * random(),
    hold = 0,
    glanceYaw = 0,
    glancePitch = 0,
    sight = 0,
    braced = 0;
  const clamp = (n: number, lo: number, hi: number) =>
    Math.max(lo, Math.min(hi, n));
  return {
    /** Current turn of the head from the chest, radians left and down. */
    get yaw() {
      return yaw.x;
    },
    get pitch() {
      return pitch.x;
    },
    /** How far below the horizon a weapon has the eyes looking, radians. */
    get sight() {
      return sight * clamp(sighting.x, 0, 1);
    },
    /** How far the chest has come up behind a weapon this frame, radians. */
    get braced() {
      return braced;
    },
    restore() {
      for (const l of layers) {
        if (l.raw && l.joint.rotationQuaternion === l.pose)
          l.joint.rotationQuaternion = l.raw;
        l.raw = null;
      }
      if (chestRaw && chest.rotationQuaternion === chestPose)
        chest.rotationQuaternion = chestRaw;
      chestRaw = null;
      if (moved) head.position.copyFrom(seat);
      moved = false;
    },
    update(input: GazeInput) {
      const dt = clamp(input.dt, 0, 0.1);
      braced = 0;
      let goalYaw = 0,
        goalPitch = 0,
        halfLife = 0.12;
      if (input.free && input.point) {
        rigWorld(chest).invertToRef(inverse);
        Vector3.TransformCoordinatesToRef(input.point, inverse, to);
        Vector3.TransformCoordinatesToRef(
          rigWorld(head).getTranslationToRef(at) ?? at,
          inverse,
          at,
        );
        to.subtractInPlace(at);
        const level = Math.hypot(to.x, to.z),
          round = Math.atan2(-to.x, -to.z);
        if (level > 0.15 && Math.abs(round) < LOST) {
          goalYaw = round;
          goalPitch = Math.atan2(-to.y, level);
        }
      } else if (input.free && input.idle) {
        wait -= dt;
        if (wait <= 0) {
          hold = 0.7 + 1.5 * random();
          const side = glanceYaw > 0 ? -1 : 1;
          // Usually to the other side than last time.
          glanceYaw = (random() < 0.7 ? side : -side) * (0.25 + 0.5 * random());
          glancePitch = -0.03 + 0.16 * random();
          wait = hold + 2 + 4.5 * random();
        }
        hold -= dt;
        if (hold > 0) {
          goalYaw = glanceYaw;
          goalPitch = glancePitch;
        }
      } else wait = Math.max(wait, 1.2);
      if (input.free && !input.point && Math.abs(input.ahead) > 0.02) {
        // The head arrives first in a turn.
        goalYaw += clamp(input.ahead * 0.6, -0.7, 0.7);
        halfLife = 0.05;
      }
      ease(yaw, clamp(goalYaw, -SIDE, SIDE), halfLife, dt);
      ease(pitch, clamp(goalPitch, -BACK, DOWN), halfLife, dt);
      ease(upright, input.level ? 1 : 0, 0.06, dt);
      ease(sighting, input.level && input.aiming ? 1 : 0, 0.06, dt);
      const nod = input.nod;
      const turned =
        Math.abs(yaw.x) +
          Math.abs(pitch.x) +
          (nod
            ? Math.abs(nod.yaw) + Math.abs(nod.pitch) + Math.abs(nod.roll)
            : 0) >
        1e-4;
      if (!turned && upright.x < 1e-3) return;
      for (const l of layers) {
        l.raw = l.joint.rotationQuaternion;
        if (l.raw) l.pose.copyFrom(l.raw);
        l.joint.rotationQuaternion = l.pose;
      }
      if (upright.x > 1e-3) {
        const share = clamp(upright.x, 0, 1),
          held = clamp(sighting.x, 0, 1);
        baseQ.copyFromFloats(0, 0, 0, 1);
        for (const n of below) baseQ.multiplyInPlace(n.rotationQuaternion!);
        baseQ.multiplyToRef(chest.rotationQuaternion!, chestQ);
        let lean = droop(chestQ, chestFace);
        if (held > 1e-3) {
          if (input.aim) {
            head.getAbsolutePosition().subtractToRef(input.aim, to);
            sight = clamp(
              Math.atan2(to.y, Math.max(0.6, Math.hypot(to.x, to.z))),
              -0.5,
              0.5,
            );
          } else if (input.aiming) sight = 0;
        }
        // The chest comes up out of a lean, and takes its part in looking up a barrel.
        const rise =
          held *
          (Math.max(0, lean - BRACE) +
            (input.stock ? ARCH : ARCH_SIDEARM) * Math.max(0, -sight));
        if (rise > 1e-4) {
          chestRaw = chest.rotationQuaternion!;
          chestPose.copyFrom(chestRaw);
          braced = rise * share;
          tipBack(baseQ, chestPose, braced);
          chest.rotationQuaternion = chestPose;
          baseQ.multiplyToRef(chestPose, chestQ);
          lean = droop(chestQ, chestFace);
        }
        const [neckPose, headPose] = layers.map((l) => l.pose);
        chestQ.multiplyToRef(neckPose, neckQ);
        neckQ.multiplyToRef(headPose, headQ);
        const now = droop(headQ, headFace);
        let want = DROOP * Math.tanh(now / DROOP);
        if (held > 1e-3) {
          want += (sight - want) * held;
        }
        const lift = (now - want) * share;
        tipBack(chestQ, neckPose, lift * NECK);
        chestQ.multiplyToRef(neckPose, neckQ);
        tipBack(neckQ, headPose, lift * (1 - NECK));
        // Forward along the deck, the way the head faces.
        ahead.y = 0;
        ahead
          .normalize()
          .scaleInPlace(
            share *
              (JUT * Math.max(0, lean - now + lift) +
                PEER * input.stock * held),
          );
        neckQ.conjugateInPlace();
        seat.copyFrom(head.position);
        head.position.addInPlace(ahead.applyRotationQuaternionInPlace(neckQ));
        moved = true;
      }
      if (!turned) return;
      for (const l of layers) {
        if (!l.raw) continue;
        Quaternion.RotationYawPitchRollToRef(
          (yaw.x + (nod?.yaw ?? 0)) * l.share,
          -(pitch.x + (nod?.pitch ?? 0)) * l.share,
          (nod?.roll ?? 0) * l.share,
          turn,
        );
        l.pose.multiplyInPlace(turn);
      }
    },
  };
}
