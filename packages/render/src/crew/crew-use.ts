import { rigWorld } from "../shadow-transform-refresh";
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
      /** A high seat: where the feet stand, and how far before its front edge. */
      rest?: { height: number; ahead: number };
      /** Something is close above, as an upper bunk: bent forward, clear of it. */
      under?: boolean;
    }
  /** Lying on the back with the feet ahead: the top of the mattress, and the edge that one gets in
   * over. `side` is 1 on the left of the body, -1 on the right, 0 past the feet. */
  | { kind: "bed"; height: number; side: 1 | -1 | 0; edge: number };

/** Seconds to put a hand on something, and to sit or stand up. */
const REACH_S = 0.5,
  SIT_S = 0.75,
  /** From sitting on the edge of a bed to lying in it. */
  LIE_S = 1;
/** Farther than this the body was moved by something else than sitting down. */
const FAR = 2.6;
/** From the feet to the middle of the body, and from its middle line to its back, metres. */
const HALF_BODY = 0.74,
  BACK = 0.125;
/** From the feet to the hips, sitting and lying; how far up the hips are when on the side. */
const HIP_SITTING = 0.3,
  HIP_LYING = 0.55,
  ON_SIDE = 0.05;
/** How far one leans forward on the edge of a bed, radians. */
const DUCK = 0.45;
/** And how far the back alone bends for one who stays there, under an upper bunk. */
const BEND = 0.5;
/** A bed no higher than this is sat on with the feet on the floor. */
const BEDSIDE = 0.7;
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
/** How far the legs have to reach down. */
const drop = (seat: { height: number; rest?: { height: number } }) =>
  seat.height - (seat.rest?.height ?? 0);
/** How far a body that sits here is moved from where it would stand: up, and to its back. */
export const seatMoves = (seat: Extract<VoxelCrewUse, { kind: "bench" }>) => ({
  up: HIP_SITTING + seat.height - CLIP_SEAT - HIP_LYING,
  back: seat.behind + between(HIPS, drop(seat)),
});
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
    lie = 0,
    clock = 0,
    quick = false,
    seated = false,
    moved = false;
  const at = new Vector3(),
    turn = new Quaternion(),
    one = new Vector3(1, 1, 1),
    axes = [new Vector3(), new Vector3(), new Vector3()];
  const goals = { R: new Matrix(), L: new Matrix() };
  /**
   * The body's place jumps on and off a seat in one frame. The body itself goes there from where it
   * was: `from` is that place in the frame of the parent, and `left` how much of the way is left.
   */
  const from = { at: new Vector3(), yaw: 0, left: 0 },
    before = { at: new Vector3(), yaw: 0, known: false };
  /** What is left of that way this frame, in the frame of the body. */
  const way = { x: 0, z: 0, yaw: 0 };
  const out = new Vector3(),
    upright = new Quaternion(),
    spin = new Quaternion();
  const turnBy = (pitch: number, roll: number) =>
    Quaternion.RotationYawPitchRollToRef(0, pitch, roll, spin);
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  /** Where the body is shown now, to go on from there when it turns back half way. */
  const depart = () => {
    const w = smooth(from.left);
    from.at.scaleInPlace(w).addInPlace(before.at.scale(1 - w));
    from.yaw = before.yaw + wrap(from.yaw - before.yaw) * w;
    from.left = 1;
  };
  const isSeat = (u: VoxelCrewUse | undefined) =>
    u?.kind === "bench" || u?.kind === "bed";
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
    return goals[key].multiplyToRef(rigWorld(root), goals[key]);
  };
  return {
    get sitting() {
      return sit > 0 && (isSeat(shown) || moved);
    },
    /** All the way down on its seat. */
    get settled() {
      return sit >= 1 && isSeat(shown);
    },
    /** Still coming up out of a bed. */
    get rising() {
      return !use && shown?.kind === "bed" && lie > 0;
    },
    /** More in bed than on its edge. */
    get lying() {
      return shown?.kind === "bed" && lie > 0.12;
    },
    /** How far the back is bent forward under something low, radians. */
    get bend() {
      return shown?.kind === "bench" && shown.under ? BEND * smooth(sit) : 0;
    },
    get lift() {
      return visual.position.y;
    },
    set(next: VoxelCrewUse | undefined, hurried: boolean) {
      const near =
        next &&
        (next.kind === "bench" ||
          next.kind === "bed" ||
          next.ahead <= REACH + 0.05);
      use = near ? next : undefined;
      if (use && use.kind !== shown?.kind && sit + reach === 0) clock = 0;
      quick = hurried;
    },
    /** Moves the body on and off the seat. Runs before the hands and feet are placed. */
    step(dt: number, still: boolean) {
      if (use && (!shown || use.kind === shown.kind || sit + reach === 0))
        shown = use;
      const seat = isSeat(use) && use!.kind === shown?.kind,
        touch = !!use && !isSeat(use) && shown?.kind === use.kind;
      const rate = quick ? 4 : 1;
      const ease = (v: number, on: boolean, s: number) =>
        still
          ? +on
          : on
            ? Math.min(1, v + dt / s)
            : Math.max(0, v - (dt * rate) / s);
      if (seat !== seated) {
        if (before.known) depart();
        seated = seat;
      }
      // Down on the edge of the bed first, and up from there again.
      const bed = shown?.kind === "bed";
      lie = ease(lie, seat && bed && sit >= 1, LIE_S);
      sit = ease(sit, seat || lie > 0, SIT_S);
      // Out of a bed it first comes up to the edge, and goes from there.
      if (seat || lie === 0) from.left = ease(from.left, false, SIT_S);
      if (Vector3.DistanceSquared(from.at, root.position) > FAR * FAR)
        from.left = 0;
      before.at.copyFrom(root.position);
      before.yaw = root.rotation.y;
      before.known = true;
      reach = ease(reach, touch, REACH_S);
      clock += still ? 0 : dt;
      if ((isSeat(shown) && sit > 0) || from.left > 0) {
        const w = smooth(sit);
        let yaw = 0;
        const down = shown?.kind === "bed" ? lie : 0;
        out.setAll(0);
        way.x = way.z = way.yaw = 0;
        if (shown?.kind === "bench")
          out.set(
            0,
            (shown.height - CLIP_SEAT) * w,
            (shown.behind + between(HIPS, drop(shown)) - 0.09) * w,
          );
        else if (shown?.kind === "bed") {
          yaw = (shown.side * Math.PI * w) / 2;
          // On the edge, looking out of the bed.
          const ahead = (shown.edge - between(HIPS, shown.height) + 0.09) * w;
          out.set(
            -Math.sin(yaw) * ahead,
            (shown.height - CLIP_SEAT) * w,
            -Math.cos(yaw) * ahead,
          );
        }
        Quaternion.RotationYawPitchRollToRef(yaw, 0, 0, upright);
        if (shown?.kind === "bed") {
          // Over sideways to the pillow while still at the edge, and from the side onto the back
          // further in: so the head stays below an upper bunk.
          const over = smooth(down / 0.65),
            turned = shown.side ? smooth((down - 0.35) / 0.65) : over;
          // Sitting, it leans out from under that bunk.
          turnBy(-DUCK * w * (1 - turned) ** 3, 0);
          upright.multiplyToRef(spin, upright);
          turnBy((over * Math.PI) / 2, 0);
          spin.multiplyToRef(upright, upright);
          turnBy(0, (-shown.side * turned * Math.PI) / 2);
          spin.multiplyToRef(upright, upright);
          // Those turns are about the hips, which take the shortest way.
          const hips =
            HIP_SITTING + (HIP_LYING - HIP_SITTING) * smooth(down * 3);
          at.set(
            out.x * (1 - turned),
            (out.y + HIP_SITTING) * (1 - over) + (shown.height + BACK) * over,
            out.z * (1 - turned) + (HIP_LYING - HALF_BODY) * over,
          );
          if (shown.side) at.y += ON_SIDE * over * (1 - turned);
          out.set(0, -hips, 0).rotateByQuaternionToRef(upright, out);
          out.addInPlace(at);
        }
        if (from.left > 0) {
          // The rest of the way, turned into the frame of the body.
          const rest = smooth(from.left);
          at.copyFrom(from.at).subtractInPlace(root.position);
          const c = Math.cos(-root.rotation.y),
            s = Math.sin(-root.rotation.y);
          way.x = (at.x * c + at.z * s) * rest;
          way.z = (at.z * c - at.x * s) * rest;
          way.yaw = wrap(from.yaw - root.rotation.y) * rest;
          // The seat travels along, so that hips, knees and feet stay together.
          const cw = Math.cos(way.yaw),
            sw = Math.sin(way.yaw);
          out.set(
            out.x * cw + out.z * sw + way.x,
            out.y + at.y * rest,
            out.z * cw - out.x * sw + way.z,
          );
          Quaternion.RotationYawPitchRollToRef(way.yaw, 0, 0, spin);
          spin.multiplyToRef(upright, upright);
        }
        visual.position.copyFrom(out);
        visual.rotationQuaternion ??= new Quaternion();
        visual.rotationQuaternion.copyFrom(upright);
        moved = true;
      } else if (moved) {
        visual.position.setAll(0);
        visual.rotationQuaternion?.copyFromFloats(0, 0, 0, 1);
        moved = false;
      }
      if (!use && sit + reach === 0) shown = undefined;
    },
    /** Where a foot goes while sitting, in the frame of the body, and how firmly. */
    foot(footX: number, footZ: number) {
      if (sit <= 0) return;
      const c = Math.cos(way.yaw),
        s = Math.sin(way.yaw),
        dx = footX - way.x,
        dz = footZ - way.z;
      const clipX = dx * c - dz * s,
        clipZ = dz * c + dx * s;
      const goal = (x: number, y: number, z: number, hold = 1) => ({
        x: x * c + z * s + way.x,
        y,
        z: z * c - x * s + way.z,
        weight: smooth(sit),
        /** Less than all of it while the legs go up on a bed. */
        hold,
      });
      if (shown?.kind === "bed") {
        // On the floor beside the bed, for as long as it sits on the edge.
        const hold = 1 - smooth(lie * 1.8);
        if (shown.height > BEDSIDE || hold <= 0) return;
        const out = shown.edge + between(FEET, shown.height);
        return goal(
          shown.side ? -shown.side * out : clipX,
          0,
          shown.side ? clipZ : -out,
          hold,
        );
      }
      if (shown?.kind !== "bench") return;
      return goal(
        clipX,
        shown.rest?.height ?? 0,
        shown.behind -
          (shown.rest ? shown.rest.ahead : between(FEET, shown.height)),
      );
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
      if (reach <= 0 || !shown || isSeat(shown)) return;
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
      sit = reach = lie = from.left = 0;
      seated = before.known = false;
      if (moved) {
        visual.position.setAll(0);
        visual.rotationQuaternion?.copyFromFloats(0, 0, 0, 1);
      }
      moved = false;
    },
  };
}
