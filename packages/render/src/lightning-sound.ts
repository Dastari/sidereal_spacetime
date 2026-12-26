import { sampleBank } from "./sample-bank";

export type SoundOutput = "automatic" | "headphones" | "speakers" | "surround";
export interface ThunderPart {
  key: "crack" | "fork" | "rip" | "body" | "swell";
  hull?: { level: number; cutoff: number };
  attack?: number;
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
const low = (k: Key) => k === "body" || k === "swell";
export const lightningUrl = (k: Key) =>
  k === "bed"
    ? "/audio/ship/r008/storm-bed.opus"
    : `/audio/lightning/${low(k) ? "r002" : "r001"}/${k}.opus`;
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
  type Strike = { id: number; crack?: number };
  let serial = 0,
    newest = 0;
  const live = new Set<{
    source: AudioBufferSourceNode;
    gain: GainNode;
    key: Key;
    strike?: Strike;
    part: Omit<ThunderPart, "key">;
    filter: BiquadFilterNode;
    level: number;
    rotate: (delta: number) => void;
  }>();
  let queue: (ThunderPart & { at: number; alpha: number; strike: Strike })[] =
    [];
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
  function fadeBefore(id: number) {
    for (const v of live) {
      if (v.strike ? v.strike.id >= id : id !== Infinity) continue;
      v.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.012);
      v.source.stop(ctx.currentTime + 0.055);
      live.delete(v);
    }
  }
  function stop() {
    fadeBefore(Infinity);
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
  function voice(
    key: Key,
    part: Omit<ThunderPart, "key">,
    alpha: number,
    strike?: Strike,
  ) {
    const buffer = bank.get(lightningUrl(key));
    if (!buffer) return false;
    const bed = key === "bed";
    if (live.size >= (part.echo ? 24 : 36)) return true;
    const skip = Math.max(0, -part.delay) * part.rate;
    const length =
      key === "rip" ? Math.min(1.21, buffer.duration / 5) : buffer.duration / 5;
    if (!bed && skip >= length) return true;
    const when = ctx.currentTime + Math.max(0, part.delay);
    const perspective = frame?.inside && part.hull ? part.hull : part;
    const source = ctx.createBufferSource(),
      filter = ctx.createBiquadFilter(),
      volume = ctx.createGain();
    const nodes: AudioNode[] = [source, filter, volume];
    const release = bank.hold(buffer);
    source.buffer = buffer;
    source.playbackRate.value = part.rate;
    filter.type = "lowpass";
    filter.frequency.value = perspective.cutoff;
    filter.Q.value = -3;
    let input: AudioNode = source;
    if (part.echo && !low(key)) {
      // Echoes carry the snap. The recorded pressure layers carry the bass.
      const high = ctx.createBiquadFilter();
      high.type = "highpass";
      high.frequency.value = 215;
      high.Q.value = -3;
      nodes.push(high);
      input = input.connect(high);
    }
    if (part.attack || key === "rip" || skip > 0) {
      const envelope = ctx.createGain();
      const end = when + (length - skip) / part.rate;
      const rise = Math.min(
        (end - when) / 2,
        skip > 0 ? 0.012 : (part.attack ?? 0.001),
      );
      envelope.gain.setValueAtTime(0, when);
      envelope.gain.linearRampToValueAtTime(1, when + rise);
      if (key === "rip") {
        envelope.gain.setValueAtTime(1, Math.max(when + rise, end - 0.14));
        envelope.gain.linearRampToValueAtTime(0, end);
      }
      input = input.connect(envelope);
      nodes.push(envelope);
    }
    input.connect(filter).connect(volume);
    volume.gain.value = gain(key, perspective.level);
    const out = bed ? ambience : effects;
    let position: (a: number) => void;
    if (typeof mode === "number" && merger) {
      // A stereo dynamics compressor would fold these channels back to two.
      // Reserve headroom and limit each feed before the discrete merger.
      const count = mode;
      const weights = Array.from({ length: count }, (_, i) => {
        if (i === 3 && !low(key)) return;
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
      strike,
      part,
      filter,
      level: perspective.level,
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
      // The returning wave should sound like the shot that made it.
      const repeated = part.echo && key === "crack" ? strike?.crack : undefined;
      const take =
        repeated !== undefined && repeated !== prev
          ? repeated
          : prev === undefined
            ? Math.floor(Math.random() * 5)
            : (prev + 1 + Math.floor(Math.random() * 4)) % 5;
      if (strike && key === "crack" && !part.echo) strike.crack ??= take;
      last.set(key, take);
      source.start(when, (take * buffer.duration) / 5 + skip, length - skip);
    }
    return true;
  }
  function moment(f?: ThunderFrame) {
    if (!f || settings.muted || !settings.master) return stop();
    const now = ctx.currentTime;
    // Entering the helm changes the filter, not the clock or strike location.
    if (frame && frame.inside !== f.inside) {
      for (const v of live) {
        const p = f.inside && v.part.hull ? v.part.hull : v.part;
        v.filter.frequency.setTargetAtTime(p.cutoff, now, 0.04);
        v.level = p.level;
      }
    }
    if (!frame) start = now;
    frame = f;
    if (now >= warm) {
      warm = now + 1;
      if (settings.effects)
        for (const k of ["crack", "fork", "rip", "body", "swell"] as const)
          void bank.preload(lightningUrl(k), low(k));
      if (settings.ambience) void bank.preload(lightningUrl("bed"), true);
    }
    if (settings.effects && f.parts.length) {
      const strike = { id: ++serial };
      // 43 parts per near strike. Keep room for a delayed third arrival.
      for (const part of f.parts) {
        if (queue.length < 3 * 43)
          queue.push({ ...part, at: now + part.delay, alpha: f.alpha, strike });
      }
    }
    if (queue.length)
      queue = queue.filter((p) => {
        const delay = p.at - now;
        if (!settings.effects || p.strike.id < newest - 1) return false;
        if (delay > 0.11) return true;
        if (delay < (low(p.key) ? -8 : -0.12)) return false;
        if (p.strike.id > newest) {
          newest = p.strike.id;
          fadeBefore(newest - 1);
        }
        return !voice(
          p.key,
          { ...p, delay: low(p.key) ? delay : Math.max(0, delay) },
          p.alpha,
          p.strike,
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
          cutoff: 750,
          hull: { cutoff: 211, level: 0 },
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
