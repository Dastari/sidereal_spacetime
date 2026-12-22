import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";

/**
 * Something the body is using where it stands. Distances are metres from the body's own place and
 * floor, along the way it faces. Presentation only: the body's place is never moved.
 */
export type VoxelCrewUse =
  /** Hands on a counter: its top, and how far ahead its near edge is. */
  | { kind: "counter"; height: number; ahead: number }
  /** One hand on a wall terminal or kiosk: the middle of its screen, and how far ahead that is. */
  | { kind: "terminal"; height: number; ahead: number }
  /** Sitting: the top of the seat, and how far behind the body its front edge is (0 or less: on it). */
  | {
      kind: "bench";
      height: number;
      behind: number;
      /** The seat has a back, so there is no room for a pack or a slung gun. */
      backrest?: boolean;
    };

/** Seconds to put a hand on something, and to sit or stand up. */
const REACH_S = 0.5,
  SIT_S = 0.75;
/** Longest useful reach ahead of the body, metres. */
const REACH = 0.5;
const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};
/** Height above the floor of the seat the clip was made for, metres. */
const CLIP_SEAT = 0.235;
/**
 * How far the hips are behind the seat's front edge and the feet before it. These bodies have short
 * legs: on a seat as high as LOW the thighs lie flat, on one as high as HIGH only the edge is sat on.
 */
const LOW = 0.28,
  HIGH = 0.42,
  HIPS = [0.16, 0.03],
  FEET = [0.16, 0.08];
const between = ([low, high]: number[], height: number) =>
  low + (high - low) * smooth((height - LOW) / (HIGH - LOW));
/** From the grip to the skin below the palm, and to the tip of the pointing finger. */
const PALM = 0.045,
  TIP = 0.105;
/** From the middle of a sitting thigh to the grip of a hand on it. */
const LAP = 0.13;
/** Where a finger lands on the screen, metres from its middle, and the length of one touch. */
const TOUCHES = [
  [-0.05, 0.04],
  [0.05, 0.05],
  [0.02, -0.02],
  [-0.06, -0.05],
  [0.07, -0.04],
] as const;
const TOUCH_S = 0.55,
  READ_S = 1.3;

export function createCrewUse(root: TransformNode, visual: TransformNode) {
  let use: VoxelCrewUse | undefined,
    shown: VoxelCrewUse | undefined,
    reach = 0,
    sit = 0,
    clock = 0,
    quick = false,
    moved = false;
  const at = new Vector3(),
    turn = new Quaternion(),
    one = new Vector3(1, 1, 1),
    axes = [new Vector3(), new Vector3(), new Vector3()];
  const goals = { R: new Matrix(), L: new Matrix() };
  /** Fingers ahead, palm down or towards the screen; `side` is +1 for the right hand. */
  const hand = (
    key: "R" | "L",
    side: number,
    x: number,
    y: number,
    z: number,
    pitch: number,
    roll: number,
  ) => {
    // The hand's own axes: -Z along the fingers, +Y towards the thumb.
    const [right, up, back] = axes;
    back.set(side * 0.2, -Math.sin(pitch), Math.cos(pitch)).normalize();
    up.set(-side * Math.cos(roll), Math.sin(roll), 0);
    up.subtractInPlace(back.scale(Vector3.Dot(up, back))).normalize();
    Vector3.CrossToRef(up, back, right);
    Quaternion.RotationQuaternionFromAxisToRef(right, up, back, turn);
    at.set(x, y, z);
    Matrix.ComposeToRef(one, turn, at, goals[key]);
    return goals[key].multiplyToRef(root.computeWorldMatrix(true), goals[key]);
  };
  return {
    get sitting() {
      return sit > 0 && (shown?.kind === "bench" || moved);
    },
    get lift() {
      return visual.position.y;
    },
    set(next: VoxelCrewUse | undefined, hurried: boolean) {
      const near =
        next && (next.kind === "bench" || next.ahead <= REACH + 0.05);
      use = near ? next : undefined;
      if (use && use.kind !== shown?.kind && sit + reach === 0) clock = 0;
      quick = hurried;
    },
    /** Moves the body on and off the seat. Runs before the hands and feet are placed. */
    step(dt: number, still: boolean) {
      if (use && (!shown || use.kind === shown.kind || sit + reach === 0))
        shown = use;
      const seat = use?.kind === "bench" && shown?.kind === "bench",
        touch = !!use && use.kind !== "bench" && shown?.kind === use.kind;
      const rate = quick ? 4 : 1;
      const ease = (v: number, on: boolean, s: number) =>
        still
          ? +on
          : on
            ? Math.min(1, v + dt / s)
            : Math.max(0, v - (dt * rate) / s);
      sit = ease(sit, seat, SIT_S);
      reach = ease(reach, touch, REACH_S);
      clock += still ? 0 : dt;
      if (shown?.kind === "bench" && sit > 0) {
        const w = smooth(sit);
        visual.position.y = (shown.height - CLIP_SEAT) * w;
        visual.position.z =
          (shown.behind + between(HIPS, shown.height) - 0.09) * w;
        moved = true;
      } else if (moved) {
        visual.position.y = visual.position.z = 0;
        moved = false;
      }
      if (!use && sit + reach === 0) shown = undefined;
    },
    /** Where a foot goes while sitting, in the frame of the body, and how firmly. */
    foot(clipX: number) {
      if (shown?.kind !== "bench" || sit <= 0) return;
      return {
        x: clipX,
        z: shown.behind - between(FEET, shown.height),
        weight: smooth(sit),
      };
    },
    /** A hand resting on the thigh, from the hip and the knee in the frame of the body. */
    lap(key: "R" | "L", hip: Vector3, knee: Vector3) {
      if (shown?.kind !== "bench" || sit <= 0) return;
      const side = key === "R" ? 1 : -1;
      const pitch = Math.atan2(knee.y - hip.y, hip.z - knee.z);
      const along = 0.78,
        above = LAP;
      return {
        goal: hand(
          key,
          side,
          hip.x + (knee.x - hip.x) * along + side * 0.01,
          hip.y + (knee.y - hip.y) * along + above * Math.cos(pitch),
          hip.z + (knee.z - hip.z) * along - above * Math.sin(-pitch),
          pitch,
          0.12,
        ),
        weight: smooth(sit * 1.6 - 0.6),
      };
    },
    /** Where a hand goes; `busy` when the right hand holds something. */
    guide(key: "R" | "L", busy: boolean) {
      if (reach <= 0 || !shown || shown.kind === "bench") return;
      const side = key === "R" ? 1 : -1;
      const weight = smooth(reach);
      if (shown.kind === "counter") {
        if (key === "R" && busy) return;
        // One hand rests a little further on than the other, and both shift now and then.
        const drift = Math.sin(clock * 0.7 + side) * 0.008;
        return {
          goal: hand(
            key,
            side,
            side * 0.17 + drift,
            shown.height + PALM,
            -Math.min(REACH, shown.ahead + (side > 0 ? 0.09 : 0.06)) + drift,
            0,
            0.12,
          ),
          weight,
        };
      }
      if ((key === "R") === busy) return;
      const round = TOUCHES.length * TOUCH_S + READ_S;
      const t = clock % round;
      const n = Math.min(TOUCHES.length - 1, Math.floor(t / TOUCH_S));
      const from = TOUCHES[(n + TOUCHES.length - 1) % TOUCHES.length],
        to = TOUCHES[n],
        part = Math.min(1, t / TOUCH_S - n);
      const go = smooth(part / 0.55),
        off = 0.045 * (1 - Math.sin(Math.PI * smooth((part - 0.45) / 0.55)));
      return {
        goal: hand(
          key,
          side,
          side * 0.1 + from[0] + (to[0] - from[0]) * go,
          shown.height + from[1] + (to[1] - from[1]) * go,
          -Math.min(REACH, shown.ahead) + TIP + off,
          0.1,
          0.7,
        ),
        weight,
      };
    },
    reset() {
      use = shown = undefined;
      sit = reach = 0;
      if (moved) visual.position.y = visual.position.z = 0;
      moved = false;
    },
  };
}
