import { Animation } from "@babylonjs/core/Animations/animation";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";

/**
 * The crew animation file leaves out every track that only repeats the rest pose
 * (`scripts/art_library/slim_crew_anims.py`). A clip still has to hold those joints: another clip,
 * the walk, the gaze or a hand may have moved them. The tracks are put back when a clip is first
 * used, from the rest pose of the same file.
 */
type Channel = "position" | "rotationQuaternion";

/** The gaze moves the head forward on top of the clip. */
const MOVED_BY_CODE = ["head"];

export type ClipRest = ReturnType<typeof createClipRest>;

export function createClipRest(source: AssetContainer) {
  // Everything below the rig itself, which no clip moves. Without a mesh there is no skeleton to ask.
  const joints = source.transformNodes
    .filter((node) => node.parent?.parent)
    .map((node) => ({
      node,
      position: node.position.clone(),
      rotationQuaternion: node.rotationQuaternion!.clone(),
    }));
  // Joints that nothing ever shifts keep their own position, and no clip changes a size.
  const shifted = new Set(MOVED_BY_CODE);
  for (const group of source.animationGroups)
    for (const { target, animation } of group.targetedAnimations)
      if (animation.targetProperty === "position") shifted.add(target.name);
  const whole = new WeakSet<AnimationGroup>();
  const still = new Map<string, Animation>();
  /** One track for all clips of the same length. */
  const hold = (
    name: string,
    channel: Channel,
    value: Vector3 | Quaternion,
    group: AnimationGroup,
  ) => {
    const { framePerSecond } = group.targetedAnimations[0].animation;
    const key = `${name}:${channel}:${group.from}:${group.to}:${framePerSecond}`;
    let track = still.get(key);
    if (!track) {
      track = new Animation(
        `rest:${name}:${channel}`,
        channel,
        framePerSecond,
        channel === "position"
          ? Animation.ANIMATIONTYPE_VECTOR3
          : Animation.ANIMATIONTYPE_QUATERNION,
        Animation.ANIMATIONLOOPMODE_CYCLE,
      );
      track.setKeys([
        { frame: group.from, value },
        { frame: group.to, value },
      ]);
      still.set(key, track);
    }
    return track;
  };
  return {
    /** Gives a clip of the file every track it needs to hold the whole body. */
    complete(group: AnimationGroup) {
      if (whole.has(group)) return group;
      whole.add(group);
      const has = new Set(
        group.targetedAnimations.map(
          ({ target, animation }) =>
            `${target.name}:${animation.targetProperty}`,
        ),
      );
      for (const joint of joints)
        for (const channel of ["position", "rotationQuaternion"] as const) {
          const { name } = joint.node;
          if (has.has(`${name}:${channel}`)) continue;
          if (channel === "position" && !shifted.has(name)) continue;
          group.addTargetedAnimation(
            hold(name, channel, joint[channel], group),
            joint.node,
          );
        }
      return group;
    },
  };
}

const rests = new WeakMap<AssetContainer, ClipRest>();
/** One for each loaded file, however many bodies use it. */
export function clipRestOf(source: AssetContainer) {
  let rest = rests.get(source);
  if (!rest) rests.set(source, (rest = createClipRest(source)));
  return rest;
}
