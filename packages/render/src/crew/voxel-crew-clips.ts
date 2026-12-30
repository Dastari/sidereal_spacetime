import {
  VOXEL_CREW_LOOPING,
  VOXEL_CREW_NOMINAL_SPEED,
  type VoxelCrewAction,
} from "@sidereal/content/crew-voxel-bundle";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import type { CrewLoadState } from "./crew-load";
import type { VoxelCrewUse } from "./crew-use";
import type { VoxelCrewLadder } from "./crew-ladder";
import type { VoxelCrewVault } from "./crew-vault";
import type { VoxelCrewWork } from "./crew-work";

/** Presentation state for the voxel crew. Every field is optional except the legacy basics. */
export type VoxelCrewMotion = {
  moving: boolean;
  seated: boolean;
  combat?: boolean;
  /** Presentation-only cursor in render space. */
  aimPoint?: import("@babylonjs/core/Maths/math.vector").Vector3;
  /** Deck observers know the bearing from the body yaw, without the private cursor point. */
  aimAlongFacing?: boolean;
  /** Something to look at while not aiming, in render space. The head follows within its limits. */
  lookPoint?: import("@babylonjs/core/Maths/math.vector").Vector3;
  /** Keeps the head on `lookPoint` during a gesture too, and steps back or
   * aside without turning round. */
  attentive?: boolean;
  /** A small extra turn of the head: left, down and to the side, radians. */
  nod?: Readonly<{ yaw: number; pitch: number; roll: number }>;
  /** Optional preview override. Combat defaults to scoped. */
  holdPose?: "hip" | "aim" | "scoped";
  /** A separate carried prop already owns the other hand. */
  secondaryHandOccupied?: boolean;
  /** Ship-plane travel heading minus facing, derived from presentation positions. */
  travelYaw?: number;
  sprinting?: boolean;
  /** Legacy semantic: playback-rate multiplier (1 = gameplay walk/sprint speed). */
  speed?: number;
  reducedMotion?: boolean;
  /** Set for a body on a camera picture, drawn a few times a second: the seconds since
   * the last one. Its clips go on by that much, without fades and single gestures. */
  asideS?: number;
  weaponPose?: "none" | "one-handed" | "rifle";
  crouching?: boolean;
  carrying?: boolean;
  /** A crate or a part in the arms. */
  load?: CrewLoadState;
  climbing?: boolean;
  /** On a ladder, with `climbing`: its hands and feet are on the rungs before it. */
  ladder?: VoxelCrewLadder;
  hovering?: boolean;
  downed?: boolean;
  dead?: boolean;
  /** Increments per accepted shot; a change plays one shoot action over the aim layer. */
  shotSequence?: number | bigint;
  /** One-shot actions (emotes, reload, interact...); a new sequence plays the action once. */
  action?: { name: VoxelCrewAction; sequence: number };
  /**
   * Floor height under a point, in the frame of the body's parent node, wherever the floor is not
   * level: the step under a foot on stairs. The body itself stays on the smooth slope.
   */
  ground?: (x: number, z: number) => number;
  /** A counter, wall terminal or seat it is using. It ends by itself on walking, aiming or crouching. */
  use?: VoxelCrewUse;
  /** What its hands are busy with where it stands or kneels. Weapons and wounds come first. */
  work?: VoxelCrewWork;
  /** Outside: its safety line or the hull beside it, while the hands have nothing else to do. */
  hold?: import("../eva/eva-hands").SpaceHold;
  /** Going over an obstacle. The owner moves the body's place along the way. */
  vault?: VoxelCrewVault;
  /** Outside a ship (EVA): jetpack flight or maglocked on a hull (wiki `Systems/EVA`). */
  eva?: VoxelCrewEva;
};

/** What the body is using, unless something else has its hands or feet. */
export function inUse(m: VoxelCrewMotion): VoxelCrewUse | undefined {
  return m.moving ||
    m.vault ||
    m.combat ||
    m.seated ||
    m.crouching ||
    m.carrying ||
    m.climbing ||
    m.hovering ||
    m.downed ||
    m.dead ||
    m.eva
    ? undefined
    : m.use;
}

/** The jets of the suit are at work. */
const thrusts = ({ eva }: VoxelCrewMotion) =>
  !!eva && (Math.abs(eva.forward) > 0.05 || Math.abs(eva.strafe) > 0.05);
/** What the hands of a body outside hold on to. A line that is drawn in needs them also on the way. */
export function holdsOn(m: VoxelCrewMotion) {
  return !m.eva ||
    m.eva.cycling ||
    m.combat ||
    m.dead ||
    m.downed ||
    m.load ||
    (!m.hold?.pulls && (thrusts(m) || Math.abs(m.eva.turn) > 0.05))
    ? undefined
    : m.hold;
}

/** What the hands are busy with, unless something else has the body. */
export function atWork(m: VoxelCrewMotion): VoxelCrewWork | undefined {
  return m.vault ||
    m.combat ||
    m.carrying ||
    m.climbing ||
    m.hovering ||
    m.downed ||
    m.dead ||
    m.eva?.cycling ||
    ((m.moving || thrusts(m)) && m.work?.kind !== "touch")
    ? undefined
    : m.work;
}

export interface VoxelCrewEva {
  phase: "free" | "maglocked";
  /** Last applied jetpack input (-1..1): thrust along the heading, strafe, yaw. */
  forward: number;
  strafe: number;
  turn: number;
  /** Maglocked and walking on the hull. */
  walking: boolean;
  /** Held at an airlock hatch while it cycles. */
  cycling: boolean;
  /** Upright and loose instead of flat: beside a hull, at work, or going along its line. */
  upright?: boolean;
  /** It holds on or works at something: the legs trail away from it, and the chest goes so far
   * ahead, metres. */
  hangs?: number;
}

/** The EVA loop for a state (owner-named clips; the runtime falls back while one is missing). */
export function voxelCrewEvaClip(eva: VoxelCrewEva): VoxelCrewAction {
  if (eva.cycling || (eva.upright && eva.phase === "free"))
    return "Maglock_Idle";
  if (eva.phase === "maglocked")
    return eva.walking ? "Maglock_Walk" : "Maglock_Idle";
  if (eva.forward > 0.3) return "ZeroG_Flight";
  if (Math.abs(eva.strafe) > 0.1 || eva.forward < -0.1)
    return "ZeroG_Locomotion_Prone";
  if (Math.abs(eva.turn) > 0.1) return "ZeroG_Swim";
  return "ZeroG_Prone";
}

export type VoxelCrewWeapon = "none" | "pistol" | "rifle";

/** Either one full-body clip, or a lower (locomotion) clip with an upper-body override. */
export type VoxelCrewLayers =
  | { full: VoxelCrewAction; speedRatio: number }
  | {
      lower: VoxelCrewAction;
      upper: VoxelCrewAction;
      speedRatio: number;
      /** Upper-layer playback rate (default 1); armed carries keep the legs' cycle period. */
      upperSpeedRatio?: number;
    };

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));

export function voxelCrewWeapon(
  motion: VoxelCrewMotion,
  fallback: VoxelCrewWeapon,
): VoxelCrewWeapon {
  if (motion.weaponPose === "rifle") return "rifle";
  if (motion.weaponPose === "one-handed") return "pistol";
  if (motion.weaponPose === "none") return "none";
  return fallback;
}

/**
 * The study GLB faces -Z after Babylon's handedness conversion, which maps
 * authored right (+X) to ship -X. Switch at the diagonals with a small deadband
 * so tick jitter does not continually restart a blend.
 */
export function studyTravelClip(
  clip: VoxelCrewAction,
  motion: VoxelCrewMotion,
  previous?: VoxelCrewAction,
): VoxelCrewAction {
  // The directional thrust clips are upright. Keep the prone EVA loop during
  // braking and strafing, with the direction expressed by the suit nozzles.
  if (motion.dead || motion.eva) return clip;
  if (
    !motion.combat ||
    !motion.moving ||
    motion.travelYaw === undefined ||
    (clip !== "walk" && clip !== "run" && clip !== "crouch_walk")
  )
    return clip;
  const side = Math.sin(motion.travelYaw);
  const forward = Math.cos(motion.travelYaw);
  const margin = previous?.includes("strafe") ? -0.1 : 0.1;
  if (Math.abs(side) > Math.abs(forward) + margin) {
    const prefix =
      clip === "run" ? "run_" : clip === "crouch_walk" ? "crouch_" : "";
    return `${prefix}strafe_${side > 0 ? "left" : "right"}`;
  }
  return forward < 0 ? `${clip}_back` : clip;
}

// First right-foot contact in the pinned study's anim/clips.json (24 fps).
// The catalogue strips events, so the real-asset test checks these on import.
const RIGHT_CONTACT: Partial<Record<VoxelCrewAction, number>> = {
  walk: 2,
  run: 0,
  crouch_walk: 1,
  walk_back: 7,
  run_back: 9,
  crouch_walk_back: 12,
  strafe_left: 0,
  strafe_right: 0,
  run_strafe_left: 0,
  run_strafe_right: 1,
  crouch_strafe_left: 0,
  crouch_strafe_right: 0,
};

export function isStudyStride(clip: VoxelCrewAction) {
  return RIGHT_CONTACT[clip] !== undefined;
}

export function studyStridePhase(
  previous: VoxelCrewAction,
  next: VoxelCrewAction,
  phase: number,
) {
  const a = RIGHT_CONTACT[previous];
  const b = RIGHT_CONTACT[next];
  if (a === undefined || b === undefined) return;
  const shift =
    b / CREW_STUDY.clips[next].frames - a / CREW_STUDY.clips[previous].frames;
  return (1 + phase + shift) % 1;
}

/** Locomotion playback rate so the authored in-place stride roughly matches gameplay speed. */
export function voxelCrewSpeedRatio(
  clip: VoxelCrewAction,
  motion: VoxelCrewMotion,
) {
  const nominal =
    VOXEL_CREW_NOMINAL_SPEED[clip] ?? CREW_STUDY.clips[clip]?.nominalSpeed;
  if (!nominal) return 1;
  const gameplay = clip.startsWith("run") ? SPRINT_SPEED_MPS : WALK_SPEED_MPS;
  const multiplier = Number.isFinite(motion.speed) ? motion.speed! : 1;
  const scale = clip.startsWith("crouch") || clip === "carry_walk" ? 0.6 : 1;
  // playback ratio = ground speed / authored stride speed, so the stance foot stays planted
  const limit = clip.includes("strafe") || clip.endsWith("_back") ? 5.4 : 3;
  return clamp(((gameplay * scale) / nominal) * multiplier, 0.5, limit);
}

/** Pure mapping from gameplay presentation state to the voxel crew's animation layers. */
export function selectVoxelCrewLayers(
  motion: VoxelCrewMotion,
  weapon: VoxelCrewWeapon,
): VoxelCrewLayers {
  const full = (clip: VoxelCrewAction): VoxelCrewLayers => ({
    full: clip,
    speedRatio: voxelCrewSpeedRatio(clip, motion),
  });
  if (motion.dead) return full("death");
  // EVA: the hull walk runs at the clip's nominal 0.9 m/s, so playback stays at 1x.
  if (motion.eva) return { full: voxelCrewEvaClip(motion.eva), speedRatio: 1 };
  if (motion.downed) return full("knocked_out");
  if (motion.seated) return full("sit_idle");
  if (motion.climbing) return full(motion.ladder ? "idle" : "climb_ladder");
  if (motion.hovering) return full("jetpack_hover");
  const armed = weapon !== "none" && !motion.carrying;
  const upper: VoxelCrewAction =
    weapon === "rifle"
      ? motion.combat && !motion.sprinting
        ? "aim_rifle"
        : "idle_armed"
      : motion.combat && !motion.sprinting
        ? "aim_pistol"
        : "idle_pistol";
  if (motion.moving) {
    const loco: VoxelCrewAction = motion.sprinting
      ? "run"
      : motion.crouching
        ? "crouch_walk"
        : motion.carrying
          ? "carry_walk"
          : "walk";
    if (!armed) return full(loco);
    return {
      lower: loco,
      upper,
      speedRatio: voxelCrewSpeedRatio(loco, motion),
    };
  }
  if (motion.carrying) return full("carry_idle");
  if (motion.crouching)
    return armed
      ? { lower: "crouch_idle", upper, speedRatio: 1 }
      : full("crouch_idle");
  return armed ? full(upper) : full("idle");
}

/** Actions that override only the upper body while the character keeps moving. */
const UPPER_BODY_ACTIONS = new Set<VoxelCrewAction>([
  "shoot_rifle",
  "shoot_pistol",
  "reload",
  "use_interact",
  "melee_swing",
  "throw",
  "wave",
  "point",
  "thumbs_up",
  "stagger" as VoxelCrewAction,
]);

export function voxelCrewActionLayer(
  action: VoxelCrewAction,
  moving: boolean,
): "upper" | "full" {
  if (action.startsWith("shoot") || action.startsWith("use_medkit"))
    return "upper";
  // CHAR-WEAPONS armed clips `<class>.<clip>`: shots over any gait; reload/draw/holster keep the
  // legs walking while moving.
  const armed = /^[a-z0-9]+\.(shoot|reload|draw|holster)$/.exec(action)?.[1];
  if (armed === "shoot") return "upper";
  if (armed) return moving ? "upper" : "full";
  return moving && UPPER_BODY_ACTIONS.has(action) ? "upper" : "full";
}

export const voxelCrewLoops = (clip: VoxelCrewAction) =>
  VOXEL_CREW_LOOPING.has(clip);

export function voxelCrewBlendDuration(previous: string, next: string) {
  if (previous === next) return 0;
  // EVA contract: 0.25 s between zero-g and maglock states.
  if (/ZeroG|Maglock|jetpack/.test(previous + next)) return 0.25;
  if (/sit|death|knocked|revive/.test(previous + next)) return 0.3;
  if (/shoot/.test(next)) return 0.04;
  if (/aim|armed|pistol/.test(previous + next)) return 0.16;
  // Land while the last contact is still planted. A change of direction
  // should retire the previous stride before the next foot swings through.
  if (/walk|run|strafe/.test(previous + next)) {
    if (/idle/.test(next)) return 0.13;
    if (/strafe|_back/.test(previous + next)) return 0.12;
    return 0.17;
  }
  return 0.2;
}
