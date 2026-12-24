import type { SoundState } from "./game-sound";

type Source = AudioBufferSourceNode | OscillatorNode;

// Long independent phrases are envelopes at 32 Hz, not streams of sampled
// music. The audio clock keeps playing them through stalls in the render loop.
export function createFallback(ctx: BaseAudioContext, music: AudioNode) {
  const sources: Source[] = [];
  function gain(output: AudioNode, value = 0) {
    const g = ctx.createGain();
    g.gain.value = value;
    g.connect(output);
    return g;
  }
  function pan(output: AudioNode, position: number) {
    const p = ctx.createStereoPanner();
    p.pan.value = position;
    p.connect(output);
    return p;
  }
  function tone(output: AudioNode, hz: number, wave?: PeriodicWave) {
    const o = ctx.createOscillator();
    o.frequency.value = hz;
    if (wave) o.setPeriodicWave(wave);
    o.connect(output);
    sources.push(o);
    return o;
  }
  function loop(output: AudioNode | AudioParam, buffer: AudioBuffer, rate = 1) {
    const sample = ctx.createBufferSource();
    sample.buffer = buffer;
    sample.loop = true;
    sample.playbackRate.value = rate;
    // AudioNode.connect has distinct overloads for audio and automation.
    if ("numberOfInputs" in output) sample.connect(output);
    else sample.connect(output);
    sources.push(sample);
    return sample;
  }
  function motion(
    param: AudioParam,
    period: number,
    shape: (t: number) => number,
  ) {
    const buffer = ctx.createBuffer(1, period * 32, 8000);
    const values = buffer.getChannelData(0);
    for (let i = 0; i < values.length; i++) values[i] = shape(i / 32);
    loop(param, buffer, 32 / 8000);
  }
  const score = gain(music);
  const organ = ctx.createPeriodicWave(
    new Float32Array(8),
    new Float32Array([0, 1, 0.36, 0.098, 0.08, 0.017, 0, 0.016]),
  );
  const glass = ctx.createPeriodicWave(
    new Float32Array(9),
    new Float32Array([0, 1, 0.14, 0, 0.046, 0, 0.033, 0, 0.016]),
  );
  // The low open fifth moves very slightly against a detuned string.
  const fundamental = 73.416;
  function drone(ratio: number, side: number, volume: number, period: number) {
    const swell = gain(pan(score, side));
    const voice = tone(swell, fundamental * ratio, organ);
    motion(
      swell.gain,
      period,
      (t) => volume * (0.65 + 0.35 * Math.sin((2 * Math.PI * t) / period)),
    );
    motion(
      voice.detune,
      period + 4,
      (t) => 3.5 * Math.sin((2 * Math.PI * t) / (period + 4)),
    );
  }
  drone(1, -0.16, 0.031, 31);
  drone(1.003, 0.19, 0.019, 43);
  drone(1.5, 0.32, 0.017, 37);
  // D minor/add9, with a much more distant minor second hanging in the
  // pauses. The octaves have different phrase lengths and stereo positions.
  function phrase(
    semitones: number,
    side: number,
    level: number,
    period: number,
    notes: [number, number][],
  ) {
    const volume = gain(pan(score, side));
    const voice = tone(
      volume,
      fundamental * 2 ** (semitones / 12),
      semitones < 20 ? organ : glass,
    );
    motion(volume.gain, period, (t) => {
      for (const [start, duration] of notes) {
        const f = (t - start) / duration;
        if (f >= 0 && f < 1)
          return level * Math.sin(f * Math.PI) ** 2 * (1.45 - f);
      }
      return 0;
    });
    motion(
      voice.detune,
      17,
      (t) => 5 * Math.sin((t * 2 * Math.PI) / 17 + side),
    );
  }
  phrase(12, -0.66, 0.017, 79, [
    [0, 22],
    [37, 29],
  ]);
  phrase(15, 0.53, 0.016, 79, [
    [4, 15],
    [51, 17],
  ]);
  phrase(10, 0.13, 0.012, 79, [
    [17, 23],
    [58, 18],
  ]);
  phrase(14, -0.39, 0.011, 79, [
    [14, 16],
    [43, 12],
  ]);
  phrase(19, 0.7, 0.008, 67, [
    [2, 13],
    [29, 21],
  ]);
  phrase(24, -0.39, 0.007, 67, [
    [7, 8],
    [22, 5],
    [51, 10],
  ]);
  phrase(25, 0.5, 0.0033, 67, [
    [17, 7],
    [49, 6],
  ]);
  phrase(31, -0.72, 0.0037, 67, [
    [3, 6],
    [32, 9],
  ]);
  for (const node of sources) node.start();
  const last = new Map<AudioParam, number>();
  const target = (param: AudioParam, value: number, time = 0.45) => {
    if (last.get(param) === value) return;
    last.set(param, value);
    param.setTargetAtTime(value, ctx.currentTime, time);
  };
  return {
    update({ scene }: Pick<SoundState, "scene">) {
      target(
        score.gain,
        scene === "menu"
          ? 1
          : scene === "eva"
            ? 0.94
            : scene === "helm"
              ? 0.77
              : 0.62,
        1.5,
      );
    },
    dispose() {
      for (const node of sources) {
        node.stop();
        node.disconnect();
      }
      sources.length = 0;
      last.clear();
    },
  };
}
