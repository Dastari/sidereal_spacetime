import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { VoxelCrewAction } from "@sidereal/content/crew-voxel-bundle";
import poses from "./crew-medkit-poses.json";

/**
 * Using a medkit, one clip for each kind. The pinned study has none: its `use_interact` puts the
 * arm down again after a second. The right hand holds the medkit and the left arm comes to meet it,
 * all above the hips, so the legs go on with what they do. Each clip starts and ends with the arms
 * at rest and lasts as long as the use does.
 *
 * The poses are turns of the joints, solved once on the pinned body against the medkit models.
 */
type Pose = "rest" | keyof typeof poses;
/** How a pose is reached: gently, or ever faster until something stops it. */
type Ease = "gentle" | "press";
type Key = [frame: number, pose: Pose, ease?: Ease];
const FPS = 24;
/** Frames of 1/24 s. A pose given twice is held in between. */
const CLIPS = {
  // Pressed on the left forearm, held while it empties, and gone.
  use_medkit_ampoule: [
    [0, "rest"],
    [5, "ampouleReady"],
    [8, "ampouleOn", "press"],
    [16, "ampouleOn"],
    [18, "ampouleReady"],
    [23, "rest"],
    [24, "rest"],
  ],
  // Held out in front.
  use_medkit_plate: [
    [0, "rest"],
    [8, "plateOut"],
    [40, "plateOut"],
    [47, "rest"],
    [48, "rest"],
  ],
  // Slid over the left forearm from the side, and drawn off the same way.
  use_medkit_cuff: [
    [0, "rest"],
    [10, "cuffReady"],
    [17, "cuffOn"],
    [60, "cuffOn"],
    [65, "cuffReady"],
    [71, "rest"],
    [72, "rest"],
  ],
} satisfies Partial<Record<VoxelCrewAction, Key[]>>;

export type MedkitClip = keyof typeof CLIPS;
export const MEDKIT_CLIPS = Object.keys(CLIPS) as MedkitClip[];
export const isMedkitClip = (clip: string): clip is MedkitClip =>
  Object.hasOwn(CLIPS, clip);
/** Seconds a clip takes at its own speed. */
export const medkitClipSeconds = (clip: MedkitClip) =>
  CLIPS[clip].at(-1)![0] / FPS;

/** The chest breathes while the arms are held still: degrees, and seconds for one breath. */
const BREATH = { deg: 0.9, s: 1.6 };

/** Built from the body's own rest, so that every joint and channel it moves has a track. */
export function createMedkitClip(clip: MedkitClip, rest: AnimationGroup) {
  const keys = CLIPS[clip] as Key[];
  const last = keys.at(-1)![0];
  const group = new AnimationGroup(
    clip,
    rest.targetedAnimations[0].target.getScene(),
  );
  const turned = new Quaternion();
  for (const { target, animation } of rest.targetedAnimations) {
    const still = animation.getKeys()[0].value;
    const track = new Animation(
      `${clip}:${animation.name}`,
      animation.targetProperty,
      FPS,
      animation.dataType,
      Animation.ANIMATIONLOOPMODE_CONSTANT,
    );
    const joint = (target as TransformNode).name;
    const turn = (pose: Pose): Quaternion => {
      const q = (poses as Record<string, Record<string, number[]>>)[pose]?.[
        joint
      ];
      return q ? Quaternion.FromArray(q) : still;
    };
    const moves =
      animation.targetProperty === "rotationQuaternion" &&
      (joint === "chest" || keys.some(([, pose]) => turn(pose) !== still));
    if (!moves) {
      track.setKeys([
        { frame: 0, value: still },
        { frame: last, value: still },
      ]);
    } else {
      const frames = [];
      let k = 0;
      for (let frame = 0; frame <= last; frame++) {
        while (k < keys.length - 2 && frame >= keys[k + 1][0]) k++;
        const [from, a] = keys[k],
          [to, b, ease] = keys[k + 1];
        const t = (frame - from) / (to - from);
        const value = Quaternion.Slerp(
          turn(a),
          turn(b),
          ease === "press" ? t * t : t * t * (3 - 2 * t),
        );
        if (joint === "chest") {
          const swell = Math.sin((Math.PI * frame) / last) ** 2;
          const angle =
            swell * Math.sin((2 * Math.PI * frame) / FPS / BREATH.s);
          Quaternion.RotationYawPitchRollToRef(
            0,
            (angle * BREATH.deg * Math.PI) / 180,
            0,
            turned,
          );
          value.multiplyInPlace(turned);
        }
        frames.push({ frame, value });
      }
      track.setKeys(frames);
    }
    group.addTargetedAnimation(track, target);
  }
  group.normalize(0, last);
  return group;
}
