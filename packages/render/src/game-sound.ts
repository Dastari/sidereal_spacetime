import { createBeds } from "./game-sound-bed";
import { renderEffect, type SoundCue } from "./game-sound-effects";
import { createRoundAudio } from "./game-sound-rounds";
export type { MountAudio } from "./game-sound-rounds";
export type { SoundCue } from "./game-sound-effects";

export type SoundState = {
  scene: "menu" | "deck" | "helm" | "eva" | "training";
  /** Normalized achieved thrust and absolute speed in m/s. */
  thrust: number;
  speed: number;
  cruise: boolean;
  powered: boolean;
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
  impact: 0.067,
  explosion: 0.149,
  shield: 0.12,
  warning: 0.55,
  error: 0.221,
  reload: 0.245,
  empty: 0.135,
  scan: 0.25,
  notify: 0.22,
  airlock: 0.6,
  "door-open": 0.134,
  "door-close": 0.134,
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
  const last = new Map<SoundCue, number>();
  const playing = new Map<AudioBufferSourceNode, SoundCue>();
  let scene: SoundState["scene"] = "menu";
  beds.update({ scene, thrust: 0, speed: 0, cruise: false, powered: false });

  return {
    mountAudio: rounds.frame,
    clearRounds: rounds.clear,
    update(state: SoundState) {
      if (disposed) return;
      if (scene !== state.scene) {
        scene = state.scene;
        if (scene === "menu" || scene === "training") rounds.clear();
        const [cutoff, echo] = acoustic[scene];
        filter.frequency.setTargetAtTime(cutoff, ctx.currentTime, 0.17);
        room.gain.setTargetAtTime(echo, ctx.currentTime, 0.11);
      }
      beds.update(state);
    },
    play(cue: SoundCue, level = 1, pan = 0) {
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
      volume.gain.value =
        Math.min(1, level) / Math.sqrt(1 + count * 0.74 + crowd * 0.36);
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
      voice.start();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      rounds.clear();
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
