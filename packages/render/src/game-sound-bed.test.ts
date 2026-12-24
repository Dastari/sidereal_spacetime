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
    dispose: vi.fn(),
    duck: vi.fn(),
    load: vi.fn(),
    transitionTo: vi.fn(() => ctx.currentTime + 0.5),
    setState: vi.fn(),
    addLayer: vi.fn(async () => true),
  });
  const first = transport(),
    second = transport();
  const factory = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second);
  const read = vi.fn(
    async (name: string, layers = false): Promise<SongSource> =>
      layers
        ? JSON.parse(
            readFileSync(
              new URL(
                "../../../apps/client/public/music/" +
                  catalogue.find((row) => row.id === name)!.layers,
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
  const { beds, advance, first, read, factory } = setup();
  beds.update({ scene: "helm" });
  await advance();
  expect(read.mock.calls).toEqual([["26-flight-synth-v01"]]);
  beds.combat();
  await advance();
  expect(first.addLayer).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ floor: 0, name: "Guitar", quantize: "bar" }),
  );
  expect(first.addLayer).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ floor: 0, name: "Percussion", quantize: "beat" }),
  );
  expect(first.setState).toHaveBeenCalledWith("combat");
  await advance(7);
  beds.combat();
  await advance(2);
  expect(first.setState).not.toHaveBeenCalledWith("calm");
  await advance(7);
  expect(first.setState).toHaveBeenCalledWith("calm");
  expect(factory).toHaveBeenCalledOnce();
  expect(first.addLayer).toHaveBeenCalledTimes(2);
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
  await advance(3);
  expect(first.dispose).toHaveBeenCalledOnce();
  beds.dispose();
  expect(second.dispose).toHaveBeenCalledOnce();
});

it("retries a missing stem without doubling the one already on the clock", async () => {
  const { beds, advance, first } = setup();
  first.addLayer
    .mockResolvedValueOnce(true)
    .mockRejectedValueOnce(Error("missing"));
  beds.update({ scene: "deck", musicZone: "cabin" });
  await advance();
  beds.combat();
  await advance();
  expect(first.setState).not.toHaveBeenCalled();
  beds.combat();
  await advance();
  expect(first.addLayer).toHaveBeenCalledTimes(3);
  expect(first.addLayer).toHaveBeenNthCalledWith(
    3,
    expect.objectContaining({ name: "Percussion" }),
  );
  expect(first.setState).toHaveBeenCalledWith("combat");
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
    "22-quantum-v02",
    "21-station-quiet-v02",
    "25-station-synth-a2-v01",
    "25-cabin-a3-v01",
    "25-station-synth-v01",
  ]);
  beds.dispose();
});
