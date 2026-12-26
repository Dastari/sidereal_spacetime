import { layout, type SoundOutput } from "./sound-engine";
import { sampleBank } from "./sample-bank";

export { layout, type SoundOutput } from "./sound-engine";
export interface ThunderPart {
  key: "near" | "far" | "group" | "return" | "static";
  angle: number;
  delay: number;
  level: number;
  cutoff: number;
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

export const thunderTakes = {
  near: 6,
  group: 4,
  far: 5,
  return: 6,
  static: 4,
} as const;
type StrikeKey = ThunderPart["key"];
export const lightningUrl = (k: Key, take = 1) =>
  k === "bed"
    ? "/audio/ship/r008/storm-bed.opus"
    : `/audio/lightning/r003/${k === "static" || k === "return" ? k : k + "-" + take}.opus`;

/** Keep a separate recent history for each of the five sets. */
export function createThunderPicker() {
  const recent = new Map<StrikeKey, number[]>();
  return (key: StrikeKey) => {
    const previous = recent.get(key) ?? [];
    const options = Array.from(
      { length: thunderTakes[key] },
      (_, i) => i + 1,
    ).filter((n) => !previous.includes(n));
    const take = options[Math.floor(Math.random() * options.length)];
    recent.set(key, [take, ...previous.slice(0, 2)]);
    return take;
  };
}
// Up to 4.81 dB on the leading edge. Let both channels run unweighted
// through the roll, including the second crest. A deep glow has no snap.
const attackWindow = (key: Key) =>
  key === "return" ? { hold: 0.1, end: 0.42 } : { hold: 0.3, end: 0.8 };
export function crackBias(key: Key, angle: number, seconds: number) {
  const { hold, end } = attackWindow(key);
  return key === "far" || key === "bed" || key === "static" || seconds >= end
    ? 0
    : 0.27 * Math.sin(angle) * Math.min(1, (end - seconds) / (end - hold));
}

export function createLightning(
  ctx: BaseAudioContext,
  effects: AudioNode,
  ambience: AudioNode,
) {
  const bank = sampleBank(ctx),
    upcoming = new Map<ThunderPart["key"], number>();
  let mode: ReturnType<typeof layout> = "speakers",
    merger: ChannelMergerNode | undefined;
  let bedMerger: ChannelMergerNode | undefined;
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
    warm = 0;
  type Voice = {
    source: AudioBufferSourceNode;
    key: Key;
    filter: BiquadFilterNode;
    volume: GainNode;
    release: GainNode;
    cutoff: number;
    level: number;
    ending: number;
  };
  const live = new Set<Voice>();
  let queue: (ThunderPart & { at: number; alpha: number })[] = [];

  const pick = createThunderPicker();
  const variation = () => 10 ** ((Math.random() * 4 - 2) / 20);
  let crackleAt = 0;
  function selection(key: StrikeKey) {
    let take = upcoming.get(key);
    if (!take) {
      take = pick(key);
      upcoming.set(key, take);
    }
    return take;
  }
  function gain(v: Voice) {
    const bed = v.key === "bed";
    const level = bed ? 0.28 * (frame?.strength ?? 0) : v.level;
    return (
      level *
      (frame?.inside ? (bed ? 0.53 : 0.88) : 1) *
      (frame?.busy || ctx.currentTime < duckUntil ? 0.14 : 1)
    );
  }
  function cutoff(v: Voice) {
    return frame?.inside
      ? Math.min(v.cutoff, v.key === "bed" ? 310 : 2500)
      : v.cutoff;
  }
  function fade(v: Voice, seconds: number) {
    const now = ctx.currentTime;
    // Separate from the alert duck and the cabin filter. Neither should
    // undo the final fade if the listener changes seats.
    v.release.gain.cancelScheduledValues(now);
    v.release.gain.setValueAtTime(v.release.gain.value, now);
    v.release.gain.linearRampToValueAtTime(0, now + seconds);
    v.source.stop(now + seconds);
    v.ending = now + seconds;
  }
  function stop() {
    for (const v of live) fade(v, 0.055);
    live.clear();
    queue = [];
    frame = undefined;
    warm = next = 0;
  }
  function disconnect() {
    bedMerger?.disconnect();
    bedMerger = undefined;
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
          merger = ctx.createChannelMerger(output);
          bedMerger = ctx.createChannelMerger(output);
          merger.connect(effects);
          bedMerger.connect(ambience);
        }
      } catch {
        disconnect();
        output = "speakers";
      }
      mode = output;
    }
    if (s.muted || !s.master) stop();
  }
  // Keep the recorded stereo image, including on headphones. PannerNode
  // would collapse the field recording to a single moving point.
  function route(
    v: Voice,
    nodes: AudioNode[],
    angle: number,
    when: number,
    skip: number,
  ) {
    const bed = v.key === "bed";
    const split = ctx.createChannelSplitter(2);
    v.release.connect(split);
    nodes.push(split);
    const channels = [0, 1].map((i) => {
      const trim = ctx.createGain();
      split.connect(trim, bed ? 0 : i);
      nodes.push(trim);
      const value = 1 + (i ? 1 : -1) * crackBias(v.key, angle, skip);
      trim.gain.value = value;
      if (value !== 1) {
        const { hold, end } = attackWindow(v.key);
        trim.gain.setValueAtTime(value, when + Math.max(0, hold - skip));
        trim.gain.linearRampToValueAtTime(1, when + end - skip);
      }
      return trim;
    });
    if (typeof mode !== "number") {
      const pair = ctx.createChannelMerger(2);
      channels.forEach((channel, i) => channel.connect(pair, 0, i));
      pair.connect(bed || v.key === "static" ? ambience : effects);
      nodes.push(pair);
      return;
    }
    // L R C LFE BL BR [SL SR]. Feed the same unmoving image to the
    // rear and side pairs. Centre and sub get a quieter sum of L and R.
    const feed = bed || v.key === "static" ? bedMerger! : merger!;
    for (let i = 0; i < mode; i++) {
      const send = ctx.createGain();
      nodes.push(send);
      if (i === 2 || i === 3) {
        channels.forEach((c) => c.connect(send));
        if (i === 3) {
          const sub = ctx.createBiquadFilter();
          sub.type = "lowpass";
          sub.frequency.value = 95;
          sub.Q.value = -4;
          nodes.push(sub);
          send.gain.value = 0.12;
          send.connect(sub).connect(feed, 0, i);
          continue;
        }
        send.gain.value = 0.17;
      } else {
        channels[i % 2].connect(send);
        send.gain.value = i < 2 ? 0.54 : 0.36;
      }
      send.connect(feed, 0, i);
    }
  }

  function play(key: Key, buffer: AudioBuffer, part?: (typeof queue)[number]) {
    const now = ctx.currentTime;
    const rate = key === "bed" ? 1 : 0.96 + Math.random() * 0.08;
    // The encoded head has 50 ms before the edge. Keep the edge on
    // the flash clock, even when random pitch changes the sample rate.
    const at = part
      ? part.at - (key === "far" || key === "static" ? 0 : 0.05 / rate)
      : now;
    const when = Math.max(now, at);
    const skip = (when - at) * rate;
    const sprite = key === "return" || key === "static";
    const length = sprite
      ? buffer.duration / thunderTakes[key]
      : buffer.duration;
    if (skip >= length) return;
    const take = key === "bed" ? 1 : selection(key);
    const level = part?.level ?? 0;
    const source = ctx.createBufferSource(),
      filter = ctx.createBiquadFilter(),
      volume = ctx.createGain(),
      release = ctx.createGain();
    const v: Voice = {
      source,
      filter,
      volume,
      release,
      key,
      cutoff: part?.cutoff ?? 640,
      level,
      ending: Infinity,
    };
    const nodes: AudioNode[] = [source, filter, volume, release];
    const unhold = bank.hold(buffer);
    source.buffer = buffer;
    source.playbackRate.value = rate;
    filter.type = "lowpass";
    filter.frequency.value = cutoff(v);
    filter.Q.value = -3;
    volume.gain.value = gain(v);
    source.connect(filter).connect(volume).connect(release);
    if (skip > 0) {
      release.gain.setValueAtTime(0, when);
      release.gain.linearRampToValueAtTime(1, when + 0.012);
    }
    route(
      v,
      nodes,
      part ? part.angle + part.alpha - (frame?.alpha ?? 0) : 0,
      when,
      skip,
    );
    live.add(v);
    source.onended = () => {
      live.delete(v);
      unhold();
      nodes.forEach((n) => n.disconnect());
    };
    if (key === "bed") {
      source.loop = true;
      source.loopStart = 0.1;
      source.loopEnd = 24.1;
      source.start(now, 0.1);
    } else {
      source.start(
        when,
        (sprite ? (take - 1) * length : 0) + skip,
        length - skip,
      );
      upcoming.delete(key);
      if (!sprite) void bank.preload(lightningUrl(key, selection(key)), true);
    }
  }
  function moment(f?: ThunderFrame) {
    if (!f || settings.muted || !settings.master) return stop();
    const now = ctx.currentTime;

    const changed = frame?.inside !== f.inside;
    if (!frame) crackleAt = now + 3 + Math.random() * 5;
    frame = f;
    if (now >= warm) {
      warm = now + 1;
      // Half-rate decode keeps active tails and the next choices inside
      // the shared cache. Never fetch this bank before field entry.
      if (settings.effects)
        for (const k of ["near", "group", "far", "return"] as const)
          void bank.preload(lightningUrl(k, selection(k)), true);
      if (settings.ambience)
        for (const k of ["bed", "static"] as const)
          void bank.preload(lightningUrl(k), true);
    }
    if (!settings.effects) queue = [];
    else if (f.parts.length) {
      // One gain draw per flash group preserves the rising triplet.
      const trim = variation();
      for (const p of f.parts)
        queue.push({
          ...p,
          level: p.level * trim,
          at: now + p.delay,
          alpha: f.alpha,
        });
      crackleAt = now + 6 + Math.random() * 3;
    }
    if (queue.length)
      queue = queue.filter((p) => {
        if (p.at - now > 0.16) return true;
        if (now - p.at > (p.key === "return" ? 0.09 : 20)) return false;
        const buffer = bank.get(lightningUrl(p.key, selection(p.key)));
        if (!buffer) return true;
        if (p.key !== "return") {
          const waves = Array.from(live).filter(
            (v) =>
              v.key !== "bed" &&
              v.key !== "static" &&
              v.key !== "return" &&
              v.ending === Infinity,
          );
          if (waves.length >= 3) fade(waves[0], 2);
        }
        play(p.key, buffer, p);
        return false;
      });
    if (now < next && !changed) return;
    next = now + 0.04;
    if (settings.ambience && !Array.from(live).some((v) => v.key === "bed")) {
      const bed = bank.get(lightningUrl("bed"));
      if (bed) play("bed", bed);
    }
    if (settings.ambience && now >= crackleAt && !f.busy && !queue.length) {
      const clip = bank.get(lightningUrl("static"));
      if (clip)
        play("static", clip, {
          key: "static",
          at: now,
          angle: 0,
          delay: 0,
          alpha: f.alpha,
          level: 0.16 * f.strength * variation(),
          cutoff: 4000,
        });
      crackleAt = now + 6 + Math.random() * 6;
    }
    for (const v of live) {
      if (changed) v.filter.frequency.setTargetAtTime(cutoff(v), now, 0.04);
      v.volume.gain.setTargetAtTime(gain(v), now, 0.034);
    }
  }
  function duck(seconds: number) {
    duckUntil = Math.max(duckUntil, ctx.currentTime + seconds);
    for (const v of live)
      v.volume.gain.setTargetAtTime(gain(v), ctx.currentTime, 0.009);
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
