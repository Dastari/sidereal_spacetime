import {
  compileSong,
  decodeClip,
  MusicMixer,
  Player,
  SampleBank,
  Sequencer,
  type CompiledNote,
  type CompiledSong,
  type InstrumentMap,
  type PhraseLayer,
  type SongSource,
} from "soundplan";

type Read = (file: string, signal: AbortSignal) => Promise<ArrayBuffer>;
type Clip = PhraseLayer["clips"][number];
type Track = { song: SongSource; instruments: InstrumentMap };
type Sample = {
  file: string;
  notes: CompiledNote[];
  data?: ArrayBuffer;
  loading?: Promise<void>;
  failed?: boolean;
};
const ahead = 2.5,
  windowSeconds = 0.5,
  ramp = 0.08;

// The audio clock always has a ramp back to the recording. Only extend the
// note mix if every overlapping attack, including held notes, was scheduled.
export function allowWindow(
  recording: AudioParam,
  notes: AudioParam,
  time: number,
  extend: boolean,
) {
  for (const [gain, on, off] of [
    [recording, 0, 1],
    [notes, 1, 0],
  ] as const) {
    if (extend) {
      gain.cancelScheduledValues(time - ramp - 0.001);
      gain.setValueAtTime(on, time - ramp);
    } else {
      gain.setValueAtTime(off, time);
      gain.linearRampToValueAtTime(on, time + ramp);
    }
    gain.setValueAtTime(on, time + windowSeconds - ramp);
    gain.linearRampToValueAtTime(off, time + windowSeconds);
  }
}

export function checkTimeline(recording: CompiledSong, notes: CompiledSong) {
  const layer = recording.source.recording?.[0];
  const repeat = recording.source.sections?.find((s) => s.repeat);
  const frames = Math.round(recording.lengthSeconds * 48000);
  let cursor = 0;
  if (
    !layer ||
    recording.source.recording?.length !== 1 ||
    !repeat ||
    repeat.entry !== 0 ||
    repeat.exit !== recording.source.loopBars ||
    notes.source.name !== recording.source.name ||
    !notes.notes.length ||
    notes.source.humanize !== 0 ||
    Math.abs(recording.lengthSeconds - notes.lengthSeconds) > 1e-6 ||
    frames % 24000 !== 0 ||
    notes.channels.some((c) => !c.sample)
  )
    throw Error("Incompatible tracker and recording");
  for (const clip of layer.clips) {
    if (
      Math.round(recording.secondsAt(clip.step) * 48000) !== cursor ||
      clip.frames < 96000
    )
      throw Error("Recording has a gap or short clip");
    cursor += clip.frames;
  }
  if (cursor !== frames) throw Error("Recording length mismatch");
  return layer;
}

class NoteCache {
  readonly samples = new Map<string, Sample>();
  readonly keys = new Map<CompiledNote, Sample>();
  readonly bank: SampleBank;
  constructor(
    readonly ctx: BaseAudioContext,
    readonly song: CompiledSong,
    map: InstrumentMap,
  ) {
    this.bank = new SampleBank(map, undefined, async (file) =>
      this.samples.get(file)!.data!.slice(0),
    );
    for (const n of song.notes) {
      const file = this.bank.zone(
        song.channels[n.channel].sample!,
        n.midi,
        n.velocity,
        n.take,
      ).file;
      const sample = this.samples.get(file) ?? {
        file,
        notes: [] as CompiledNote[],
      };
      sample.notes.push(n);
      this.samples.set(file, sample);
      this.keys.set(n, sample);
    }
  }
  async warm() {
    this.refresh(0);
    await Promise.race([
      Promise.all(Array.from(this.samples.values(), (s) => s.loading)),
      new Promise((resolve) => setTimeout(resolve, 100)),
    ]);
  }
  async fill(read: Read, signal: AbortSignal) {
    const queue = this.samples.values();
    const worker = async () => {
      for (const sample of queue) {
        if (signal.aborted) return;
        try {
          sample.data = await read(sample.file, signal);
        } catch {
          sample.failed = true;
        }
      }
    };
    await Promise.all([worker(), worker()]);
  }
  refresh(time: number) {
    const len = this.song.lengthSeconds;
    const notes = this.song.notes.filter((n) => {
      const start = n.startSeconds;
      return (
        (start + n.durationSeconds + 0.05 >= time && start < time + ahead) ||
        start + len < time + ahead
      );
    });
    this.bank.retain([{ ...this.song, notes }]);
    for (const n of notes) {
      const s = this.keys.get(n)!;
      if (!s.data || s.loading || s.failed || this.bank.ready(s.file)) continue;
      s.loading = this.bank
        .prepare(this.ctx, { ...this.song, notes: s.notes })
        .catch(() => {
          s.failed = true;
        })
        .finally(() => {
          s.loading = undefined;
        });
    }
  }
}

// Keep only compressed fallback clips between plays. The first one is
// decoded during loading. Later clips are queued on the same clock as notes.
class Recording {
  private buffers = new Map<Clip, ArrayBuffer>();
  private first?: AudioBuffer;
  constructor(
    private ctx: BaseAudioContext,
    readonly layer: PhraseLayer,
  ) {}
  async prepare(read: Read, signal: AbortSignal) {
    const queue = this.layer.clips.values();
    const worker = async () => {
      for (const clip of queue)
        this.buffers.set(clip, await read(clip.file, signal));
    };
    await Promise.all([worker(), worker()]);
    this.first = await this.decode(this.layer.clips[0]);
  }
  private async decode(clip: Clip) {
    const buffer = await decodeClip(this.ctx, this.buffers.get(clip)!.slice(0));
    if (
      buffer.duration + 1 / this.ctx.sampleRate <
      (clip.offset ?? 0) + clip.frames / 48000
    )
      throw Error("Incomplete music clip");
    return buffer;
  }
  play(origin: number, output: AudioNode) {
    const sources = new Set<AudioBufferSourceNode>();
    let live = true,
      index = 0,
      next = origin,
      busy = false;
    const enqueue = (buffer: AudioBuffer) => {
      if (!live) return;
      const clip = this.layer.clips[index];
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(output);
      sources.add(src);
      src.onended = () => {
        sources.delete(src);
        src.disconnect();
      };
      const duration = clip.frames / 48000;
      const late = Math.max(0, this.ctx.currentTime - next);
      if (late < duration)
        src.start(next + late, (clip.offset ?? 0) + late, duration - late);
      else {
        sources.delete(src);
        src.disconnect();
      }
      next += duration;
      index = (index + 1) % this.layer.clips.length;
    };
    if (this.first) {
      enqueue(this.first);
      this.first = undefined;
    }
    return {
      tick: () => {
        if (busy || next > this.ctx.currentTime + 1.3) return;
        busy = true;
        void this.decode(this.layer.clips[index])
          .then(enqueue)
          .catch(() => {})
          .finally(() => {
            busy = false;
          });
      },
      stop: () => {
        live = false;
        for (const src of sources) src.stop();
        sources.clear();
      },
    };
  }
}

export class TrackerPlayer extends Player {
  private readonly cancel = new AbortController();
  private track?: { recording: Recording; cache: NoteCache };
  private close?: () => void;
  constructor(
    private ctx: BaseAudioContext,
    output: AudioNode,
    resolveFile: (file: string) => string,
    budget: number,
    private file: string,
    private gainDb: number,
    private read: Read,
  ) {
    super(ctx, output, resolveFile, budget);
  }
  override async load(score: SongSource) {
    const { signal } = this.cancel;
    try {
      const { song, instruments }: Track = JSON.parse(
        new TextDecoder().decode(await this.read(this.file, signal)),
      );
      const compiled = compileSong(song);
      const [base, ...inputs] = score.recording!;
      const layer = checkTimeline(
        compileSong({ ...score, recording: [base!] }),
        compiled,
      );
      const recording = new Recording(this.ctx, layer);
      const cache = new NoteCache(this.ctx, compiled, instruments);
      void cache.fill(this.read, signal);
      await recording.prepare(this.read, signal);
      if (signal.aborted) return;
      await cache.warm();
      if (signal.aborted) return;
      await super.load({
        ...score,
        recording: [{ ...layer, clips: [], gain: 1 }, ...inputs],
      });
      this.track = { recording, cache };
    } catch {
      if (!signal.aborted) await super.load(score);
    }
  }
  override play(options: Parameters<Player["play"]>[0] = {}) {
    if (!this.track) return super.play(options);
    const { recording, cache } = this.track;
    const { bank, song } = cache;
    const ctx = this.ctx,
      origin = options.at ?? ctx.currentTime + 0.15;
    super.play({ ...options, at: origin });
    const input = this.layerInput(0);
    const captured = ctx.createGain(),
      sampled = ctx.createGain();
    const trim = ctx.createGain(),
      level = ctx.createGain();
    trim.gain.value = recording.layer.gain ?? 1;
    level.gain.value = 10 ** (this.gainDb / 20);
    captured.connect(trim).connect(input);
    sampled.connect(level).connect(input);
    sampled.gain.value = 0;
    const fallback = recording.play(origin, captured);
    const graph = new MusicMixer(ctx, sampled, bank, undefined, "flat");
    const deck = graph.createDeck(song);
    deck.fadeTo(1, 0.005, origin, 0);
    deck.setIntensity(3, origin, 0.005);
    const played = new Map<CompiledNote, number>();
    const seq = new Sequencer(
      {
        currentTime: () => ctx.currentTime,
        setInterval: () => null,
        clearInterval: () => {},
        automate: (at, step) => deck.automate(at, step),
        playVoice: (v) => {
          const entry = cache.keys.get(v.note)!;
          if (!bank.ready(entry.file) || v.start < ctx.currentTime + 0.015)
            return;
          const drops = bank.dropped;
          deck.playVoice(v);
          if (bank.dropped === drops) played.set(v.note, v.start);
        },
      },
      0,
    );
    seq.start(song, { at: origin, loop: true });
    let cursor = 0,
      until = -1;
    const tick = () => {
      fallback.tick();
      const now = ctx.currentTime - origin,
        len = song.lengthSeconds;
      cache.refresh(Math.max(0, now) % len);
      seq.tick(ctx.currentTime + 0.72);
      cursor = Math.max(
        cursor,
        Math.ceil((now + 0.03) / windowSeconds) * windowSeconds,
      );
      while (cursor + windowSeconds <= now + 0.72) {
        const pass = Math.floor(cursor / len) * len;
        const local = cursor - pass;
        const ready = song.notes.every(
          (n) =>
            n.startSeconds >= local + windowSeconds ||
            n.startSeconds + n.durationSeconds + 0.05 <= local ||
            Math.abs((played.get(n) ?? -1) - (origin + pass + n.startSeconds)) <
              0.001,
        );
        if (ready) {
          allowWindow(
            captured.gain,
            sampled.gain,
            origin + cursor,
            until === cursor && cursor - now > ramp + 0.015,
          );
          until = cursor + windowSeconds;
        }
        cursor += windowSeconds;
      }
    };
    tick();
    const timer = setInterval(tick, 80);
    this.close = () => {
      clearInterval(timer);
      seq.stop();
      fallback.stop();
      deck.dispose();
      graph.dispose();
      captured.disconnect();
      sampled.disconnect();
    };
  }
  override stop() {
    this.close?.();
    this.close = undefined;
    super.stop();
  }
  override dispose() {
    this.cancel.abort();
    this.track = undefined;
    super.dispose();
  }
}
