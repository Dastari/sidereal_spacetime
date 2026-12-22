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
  const layers = [neck, head].map((joint, i) => ({
    joint,
    share: i ? 1 - NECK : NECK,
    pose: new Quaternion(),
    raw: null as Quaternion | null,
  }));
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
    glancePitch = 0;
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
    restore() {
      for (const l of layers) {
        if (l.raw && l.joint.rotationQuaternion === l.pose)
          l.joint.rotationQuaternion = l.raw;
        l.raw = null;
      }
    },
    update(input: GazeInput) {
      const dt = clamp(input.dt, 0, 0.1);
      let goalYaw = 0,
        goalPitch = 0,
        halfLife = 0.12;
      if (input.free && input.point) {
        chest.computeWorldMatrix(true).invertToRef(inverse);
        Vector3.TransformCoordinatesToRef(input.point, inverse, to);
        Vector3.TransformCoordinatesToRef(
          head.computeWorldMatrix(true).getTranslationToRef(at) ?? at,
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
      if (Math.abs(yaw.x) + Math.abs(pitch.x) < 1e-4) return;
      for (const l of layers) {
        l.raw = l.joint.rotationQuaternion;
        if (!l.raw) continue;
        Quaternion.RotationYawPitchRollToRef(
          yaw.x * l.share,
          -pitch.x * l.share,
          0,
          turn,
        );
        l.raw.multiplyToRef(turn, l.pose);
        l.joint.rotationQuaternion = l.pose;
      }
    },
  };
}
