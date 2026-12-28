import { voiceLimit } from "./sound-engine";
import { SUPERCRUISE_SPEED, TRANSIT_SPEED } from "@sidereal/sim/flight-speeds";
import { sampleBank } from "./sample-bank";

export interface FieldState {
  shipId: string;
  speed: number;
  emergency: boolean;
}

export const fieldBytes = {
  lurch: [35894, 38900],
  field: [63727, 82580],
  flow: [66659, 82580],
} as const;
type Clip = keyof typeof fieldBytes;
export const fieldUrl = (clip: Clip) => `/audio/flight/r001/${clip}.opus`;
type Voice = {
  key: Clip;
  source: AudioBufferSourceNode;
  gain: GainNode;
  release: () => void;
};

/** The local field rides above the existing cruise bed. Velocity follows
 * the server's square ramp on the way up and on either kind of descent. */
export function createFieldSound(
  ctx: BaseAudioContext,
  effects: AudioNode,
  ambience: AudioNode,
  admit: (key: string, bytes: readonly [number, number]) => boolean,
) {
  const bank = sampleBank(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.value = 0;
  filter.connect(ambience);
  let last: FieldState | undefined,
    lastTake = -1,
    disposed = false;
  const live = new Map<Clip, Voice>();
  const voices = new Set<Voice>();
  function remove(key: Clip, v: Voice) {
    if (!voices.delete(v)) return;
    if (live.get(key) === v) live.delete(key);
    v.source.disconnect();
    v.gain.disconnect();
    v.release();
  }
  function fade() {
    for (const { gain, source } of live.values()) {
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.012);
      source.stop(ctx.currentTime + 0.095);
    }
    live.clear();
  }
  function start(key: Clip, buffer: AudioBuffer) {
    const source = ctx.createBufferSource(),
      gain = ctx.createGain();
    const v = { key, source, gain, release: bank.hold(buffer) };
    source.buffer = buffer;
    source.onended = () => remove(key, v);
    live.set(key, v);
    voices.add(v);
    if (key === "lurch") {
      gain.gain.value = 0.87;
      source.connect(gain).connect(effects);
      const slot = buffer.duration / 4;
      lastTake =
        lastTake < 0
          ? Math.floor(Math.random() * 4)
          : (lastTake + 1 + Math.floor(Math.random() * 3)) % 4;
      source.start(0, lastTake * slot, slot);
    } else {
      gain.gain.value = 0;
      source.connect(gain).connect(filter);
      source.loop = true;
      source.loopStart = 0.1;
      source.loopEnd = 8.1;
      source.start(0, 0.1);
    }
    return v;
  }
  let prepareAfter = 0;
  function update(next?: FieldState) {
    if (disposed) return;
    const same = last?.shipId === next?.shipId;
    const strike = same && last && !last.emergency && next?.emergency;
    if (!same) {
      fade();
      prepareAfter = 0;
    }
    last = next;
    if (!next) return;
    const p = Math.min(
      1,
      Math.sqrt(
        Math.max(0, next.speed - SUPERCRUISE_SPEED) /
          (TRANSIT_SPEED - SUPERCRUISE_SPEED),
      ),
    );
    const now = ctx.currentTime;
    filter.frequency.setTargetAtTime(300 + 7700 * p, now, 0.04);
    for (const key of ["lurch", "flow", "field"] as const) {
      let v = live.get(key);
      if (!v) {
        const url = fieldUrl(key),
          buffer = bank.get(url);
        if (!buffer) {
          if (now >= prepareAfter && admit(url, fieldBytes[key]))
            void bank.preload(
              url,
              key !== "lurch",
              (key === "lurch" ? strike : p) ? "play" : "ahead",
            );
          continue;
        }
        // A late decode can join the wind but never replay an impact.
        if (voices.size >= voiceLimit.drive || (key === "lurch" ? !strike : !p))
          continue;
        v = start(key, buffer);
      }
      if (key === "lurch") continue;
      v.source.playbackRate.setTargetAtTime(
        key === "flow" ? 0.63 + 0.64 * p : 0.58 + 0.51 * p,
        now,
        0.04,
      );
      v.gain.gain.setTargetAtTime(
        (key === "flow" ? 0.83 : 0.88) * 0.54 * p ** 0.65,
        now,
        0.04,
      );
    }
    if (now >= prepareAfter) prepareAfter = now + 1;
  }
  return {
    update,
    dispose() {
      disposed = true;
      for (const v of voices) {
        v.source.stop();
        remove(v.key, v);
      }
      filter.disconnect();
    },
  };
}
