import { sampleBank } from "./sample-bank";

const recording = "/audio/body/r001/ringing.opus";

/** One recovery on the audio clock, independent of frame rate and pressure.
 * Breathing, radio, UI and music never pass through this filter. */
export function createBlastResponse(
  ctx: BaseAudioContext,
  effects: AudioNode,
  ambience: AudioNode,
) {
  const bank = sampleBank(ctx);
  const full = (ctx.sampleRate || 48000) / 2;
  function path(output: AudioNode) {
    const tone = ctx.createBiquadFilter(),
      volume = ctx.createGain();
    tone.frequency.value = full;
    tone.Q.value = -3;
    tone.connect(volume).connect(output);
    return { tone, volume };
  }
  const world = path(effects),
    background = path(ambience);
  const paths = [world, background];
  let until = 0,
    active = false,
    enabled = true;
  let ringing: { source: AudioBufferSourceNode; volume: GainNode } | undefined;
  function silence() {
    if (!ringing) return;
    const now = ctx.currentTime;
    ringing.volume.gain.setTargetAtTime(0, now, 0.005);
    ringing.source.stop(now + 0.03);
    ringing = undefined;
  }
  function reset() {
    silence();
    if (!until) return;
    const now = ctx.currentTime;
    until = 0;
    for (const { tone, volume } of paths) {
      tone.frequency.cancelScheduledValues(now);
      tone.frequency.setTargetAtTime(full, now, 0.03);
      volume.gain.cancelScheduledValues(now);
      volume.gain.setTargetAtTime(1, now, 0.03);
    }
  }
  function recover(param: AudioParam, at: number, low: number, normal: number) {
    param.cancelScheduledValues(at);
    param.setTargetAtTime(low, at + 0.16, 0.04);
    // Recover in equal dB/octave steps, keeping the first second muffled.
    param.setValueAtTime(low, at + 1.3);
    for (let i = 1; i <= 8; i++)
      param.linearRampToValueAtTime(
        low * (normal / low) ** (i / 8),
        at + 1.3 + (2.9 * i) / 8,
      );
  }
  return {
    world: world.tone,
    background: background.tone,
    reset,
    update(allowed: boolean) {
      if (allowed === active) return;
      active = allowed;
      if (!active) reset();
      else if (enabled) void bank.preload(recording);
    },
    setRinging(on: boolean) {
      if (enabled === on) return;
      enabled = on;
      if (!enabled) silence();
      else if (active) void bank.preload(recording);
    },
    hit(at: number, metres: number, obstruction = 0) {
      if (!active || at < until || !Number.isFinite(metres) || !(metres >= 0))
        return;
      const strength =
        0.38 ** Math.max(0, obstruction) / (1 + (metres / 8) ** 2);
      if (!(strength > 0.12)) return;
      until = at + 4.25;
      for (const { tone, volume } of paths) {
        recover(volume.gain, at, 10 ** ((-15 * strength) / 20), 1);
        recover(tone.frequency, at, full * (510 / full) ** strength, full);
      }
      if (!enabled) return;
      const buffer = bank.get(recording);
      if (!buffer) {
        void bank.preload(recording, false, "play");
        return;
      }
      const source = ctx.createBufferSource(),
        volume = ctx.createGain();
      const release = bank.hold(buffer);
      source.buffer = buffer;
      volume.gain.value = 0.022 * strength;
      source.connect(volume).connect(effects);
      ringing = { source, volume };
      source.onended = () => {
        if (ringing?.source === source) ringing = undefined;
        source.disconnect();
        volume.disconnect();
        release();
      };
      source.start(at + 0.09);
    },
    dispose() {
      reset();
      for (const { tone, volume } of paths) {
        tone.disconnect();
        volume.disconnect();
      }
    },
  };
}
