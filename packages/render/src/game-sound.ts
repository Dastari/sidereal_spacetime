import { createBeds } from "./game-sound-bed";
import { renderEffect, type SoundCue } from "./game-sound-effects";
import {
  createWeaponSound,
  type WeaponCue,
  type WeaponPlace,
} from "./weapon-sound";
export type { WeaponCue, WeaponPlace } from "./weapon-sound";
export {
  weaponProfileOf,
  splitProfile,
  type Surface,
} from "./weapon-sound-profiles";
import { createRoundAudio, type MountAudio } from "./game-sound-rounds";
import type { DriveSound } from "./game-sound-drive";
export type { DriveSound } from "./game-sound-drive";
export type { MountAudio } from "./game-sound-rounds";
export type { SoundCue } from "./game-sound-effects";

export type SoundState = {
  scene: "menu" | "deck" | "helm" | "eva" | "training";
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
  "warning",
  "lock",
  "hurt",
  "death",
  "shield",
  "explosion",
  "airlock",
]);
const intervals: Partial<Record<SoundCue, number>> = {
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
  const beds = createBeds(ctx, buses.music, buses.ambience);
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
  const buffers = new Map<SoundCue, AudioBuffer>();
  const rounds = createRoundAudio(ctx, filter, buffers);
  // Personal weapons carry their own acoustics, so they bypass the scene filter and echo.
  const weapons = createWeaponSound(ctx, buses.effects);
  const mountAudio: MountAudio = (x, y, camera) => {
    if (disposed) return;
    beds.listener(camera);
    return rounds.frame(x, y, camera);
  };
  const last = new Map<SoundCue, number>();
  const playing = new Map<AudioBufferSourceNode, SoundCue>();
  let scene: SoundState["scene"] = "menu";
  beds.update({ scene, thrust: 0, speed: 0, cruise: false, powered: false });

  return {
    mountAudio,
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
    duckWeapons: weapons.duck,
    weaponStats: weapons.stats,
    update(state: SoundState) {
      if (disposed) return;
      if (scene !== state.scene) {
        scene = state.scene;
        if (scene === "menu" || scene === "training") rounds.clear();
        weapons.space(spaces[scene]);
        const [cutoff, echo] = acoustic[scene];
        filter.frequency.setTargetAtTime(cutoff, ctx.currentTime, 0.17);
        room.gain.setTargetAtTime(echo, ctx.currentTime, 0.11);
      }
      beds.update(state);
    },
    play(cue: SoundCue, level = 1, pan = 0, delay = 0) {
      if (disposed || !Number.isFinite(level) || level <= 0) return;
      const now = ctx.currentTime,
        ui = uiCues.has(cue);
      if (now - (last.get(cue) ?? -Infinity) < (intervals[cue] ?? 0.041))
        return;
      if (playing.size >= (ui ? 20 : critical.has(cue) ? 18 : 14)) return;
      let count = 0;
      for (const other of playing.values()) if (other === cue) count++;
      if (count >= 4) return;
      last.set(cue, now);
      const over = overWeapons[cue];
      if (over) weapons.duck(...over);

      let buffer = buffers.get(cue);
      if (!buffer) {
        buffer = renderEffect(ctx, cue);
        buffers.set(cue, buffer);
      }
      const voice = ctx.createBufferSource(),
        volume = ctx.createGain(),
        position = ctx.createStereoPanner();
      voice.buffer = buffer;
      if (!ui && !critical.has(cue)) {
        voice.playbackRate.value =
          1 + (Math.random() - 0.5) * (cue === "step" ? 0.21 : 0.088);
      }
      // Multiple hardpoints can emit on one frame. Leave room for warning
      // tones even when all of the simultaneous effects pan to one side.
      const crowd = ui || critical.has(cue) ? 0 : Math.max(0, playing.size - 1);
      const overlap = count * 0.74 + crowd * 0.36;
      volume.gain.value = Math.min(1, level) / Math.sqrt(1 + overlap);
      position.pan.value = Number.isFinite(pan)
        ? Math.max(-1, Math.min(1, pan))
        : 0;
      voice
        .connect(volume)
        .connect(position)
        .connect(ui ? buses.ui : filter);
      playing.set(voice, cue);
      voice.onended = () => {
        playing.delete(voice);
        voice.disconnect();
        volume.disconnect();
        position.disconnect();
      };
      voice.start(
        now + (Number.isFinite(delay) ? Math.min(0.09, Math.max(0, delay)) : 0),
      );
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      rounds.clear();
      weapons.dispose();
      beds.dispose();
      for (const source of playing.keys()) {
        source.stop();
        source.disconnect();
      }
      playing.clear();
      buffers.clear();
      last.clear();
      filter.disconnect();
      room.disconnect();
      damp.disconnect();
    },
  };
}
