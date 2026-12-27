import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { solveTwoBone } from "./voxel-ik";

/**
 * The falls end with the arms held up as they came down. A body without strength lets them sink to
 * the floor beside it. Presentation only.
 */
/** Seconds after the body gives way in which the arms sink. */
const SINKS = { from: 0.85, to: 1.35 };
/** A resting arm is not quite straight, and the middle of the hand is this far above the floor. */
const LONG = 0.93,
  PALM_M = 0.05;

export function createLimpArms(
  joints: ReadonlyMap<string, TransformNode>,
  root: TransformNode,
  rigRoot: TransformNode,
) {
  const arms = (["R", "L"] as const).flatMap((side) => {
    const [upper, lower, end] = ["upper_arm", "forearm", "hand"].map((n) =>
        joints.get(`${n}.${side}`),
      ),
      effector = joints.get(`prop.${side}`) ?? end;
    return upper && lower && end && effector
      ? [{ upper, lower, end, effector }]
      : [];
  });
  const inverse = new Matrix(),
    goal = new Matrix();
  const at = (node: TransformNode) =>
    Vector3.TransformCoordinates(
      node.computeWorldMatrix(true).getTranslation(),
      inverse,
    );
  let since = 0;
  return {
    step(dt: number, down: boolean, still: boolean) {
      since = !down ? 0 : still ? SINKS.to : since + dt;
      if (since <= SINKS.from || arms.length < 2) return;
      const share = Math.min(1, (since - SINKS.from) / (SINKS.to - SINKS.from)),
        // They fall: slowly at first.
        weight = share * share;
      root.computeWorldMatrix(true).invertToRef(inverse);
      const shoulders = arms.map((arm) => at(arm.upper));
      arms.forEach((arm, i) => {
        const shoulder = shoulders[i]!,
          elbow = at(arm.lower),
          hand = at(arm.effector);
        const long =
          (Vector3.Distance(shoulder, elbow) + Vector3.Distance(elbow, hand)) *
          LONG;
        const reach = Math.sqrt(
          Math.max(0, long ** 2 - (shoulder.y - PALM_M) ** 2),
        );
        // Away from the other shoulder, and the way it already points.
        const out = shoulder.subtract(shoulders[1 - i]!);
        out.y = 0;
        out.normalize();
        const way = hand.subtract(shoulder);
        way.y = 0;
        way.scaleInPlace(0.8 / long).addInPlace(out);
        way.normalize();
        const rest = new Vector3(
          shoulder.x + way.x * reach,
          PALM_M,
          shoulder.z + way.z * reach,
        );
        const to = Vector3.Lerp(hand, rest, weight);
        // The hand goes on pointing along its arm.
        const turn = new Quaternion();
        Quaternion.FromUnitVectorsToRef(
          hand.subtract(shoulder).normalize(),
          to.subtract(shoulder).normalize(),
          turn,
        );
        const now = arm.effector.computeWorldMatrix(true).multiply(inverse);
        now.setTranslationFromFloats(0, 0, 0);
        now
          .multiply(Matrix.FromQuaternionToRef(turn, new Matrix()))
          .setTranslation(to)
          .multiplyToRef(root.getWorldMatrix(), goal);
        solveTwoBone({ root: rigRoot, ...arm }, goal);
      });
    },
  };
}
