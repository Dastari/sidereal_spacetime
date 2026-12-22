import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { blendProgress } from "./animation";
import { LEVEL, type SlungPose } from "./crew-sling";

const VOX = 1 / 32;
/** How gently an arm slows down before it reaches its limit, voxels. */
const SOFT = 0.8;
/** Time the arms take to give way once a weapon is put on the back, and to swing freely again. */
const EASE_S = 0.25;
/** An arm is never held back further than this, radians. */
const MOST = 1;

/** The back swing of the arms ends in front of a slung weapon. Runs on the finished pose. */
export function createSlingArms(
  joints: ReadonlyMap<string, TransformNode>,
  skeleton: Skeleton | null | undefined,
) {
  const chest = joints.get("chest");
  const bone = skeleton?.bones.find((b) => b.name === "chest");
  const arms = (["R", "L"] as const).flatMap((side) => {
    const chain = ["upper_arm.", "forearm.", "hand.", "prop."].map((n) =>
      joints.get(n + side),
    );
    if (!chest || !chain.every((n) => !!n)) return [];
    const [upper, ...below] = chain as TransformNode[];
    const above: TransformNode[] = [];
    let up = upper.parent;
    for (; up && up !== chest; up = up.parent)
      above.unshift(up as TransformNode);
    return up ? [{ above, upper, below }] : [];
  });
  if (!chest || !bone || arms.length < 2) return;
  // Everything here hangs from the chest, so the arms are followed from there by their own turns
  // alone: world matrices would be worked out down the whole body for each joint.
  const rest = bone.getAbsoluteInverseBindMatrix().clone().invert(),
    hand = rest.determinant() < 0 ? -1 : 1,
    acrossChest = Vector3.TransformNormal(
      new Vector3(1, 0, 0),
      rest.clone().invert(),
    ).normalize();
  const at = new Vector3(),
    p = new Vector3(),
    root = new Vector3(),
    axis = new Vector3(),
    facing = new Quaternion(),
    turn = new Quaternion();
  /** One joint further out along the arm. */
  const along = (joint: TransformNode) => {
    joint.position.applyRotationQuaternionToRef(facing, p);
    at.addInPlace(p);
    if (joint.rotationQuaternion)
      facing.multiplyToRef(joint.rotationQuaternion, facing);
  };
  const saved = arms.map(({ upper: joint }) => ({
    joint,
    rotation: null as Quaternion | null,
    shown: new Quaternion(),
  }));
  let applied = false,
    given: SlungPose["room"] | undefined,
    share = 0;
  return {
    restore() {
      if (!applied) return;
      for (const s of saved)
        if (s.rotation) {
          s.joint.rotationQuaternion = s.rotation;
          s.rotation = null;
        }
      applied = false;
    },
    update(wanted: SlungPose["room"] | undefined, dt: number) {
      share = Math.min(1, Math.max(0, share + (wanted ? dt : -dt) / EASE_S));
      if (wanted) given = wanted;
      const room = given;
      if (!room || !share) return;
      const part = blendProgress(share, 1);
      arms.forEach(({ above, upper, below }, i) => {
        if (!upper.rotationQuaternion) return;
        at.setAll(0);
        facing.copyFromFloats(0, 0, 0, 1);
        for (const joint of above) along(joint);
        // The line through both shoulders, as the upper arm's own parent sees it.
        facing.conjugateToRef(turn);
        acrossChest.applyRotationQuaternionToRef(turn, axis);
        along(upper);
        Vector3.TransformCoordinatesToRef(at, rest, root);
        let back = 0;
        for (const joint of below) {
          along(joint);
          Vector3.TransformCoordinatesToRef(at, rest, p);
          const step = Math.min(
              room[i].length - 1.001,
              Math.max(0, p.y / VOX / LEVEL - 0.5),
            ),
            low = Math.floor(step);
          const limit =
            room[i][low] + (room[i][low + 1] - room[i][low]) * (step - low);
          const over = p.z / VOX - limit;
          if (over < -6 * SOFT) continue;
          const soft = SOFT * Math.log1p(Math.exp(over / SOFT));
          const long = Math.max(
            4,
            Math.hypot(p.y - root.y, p.z - root.z) / VOX,
          );
          back = Math.max(back, soft / long);
        }
        if (back < 1e-4) return;
        // Turn it forward about the shoulder.
        Quaternion.RotationAxisToRef(
          axis,
          hand * Math.min(MOST, back) * part,
          turn,
        );
        const s = saved[i];
        s.rotation = upper.rotationQuaternion;
        turn.multiplyToRef(s.rotation, s.shown);
        upper.rotationQuaternion = s.shown;
        applied = true;
      });
    },
  };
}
