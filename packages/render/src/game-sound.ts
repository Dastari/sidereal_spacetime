export { listMusic } from "./game-sound-bed";
import { createBeds } from "./game-sound-bed";
import { CLEAR, muffled } from "./muffle";
import type { ShipCue as SoundCue } from "./ship-sound-catalogue";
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

/** Where an event is heard from. */
export type SoundFrom = {
  /** Shut doors and walls on the way, see `muffled`. */
  muffle?: number;
  /** Who makes it: the steps of others must not swallow your own. */
  who?: string;
};
export type SoundState = ShipTelemetry & {
  scene: "menu" | "deck" | "helm" | "eva" | "training";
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
const uiCues = new Set<SoundCue>([
  "click",
  "open",
  "close",
  "confirm",
  "error",
  "notify",
]);
const critical = new Set<SoundCue>([
  "critical",
  "incoming",
  "reactor-alarm",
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
  // These keep time with the light of a gate, so they never run faster or slower.
  "gate-charge",
  "jump-enter",
  "jump-exit",
]);
const intervals: Partial<Record<SoundCue, number>> = {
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

// All event playback uses the audio clock. Deny excessive simultaneous hits
// instead of creating an unbounded queue that would play after a hitch.
export function createSoundscape(ctx: BaseAudioContext, buses: Buses) {
  let disposed = false;
  const beds = createBeds(ctx, buses.music);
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
  const ship = shipBeds(ctx, buses.ambience, play);
  const rounds = createRoundAudio(ctx, filter, samples);
  // Personal weapons carry their own acoustics, so they bypass the scene filter and echo.
  const weapons = createWeaponSound(ctx, buses.effects);
  // Interface clips are a few kilobytes each and must answer at once.
  for (const cue of uiCues) void samples.prepare(cue);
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
  const loading = new Set<SoundCue>();
  /** `rate` fits a clip to a longer or shorter movement of the same kind. */
  function play(
    cue: SoundCue,
    level = 1,
    pan = 0,
    delay = 0,
    rate = 1,
    from?: SoundFrom,
  ) {
    const { gain, cutoff } = muffled(from?.muffle);
    if (disposed || !(level * gain > 0.002) || !Number.isFinite(level)) return;
    const once = from?.who ? `${cue}:${from.who}` : cue;
    const now = ctx.currentTime,
      ui = uiCues.has(cue);
    if (now - (last.get(once) ?? -Infinity) < (intervals[cue] ?? 0.041)) return;
    if (playing.size >= (ui ? 20 : critical.has(cue) ? 18 : 14)) return;
    let count = 0;
    for (const other of playing.values()) if (other === cue) count++;
    if (count >= 4) return;
    // A cold cache may join a current event. Never replay a backlog or an
    // event from a previous scene after network and decoder latency.
    if (!samples.ready(cue)) {
      if (loading.has(cue)) return;
      loading.add(cue);
      const requestedIn = scene;
      void samples.prepare(cue).then(() => {
        loading.delete(cue);
        if (
          !disposed &&
          requestedIn === scene &&
          ctx.currentTime - now < 0.18 &&
          samples.ready(cue)
        )
          play(
            cue,
            level,
            pan,
            Math.max(0, delay - (ctx.currentTime - now)),
            rate,
            from,
          );
      });
      return;
    }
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
    if (!ui && !critical.has(cue)) {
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
      .connect(ui ? buses.ui : filter);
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
    };
    const when =
      now + (Number.isFinite(delay) ? Math.min(0.09, Math.max(0, delay)) : 0);
    voice.start(when, take.offset, take.duration);
    if (critical.has(cue)) beds.duck(when - now + take.duration);
  }
  /** Fades a long clip out whose cause is gone. */
  function stop(cue: SoundCue) {
    for (const [voice, other] of playing)
      if (other === cue) {
        volumes.get(voice)?.gain.setTargetAtTime(0, ctx.currentTime, 0.12);
        voice.stop(ctx.currentTime + 0.7);
      }
  }

  return {
    mountAudio,
    playMusic: beds.playMusic,
    stopMusic: beds.stopMusic,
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
      weapons.duck(level, seconds);
      beds.duck(seconds);
    },
    weaponStats: weapons.stats,
    update(state: SoundState) {
      if (disposed) return;
      if (scene !== state.scene) {
        scene = state.scene;
        if (scene !== "menu") {
          for (const key of [
            "warning",
            "oxygen",
            "magboot",
            "puff",
            "step",
            "door-open",
            "door-close",
            "airlock",
            "repressurize",
            "power-up",
            "power-down",
            "ignite",
            "shutdown",
            "seat",
            "pdc",
            "flyby",
            "flak",
            "cannon",
            "railgun",
            "shield",
            "explosion",
          ] as const)
            void samples.prepare(key);
        }
        if (scene === "menu" || scene === "training") rounds.clear();
        weapons.space(spaces[scene]);
        const [cutoff, echo] = acoustic[scene];
        filter.frequency.setTargetAtTime(cutoff, ctx.currentTime, 0.17);
        room.gain.setTargetAtTime(echo, ctx.currentTime, 0.11);
      }
      for (const cue of state.soon ?? [])
        if (!samples.ready(cue)) void samples.prepare(cue);
      beds.update(state);
      ship.update(state);
    },
    play,
    stop,
    dispose() {
      if (disposed) return;
      disposed = true;
      rounds.clear();
      weapons.dispose();
      beds.dispose();
      ship.dispose();
      for (const source of playing.keys()) {
        source.stop();
        source.disconnect();
      }
      for (const release of held.values()) release();
      held.clear();
      playing.clear();
      last.clear();
      filter.disconnect();
      room.disconnect();
      damp.disconnect();
    },
  };
}
