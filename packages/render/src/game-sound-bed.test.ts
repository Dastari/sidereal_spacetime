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
    layerInput: vi.fn((_layer: number) => ctx.createGain()),
    position: 0,
    stinger: vi.fn(),
    holding: false,
    fadeOut: vi.fn(),
  });
  const first = transport(),
    second = transport();
  const factory = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second);
  const read = vi.fn(async (name: string): Promise<SongSource> =>
    JSON.parse(
      readFileSync(
        new URL(
          "../../../apps/client/public/music/" +
            catalogue.find((row) => row.id === name)!.score,
          import.meta.url,
        ),
        "utf8",
      ),
    ),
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
  expect(read.mock.calls).toEqual([["26-flight-long-v01"]]);
  beds.combat();
  await advance();
  // Every layer of the calm piece steps back, in both of its sections.
  const score = first.load.mock.calls[0]![0] as SongSource;
  expect(score.recording).toMatchObject([
    { name: "music", floor: 1, ceiling: 0.35, quantize: "bar" },
    { name: "tail", floor: 1, ceiling: 0.35, quantize: "bar" },
    { name: "Combat", floor: 0, quantize: "bar", clips: [] },
  ]);
  expect(
    score.sections!.map((part) => part.transition?.release?.Combat?.fadeBeats),
  ).toEqual([4, 4]);
  expect(first.layerInput).toHaveBeenCalledWith(2);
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
  expect(read).toHaveBeenLastCalledWith("25-station-long-v01");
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

it("comes back to a place in the music, not to its opening", async () => {
  const { beds, advance, first, second, factory, read } = setup();
  beds.update({ scene: "deck", musicZone: "station" });
  await advance();
  expect(first.load).toHaveBeenCalledWith(expect.anything(), {
    ahead: 12,
    from: 0,
  });
  await advance(4);
  first.position = 100;
  beds.update({ scene: "helm" });
  await advance();
  await advance(4);
  // The last phrase before the repeat, which enters at 54 s.
  second.position = 268;
  factory.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  beds.update({ scene: "deck", musicZone: "station" });
  await advance();
  await advance(4);
  beds.update({ scene: "helm" });
  await advance();
  expect(second.transitionTo.mock.calls[0]).toMatchObject([
    first,
    { from: 102, overlap: 2, quantize: "beat" },
  ]);
  expect(first.transitionTo).toHaveBeenLastCalledWith(
    second,
    expect.objectContaining({ from: 54 }),
  );
  expect(read.mock.calls.map(([id]) => id)).toEqual([
    "25-station-long-v01",
    "26-flight-long-v01",
    "25-station-long-v01",
    "26-flight-long-v01",
  ]);
  beds.dispose();
});

it("plays the recording when a long piece cannot be fetched", async () => {
  const { beds, advance, first, second, read } = setup();
  first.load.mockRejectedValueOnce(Error("offline"));
  beds.update({ scene: "deck", musicZone: "station" });
  await advance();
  expect(read.mock.calls).toEqual([
    ["25-station-long-v01"],
    ["25-station-synth-v01"],
  ]);
  expect(first.dispose).toHaveBeenCalledOnce();
  expect(second.play).toHaveBeenCalledOnce();
  expect(second.load.mock.calls[0]![1]).toBeUndefined();
  beds.dispose();
});

it("keeps the bows of the field away until the player is outside, and silences the field in a fight", async () => {
  const { beds, advance, first, read } = setup();
  const gain = { setTargetAtTime: vi.fn() };
  first.layerInput.mockImplementation((layer) =>
    layer === 1
      ? ({ gain } as unknown as ReturnType<typeof first.layerInput>)
      : first.layerInput.getMockImplementation()!(0),
  );
  const helm = {
    scene: "helm",
    musicSystemId: "3ad2d360-961a-5d83-8dd4-9ce340bca4be",
  } as const;
  beds.update(helm);
  await advance();
  beds.update({ ...helm, scene: "eva", musicZone: "field" });
  await advance(3);
  expect(read.mock.calls).toEqual([["23-field-long-v01"]]);
  expect(gain.setTargetAtTime.mock.calls.map(([v]) => v)).toEqual([0, 0.8]);
  expect(first.load.mock.calls[0]![0].recording).toMatchObject([
    { name: "far", ceiling: 0 },
    { name: "near", floor: 1, ceiling: 0 },
    { name: "Combat", floor: 0 },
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

it("carries the gate rise through travel and sounds the arrival once", async () => {
  const { beds, first, advance, read } = setup();
  beds.update({ scene: "helm", jump: "build-up" });
  await advance();
  expect(first.play).toHaveBeenCalledWith(
    expect.objectContaining({ from: 36.8, repeat: true }),
  );
  await advance(4);
  beds.update({ scene: "helm", jump: "travel" });
  await advance(45);
  beds.update({ scene: "helm", jump: "travel" });
  expect(first.play).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(1);
  expect(first.stinger).not.toHaveBeenCalled();
  beds.update({ scene: "helm" });
  await advance();
  beds.update({ scene: "helm" });
  expect(first.stinger).toHaveBeenCalledExactlyOnceWith("arrival");
  expect(first.transitionTo).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ overlap: 6 }),
  );
  beds.dispose();
});

it("ends the rise with the count of the ship's own drive, and skips only what is left of it", async () => {
  // 20 s of charge at full power and 1.5 s of opening before 40.8 s.
  for (const [early, plays] of [
    [false, 1],
    [true, 2],
  ] as const) {
    const { beds, first, read, advance } = setup();
    beds.update({ scene: "helm", jump: "build-up", jumpDrive: drive });
    await advance();
    expect(first.play.mock.calls[0]![0].from).toBeCloseTo(19.3);
    await advance(early ? 10 : 21);
    first.position = early ? 29.3 : 40.3;
    beds.update({ scene: "helm", jump: "travel" });
    await advance(0.4);
    expect(first.play).toHaveBeenCalledTimes(plays);
    if (early)
      expect(first.play).toHaveBeenLastCalledWith(
        expect.objectContaining({ at: 10.4, from: 40.8, repeat: true }),
      );
    expect(read).toHaveBeenCalledOnce();
    beds.dispose();
  }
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
    if (!enter) {
      expect(read).toHaveBeenLastCalledWith("26-flight-long-v01");
      expect(second.stinger).not.toHaveBeenCalled();
    }
    beds.dispose();
  }
});

it("ignores new combat during travel", async () => {
  const { beds, advance, first, read } = setup();
  beds.update({ scene: "helm" });
  await advance(0);
  await advance(2);
  beds.update({ scene: "helm", jump: "travel" });
  await advance(0);
  const calls = read.mock.calls.length;
  beds.combat();
  await advance(0);
  expect(read.mock.calls).toHaveLength(calls);
  beds.dispose();
});

it("gives each line of a conversation its part, counts only the last click, and closes with the farewell", async () => {
  const { beds, ctx, advance, first, second, factory, read } = setup();
  const players = [first, second];
  factory.mockReset().mockImplementation(async () => {
    const next = {
      ...second,
      play: vi.fn(),
      dispose: vi.fn(),
      fadeOut: vi.fn(),
    };
    players.push(next);
    return next;
  });
  players.length = 0;
  vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
  const say = (cue: string) =>
    beds.talkMusic({ music: "28-conversation-v01", cue });
  beds.update({ scene: "deck", musicZone: "station" });
  await advance();
  await advance(2);
  say("greet");
  await advance();
  await advance(0.25);
  const [zone, greet] = players;
  expect(greet!.play).toHaveBeenCalledWith(
    expect.objectContaining({ section: "greet", repeat: true, at: 2.4 }),
  );
  expect(zone!.fadeOut).toHaveBeenCalledWith(2.4, 2);
  // The greeting is still in its phrase: the next part waits for the bar.
  await advance(3);
  say("greet");
  greet!.nextBoundary = vi.fn(() => ctx.currentTime + 2);
  say("news");
  await advance(1);
  say("offer");
  await advance();
  expect(greet!.nextBoundary).toHaveBeenCalledWith("bar");
  await advance(1.85);
  const [, , news, offer] = players;
  expect(news!.play).not.toHaveBeenCalled();
  expect(offer!.play).toHaveBeenCalledWith(
    expect.objectContaining({ section: "offer" }),
  );
  await advance(2);
  offer!.holding = true;
  offer!.nextBoundary = vi.fn(() => ctx.currentTime + 0.4);
  beds.talkMusic(undefined);
  await advance();
  await advance(0.25);
  expect(offer!.nextBoundary).toHaveBeenCalledWith("beat");
  const bye = players[4]!;
  expect(bye.play).toHaveBeenCalledWith(
    expect.objectContaining({ section: "farewell" }),
  );
  bye.transitionTo = vi.fn(() => ctx.currentTime + 0.4);
  await advance(10);
  expect(bye.transitionTo).toHaveBeenCalledWith(
    players[5],
    expect.objectContaining({ overlap: 4 }),
  );
  expect(read).toHaveBeenLastCalledWith("25-station-long-v01");
  expect(players).toHaveLength(6);
  beds.dispose();
  vi.unstubAllGlobals();
});

it("releases the combat layer as soon as the opponent is gone", async () => {
  const { beds, advance, first } = setup();
  beds.update({ scene: "helm" });
  await advance();
  beds.combat();
  await advance();
  beds.combat(false);
  expect(first.setState).toHaveBeenCalledWith("calm");
  beds.dispose();
});
