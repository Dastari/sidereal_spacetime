import { voiceLimit } from "./sound-engine";
/** Sounds carried through the player's own hull (#248). The mouth, travel
 * and arrival belong to gate-sounds. Nothing here starts a second journey. */
import {
  JUMP_DRIVE_CHARGE_SECONDS,
  JUMP_DRIVE_NOMINAL_POWER_KW,
  JUMP_DRIVE_MIN_POWER_KW,
} from "@sidereal/sim/jump-drive";
import { sampleBank } from "./sample-bank";

export interface JumpDriveSoundState {
  shipId: string;
  size: "L" | "XL";
  phase: string;
  charge: number;
  powerKw: number;
  fuelL: number;
  damaged: boolean;
  destroyed: boolean;
  dark: boolean;
}
const loops = { idle: 6, hold: 4, damaged: 4 };
const guard = 0.1;
// Opus and MP3 bytes from jump_drive_r001.json. Only prefetch short,
// edge-triggered cues. A loop or charge joins at the current state.
const sizes = {
  L: {
    off: [15593, 19220],
    canister: [55740, 60500],
    destroyed: [26320, 32180],
    jump: [12038, 15380],
    cooldown: [36127, 44660],
  },
  XL: {
    off: [17651, 22580],
    canister: [56473, 60500],
    destroyed: [30294, 36500],
    jump: [11789, 15380],
    cooldown: [50047, 52580],
  },
} as const;
const level = {
  idle: 0.28,
  charge: 0.43,
  hold: 0.37,
  jump: 0.57,
  cooldown: 0.42,
  off: 0.46,
  damaged: 0.36,
  destroyed: 0.71,
  canister: 0.62,
};
type Cue = keyof typeof level;
type Size = JumpDriveSoundState["size"];
export const jumpDriveUrl = (size: Size, cue: Cue) =>
  `/audio/jump-drive/r001/${size.toLowerCase()}-${cue}.opus`;

/** Same names as the drive clips. Only the opening stroke makes a local
 * sound. Holding the picture at its peak must never retrigger the stroke. */
export function jumpDriveCue(s: JumpDriveSoundState): Cue | undefined {
  if (s.destroyed) return "destroyed";
  if (s.phase === "charging") return s.charge >= 1 ? "hold" : "charge";
  if (s.phase === "opening") return "jump";
  if (s.phase === "transit" || s.phase === "exit") return;
  if (s.damaged) return "damaged";
  if (s.phase === "cooldown") return "cooldown";
  return s.dark ? "off" : "idle";
}

type Voice = {
  source: AudioBufferSourceNode;
  gain: GainNode;
  release: () => void;
};
const rate = (s: JumpDriveSoundState) =>
  Math.max(
    JUMP_DRIVE_MIN_POWER_KW / JUMP_DRIVE_NOMINAL_POWER_KW,
    Math.min(1, s.powerKw / JUMP_DRIVE_NOMINAL_POWER_KW),
  );

export function createJumpDriveSound(
  ctx: BaseAudioContext,
  effects: AudioNode,
  ambience: AudioNode,
  admit: (key: string, bytes: readonly [number, number]) => boolean,
) {
  const bank = sampleBank(ctx);
  let current: JumpDriveSoundState | undefined;
  let motor: Voice | undefined, latch: Voice | undefined;
  let prepareAfter = 0;
  let lastTake = -1,
    disposed = false;
  const voices = new Set<Voice>();
  function stop(v?: Voice) {
    if (!v) return;
    // Even an abort in the middle of a compression fades below -60 dB
    // before disconnect. No tail or pending start survives cancellation.
    v.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.012);
    v.source.stop(ctx.currentTime + 0.095);
  }
  function remove(v: Voice) {
    if (!voices.delete(v)) return;
    v.source.disconnect();
    v.gain.disconnect();
    v.release();
    if (motor === v) motor = undefined;
    if (latch === v) latch = undefined;
  }
  function start(s: JumpDriveSoundState, cue: Cue) {
    const url = jumpDriveUrl(s.size, cue);
    const buffer = bank.get(url);
    if (!buffer || voices.size >= voiceLimit.drive) return;
    const source = ctx.createBufferSource(),
      gain = ctx.createGain();
    const loop = cue === "idle" || cue === "hold" || cue === "damaged";
    const v = { source, gain, release: bank.hold(buffer) };
    voices.add(v);
    source.onended = () => remove(v);
    source.buffer = buffer;
    source.connect(gain).connect(loop ? ambience : effects);
    gain.gain.value = loop || cue === "charge" ? 0 : level[cue];
    if (!gain.gain.value)
      gain.gain.setTargetAtTime(
        level[cue],
        ctx.currentTime,
        loop ? 0.08 : 0.016,
      );
    if (loop) {
      source.loop = true;
      source.loopStart = guard;
      source.loopEnd = guard + loops[cue];
      source.start(0, guard);
    } else if (cue === "charge") {
      source.playbackRate.value = rate(s);
      source.start(0, s.charge * JUMP_DRIVE_CHARGE_SECONDS[s.size]);
    } else if (cue === "canister") {
      const slot = buffer.duration / 4;
      lastTake =
        lastTake < 0
          ? Math.floor(Math.random() * 4)
          : (lastTake + 1 + Math.floor(Math.random() * 3)) % 4;
      source.start(0, slot * lastTake, slot);
    } else source.start();
    return v;
  }
  function warm(size: Size, cue: Cue, priority: "play" | "ahead" = "play") {
    const url = jumpDriveUrl(size, cue);
    return bank.preload(url, cue in loops || cue === "charge", priority);
  }
  function prepare(size: Size, cue: keyof typeof sizes.L) {
    const url = jumpDriveUrl(size, cue);
    if (!bank.get(url, false) && admit(url, sizes[size][cue]))
      void warm(size, cue, "ahead");
  }
  function update(next?: JumpDriveSoundState) {
    if (disposed) return;
    const before = current;
    current = next;
    const same =
      before &&
      next &&
      before.shipId === next.shipId &&
      before.size === next.size;
    const cue = next && jumpDriveCue(next);
    const changed = !same || cue !== jumpDriveCue(before);
    if (changed) {
      stop(motor);
      motor = undefined;
    }
    if (!same || next?.destroyed) {
      stop(latch);
      latch = undefined;
    }
    if (!next) return;
    if (same && next.fuelL > before.fuelL && !next.destroyed) {
      stop(latch);
      latch = start(next, "canister");
      if (!latch) void warm(next.size, "canister");
    }
    const sustained = cue && (cue in loops || cue === "charge");
    if (changed && cue && (sustained || same)) {
      motor = start(next, cue);
      if (!motor && !sustained) void warm(next.size, cue);
    }
    if (changed && cue && !motor && sustained) {
      const size = next.size,
        shipId = next.shipId;
      // Ongoing sounds may join in progress, never replay one-shot edges.
      void warm(size, cue).then(() => {
        if (
          !disposed &&
          !motor &&
          current?.shipId === shipId &&
          current.size === size &&
          jumpDriveCue(current) === cue
        )
          motor = start(current, cue);
      });
    }
    if (
      !changed &&
      cue === "charge" &&
      motor &&
      next.powerKw !== before.powerKw
    )
      motor.source.playbackRate.setTargetAtTime(
        rate(next),
        ctx.currentTime,
        0.035,
      );
    // Check again after the first-minute allowance or an eviction. A
    // missed edge never plays late, even if its file arrives on this tick.
    if (cue !== "destroyed" && (changed || ctx.currentTime >= prepareAfter)) {
      prepareAfter = ctx.currentTime + 5;
      if (cue === "charge" || cue === "hold") prepare(next.size, "jump");
      if (cue === "jump" || !cue) prepare(next.size, "cooldown");
      for (const key of ["canister", "off", "destroyed"] as const)
        prepare(next.size, key);
    }
  }
  return {
    update,
    dispose() {
      disposed = true;
      current = undefined;
      for (const v of voices) {
        v.source.stop();
        remove(v);
      }
    },
  };
}
