import { sampleBank } from "./sample-bank";

export type SoundOutput = "automatic" | "headphones" | "speakers" | "surround";
export interface ThunderPart {
  key: "crack" | "fork" | "rip" | "roll";
  angle: number;
  elevation: number;
  delay: number;
  level: number;
  cutoff: number;
  rate: number;
  echo: boolean;
}
export interface ThunderFrame {
  parts: readonly ThunderPart[];
  strength: number;
  inside: boolean;
  busy: boolean;
  alpha: number;
}
type Settings = {
  output: SoundOutput;
  master: number;
  effects: number;
  ambience: number;
  muted: boolean;
};
type Key = ThunderPart["key"] | "bed";
const url = (k: Key) =>
  k === "bed"
    ? "/audio/ship/r008/storm-bed.opus"
    : "/audio/lightning/r001/" + k + ".opus";
const TAU = 2 * Math.PI;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export function layout(mode: SoundOutput, max: number) {
  if (mode === "headphones") return "headphones";
  if (mode === "speakers" || !(max >= 6)) return "speakers";
  return max >= 8 ? 8 : 6;
}
// Web Audio order L R C LFE SL SR (5.1), L R C LFE BL BR SL SR (7.1).
export function speakerLevels(angle: number, count: 6 | 8) {
  const positions =
    count === 6
      ? [-30, 30, 0, null, -110, 110]
      : [-30, 30, 0, null, -150, 150, -90, 90];
  const sides = positions.flatMap((deg, i) =>
    deg === null ? [] : [{ i, d: wrap((deg * Math.PI) / 180 - angle) }],
  );
  const left = sides.reduce((a, b) =>
    (a.d > 0 ? a.d - TAU : a.d) > (b.d > 0 ? b.d - TAU : b.d) ? a : b,
  );
  const right = sides.reduce((a, b) =>
    (a.d < 0 ? a.d + TAU : a.d) < (b.d < 0 ? b.d + TAU : b.d) ? a : b,
  );
  const a = left.d > 0 ? TAU - left.d : -left.d,
    b = right.d < 0 ? right.d + TAU : right.d;
  const phase = a + b > 0 ? ((a / (a + b)) * Math.PI) / 2 : 0;
  const gains = Array<number>(count).fill(0);
  gains[right.i] = Math.sin(phase);
  gains[left.i] = Math.cos(phase);
  return gains;
}

export function createLightning(
  ctx: BaseAudioContext,
  effects: AudioNode,
  ambience: AudioNode,
) {
  const bank = sampleBank(ctx),
    last = new Map<Key, number>();
  let mode: ReturnType<typeof layout> = "speakers",
    merger: ChannelMergerNode | undefined;
  const feeds: DynamicsCompressorNode[] = [];
  let settings: Settings = {
    output: "automatic",
    master: 1,
    muted: false,
    ambience: 1,
    effects: 1,
  };
  let frame: ThunderFrame | undefined,
    duckUntil = 0,
    next = 0,
    start = 0,
    warm = 0;
  const live = new Set<{
    source: AudioBufferSourceNode;
    gain: GainNode;
    key: Key;
    echo: boolean;
    level: number;
    rotate: (delta: number) => void;
  }>();
  let queue: (ThunderPart & { at: number; alpha: number })[] = [];
  const gain = (key: Key, level: number) => {
    const mix =
      typeof mode === "number"
        ? settings.master *
          (key === "bed" ? settings.ambience : settings.effects)
        : 1;
    return (
      level * mix * (frame?.busy || ctx.currentTime < duckUntil ? 0.14 : 1)
    );
  };
  function stop() {
    for (const v of live) {
      v.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.012);
      v.source.stop(ctx.currentTime + 0.055);
    }
    live.clear();
    queue = [];
    frame = undefined;
    warm = next = 0;
  }
  function disconnect() {
    for (const channel of feeds) channel.disconnect();
    feeds.length = 0;
    merger?.disconnect();
    merger = undefined;
  }
  function configure(s: Settings) {
    settings = s;
    let output: ReturnType<typeof layout> = layout(
      s.output,
      ctx.destination.maxChannelCount,
    );
    if (output !== mode) {
      stop();
      disconnect();
      try {
        if (typeof output === "number") {
          if (ctx.destination.channelCount !== output)
            ctx.destination.channelCount = output;
          if (ctx.destination.channelCount !== output)
            throw new Error("channel count");
          merger = ctx.createChannelMerger(output);
          for (let i = 0; i < output; i++) {
            const limiter = ctx.createDynamicsCompressor();
            limiter.channelCount = 1;
            limiter.channelCountMode = "explicit";
            limiter.threshold.value = -9;
            limiter.ratio.value = 14;
            limiter.knee.value = 4;
            limiter.connect(merger, 0, i);
            feeds.push(limiter);
          }
          merger.connect(ctx.destination);
        } else if (typeof mode === "number") ctx.destination.channelCount = 2;
      } catch {
        disconnect();
        output = "speakers";
      }
      mode = output;
    }
    if (s.muted || !s.master) stop();
  }
  function voice(key: Key, part: Omit<ThunderPart, "key">, alpha: number) {
    const buffer = bank.get(url(key));
    if (!buffer) return false;
    const bed = key === "bed";
    if (live.size >= (part.echo ? 24 : 36)) return true;
    const source = ctx.createBufferSource(),
      filter = ctx.createBiquadFilter(),
      volume = ctx.createGain();
    const nodes: AudioNode[] = [source, filter, volume];
    const release = bank.hold(buffer);
    source.buffer = buffer;
    source.playbackRate.value = part.rate;
    filter.type = "lowpass";
    filter.frequency.value = part.cutoff;
    filter.Q.value = -3;
    source.connect(filter).connect(volume);
    volume.gain.value = gain(key, part.level);
    const out = bed ? ambience : effects;
    let position: (a: number) => void;
    if (typeof mode === "number" && merger) {
      // A stereo dynamics compressor would fold these channels back to two.
      // Reserve headroom and limit each feed before the discrete merger.
      const count = mode;
      const weights = Array.from({ length: count }, (_, i) => {
        if (i === 3 && key !== "roll") return;
        const g = ctx.createGain();
        g.gain.value = 0;
        nodes.push(g);
        if (i === 3) {
          const sub = ctx.createBiquadFilter();
          sub.type = "lowpass";
          sub.frequency.value = 95;
          sub.Q.value = -4;
          volume.connect(sub).connect(g);
          nodes.push(sub);
          g.gain.value = 0.25;
        } else volume.connect(g);
        g.connect(feeds[i]);
        return g;
      });
      position = (a) =>
        speakerLevels(a, count).forEach((v, i) => {
          if (i !== 3)
            weights[i]!.gain.setTargetAtTime(v * 0.63, ctx.currentTime, 0.012);
        });
    } else if (mode === "headphones") {
      const p = ctx.createPanner();
      p.panningModel = "HRTF";
      p.rolloffFactor = 0;
      volume.connect(p).connect(out);
      nodes.push(p);
      const horizontal = Math.cos(part.elevation);
      p.positionY.value = Math.sin(part.elevation);
      position = (a) => {
        p.positionX.setTargetAtTime(
          horizontal * Math.sin(a),
          ctx.currentTime,
          0.012,
        );
        p.positionZ.setTargetAtTime(
          -horizontal * Math.cos(a),
          ctx.currentTime,
          0.012,
        );
      };
    } else {
      const p = ctx.createStereoPanner();
      volume.connect(p).connect(out);
      nodes.push(p);
      position = (a) =>
        p.pan.setTargetAtTime(0.92 * Math.sin(a), ctx.currentTime, 0.014);
    }
    let previous = Infinity;
    const rotate = (delta: number) => {
      if (Math.abs(previous - delta) < 0.003) return;
      previous = delta;
      position(part.angle + alpha - delta);
    };
    const v = {
      source,
      gain: volume,
      key,
      echo: part.echo,
      level: part.level,
      rotate,
    };
    live.add(v);
    rotate(frame?.alpha ?? alpha);
    source.onended = () => {
      live.delete(v);
      release();
      for (const n of nodes) n.disconnect();
    };
    if (bed) {
      source.loop = true;
      source.loopStart = 0.1;
      source.loopEnd = 24.1;
      source.start(ctx.currentTime, 0.1);
    } else {
      const prev = last.get(key);
      const take =
        prev === undefined
          ? Math.floor(Math.random() * 5)
          : (prev + 1 + Math.floor(Math.random() * 4)) % 5;
      last.set(key, take);
      source.start(
        ctx.currentTime + part.delay,
        (take * buffer.duration) / 5,
        buffer.duration / 5,
      );
    }
    return true;
  }
  function moment(f?: ThunderFrame) {
    if (!f || settings.muted || !settings.master) return stop();
    const now = ctx.currentTime;
    if (frame && frame.inside !== f.inside) stop();
    if (!frame) start = now;
    frame = f;
    if (now >= warm) {
      warm = now + 1;
      if (settings.effects)
        for (const k of ["crack", "fork", "rip", "roll"] as const)
          void bank.preload(url(k), k === "roll");
      if (settings.ambience) void bank.preload(url("bed"), true);
    }
    if (settings.effects)
      for (const part of f.parts) {
        if (queue.length < 64)
          queue.push({ ...part, at: now + part.delay, alpha: f.alpha });
      }
    if (queue.length)
      queue = queue.filter((p) => {
        const delay = p.at - now;
        if (!settings.effects || delay < -0.125) return false;
        return (
          delay > 0.11 ||
          !voice(p.key, { ...p, delay: Math.max(0, delay) }, p.alpha)
        );
      });
    if (now < next) return;
    next = now + 0.04;
    const t = now - start;
    if (settings.ambience && !Array.from(live).some((v) => v.key === "bed"))
      voice(
        "bed",
        {
          angle: -1.7,
          elevation: 0,
          delay: 0,
          cutoff: f.inside ? 211 : 750,
          level: 0,
          rate: 1,
          echo: false,
        },
        f.alpha,
      );
    for (const v of live) {
      const bed = v.key === "bed";
      const swell = Math.max(
        0,
        Math.min(
          1,
          0.42 + 0.65 * Math.sin(t * 0.39) + 0.23 * Math.sin(t * 0.17),
        ),
      );
      const level = bed
        ? swell * f.strength * (f.inside ? 0.17 : 0.395)
        : v.level;
      v.gain.gain.setTargetAtTime(gain(v.key, level), now, 0.034);
      v.rotate(f.alpha - (bed ? t * 0.23 : 0));
    }
  }
  function duck(seconds: number) {
    duckUntil = Math.max(duckUntil, ctx.currentTime + seconds);
    for (const v of live)
      v.gain.gain.setTargetAtTime(gain(v.key, v.level), ctx.currentTime, 0.009);
  }
  return {
    moment,
    configure,
    duck,
    stop,
    dispose() {
      stop();
      disconnect();
    },
  };
}
