import { rigWorld } from "../shadow-transform-refresh";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { blendProgress } from "./animation";

/** Time to bring a weapon up with both hands well ahead of the body, and the longer way there of
 * a sidearm at arm's length or a heavy gun. Presentation only: a shot never waits for it. */
export const RAISE_S = 0.22,
  LONG_RAISE_S = 0.25;
/** The clips have mostly crossed over to the aim after this share of it. */
const CROSSED = 0.58;
/** How soon the swing an arm was in dies away, and the fastest that counts, radians per second. */
const FADE_S = 0.05,
  SWING = 12;

/** Brings both arms from wherever they were shown to an aim, joint by joint, so no elbow
 * whips round on the way. */
export function createArmRaise(joints: ReadonlyMap<string, TransformNode>) {
  const side = (s: "R" | "L") =>
    ["shoulder.", "upper_arm.", "forearm.", "hand."].flatMap((name) => {
      const joint = joints.get(name + s);
      return joint
        ? [
            {
              joint,
              last: new Quaternion(),
              spin: new Vector3(),
              from: new Quaternion(),
              swing: new Vector3(),
              shown: new Quaternion(),
              way: new Quaternion(),
              goal: new Quaternion(),
            },
          ]
        : [];
    });
  const all = [...side("R"), ...side("L")];
  // The body under them, down to the hips.
  const trunk = ["spine", "chest"].flatMap((name) => {
    const joint = joints.get(name);
    return joint
      ? [{ joint, goal: new Quaternion(), raw: null as Quaternion | null }]
      : [];
  });
  const above = ["shoulder.R", "shoulder.L", "neck", "head"].flatMap(
    (name) => joints.get(name) ?? [],
  );
  const refresh = () => {
    for (const { joint } of trunk) rigWorld(joint);
    for (const joint of above) rigWorld(joint);
  };
  const turn = new Quaternion(),
    left = new Quaternion(),
    axis = new Vector3();
  let known = false,
    lasts = RAISE_S,
    since = lasts;
  const spun = (by: Vector3, scale: number) => {
    const angle = by.length() * scale;
    if (angle < 1e-6) return turn.copyFromFloats(0, 0, 0, 1);
    by.normalizeToRef(axis);
    return Quaternion.RotationAxisToRef(axis, angle, turn);
  };
  return {
    /** An aim starts now and takes this long, seconds. */
    begin(seconds: number) {
      lasts = seconds;
      since = known ? 0 : lasts;
      for (const j of all) {
        j.from.copyFrom(j.last);
        j.swing.copyFrom(j.spin);
        j.way.copyFromFloats(0, 0, 0, 1);
        const fast = j.swing.length();
        if (fast > SWING) j.swing.scaleInPlace(SWING / fast);
      }
    },
    get rising() {
      return since < lasts;
    },
    /** Put both arms and the chest in the pose of the aim itself until `ease`. While the clips
     * still cross over, they pass through others that the raise should not follow. */
    pose(aim: AnimationGroup) {
      const frame = aim.getCurrentFrame(),
        settled = blendProgress(since - lasts * CROSSED, lasts * (1 - CROSSED));
      for (const { animation, target } of aim.targetedAnimations) {
        if (animation.targetProperty !== "rotationQuaternion") continue;
        const body = trunk.find(({ joint }) => joint === target);
        if (body?.joint.rotationQuaternion) {
          body.raw = body.joint.rotationQuaternion;
          Quaternion.SlerpToRef(
            animation.evaluate(frame) as Quaternion,
            body.raw,
            settled,
            body.goal,
          );
          body.joint.rotationQuaternion = body.goal;
          continue;
        }
        const j = all.find(({ joint }) => joint === target);
        if (!j) continue;
        j.goal.copyFrom(animation.evaluate(frame) as Quaternion);
        j.joint.rotationQuaternion = j.goal;
      }
      refresh();
      return true;
    },
    step(dt: number) {
      since += Math.max(0, dt);
    },
    ease() {
      if (trunk.some(({ raw }) => raw)) {
        for (const body of trunk) {
          if (body.raw) body.joint.rotationQuaternion = body.raw;
          body.raw = null;
        }
        refresh();
      }
      if (since >= lasts) return;
      const share = blendProgress(since, lasts),
        gone = FADE_S * -Math.expm1(-since / FADE_S);
      for (const { joint, from, swing, shown, way } of all) {
        if (!joint.rotationQuaternion) continue;
        spun(swing, gone).multiplyToRef(from, shown);
        // Half a turn away, the short way round can change sides while the goal still moves:
        // keep to the way it set out on.
        shown.conjugateToRef(left);
        joint.rotationQuaternion.multiplyToRef(left, left);
        if (Quaternion.Dot(left, way) < 0) left.scaleInPlace(-1);
        way.copyFrom(left);
        axis.copyFromFloats(left.x, left.y, left.z);
        const sin = axis.length();
        if (sin > 1e-6) {
          Quaternion.RotationAxisToRef(
            axis.scaleInPlace(1 / sin),
            2 * Math.atan2(sin, left.w) * share,
            turn,
          );
          turn.multiplyToRef(shown, shown);
        }
        joint.rotationQuaternion = shown;
      }
    },
    /** Remember the arms as this frame shows them. */
    note(dt: number) {
      for (const { joint, last, spin } of all) {
        const now = joint.rotationQuaternion;
        if (!now) continue;
        last.conjugateInPlace();
        now.multiplyToRef(last, turn);
        const w = (turn.w < 0 ? -2 : 2) / Math.max(dt, 1e-3);
        spin.copyFromFloats(turn.x * w, turn.y * w, turn.z * w);
        if (!known) spin.setAll(0);
        last.copyFrom(now);
      }
      known = true;
    },
    forget() {
      known = false;
      since = lasts;
    },
  };
}
