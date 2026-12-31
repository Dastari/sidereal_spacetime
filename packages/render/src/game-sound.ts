import type {
  MaterialContact,
  MaterialSounds,
  ContactLayer,
} from "./material-sound";
import { sampleBank } from "./sample-bank";
import type { Surroundings } from "./room-echo";
export type { RoomShape } from "./room-echo";
import { createLightning } from "./lightning-sound";
export type { ThunderFrame, ThunderPart } from "./lightning-sound";
export { createMixer } from "./audio-mixer";
import {
  createSceneMix,
  critical,
  category,
  voiceLimit,
  menuCues,
  type Buses,
} from "./sound-engine";
import { createFieldSound, type FieldState } from "./flight-sound";
export { listMusic, type TalkStep } from "./game-sound-bed";
import type {
  createJumpDriveSound,
  JumpDriveSoundState,
} from "./jump-drive-sound";
import { createBeds } from "./game-sound-bed";
import { CLEAR, muffled } from "./muffle";
import {
  cueBytes,
  soundscapeSounds,
  type ShipCue as SoundCue,
} from "./ship-sound-catalogue";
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
  contact?: MaterialContact;
  /** Shut doors and walls on the way, see `muffled`. */
  muffle?: number;
  /** Distance from a disclosed strike on the occupied hull. */
  hullBlastM?: number;
  /** A local warning may still be active when its first download finishes. */
  stillActive?: () => boolean;
  /** Who makes it: the steps of others must not swallow your own. */
  who?: string;
  /** Path length for a nearby recorded speaker, after visibility checks. */
  speechMetres?: number;
  /** Seconds left to the jump wave on its first visible frame. */
  waveRemaining?: number;
  /** The jump whose strike this is: it is struck once, and moved while it still waits. */
  strike?: string;
  /** Join an already moving mechanism at its disclosed progress, without pitch jitter. */
  motion?: { elapsed: number; duration: number };
};
export type SoundState = ShipTelemetry & {
  scene: "menu" | "deck" | "helm" | "eva" | "training";
  contactFloor?: string;
  surroundings?: Surroundings;
  pressureKpa?: number;
  helmetSealed?: boolean;
  lowOxygen?: boolean;
  hullContact?: boolean;
  dead?: boolean;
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
/** A strike may wait this long for its moment. */
const MOST_AHEAD_S = 1.6;

// All event playback uses the audio clock. Deny excessive simultaneous hits
// instead of creating an unbounded queue that would play after a hitch.
export function createSoundscape(
  ctx: BaseAudioContext,
  buses: Buses,
  wave?: { output: GainNode; dip: AudioParam },
  inherited?: {
    beds: ReturnType<typeof createBeds>;
    musicInput: AudioNode;
  },
) {
  let disposed = false;
  const mix = createSceneMix(ctx, buses, inherited?.musicInput);
  const lightning = createLightning(ctx, mix.world, mix.ambience);
  const beds = inherited?.beds ?? createBeds(ctx, mix.music);
  const samples = shipSamples(ctx);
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
  function prepareOne(cue: SoundCue) {
    if (soundscapeSounds.has(cue)) return;
    if (disposed || samples.ready(cue) || !admit(cue, cueBytes[cue])) return;
    void samples.prepare(cue);
  }
  function prepare(...cues: SoundCue[]) {
    for (let i = 0; i < cues.length; i++) prepareOne(cues[i]!);
  }
  const fieldDrive = createFieldSound(ctx, mix.scene, mix.ambience, admit);
  /** Few ships have one, so the sign-in page does not wait for it. */
  let jumpDrive: ReturnType<typeof createJumpDriveSound> | undefined,
    jumpDriveNow: JumpDriveSoundState | undefined,
    jumpDriveAsked = false;
  function soundJumpDrive(state: JumpDriveSoundState | undefined) {
    jumpDriveNow = state;
    jumpDrive?.update(state);
    if (!state || jumpDriveAsked) return;
    jumpDriveAsked = true;
    import("./jump-drive-sound").then(
      ({ createJumpDriveSound }) => {
        if (disposed) return;
        jumpDrive = createJumpDriveSound(ctx, mix.scene, mix.ambience, admit);
        jumpDrive.update(jumpDriveNow);
      },
      () => (jumpDriveAsked = false),
    );
  }
  const ship = shipBeds(ctx, mix.cabin, mix.stellar, mix.suit, play);
  const rounds = createRoundAudio(ctx, mix.contact, samples);
  let contacts: MaterialSounds | undefined;
  let standing: string | undefined;
  let wakeContacts: ReturnType<typeof setTimeout> | undefined;
  async function enableMaterialSounds() {
    const { materialSounds } = await import("./material-sound");
    if (!disposed) {
      contacts ??= materialSounds(ctx);
      contacts.prepare(standing);
    }
  }
  function prepareContacts(floor?: string) {
    if (standing === floor) return;
    standing = floor;
    if (contacts) return contacts.prepare(floor);
    if (!floor) {
      clearTimeout(wakeContacts);
      wakeContacts = undefined;
    }
    // The loading screen and first frames get the whole decode budget.
    else if (!wakeContacts)
      wakeContacts = setTimeout(() => {
        wakeContacts = undefined;
        void enableMaterialSounds().catch(() => {});
      }, 1500);
  }
  const weapons = createWeaponSound(
    ctx,
    mix.weapon,
    undefined,
    undefined,
    mix.blast.hit,
    () => contacts,
  );
  // Interface clips are a few kilobytes each and must answer at once.
  for (const cue of menuCues) void samples.prepare(cue);
  const mountAudio: MountAudio = (x, y, camera) => {
    if (disposed) return;
    ship.listener(camera);
    return rounds.frame(x, y, camera);
  };
  const last = new Map<string, number>();
  const playing = new Map<AudioBufferSourceNode, SoundCue>();
  const restoring = new Map<SoundCue, Promise<void>>();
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
    // Hold the r014 one-shots for a new listening pass. Room loops and the
    // continuous shield field use shipBeds and stay in service.
    if (soundscapeSounds.has(cue)) {
      if (!cue.startsWith("impact-")) return;
      cue = "hull-hit";
      level = 0.68;
    }
    const speech = from?.speechMetres;
    const bus = speech === undefined ? category(cue, from?.who) : "comms";
    if (bus === "comms" && from?.who && (from.muffle ?? 0) >= 1) return;
    if (!mix.canHear(bus, cue, from?.who)) return;
    if (speech !== undefined && (!Number.isFinite(speech) || speech < 0))
      return;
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
    const { gain, cutoff } = muffled(from?.muffle);
    if (disposed || !(level * gain > 0.002) || !Number.isFinite(level)) return;
    const once = from?.who ? `${cue}:${from.who}` : cue;
    const now = ctx.currentTime,
      ui = bus === "ui",
      early = leading || impact ? heardLater() : 0,
      due =
        now +
        (Number.isFinite(delay)
          ? Math.min(
              impact ? MOST_AHEAD_S : cue === "land" ? 1.5 : 0.09,
              Math.max(0, delay - early),
            )
          : 0);
    const old = impact && from?.strike ? strikes.get(once) : undefined;
    if (old && old.of === from?.strike) {
      // It sounds already, or waits for the right moment.
      if (old.when <= now || Math.abs(old.when - due) < 0.012) return;
      drop(old.voice);
      last.delete(once);
    }
    if (now - (last.get(once) ?? -Infinity) < (intervals[cue] ?? 0.041)) return;
    if (
      playing.size >=
      (ui
        ? voiceLimit.ui
        : critical.has(cue)
          ? voiceLimit.critical
          : voiceLimit.scene)
    )
      return;
    let count = 0;
    for (const other of playing.values()) if (other === cue) count++;
    if (count >= voiceLimit.same) return;
    // Fetch a call of the panels only when it is due. A walk away, all-clear
    // or station change invalidates the warning while it decodes.
    if (from?.stillActive && !samples.ready(cue)) {
      void samples.prepare(cue, "play").then(() => {
        if (!disposed && from.stillActive?.() && samples.ready(cue))
          play(cue, level, pan, 0, rate, from);
      });
      return;
    }
    if (mix.vacuum() && from?.who && from.contact) return;
    const layers = contacts?.ship(
      cue,
      from?.contact,
      level,
      mix.vacuum(),
      Math.min(voiceLimit.scene - playing.size, voiceLimit.same - count),
    );
    // A previously prepared effect may only have its compressed copy left.
    // Give a local decode one short onset window, preserving scheduled time.
    // A genuinely cold download still only primes the next occurrence.
    if (!layers && !samples.ready(cue) && samples.stored(cue)) {
      const pending = samples.prepare(cue, "play");
      restoring.set(cue, pending);
      void pending.then(() => {
        if (restoring.get(cue) !== pending) return;
        restoring.delete(cue);
        const elapsed = ctx.currentTime - now;
        if (disposed || ctx.currentTime > due + 0.04 || !samples.ready(cue))
          return;
        play(cue, level, pan, Math.max(0, delay - elapsed), rate, {
          ...from,
          motion: motion && { ...motion, elapsed: motion.elapsed + elapsed },
          waveRemaining:
            from?.waveRemaining === undefined
              ? undefined
              : from.waveRemaining - elapsed,
        });
      });
      return;
    }
    if (cue === "jump-enter" || cue === "drive-enter") level *= 0.95;
    const original = layers ? undefined : samples.sample(cue);
    if (!original && !layers) return;
    last.delete(once);
    last.set(once, now);
    if (last.size > 256) last.delete(last.keys().next().value!);
    const over = overWeapons[cue];
    if (over) weapons.duck(...over);

    if (original) startTake(original);
    else
      for (const layer of layers!) {
        const duration = layer.buffer.duration / layer.count;
        startTake(
          {
            buffer: layer.buffer,
            offset: layer.index * duration,
            duration,
            release: sampleBank(ctx).hold(layer.buffer),
          },
          layer,
        );
      }
    function startTake(
      take: NonNullable<ReturnType<typeof samples.sample>>,
      layer?: ContactLayer,
    ) {
      const voice = ctx.createBufferSource(),
        volume = ctx.createGain(),
        position = ctx.createStereoPanner();
      voice.buffer = take.buffer;
      if (layer) voice.playbackRate.value = layer.rate;
      else if (motion)
        voice.playbackRate.value = take.duration / motion.duration;
      else if (
        cue === "gate-charge" ||
        cue === "gate-charge-ring" ||
        cue === "shield" ||
        cue === "target-pick"
      ) {
        if (Number.isFinite(rate) && rate > 0) voice.playbackRate.value = rate;
      } else if (!ui && bus !== "comms" && !critical.has(cue)) {
        voice.playbackRate.value =
          rate + (Math.random() - 0.5) * (cue === "step" ? 0.21 : 0.088);
      }
      // Multiple hardpoints can emit on one frame. Leave room for warning
      // tones even when all of the simultaneous effects pan to one side.
      const crowd = ui || critical.has(cue) ? 0 : Math.max(0, playing.size - 1);
      const overlap = count * 0.74 + crowd * 0.36;
      volume.gain.value = (Math.min(1, level) * gain) / Math.sqrt(1 + overlap);
      if (layer) volume.gain.value *= layer.gain;
      if (speech !== undefined) volume.gain.value /= 1 + speech / 8;
      position.pan.value = Number.isFinite(pan)
        ? Math.max(-1, Math.min(1, pan))
        : 0;
      let head: AudioNode = voice,
        dull: BiquadFilterNode | undefined;
      const throughHull =
        mix.touching() &&
        (cue === "explosion" ||
          cue === "hull-hit" ||
          cue.startsWith("impact-"));
      const throughBoot = layer && mix.vacuum();
      if (throughBoot || throughHull || (from?.muffle ?? 0) > CLEAR) {
        dull = ctx.createBiquadFilter();
        dull.type = "lowpass";
        dull.Q.value = -3;
        dull.frequency.value = throughBoot
          ? Math.min(400, cutoff)
          : throughHull
            ? Math.min(1250, cutoff)
            : cutoff;
        head = voice.connect(dull);
      }
      head
        .connect(volume)
        .connect(position)
        .connect(
          aboard && wave
            ? wave.output
            : cue === "air-loss"
              ? mix.airLoss
              : mix[bus],
        );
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
      const when =
        due + (layer?.delay ?? 0) + Math.max(0, remaining - duration);
      if (offset > 0) {
        const level = volume.gain.value;
        volume.gain.setValueAtTime(0, when);
        volume.gain.linearRampToValueAtTime(level, when + 0.009);
      }
      voice.start(when, take.offset + offset, duration);
      if (throughHull && cue === "explosion" && from?.hullBlastM !== undefined)
        mix.blast.hit(when, from.hullBlastM, 0.55);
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
    restoring.delete(cue);
    for (const { when, voice } of [...strikes.values()])
      if (playing.get(voice) === cue && when > ctx.currentTime) drop(voice);
  }
  /** Fades a long clip out whose cause is gone. */
  function stop(cue: SoundCue) {
    restoring.delete(cue);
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
        void samples.prepare("radiation-warning", "play").then(() => {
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
    enableMaterialSounds,
    echoReady: mix.echoReady,
    mountAudio,
    playMusic: beds.playMusic,
    stopMusic: beds.stopMusic,
    talkMusic: beds.talkMusic,
    combatMusic: beds.combat,
    enableMusic: beds.enable,
    setRinging: mix.blast.setRinging,
    clearRounds() {
      mix.blast.reset();
      rounds.clear();
      weapons.clear();
    },
    weapon(cue: WeaponCue, place?: WeaponPlace) {
      if (
        !disposed &&
        (!mix.vacuum() ||
          place?.own !== false ||
          (cue.kind === "blast" && mix.touching()))
      )
        weapons.play(cue, place);
    },
    warmWeapon: weapons.warm,
    cancelWeapon: weapons.cancel,
    /** Dip weapon fire under speech. Alarms and interface cues do this by themselves. */
    duckWeapons(level: number, seconds: number) {
      const now = ctx.currentTime;
      mix.stellar.gain.cancelScheduledValues(now);
      mix.stellar.gain.setTargetAtTime(0.32, now, 0.025);
      mix.stellar.gain.setTargetAtTime(1, now + seconds, 0.16);
      weapons.duck(level, seconds);
      beds.duck(seconds);
    },
    weaponStats: weapons.stats,
    update(state: SoundState) {
      if (disposed) return;
      if (scene !== state.scene) {
        restoring.clear();
        scene = state.scene;
        // Reserve the gesture queue for menu sounds. Location-specific
        // telemetry supplies the rest once the player reaches that place.
        if (scene === "training") prepare("step");
        if (scene === "menu" || scene === "training") rounds.clear();
      }
      prepareContacts(
        scene === "menu" || scene === "training"
          ? undefined
          : state.contactFloor,
      );
      mix.update(state, weapons.space);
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

      radiation = heard.radiation;
      warn();
      ship.update(heard);
      fieldDrive.update(state.fieldDrive);
      soundJumpDrive(state.jumpDrive);
      // A crossing or berth manoeuvre in progress needs its next edge even
      // when earlier rooms have exhausted the speculative allowance. So does glass under fire.
      const soon = state.soon;
      if (soon?.length) {
        for (let i = 0; i < soon.length; i++) {
          const cue = soon[i]!;
          if (
            cue === "dock-clamp" ||
            cue === "dock-release" ||
            cue === "clamps" ||
            cue === "collar-out" ||
            cue === "collar-seal" ||
            cue === "collar-in" ||
            cue === "berth-push" ||
            cue === "pane-crack" ||
            cue === "pane-burst-tempered" ||
            cue === "pane-burst-laminated" ||
            cue === "screen-broken" ||
            (state.jump &&
              (cue === "jump-pull" ||
                cue === "jump-front" ||
                cue === "drive-enter" ||
                cue === "drive-exit" ||
                cue === "jump-enter" ||
                cue === "jump-exit"))
          ) {
            if (!samples.ready(cue)) void samples.prepare(cue);
          } else prepareOne(cue);
        }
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
      clearTimeout(wakeContacts);
      contacts?.prepare();
      restoring.clear();
      rounds.clear();
      lightning.dispose();
      weapons.dispose();
      beds.dispose();
      ship.dispose();
      mix.dispose();
      fieldDrive.dispose();
      jumpDrive?.dispose();
      for (const source of playing.keys()) {
        source.stop();
        source.disconnect();
      }
      for (const release of held.values()) release();
      held.clear();
      playing.clear();
      last.clear();
      strikes.clear();
    },
  };
}
