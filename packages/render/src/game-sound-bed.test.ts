import { afterEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import catalogue from "./music-catalogue.json";
import type { SongSource } from "soundplan";
import { createBeds, listMusic } from "./game-sound-bed";
import { createFallback } from "./music-fallback";

vi.mock("./music-fallback", () => ({
  createFallback: vi.fn(() => ({ update: vi.fn(), dispose: vi.fn() })),
}));
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

function setup() {
  vi.useFakeTimers();
  const ctx = {
    currentTime: 0,
    state: "running",
    createGain: () => ({
      gain: { setTargetAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    }),
  };
  const transport = () => ({
    play: vi.fn(),
    nextBoundary: vi.fn(() => ctx.currentTime + 0.4),
    tap: () => ({
      gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
    }),
    dispose: vi.fn(),
    duck: vi.fn(),
    load: vi.fn(),
    transitionTo: vi.fn(() => ctx.currentTime + 0.5),
    setState: vi.fn(),
    layerInput: vi.fn(() => ctx.createGain()),
  });
  const first = transport(),
    second = transport();
  const factory = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second);
  const read = vi.fn(async (name: string): Promise<SongSource> =>
    name === "19-riff-combat-v02" || name === "22-quantum-v03"
      ? JSON.parse(
          readFileSync(
            new URL(
              "../../../apps/client/public/music/" +
                catalogue.find((row) => row.id === name)!.score,
              import.meta.url,
            ),
            "utf8",
          ),
        )
      : {
          name,
          recording: [
            { name, floor: 1, quantize: "beat", fadeBeats: 1, clips: [] },
          ],
          bpm: 80,
          beatsPerBar: 4,
          stepsPerBeat: 96,
          loopBars: 20,
          masterGainDb: 0,
          swing: 0,
          channels: [],
          patterns: {},
        },
  );
  const beds = createBeds(
    ctx as unknown as BaseAudioContext,
    {} as AudioNode,
    factory,
    read,
  );
  const advance = async (seconds = 0) => {
    ctx.currentTime += seconds;
    await vi.advanceTimersByTimeAsync(seconds * 1000);
  };
  return { beds, ctx, advance, first, second, factory, read };
}
it("keeps the existing bed through failed loads and ignores a stale decode", async () => {
  const { beds, ctx, advance, read, first, second } = setup();
  const fallback = vi.mocked(createFallback).mock.results[0]!.value;
  ctx.state = "suspended";
  beds.update({ scene: "menu" });
  expect(read).not.toHaveBeenCalled();
  ctx.state = "running";
  read.mockRejectedValueOnce(Error("offline"));
  beds.update({ scene: "menu" });
  await advance();
  expect(fallback.dispose).not.toHaveBeenCalled();
  let resolve!: () => void;
  first.load.mockReturnValue(
    new Promise<void>((done) => {
      resolve = done;
    }),
  );
  beds.update({ scene: "deck", musicZone: "station" });
  await advance();
  beds.update({ scene: "helm" });
  resolve();
  await advance();
  expect(first.play).not.toHaveBeenCalled();
  expect(first.dispose).toHaveBeenCalledOnce();
  expect(second.play).toHaveBeenCalledOnce();
  await advance(2);
  expect(fallback.dispose).toHaveBeenCalledOnce();
  beds.dispose();
});
it("adds combat only when needed and leaves on the same running clock", async () => {
  const { beds, advance, first, second, read, factory } = setup();
  beds.update({ scene: "helm" });
  await advance();
  expect(read.mock.calls).toEqual([["26-flight-synth-v01"]]);
  beds.combat();
  await advance();
  expect(first.load.mock.calls[0]![0].recording[1]).toMatchObject({
    name: "Combat",
    quantize: "bar",
    floor: 0,
    clips: [],
  });
  expect(first.layerInput).toHaveBeenCalledWith(1);
  expect(second.play).toHaveBeenCalledWith({
    at: 0.4,
    intensity: 1,
    repeat: true,
  });
  expect(first.setState).toHaveBeenCalledWith("combat", 0.05);
  await advance(7);
  beds.combat();
  await advance(2);
  expect(first.setState).not.toHaveBeenCalledWith("calm");
  await advance(7);
  expect(first.setState).toHaveBeenCalledWith("calm");
  expect(factory).toHaveBeenCalledTimes(2);
  expect(second.dispose).not.toHaveBeenCalled();
  await advance(4);
  expect(second.dispose).toHaveBeenCalledOnce();
  beds.dispose();
});
it("holds a listening choice until stopped and fades to the latest zone", async () => {
  const { beds, advance, read, first, second } = setup();
  expect(listMusic().find((t) => t.id === "24-dark-pulse-v05")).toMatchObject({
    format: "interim",
    seconds: 64,
  });
  expect(beds.playMusic("not-a-track")).toBe(false);
  expect(beds.playMusic("27-story-v01")).toBe(true);
  await advance();
  beds.update({ scene: "deck", musicZone: "dark" });
  beds.update({ scene: "deck", musicZone: "station" });
  await advance(2);
  expect(read.mock.calls).toEqual([["27-story-v01"]]);
  beds.stopMusic();
  await advance();
  expect(read).toHaveBeenLastCalledWith("25-station-synth-v01");
  expect(first.transitionTo).toHaveBeenCalledWith(
    second,
    expect.objectContaining({ quantize: "beat" }),
  );
  expect(first.dispose).not.toHaveBeenCalled();
  await advance(4);
  expect(first.dispose).toHaveBeenCalledOnce();
  beds.dispose();
  expect(second.dispose).toHaveBeenCalledOnce();
});

it("retries the missing combat recording on the next event", async () => {
  const { beds, advance, first, second, read } = setup();
  beds.update({ scene: "deck", musicZone: "cabin" });
  await advance();
  read.mockRejectedValueOnce(Error("missing"));
  beds.combat();
  await advance();
  expect(first.setState).not.toHaveBeenCalled();
  beds.combat();
  await advance();
  expect(second.play).toHaveBeenCalledOnce();
  expect(first.setState).toHaveBeenCalledWith("combat", expect.any(Number));
  beds.dispose();
});

it("rotates station and cabin visits separately and leaves travel for the disclosed destination", async () => {
  const { beds, advance, first, second, factory, read } = setup();
  factory.mockImplementation(async () => ({ ...first }));
  async function visit(zone: "station" | "cabin") {
    beds.update({ scene: "deck", musicZone: zone });
    await advance();
    beds.update({ scene: "deck", musicZone: zone });
    await advance(4);
  }
  await visit("station");
  beds.update({ scene: "helm", jump: "build-up" });
  await advance();
  await advance(7);
  beds.update({ scene: "helm", jump: "travel" });
  await advance();
  await visit("cabin");
  expect(second.transitionTo).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ quantize: "beat", overlap: 6 }),
  );
  await advance(4);
  await visit("station");
  await visit("cabin");
  await visit("station");
  expect(read.mock.calls.map(([id]) => id)).toEqual([
    "25-station-synth-v01",
    "22-quantum-v03",
    "21-station-quiet-v03",
    "25-station-synth-a2-v01",
    "25-cabin-a3-v01",
    "25-station-synth-v01",
  ]);
  beds.dispose();
});

const drive = {
  shipId: "aboard",
  size: "XL",
  phase: "charging",
  charge: 0,
  powerKw: 2000,
  fuelL: 20,
  damaged: false,
  destroyed: false,
  dark: false,
} as const;

it.each([10, 45])(
  "continues the gate rise through %s seconds of travel and fades home on exit",
  async (seconds) => {
    const { beds, first, advance, read } = setup();
    beds.update({ scene: "helm", jump: "build-up" });
    await advance();
    expect(first.play).toHaveBeenCalledWith(
      expect.objectContaining({ from: 12.8, repeat: true }),
    );
    expect(first.load.mock.calls[0]![0].sections[0]).toMatchObject({
      entry: 7,
      exit: 23,
      repeat: true,
    });
    await advance(4);
    beds.update({ scene: "helm", jump: "travel" });
    await advance(seconds);
    beds.update({ scene: "helm", jump: "travel" });
    expect(first.play).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    beds.update({ scene: "helm" });
    await advance();
    expect(first.transitionTo).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ overlap: 6 }),
    );
    beds.dispose();
  },
);

it("holds a long charge before the travel loop and takes its next beat only once", async () => {
  const { beds, first, read, advance } = setup();
  let repeat;
  first.play.mockImplementationOnce(() => {
    repeat = { ...first.load.mock.calls[0]![0].sections[0] };
  });
  beds.update({ scene: "helm", jump: "build-up", jumpDrive: drive });
  await advance();
  expect(repeat).toMatchObject({ entry: 0, exit: 7 });
  await advance(40);
  beds.update({ scene: "helm", jump: "travel" });
  await advance(0.35);
  expect(first.play).toHaveBeenCalledTimes(1);
  beds.update({ scene: "helm", jump: "travel" });
  await advance(0.05);
  expect(first.play).toHaveBeenLastCalledWith(
    expect.objectContaining({ at: 40.4, from: 16.8, repeat: true }),
  );
  expect(first.load.mock.calls[0]![0].sections[0]).toMatchObject({
    entry: 7,
    exit: 23,
  });
  expect(first.nextBoundary).toHaveBeenCalledExactlyOnceWith("beat");
  expect(read).toHaveBeenCalledOnce();
  beds.dispose();
});

it("enters travel during the approach fade and lets a cancelled charge return to flight", async () => {
  for (const enter of [true, false]) {
    const { beds, advance, second, read, factory, first } = setup();
    factory.mockResolvedValueOnce({ ...first });
    beds.update({ scene: "helm" });
    await advance();
    await advance(2);
    beds.update({ scene: "helm", jump: "build-up", jumpDrive: drive });
    await advance();
    await advance(1);
    beds.update({ scene: "helm", jump: enter ? "travel" : undefined });
    await advance(0.4);
    expect(second.play).toHaveBeenCalledTimes(enter ? 1 : 0);
    await advance(6);
    if (!enter) expect(read).toHaveBeenLastCalledWith("26-flight-synth-v01");
    beds.dispose();
  }
});

it("uses the disclosed flight system and field, rests between plays, and yields to combat and stations", async () => {
  const { beds, advance, first, read, factory } = setup();
  factory.mockImplementation(async () => ({ ...first }));
  const helm = {
    scene: "helm",
    musicSystemId: "3ad2d360-961a-5d83-8dd4-9ce340bca4be",
  } as const;
  beds.update(helm);
  await advance();
  expect(read).toHaveBeenLastCalledWith("23-uneasy-v01");
  expect(first.play).toHaveBeenCalledWith(
    expect.objectContaining({ repeat: false }),
  );
  await advance(61);
  beds.update(helm);
  await advance(85);
  expect(read).toHaveBeenCalledOnce();
  await advance(6);
  expect(read).toHaveBeenCalledTimes(2);
  await advance(2);
  beds.update({ ...helm, musicZone: "field" });
  await advance();
  expect(read).toHaveBeenLastCalledWith("23-detuned-violin-v01");
  await advance(3);
  beds.combat();
  await advance();
  expect(read).toHaveBeenCalledWith("26-flight-synth-v01");
  expect(read).toHaveBeenCalledWith("19-riff-combat-v02");
  await advance(9);
  await advance(3);
  beds.update({ ...helm, musicZone: "station" });
  await advance();
  expect(read).toHaveBeenLastCalledWith("25-station-synth-v01");
  await advance(3);
  beds.update({ ...helm, musicZone: "field" });
  await advance();
  expect(read).toHaveBeenLastCalledWith("23-close-v01");
  beds.dispose();
});

it("holds combat through a bar boundary and ignores new combat during travel", async () => {
  const { beds, advance, first, read } = setup();
  beds.update({ scene: "helm" });
  await advance(0);
  expect(first.load.mock.calls[0]![0].recording[0]).toMatchObject({
    quantize: "bar",
    fadeBeats: 4,
  });
  await advance(2);
  beds.update({ scene: "helm", jump: "travel" });
  await advance(0);
  const calls = read.mock.calls.length;
  beds.combat();
  await advance(0);
  expect(read.mock.calls).toHaveLength(calls);
  beds.dispose();
});
