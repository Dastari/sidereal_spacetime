import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  compileSong,
  MusicDeck,
  Player,
  SampleBank,
  type InstrumentMap,
  type SongSource,
} from "soundplan";
import { expect, it, vi } from "vitest";
import { listMusic } from "./game-sound-bed";
import { PhrasePlayer } from "./music-phrases";
import catalogue from "./music-catalogue.json";
import { allowWindow, checkTimeline, TrackerPlayer } from "./music-tracker";

const station = catalogue.find(({ id }) => id === "25-station-synth-v01")!;
const tracker = station.tracker!;
function asset(name: string) {
  const data = readFileSync(
    new URL("../../../apps/client/public/music/" + name, import.meta.url),
  );
  expect(createHash("sha256").update(data).digest("hex")).toBe(
    name.split(".")[0],
  );
  return data;
}
function recordingScore(): SongSource {
  return JSON.parse(asset(station.score).toString());
}

it("keeps the combat recording and counts each streamed take once", () => {
  const rows = catalogue.filter((r) => r.phrases);
  expect(rows.map((r) => r.id)).toEqual(["19-riff-combat-v02"]);
  for (const row of rows) {
    const data = asset(row.phrases!.file);
    const { song, start }: { song: SongSource; start: number } = JSON.parse(
      data.toString(),
    );
    const original = compileSong(JSON.parse(asset(row.score).toString()));
    expect(original.lengthSeconds).toBeCloseTo(row.seconds);
    expect(compileSong(song).lengthSeconds - start).toBeGreaterThanOrEqual(
      row.seconds,
    );
    const clips = song.recording!.flatMap((l) => l.clips);
    const files = new Set(clips.map((c) => c.file));
    const first = files.size;
    for (const clip of clips)
      for (const take of clip.takes ?? []) files.add(take.file);
    if (row.tag === "Combat") {
      expect(first).toBe(99);
      expect(files.size - first).toBe(87);
      expect(song.sections?.find((s) => s.repeat)).toMatchObject({
        entry: 0,
        exit: 20,
      });
    }
    let bytes = data.length;
    for (const file of files) bytes += asset(file).length;
    expect(listMusic().find((r) => r.id === row.id)).toMatchObject({
      format: "tracker",
      bytes: row.bytes + bytes,
    });
  }
});

it("plays the approved station bank with a complete, matching recording fallback", () => {
  expect(listMusic().find(({ id }) => id === station.id)).toMatchObject({
    bytes: station.bytes + tracker.bytes,
    format: "tracker",
  });
  expect(tracker.enabled).toBe(true);
  const data = asset(tracker.file);
  const score = recordingScore();
  const { song, instruments, origin } = JSON.parse(data.toString());
  const notes = compileSong(song);
  const recorded = compileSong(score);
  expect(checkTimeline(recorded, notes)).toBe(score.recording![0]);
  expect(notes.notes).toHaveLength(313);
  const files = new SampleBank(instruments).files(notes);
  expect(files.size).toBe(104);
  expect(origin.sourceHash).toBe(station.sourceHash);
  expect(new Set(Object.keys(origin.edits))).toEqual(files);
  let bytes = data.length;
  for (const file of files) bytes += asset(file).length;
  expect(bytes).toBe(tracker.bytes);
  expect(() =>
    checkTimeline(recorded, { ...notes, lengthSeconds: 59.95 }),
  ).toThrow(/incompatible/i);
});

it("uses the approved cabin automation over the station samples, with its own fallback", () => {
  const cabin = catalogue.find((r) => r.id === "25-cabin-a3-v01")!;
  const track = JSON.parse(asset(cabin.tracker!.file).toString());
  const score = JSON.parse(asset(cabin.score).toString());
  expect(cabin.tracker!.enabled).toBe(true);
  expect(track.origin.arrangement.sourceHash).toBe(cabin.sourceHash);
  expect(track.instruments).toEqual(
    JSON.parse(asset(tracker.file).toString()).instruments,
  );
  expect(
    track.song.channels.some(
      (ch: { automation?: { volume?: unknown } }) => ch.automation?.volume,
    ),
  ).toBe(true);
  expect(checkTimeline(compileSong(score), compileSong(track.song))).toBe(
    score.recording[0],
  );
  expect(catalogue.filter((r) => r.tracker?.enabled).map((r) => r.id)).toEqual([
    station.id,
    cabin.id,
  ]);
});

it("returns to the recording unless the next window is explicitly cleared", () => {
  const param = () => ({
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  });
  const recording = param(),
    notes = param();
  const queue = (t: number, extend: boolean) =>
    allowWindow(
      recording as unknown as AudioParam,
      notes as unknown as AudioParam,
      t,
      extend,
    );
  queue(1, false);
  expect(recording.linearRampToValueAtTime.mock.calls).toEqual([
    [0, 1.08],
    [1, 1.5],
  ]);
  expect(notes.linearRampToValueAtTime.mock.calls).toEqual([
    [1, 1.08],
    [0, 1.5],
  ]);
  queue(1.5, true);
  expect(recording.cancelScheduledValues.mock.calls[0]![0]).toBeLessThan(1.42);
  expect(recording.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 2);
  expect(notes.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 2);
});

it("loads the complete recording if the optional score fails verification", async () => {
  const score = recordingScore();
  const load = vi.spyOn(Player.prototype, "load").mockResolvedValue();
  const play = vi.spyOn(Player.prototype, "play").mockImplementation(() => {});
  const automate = vi.spyOn(MusicDeck.prototype, "automate");
  const ctx = {
    createGain: () => ({ connect: vi.fn() }),
  } as unknown as BaseAudioContext;
  try {
    const player = new TrackerPlayer(
      ctx,
      {} as AudioNode,
      (f) => f,
      96000000,
      tracker.file,
      station.gainDb,
      async () => {
        throw Error("checksum");
      },
    );
    await player.load(score);
    expect(load).toHaveBeenCalledExactlyOnceWith(score);
    player.play({ at: 1 });
    expect(play).toHaveBeenCalledExactlyOnceWith({ at: 1 });
    expect(automate).not.toHaveBeenCalled();
  } finally {
    automate.mockRestore();
    play.mockRestore();
    load.mockRestore();
  }
});

interface ParamEvent {
  readonly kind: "set" | "ramp" | "target" | "cancel";
  readonly value?: number;
  readonly time: number;
}

function makeFakeAudioContext() {
  const params: {
    gains: { param: AudioParam; events: ParamEvent[] }[];
    pans: { param: AudioParam; events: ParamEvent[] }[];
    eqGains: { param: AudioParam; events: ParamEvent[] }[];
  } = { gains: [], pans: [], eqGains: [] };

  const makeParam = (initial = 0) => {
    const events: ParamEvent[] = [];
    const param = {
      value: initial,
      setValueAtTime(value: number, time: number) {
        events.push({ kind: "set", value, time });
        return param;
      },
      linearRampToValueAtTime(value: number, time: number) {
        events.push({ kind: "ramp", value, time });
        return param;
      },
      setTargetAtTime(value: number, time: number) {
        events.push({ kind: "target", value, time });
        return param;
      },
      cancelScheduledValues(time: number) {
        events.push({ kind: "cancel", time });
        return param;
      },
    } as unknown as AudioParam;
    return { param, events };
  };

  const makeNode = <T extends Record<string, unknown>>(extra: T) => {
    const outputs = new Set<unknown>();
    const node = {
      ...extra,
      connect<U>(dest: U): U {
        outputs.add(dest);
        return dest;
      },
      disconnect(dest?: unknown) {
        if (dest === undefined) outputs.clear();
        else if (!outputs.delete(dest))
          throw Error("Destination is not connected");
      },
    };
    return node;
  };

  let now = 0;
  const ctx = {
    get currentTime() {
      return now;
    },
    sampleRate: 48000,
    createGain() {
      const gain = makeParam(1);
      params.gains.push(gain);
      return makeNode({ gain: gain.param });
    },
    createStereoPanner() {
      const pan = makeParam(0);
      params.pans.push(pan);
      return makeNode({ pan: pan.param });
    },
    createBiquadFilter() {
      const frequency = makeParam(350);
      const Q = makeParam(1);
      const gain = makeParam(0);
      params.eqGains.push(gain);
      return makeNode({
        type: "lowpass",
        frequency: frequency.param,
        Q: Q.param,
        gain: gain.param,
      });
    },
    createDelay() {
      const delayTime = makeParam(0);
      return makeNode({ delayTime: delayTime.param });
    },
    createConvolver() {
      return makeNode({ buffer: null as AudioBuffer | null });
    },
    createOscillator() {
      const frequency = makeParam(440);
      return makeNode({
        frequency: frequency.param,
        start() {},
        stop() {},
      });
    },
    createBuffer(channels: number, length: number, sampleRate: number) {
      const data = Array.from(
        { length: channels },
        () => new Float32Array(length),
      );
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData(c: number) {
          return data[c]!;
        },
        copyToChannel(src: Float32Array, c: number) {
          data[c]!.set(src);
        },
      } as unknown as AudioBuffer;
    },
    createBufferSource() {
      return makeNode({
        buffer: null as AudioBuffer | null,
        playbackRate: makeParam(1).param,
        detune: makeParam(0).param,
        onended: null as (() => void) | null,
        start() {},
        stop() {},
      });
    },
    async decodeAudioData() {
      return ctx.createBuffer(2, 96000, 48000);
    },
  };

  return {
    ctx: ctx as unknown as BaseAudioContext,
    setTime(seconds: number) {
      now = seconds;
    },
    params,
  };
}

function automatedFixture(): {
  recording: SongSource;
  trackerJson: ArrayBuffer;
} {
  const recording: SongSource = {
    name: "auto-test",
    bpm: 120,
    swing: 0,
    stepsPerBeat: 4,
    beatsPerBar: 4,
    loopBars: 1,
    masterGainDb: 0,
    humanize: 0,
    sections: [{ name: "loop", entry: 0, exit: 1, repeat: true }],
    recording: [
      {
        name: "bed",
        floor: 1,
        quantize: "bar",
        fadeBeats: 1,
        gain: 1,
        clips: [{ step: 0, file: "clip-0.opus", frames: 96000 }],
      },
    ],
    channels: [],
    patterns: {},
  };
  const song: SongSource = {
    name: "auto-test",
    bpm: 120,
    swing: 0,
    stepsPerBeat: 4,
    beatsPerBar: 4,
    loopBars: 1,
    masterGainDb: 0,
    humanize: 0,
    channels: [
      {
        patch: "subtractive",
        sample: "pad",
        vol: 0.8,
        pan: -0.25,
        sends: { reverb: 0.2, chorus: 0, delay: 0 },
        inserts: [{ type: "eq", hz: 1200, q: 1, db: 0 }],
        automation: {
          volume: [
            [0, 0.4],
            [8, 0.9],
            [16, 0.5],
          ],
          pan: [
            [0, -0.5],
            [8, 0.5],
          ],
          "0.db": [
            [0, -3],
            [8, 4.5],
          ],
          reverb: [
            [0, 0.15],
            [8, 0.75],
          ],
        },
        patterns: ["p1"],
      },
    ],
    patterns: {
      p1: { steps: 16, notes: [[0, "C4", 16, 0.8]] },
    },
  };
  const instruments: InstrumentMap = {
    pad: {
      attack: 0.01,
      release: 0.1,
      zones: [{ file: "pad-c4.opus", root: 60, min: 0 }],
    },
  };
  const encoded = new TextEncoder().encode(
    JSON.stringify({ song, instruments }),
  );
  return {
    recording,
    trackerJson: encoded.buffer.slice(
      encoded.byteOffset,
      encoded.byteOffset + encoded.byteLength,
    ),
  };
}

it("defers alternate takes and restores the running recording if one fails", async () => {
  vi.useFakeTimers();
  const { ctx, setTime, params } = makeFakeAudioContext();
  const row = catalogue.find((r) => r.id === "19-riff-combat-v02")!;
  const score: SongSource = JSON.parse(asset(row.score).toString());
  const data = asset(row.phrases!.file);
  const { song }: { song: SongSource } = JSON.parse(data.toString());
  const takes = new Set(
    song.recording!.flatMap((l) =>
      l.clips.flatMap((c) => c.takes?.map((t) => t.file) ?? []),
    ),
  );
  let alternate = 0;
  const fetch = vi.fn(async (file: string) => {
    const missing = takes.has(file);
    if (missing) alternate++;
    return { ok: !missing, arrayBuffer: async () => new ArrayBuffer(32) };
  });
  vi.stubGlobal("fetch", fetch);
  const player = new PhrasePlayer(
    ctx,
    {} as AudioNode,
    (f) => f,
    96000000,
    async () => Uint8Array.from(data).buffer,
    1,
  );
  try {
    await player.load(score);
    expect(fetch).toHaveBeenCalledOnce();
    player.play({ at: 0.1, repeat: true, intensity: 1 });
    const gain = player.layerInput(0).gain;
    const events = params.gains.find((p) => p.param === gain)!.events;
    // This context deliberately lacks cancelAndHoldAtTime, as in Firefox.
    await vi.advanceTimersByTimeAsync(50);
    expect(events).toContainEqual({ kind: "ramp", value: 0, time: 0.19 });
    for (let tick = 1; tick <= 208; tick++) {
      setTime(tick / 4);
      await vi.advanceTimersByTimeAsync(250);
    }
    expect(alternate).toBe(0);
    setTime(52.5);
    await vi.advanceTimersByTimeAsync(500);
    expect(alternate).toBeGreaterThan(0);
    expect(events.at(-1)).toMatchObject({ kind: "ramp", value: 1 });
    expect(player.position).toBeCloseTo(52.4);
  } finally {
    player.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("forwards channel automation on first play and each loop repeat", async () => {
  vi.useFakeTimers();
  const { ctx, setTime, params } = makeFakeAudioContext();
  const { recording, trackerJson } = automatedFixture();
  const output = ctx.createGain();
  const automate = vi.spyOn(MusicDeck.prototype, "automate");
  const baseLoad = vi.spyOn(Player.prototype, "load").mockResolvedValue();
  const basePlay = vi
    .spyOn(Player.prototype, "play")
    .mockImplementation(() => {});
  const baseStop = vi
    .spyOn(Player.prototype, "stop")
    .mockImplementation(() => {});
  const layerInput = vi
    .spyOn(Player.prototype, "layerInput")
    .mockReturnValue(output);

  const player = new TrackerPlayer(
    ctx,
    output,
    (f) => f,
    96000000,
    "auto.json",
    0,
    async (file) =>
      file === "auto.json" ? trackerJson.slice(0) : new ArrayBuffer(32),
  );
  try {
    const loadPromise = player.load(recording);
    await vi.advanceTimersByTimeAsync(120);
    await loadPromise;

    setTime(1.85);
    player.play({ at: 2 });

    // First play: Sequencer invokes deck.automate(origin, 0) immediately.
    expect(automate).toHaveBeenCalledTimes(1);
    expect(automate).toHaveBeenNthCalledWith(1, 2, 0);

    // Volume, pan, EQ (0.db) and reverb send params all received pass-1 curves.
    const findCurve = (
      list: { events: ParamEvent[] }[],
      startVal: number,
      rampVal: number,
    ) =>
      list.find(
        ({ events }) =>
          events.some(
            (e) => e.kind === "set" && e.value === startVal && e.time === 2,
          ) &&
          events.some(
            (e) => e.kind === "ramp" && e.value === rampVal && e.time === 3,
          ),
      );
    const volumeParam = findCurve(params.gains, 0.4, 0.9);
    const panParam = findCurve(params.pans, -0.5, 0.5);
    const eqParam = findCurve(params.eqGains, -3, 4.5);
    const reverbParam = findCurve(params.gains, 0.15, 0.75);
    expect(volumeParam).toBeDefined();
    expect(panParam).toBeDefined();
    expect(eqParam).toBeDefined();
    expect(reverbParam).toBeDefined();

    // Advance across the 2.0 s loop boundary (t = 4.0) and second loop (t = 6.0).
    for (let t = 2.0; t <= 5.6; t = Math.round((t + 0.08) * 100) / 100) {
      setTime(t);
      vi.advanceTimersByTime(80);
    }

    expect(automate.mock.calls).toEqual([
      [2, 0],
      [4, 0],
      [6, 0],
    ]);

    // Pass-2 curves were scheduled starting at t = 4 (ramp target at t = 5).
    for (const [entry, startVal, rampVal] of [
      [volumeParam!, 0.4, 0.9],
      [panParam!, -0.5, 0.5],
      [eqParam!, -3, 4.5],
      [reverbParam!, 0.15, 0.75],
    ] as const) {
      expect(entry.events).toContainEqual({
        kind: "set",
        value: startVal,
        time: 4,
      });
      expect(entry.events).toContainEqual({
        kind: "ramp",
        value: rampVal,
        time: 5,
      });
    }

    // After stop, further clock ticks do not trigger automate again.
    player.stop();
    setTime(8);
    vi.advanceTimersByTime(240);
    expect(automate).toHaveBeenCalledTimes(3);
  } finally {
    player.dispose();
    layerInput.mockRestore();
    baseStop.mockRestore();
    basePlay.mockRestore();
    baseLoad.mockRestore();
    automate.mockRestore();
    vi.useRealTimers();
  }
});

it("keeps recording fallback active while samples fail to load and still forwards automation cleanly", async () => {
  vi.useFakeTimers();
  const { ctx, setTime, params } = makeFakeAudioContext();
  const { recording, trackerJson } = automatedFixture();
  const output = ctx.createGain();
  const automate = vi.spyOn(MusicDeck.prototype, "automate");
  const baseLoad = vi.spyOn(Player.prototype, "load").mockResolvedValue();
  const basePlay = vi
    .spyOn(Player.prototype, "play")
    .mockImplementation(() => {});
  const baseStop = vi
    .spyOn(Player.prototype, "stop")
    .mockImplementation(() => {});
  const layerInput = vi
    .spyOn(Player.prototype, "layerInput")
    .mockReturnValue(output);

  const player = new TrackerPlayer(
    ctx,
    output,
    (f) => f,
    96000000,
    "auto.json",
    0,
    async (file) => {
      if (file === "auto.json") return trackerJson.slice(0);
      if (file === "clip-0.opus") return new ArrayBuffer(32);
      throw Error("missing sample");
    },
  );
  try {
    const loadPromise = player.load(recording);
    await vi.advanceTimersByTimeAsync(120);
    await loadPromise;

    const gainsBeforePlay = params.gains.length;
    setTime(0.85);
    player.play({ at: 1 });
    // First two gains created in play() are `captured` (recording) and `sampled` (notes).
    const capturedGain = params.gains[gainsBeforePlay]!;
    const sampledGain = params.gains[gainsBeforePlay + 1]!;

    for (let t = 1.0; t <= 2.6; t = Math.round((t + 0.08) * 100) / 100) {
      setTime(t);
      vi.advanceTimersByTime(80);
    }

    // Recording stays audible because the unready sample prevents allowWindow from cutting it.
    expect(capturedGain.events).toEqual([]);
    expect(sampledGain.events).toEqual([]);
    // Transport automation stayed in sync across first play and loop repeat.
    expect(automate.mock.calls).toEqual([
      [1, 0],
      [3, 0],
    ]);
  } finally {
    player.stop();
    player.dispose();
    layerInput.mockRestore();
    baseStop.mockRestore();
    basePlay.mockRestore();
    baseLoad.mockRestore();
    automate.mockRestore();
    vi.useRealTimers();
  }
});

it("plays the complete Foundry score from the title bank without a recorded mix", async () => {
  const { foundryBank, foundryScore } = await import("./music-foundry");
  const row = catalogue.find((r) => r.tag === "Main theme")!;
  expect(row.id).toBe("finale-foundry-29");
  expect(row.phrases).toBeUndefined();
  const data = asset(row.score);
  const source: SongSource = JSON.parse(data.toString());
  expect(source.recording).toBeUndefined();
  const score = foundryScore(source);
  expect(score.recording?.flatMap((l) => l.clips)).toEqual([]);
  expect(score.sections).toEqual([
    { name: "Title", entry: 0, exit: 54, repeat: true },
  ]);
  const song = compileSong({
    ...score,
    channels: score.channels.filter((c) => c.alongside),
  });
  expect(song.channels).toHaveLength(14);
  expect(song.notes).toHaveLength(2372);
  expect(song.notes).toEqual(compileSong(source).notes);
  expect(song.notes[357].step).toBe(8448);
  expect(song.notes[357].startSeconds).toBeCloseTo(52.8, 8);
  expect(song.secondsAt(song.barSteps[54])).toBeCloseTo(130.8, 8);
  expect(song.lengthSeconds).toBeCloseTo(row.seconds, 8);
  const packed = asset(row.bank!);
  expect(data.byteLength + packed.byteLength).toBe(row.bytes);
  const bank = foundryBank(Uint8Array.from(packed).buffer);
  const files = bank.files(song);
  expect(files.size).toBe(238);
  const { ctx } = makeFakeAudioContext();
  const audio = ctx.createBuffer(1, 64, 48000);
  const decode = vi.spyOn(ctx, "decodeAudioData").mockResolvedValue(audio);
  await bank.prepare(ctx, song);
  expect(decode).toHaveBeenCalledTimes(files.size);
  expect([...files].every((file) => bank.ready(file))).toBe(true);
});

it("releases the title master before disconnecting the player on exit", async () => {
  const { foundryPlayer } = await import("./music-foundry");
  const { ctx } = makeFakeAudioContext();
  const row = catalogue.find((row) => row.id === "finale-foundry-29")!;
  const player = foundryPlayer(
    ctx,
    ctx.createGain(),
    Uint8Array.from(asset(row.bank!)).buffer,
  );
  const { recording } = automatedFixture();
  // Exercise Soundplan's real master routing without decoding any voices.
  await player.load({
    ...recording,
    recording: [{ ...recording.recording![0]!, clips: [] }],
    master: { automation: { volume: [[0, 1]] } },
  });
  vi.useFakeTimers();
  try {
    player.play();
    player.dispose();
    player.dispose();
    vi.advanceTimersByTime(250);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
