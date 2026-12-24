/**
 * Which clip of the jump drive shows what the ship's drive does (#248), how far it is, and how strongly the
 * ball bends the light. The server says the phase; nothing here decides.
 */
export interface JumpDriveState {
  /** `JumpDrivePhase` of the ship and how much of it is over, 0 to 1. */
  phase: string;
  part: number;
  /** Energy for the jump, 0 to 1. */
  charge: number;
  /** Quantum fuel in the tank, 0 to 1. */
  fuel: number;
  tank: "medium" | "large";
  /** The drive was hit; `destroyed` when nothing of it works any more. */
  damaged: boolean;
  destroyed?: boolean;
  /** From 0 to 1 while it breaks; left out, it lies there broken. */
  breaking?: number;
  /** The ship gives it no power. */
  dark?: boolean;
}
export type JumpDriveClip =
  | "off"
  | "idle"
  | "charge"
  | "hold"
  | "jump"
  | "cooldown"
  | "damaged"
  | "destroyed";
export interface JumpDriveMoment {
  clip: JumpDriveClip;
  /** 0 to 1 in the clip. */
  t: number;
  /** Strength of the few lamps, 0 to 1.5. */
  glow: number;
  /** Strength of the thin edge of light round the ball. */
  rim: number;
  /** How strongly it bends what stands behind it. */
  bend: number;
}
/** Seconds of the clips that repeat. */
export const JUMP_LOOPS = { off: 1, idle: 6, hold: 4, damaged: 4 } as const;
/** In the clip of the jump the ball is largest here; it waits there while the ship travels. */
export const JUMP_PEAK = 0.3;
const clamp = (v: number) => Math.min(1, Math.max(0, v || 0));
const ease = (v: number) => {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
};

/** The light of a clip. It swells and fades; it never flickers. */
export function jumpDriveLight(
  clip: JumpDriveClip,
  t: number,
): Pick<JumpDriveMoment, "glow" | "rim" | "bend"> {
  switch (clip) {
    case "off":
    case "destroyed":
      return { glow: 0, rim: 0, bend: 0 };
    case "idle":
      return { glow: 0.3, rim: 0.14, bend: 0.42 };
    case "charge":
      return {
        glow: 0.35 + 0.65 * t,
        rim: 0.14 + 0.76 * ease(t),
        bend: 0.42 + 0.4 * ease(t),
      };
    case "hold":
      return { glow: 1, rim: 0.9, bend: 0.82 };
    case "jump": {
      const up = ease((t - 0.08) / (JUMP_PEAK - 0.08)),
        down = ease((t - 0.36) / 0.3);
      return {
        glow: (1 + 0.4 * up) * (1 - 0.7 * down),
        rim: 0.9 + 0.5 * up - 1.26 * down,
        bend: 0.82 + 0.18 * up - 0.6 * down,
      };
    }
    case "cooldown":
      return { glow: 0.3, rim: 0.12, bend: 0.4 };
    case "damaged":
      return { glow: 0.45, rim: 0.2, bend: 0.32 };
  }
}

export function jumpDriveMoment(
  { phase, part, charge, damaged, destroyed, breaking, dark }: JumpDriveState,
  seconds: number,
  still = false,
): JumpDriveMoment {
  const p = clamp(part),
    at = (clip: JumpDriveClip, t: number): JumpDriveMoment => ({
      clip,
      t,
      ...jumpDriveLight(clip, t),
    }),
    loop = (clip: keyof typeof JUMP_LOOPS) =>
      at(clip, still ? 0 : (seconds / JUMP_LOOPS[clip]) % 1);
  if (destroyed) return at("destroyed", still ? 1 : (breaking ?? 1));
  switch (phase) {
    case "charging":
      return charge >= 1 ? loop("hold") : at("charge", clamp(charge));
    case "opening":
      return at("jump", JUMP_PEAK * p);
    case "transit":
      return at("jump", JUMP_PEAK);
    case "exit":
      return at("jump", JUMP_PEAK + (1 - JUMP_PEAK) * p);
  }
  if (damaged) return loop("damaged");
  if (phase === "cooldown")
    // The vents open at once, stay open while it cools and close at the end.
    return at(
      "cooldown",
      p < 0.005 ? 100 * p : p < 0.99 ? 0.5 + 0.3 * p : 0.8 + 20 * (p - 0.99),
    );
  return loop(dark ? "off" : "idle");
}

/** What a drive sounds like is told by name, one for each state that can be heard (#248). */
export type JumpDriveHook =
  | "jump-drive-idle"
  | "jump-drive-charge"
  | "jump-drive-ready"
  | "jump-drive-jump"
  | "jump-drive-cooldown"
  | "jump-drive-damaged"
  | "jump-drive-destroyed";
const HOOKS: Partial<Record<JumpDriveClip, JumpDriveHook>> = {
  idle: "jump-drive-idle",
  charge: "jump-drive-charge",
  hold: "jump-drive-ready",
  jump: "jump-drive-jump",
  cooldown: "jump-drive-cooldown",
  damaged: "jump-drive-damaged",
  destroyed: "jump-drive-destroyed",
};
/** `t`: how far the state is already, 0 to 1, for somebody who comes aboard in the middle of it. */
export type JumpDriveHooks = (
  hook: JumpDriveHook,
  edge: "start" | "end",
  t: number,
) => void;

/** Calls each hook once when its state begins and once when it ends. Without power nothing is heard. */
export function createJumpDriveHooks(call: JumpDriveHooks) {
  let now: JumpDriveHook | undefined;
  /** With each frame, or undefined when one is no longer aboard. */
  return (state: JumpDriveState | undefined) => {
    const moment = state && jumpDriveMoment(state, 0),
      next = moment && HOOKS[moment.clip];
    if (next === now) return;
    if (now) call(now, "end", 1);
    now = next;
    if (moment && next) call(next, "start", moment.t);
  };
}
