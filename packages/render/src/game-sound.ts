import { createLightning } from "./lightning-sound";
export type { ThunderFrame, ThunderPart, SoundOutput } from "./lightning-sound";
import { starShade } from "./star-sound";
import { createFieldSound, type FieldState } from "./flight-sound";
export { listMusic, type TalkStep } from "./game-sound-bed";
import {
  createJumpDriveSound,
  type JumpDriveSoundState,
} from "./jump-drive-sound";
import { createBeds } from "./game-sound-bed";
import { CLEAR, muffled } from "./muffle";
import { cueBytes, type ShipCue as SoundCue } from "./ship-sound-catalogue";
import {
  createWeaponSound,
  type WeaponCue,
  type WeaponPlace,
} from "./weapon-sound";
export type { WeaponCue, WeaponPlace } from "./weapon-sound";
export { muffled } from "./muffle";
export {
  weaponProfileOf,
  splitProfile,
  type Surface,
} from "./weapon-sound-profiles";
import { createRoundAudio, type MountAudio } from "./game-sound-rounds";
import {
  shipBeds,
  shipSamples,
  type ShipTelemetry,
  type DriveSound,
} from "./ship-sound";
export type { DriveSound, ShipTelemetry } from "./ship-sound";
export type { MountAudio } from "./game-sound-rounds";
export type { ShipCue as SoundCue } from "./ship-sound-catalogue";
/** Whether the bank has this sound: a name may be used before its recording is there. */
export const hasCue = (name: string): name is SoundCue =>
  Object.hasOwn(cueBytes, name);

/** Where an event is heard from. */
export type SoundFrom = {
  /** Shut doors and walls on the way, see `muffled`. */
  muffle?: number;
  /** A local warning may still be active when its first download finishes. */
  stillActive?: () => boolean;
  /** Who makes it: the steps of others must not swallow your own. */
  who?: string;
  /** Seconds left to the jump wave on its first visible frame. */
  waveRemaining?: number;
  /** The jump whose strike this is: it is struck once, and moved while it still waits. */
  strike?: string;
  /** Join an already moving mechanism at its disclosed progress, without pitch jitter. */
  motion?: { elapsed: number; duration: number };
};
export type SoundState = ShipTelemetry & {
  scene: "menu" | "deck" | "helm" | "eva" | "training";
  fieldDrive?: FieldState;
  jumpDrive?: JumpDriveSoundState;
  musicSystemId?: string;
  musicZone?: "station" | "cabin" | "field" | "dark";
  jump?: "build-up" | "travel";
  /** Normalized achieved thrust and absolute speed in m/s. */
  thrust: number;
  speed: number;
  cruise: boolean;
  powered: boolean;
  drives?: readonly DriveSound[];
};
type Buses = {
  music: AudioNode;
  ambience: AudioNode;
  effects: AudioNode;
  ui: AudioNode;
};
const menuCues: SoundCue[] = [
  "click",
  "open",
  "close",
  "confirm",
  "error",
  "notify",
];
const uiCues = new Set<SoundCue>([
  ...menuCues,
  "target-inspect",
  "target-pick",
  "quest-accept",
  "quest-step",
  "quest-done",
  "hatch-refused",
  "buy",
  "sell",
  "snap",
]);
const critical = new Set<string>([
  // Lightning at a ship, and what it does to its power. The leader ends at a set moment.
  "strike-leader",
  "strike-shield",
  "strike-hull",
  "strike-rock",
  "trip-out",
  "trip-back",
  "shield-fray",
  "radiation-warning",
  "hull-breach",
  "part-lost",
  "hold-full",
  "alarm-air",
  "air-loss",
  "alarm-magazine",
  "alarm-detected",
  "field-low",
  "shield-down",
  "shield-up",
  "critical",
  "incoming",
  "guide-alert",
  "guide-evacuate",
  "guide-clear",
  "strike-leader",
  "strike-shield",
  "strike-hull",
  "shield-fray",
  "breach",
  "fire",
  "oxygen",
  "intruder",
  "repressurize",
  "warning",
  "lock",
  "hurt",
  "death",
  "shield",
  "explosion",
  "airlock",
  // No random pitch variation on a timed gate transition.
  "gate-charge",
  "gate-charge-ring",
  "jump-enter",
  "jump-exit",
  "drive-enter",
  "drive-exit",
  "jump-pull",
  "jump-front",
]);
const intervals: Partial<Record<SoundCue, number>> = {
  "hull-breach": 0.65,
  "air-loss": 5,
  departure: 12,
  "hull-patch": 0.45,
  "quest-step": 1.2,
  "target-pick": 0.12,
  "target-inspect": 0.12,
  "rock-round": 0.19,
  "rock-laser": 0.19,
  "rock-blast": 0.35,
  "rock-shatter": 0.43,
  "missile-load": 0.45,
  "missile-take": 0.3,
  "box-in": 0.35,
  "box-out": 0.35,
  "hatch-refused": 0.45,
  "hold-full": 8,
  "ore-catch": 0.25,
  creak: 3,
  magboot: 0.096,
  step: 0.096,
  explosion: 0.149,
  shield: 0.12,
  warning: 0.55,
  error: 0.221,
  empty: 0.135,
  scan: 0.25,
  notify: 0.22,
  airlock: 0.6,
  "door-open": 0.134,
  "door-close": 0.134,
};
/** Sounds a fight must not cover, how far weapons dip under them, and for how long. */
const overWeapons: Partial<Record<SoundCue, [number, number]>> = {
  warning: [0.3, 0.62],
  lock: [0.42, 0.3],
  error: [0.32, 0.34],
  notify: [0.3, 0.45],
  confirm: [0.45, 0.24],
  airlock: [0.6, 1],
  hurt: [0.7, 0.16],
};
/** Where a shot rings in each scene: a ship's rooms, an open station, or a suit in vacuum. */
const spaces: Record<SoundState["scene"], "interior" | "open" | "vacuum"> = {
  menu: "open",
  deck: "interior",
  training: "open",
  helm: "interior",
  eva: "vacuum",
};
const acoustic: Record<SoundState["scene"], [number, number]> = {
  menu: [9500, 0],
  deck: [6700, 0.19],
  training: [9700, 0.126],
  helm: [7700, 0.072],
  eva: [3300, 0.012],
};

/** A strike may wait this long for its moment. */
const MOST_AHEAD_S = 1.6;

// All event playback uses the audio clock. Deny excessive simultaneous hits
// instead of creating an unbounded queue that would play after a hitch.
export function createSoundscape(
  ctx: BaseAudioContext,
  buses: Buses,
  wave?: { output: GainNode; dip: AudioParam },
) {
  let disposed = false;
  const lightning = createLightning(ctx, buses.effects, buses.ambience);
  const scoreSpace = starShade(ctx, buses.music);
  const cabinSpace = starShade(ctx, buses.ambience);
  const stellar = ctx.createGain();
  stellar.connect(buses.ambience);
  const beds = createBeds(ctx, scoreSpace.input);
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.value = -3;
  filter.frequency.value = acoustic.menu[0];
  filter.connect(buses.effects);
  // A short pair of damped, offset reflections gives the metal deck depth.
  // No feedback loop keeps running after a scene or context is discarded.
  const room = ctx.createGain();
  room.gain.value = 0;
  const damp = ctx.createBiquadFilter();
  damp.type = "lowpass";
  damp.frequency.value = 2840;
  filter.connect(room).connect(damp);
  for (const [offset, side] of [
    [0.043, -0.64],
    [0.078, 0.68],
  ]) {
    const delay = ctx.createDelay(0.1),
      pan = ctx.createStereoPanner();
    delay.delayTime.value = offset;
    pan.pan.value = side;
    damp.connect(delay).connect(pan).connect(buses.effects);
  }
  const samples = shipSamples(ctx);
  // Reuse the old 21-clip scene allowance across *all* places visited
  // in the first minute. Count a pending file once, whichever codec wins.
  const admitted = new Set<string>();
  let opusLeft = 715_103,
    mp3Left = 867_780;
  const start = ctx.currentTime;
  function admit(key: string, [opus, mp3]: readonly [number, number]) {
    if (ctx.currentTime - start >= 60 || admitted.has(key)) return true;
    if (opus > opusLeft || mp3 > mp3Left) return false;
    opusLeft -= opus;
    mp3Left -= mp3;
    admitted.add(key);
    return true;
  }
  function prepare(...cues: SoundCue[]) {
    for (const cue of cues) {
      if (disposed || samples.ready(cue) || !admit(cue, cueBytes[cue]))
        continue;
      void samples.prepare(cue);
    }
  }
  const fieldDrive = createFieldSound(ctx, filter, buses.ambience, admit);
  const jumpDrive = createJumpDriveSound(ctx, filter, buses.ambience, admit);
  const ship = shipBeds(ctx, cabinSpace.input, stellar, play);
  const rounds = createRoundAudio(ctx, filter, samples);
  // Personal weapons carry their own acoustics, so they bypass the scene filter and echo.
  const weapons = createWeaponSound(ctx, buses.effects);
  // Interface clips are a few kilobytes each and must answer at once.
  for (const cue of menuCues) void samples.prepare(cue);
  const mountAudio: MountAudio = (x, y, camera) => {
    if (disposed) return;
    ship.listener(camera);
    return rounds.frame(x, y, camera);
  };
  const last = new Map<string, number>();
  const playing = new Map<AudioBufferSourceNode, SoundCue>();
  let scene: SoundState["scene"] = "menu";

  const held = new Map<AudioBufferSourceNode, () => void>();
  const volumes = new WeakMap<AudioBufferSourceNode, GainNode>();
  /** The last strike of each cue. It may wait for its moment, so that a slow frame cannot swallow it. */
  const strikes = new Map<
    string,
    { of: string; when: number; voice: AudioBufferSourceNode }
  >();
  /** Seconds from the audio clock to the ear: the picture has no such delay. */
  const heardLater = () => {
    const { outputLatency, baseLatency } = ctx as Partial<AudioContext>;
    return Math.min(0.4, outputLatency || baseLatency || 0);
  };

  /** `rate` fits a clip to a longer or shorter movement of the same kind. */
  function play(
    cue: SoundCue,
    level = 1,
    pan = 0,
    delay = 0,
    rate = 1,
    from?: SoundFrom,
  ) {
    const motion = from?.motion;
    if (
      motion &&
      !(
        motion.elapsed >= 0 &&
        motion.elapsed < motion.duration &&
        Number.isFinite(motion.duration)
      )
    )
      return;
    const leading = cue === "jump-pull" || cue === "jump-front";
    const impact =
      cue === "jump-enter" ||
      cue === "jump-exit" ||
      cue === "drive-enter" ||
      cue === "drive-exit";
    const aboard = (leading || impact) && !from?.who;
    if (cue === "jump-enter" || cue === "drive-enter") level *= 0.95;
    const { gain, cutoff } = muffled(from?.muffle);
    if (disposed || !(level * gain > 0.002) || !Number.isFinite(level)) return;
    const once = from?.who ? `${cue}:${from.who}` : cue;
    const now = ctx.currentTime,
      ui = uiCues.has(cue),
      early = leading || impact ? heardLater() : 0,
      due =
        now +
        (Number.isFinite(delay)
          ? Math.min(impact ? MOST_AHEAD_S : 0.09, Math.max(0, delay - early))
          : 0);
    const old = impact && from?.strike ? strikes.get(once) : undefined;
    if (old && old.of === from?.strike) {
      // It sounds already, or waits for the right moment.
      if (old.when <= now || Math.abs(old.when - due) < 0.012) return;
      drop(old.voice);
      last.delete(once);
    }
    if (now - (last.get(once) ?? -Infinity) < (intervals[cue] ?? 0.041)) return;
    if (playing.size >= (ui ? 20 : critical.has(cue) ? 18 : 14)) return;
    let count = 0;
    for (const other of playing.values()) if (other === cue) count++;
    if (count >= 4) return;
    // Fetch the local call only on entering earshot. A walk away, all-clear
    // or station change invalidates the warning while it decodes.
    if (cue === "guide-alert" && from?.stillActive && !samples.ready(cue)) {
      void samples.prepare(cue).then(() => {
        if (!disposed && from.stillActive?.() && samples.ready(cue))
          play(cue, level, pan, 0, rate, from);
      });
      return;
    }
    // A cold effect primes the next occurrence. Never replay the missed edge.
    const take = samples.sample(cue);
    if (!take) return;
    last.delete(once);
    last.set(once, now);
    if (last.size > 256) last.delete(last.keys().next().value!);
    const over = overWeapons[cue];
    if (over) weapons.duck(...over);

    const voice = ctx.createBufferSource(),
      volume = ctx.createGain(),
      position = ctx.createStereoPanner();
    voice.buffer = take.buffer;
    if (motion) voice.playbackRate.value = take.duration / motion.duration;
    else if (
      cue === "gate-charge" ||
      cue === "gate-charge-ring" ||
      cue === "target-pick"
    ) {
      if (Number.isFinite(rate) && rate > 0) voice.playbackRate.value = rate;
    } else if (!ui && !critical.has(cue)) {
      voice.playbackRate.value =
        rate + (Math.random() - 0.5) * (cue === "step" ? 0.21 : 0.088);
    }
    // Multiple hardpoints can emit on one frame. Leave room for warning
    // tones even when all of the simultaneous effects pan to one side.
    const crowd = ui || critical.has(cue) ? 0 : Math.max(0, playing.size - 1);
    const overlap = count * 0.74 + crowd * 0.36;
    volume.gain.value = (Math.min(1, level) * gain) / Math.sqrt(1 + overlap);
    position.pan.value = Number.isFinite(pan)
      ? Math.max(-1, Math.min(1, pan))
      : 0;
    let head: AudioNode = voice,
      dull: BiquadFilterNode | undefined;
    if ((from?.muffle ?? 0) > CLEAR) {
      dull = ctx.createBiquadFilter();
      dull.type = "lowpass";
      dull.Q.value = -3;
      dull.frequency.value = cutoff;
      head = voice.connect(dull);
    }
    head
      .connect(volume)
      .connect(position)
      .connect(aboard && wave ? wave.output : ui ? buses.ui : filter);
    playing.set(voice, cue);
    held.set(voice, take.release);
    volumes.set(voice, volume);
    voice.onended = () => {
      take.release();
      held.delete(voice);
      playing.delete(voice);
      voice.disconnect();
      dull?.disconnect();
      volume.disconnect();
      position.disconnect();
      if (strikes.get(once)?.voice === voice) strikes.delete(once);
    };
    if (impact && from?.strike)
      strikes.set(once, { of: from.strike, when: due, voice });
    const remaining = motion
      ? take.duration * (1 - motion.elapsed / motion.duration)
      : leading
        ? Math.max(0.03, (from?.waveRemaining ?? take.duration) - early)
        : take.duration;
    const duration = Math.min(take.duration, remaining);
    const offset = take.duration - duration;
    const when = due + Math.max(0, remaining - duration);
    if (offset > 0) {
      const level = volume.gain.value;
      volume.gain.setValueAtTime(0, when);
      volume.gain.linearRampToValueAtTime(level, when + 0.009);
    }
    voice.start(when, take.offset + offset, duration);
    if (aboard && leading && wave && wave.output.gain.value > 0.001) {
      // Fit the empty space to the end of the lead-in. Schedule recovery even
      // if the connection drops or the drive is disabled before the crossing.
      const end = when + duration;
      const dip = wave.dip;
      dip.cancelScheduledValues(now);
      dip.setValueAtTime(dip.value, now);
      dip.linearRampToValueAtTime(
        cue === "jump-pull" ? 0.012 : 0.24,
        Math.max(when + 0.01, end - 0.1),
      );
      dip.setTargetAtTime(1, end + 0.065, 0.115);
    }
    if (critical.has(cue)) {
      lightning.duck(when - now + take.duration);
      if (!impact && !leading) beds.duck(when - now + take.duration);
    }
  }
  /** Takes a voice away that has not begun. */
  function drop(voice: AudioBufferSourceNode) {
    const ended = voice.onended;
    voice.onended = null;
    voice.stop();
    ended?.call(voice, new Event("ended"));
  }
  /** A strike that still waits does not come. */
  function callOff(cue: SoundCue) {
    for (const { when, voice } of [...strikes.values()])
      if (playing.get(voice) === cue && when > ctx.currentTime) drop(voice);
  }
  /** Fades a long clip out whose cause is gone. */
  function stop(cue: SoundCue) {
    if (wave && (cue === "jump-pull" || cue === "jump-front")) {
      wave.dip.cancelScheduledValues(ctx.currentTime);
      wave.dip.setTargetAtTime(1, ctx.currentTime, 0.055);
    }
    for (const [voice, other] of playing)
      if (other === cue) {
        volumes.get(voice)?.gain.setTargetAtTime(0, ctx.currentTime, 0.12);
        voice.stop(ctx.currentTime + 0.7);
      }
  }

  // The private notice normally precedes the ring. If a cold client enters
  // directly, play only while this exact visit is still inside.
  let radiation: SoundState["radiation"];
  let warned: SoundState["radiation"];
  let loading = false;
  function warn() {
    if (disposed || !radiation) return;
    if (
      warned &&
      warned.shipId === radiation.shipId &&
      warned.starId === radiation.starId &&
      warned.harmMicros === radiation.harmMicros
    )
      return;
    if (!samples.ready("radiation-warning")) {
      if (!loading) {
        loading = true;
        void samples.prepare("radiation-warning").then(() => {
          loading = false;
          if (samples.ready("radiation-warning")) warn();
        });
      }
      return;
    }
    if (!radiation.inside) return;
    warned = radiation;
    play("radiation-warning", 0.94);
  }
  return {
    mountAudio,
    playMusic: beds.playMusic,
    stopMusic: beds.stopMusic,
    talkMusic: beds.talkMusic,
    combatMusic: beds.combat,
    enableMusic: beds.enable,
    clearRounds() {
      rounds.clear();
      weapons.clear();
    },
    weapon(cue: WeaponCue, place?: WeaponPlace) {
      if (!disposed) weapons.play(cue, place);
    },
    warmWeapon: weapons.warm,
    cancelWeapon: weapons.cancel,
    /** Dip weapon fire under speech. Alarms and interface cues do this by themselves. */
    duckWeapons(level: number, seconds: number) {
      const now = ctx.currentTime;
      stellar.gain.cancelScheduledValues(now);
      stellar.gain.setTargetAtTime(0.32, now, 0.025);
      stellar.gain.setTargetAtTime(1, now + seconds, 0.16);
      weapons.duck(level, seconds);
      beds.duck(seconds);
    },
    weaponStats: weapons.stats,
    update(state: SoundState) {
      if (disposed) return;
      if (scene !== state.scene) {
        scene = state.scene;
        // Reserve the gesture queue for menu sounds. Location-specific
        // telemetry supplies the rest once the player reaches that place.
        if (scene === "training") prepare("step");
        if (scene === "menu" || scene === "training") rounds.clear();
        weapons.space(spaces[scene]);
        const [cutoff, echo] = acoustic[scene];
        filter.frequency.setTargetAtTime(cutoff, ctx.currentTime, 0.17);
        room.gain.setTargetAtTime(echo, ctx.currentTime, 0.11);
      }
      beds.update(state);
      const away =
        state.scene === "menu" ||
        state.scene === "training" ||
        state.scene === "eva" ||
        state.jump === "travel";
      const heard =
        away && (state.star || state.radiation)
          ? { ...state, star: undefined, radiation: undefined }
          : state;
      scoreSpace.update(heard.star);
      cabinSpace.update(heard.star);
      radiation = heard.radiation;
      warn();
      ship.update(heard);
      fieldDrive.update(state.fieldDrive);
      jumpDrive.update(state.jumpDrive);
      // A crossing in progress needs its next edge even
      // when earlier rooms have exhausted the speculative allowance.
      for (const cue of state.soon ?? []) {
        if (
          state.jump &&
          (cue === "jump-pull" ||
            cue === "jump-front" ||
            cue === "drive-enter" ||
            cue === "drive-exit" ||
            cue === "jump-enter" ||
            cue === "jump-exit")
        )
          void samples.prepare(cue);
        else prepare(cue);
      }
    },
    lightning,
    prepare,
    play,
    stop,
    callOff,
    dispose() {
      if (disposed) return;
      disposed = true;
      rounds.clear();
      lightning.dispose();
      weapons.dispose();
      beds.dispose();
      ship.dispose();
      stellar.disconnect();
      cabinSpace.dispose();
      scoreSpace.dispose();
      fieldDrive.dispose();
      jumpDrive.dispose();
      for (const source of playing.keys()) {
        source.stop();
        source.disconnect();
      }
      for (const release of held.values()) release();
      held.clear();
      playing.clear();
      last.clear();
      strikes.clear();
      filter.disconnect();
      room.disconnect();
      damp.disconnect();
    },
  };
}
