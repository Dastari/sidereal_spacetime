import { rigWorld } from "../shadow-transform-refresh";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { StudyClip } from "@sidereal/content/crew-study";

const gripOffsets = new WeakMap<StudyClip, Matrix>();

/** Authored pivot, slide and roll in Blender item voxels, converted once to glTF metres.
 * Babylon composes transforms in application order. All rig scaling stays on prop.R.
 */
function gripOffset(clip: StudyClip) {
  let offset = gripOffsets.get(clip);
  if (offset) return offset;
  const { axisDirItem, axisPointItemVox, rollDeg, slideVox } =
    clip.supportTarget!;
  const gltf = ([x, y, z]: number[]) => new Vector3(x, z, -y);
  const axis = gltf(axisDirItem).normalize();
  const pivot = gltf(axisPointItemVox).scaleInPlace(1 / 32);
  const shift = axis.scale(slideVox / 32).subtractInPlace(pivot);
  const roll = Quaternion.RotationAxis(axis, (rollDeg * Math.PI) / 180);
  const rotation = Matrix.Identity();
  roll.toRotationMatrix(rotation);
  offset = Matrix.Translation(shift.x, shift.y, shift.z)
    .multiply(rotation)
    .multiply(Matrix.Translation(pivot.x, pivot.y, pivot.z));
  gripOffsets.set(clip, offset);
  return offset;
}

/** Only the authored intervals own the hand. The socket may ride an animated
 * child part, so sample it after animation rather than freezing a rest offset. */
export function studyGripWorld(
  clip: StudyClip | undefined,
  group: AnimationGroup,
  item: TransformNode,
  socket: TransformNode,
  scratch: Matrix,
  goal: Matrix,
) {
  if (!clip?.supportTarget || !clip.supportIK?.length) return false;
  const frame =
    ((group.getCurrentFrame() - group.from) * clip.fps) /
    group.targetedAnimations[0].animation.framePerSecond;
  if (!clip.supportIK.some(([start, end]) => frame >= start && frame <= end))
    return false;
  const itemWorld = rigWorld(item);
  itemWorld.invertToRef(scratch);
  rigWorld(socket).multiplyToRef(scratch, goal);
  // The socket moves with the displayed prop's scale. The glove stays at rig scale.
  goal.getRotationMatrixToRef(scratch);
  scratch.setTranslationFromFloats(goal.m[12], goal.m[13], goal.m[14]);
  scratch.multiplyToRef(gripOffset(clip), goal);
  goal.multiplyToRef(itemWorld, goal);
  return true;
}
