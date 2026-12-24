import { expect, it, vi } from "vitest";
import type { SongSource } from "soundplan";
import { createBeds } from "./game-sound-bed";

const ctx = {} as BaseAudioContext;
const output = {} as AudioNode;
const cue = {
  score: {} as SongSource,
  hashes: { "part.flac": "a".repeat(64) },
};

it("ships silent in every scene and never constructs a player", () => {
  const factory = vi.fn();
  const beds = createBeds(ctx, output, undefined, factory);
  for (const scene of ["menu", "deck", "eva", "helm", "training"] as const) {
    beds.update({ scene });
    beds.duck(1);
  }
  beds.dispose();
  expect(factory).not.toHaveBeenCalled();
});

it("uses one transport on the existing bus and accepts only listed phrases", async () => {
  const track = {
    load: vi.fn(),
    play: vi.fn(),
    duck: vi.fn(),
    dispose: vi.fn(),
  };
  const factory = vi.fn(
    async (
      _ctx: BaseAudioContext,
      _out: AudioNode,
      _resolve: (file: string) => string,
    ) => track,
  );
  const beds = createBeds(ctx, output, { deck: cue, helm: cue }, factory);
  beds.update({ scene: "deck" });
  await vi.waitFor(() => expect(track.play).toHaveBeenCalledOnce());
  beds.update({ scene: "helm" });
  beds.duck(1.5);
  expect(track.duck).toHaveBeenCalledWith(1.5, 0.72);
  expect(factory).toHaveBeenCalledExactlyOnceWith(
    ctx,
    output,
    expect.any(Function),
  );
  const resolve = factory.mock.calls[0][2];
  expect(resolve("part.flac")).toBe(
    "/audio/music/" + "a".repeat(64) + "/part.flac",
  );
  expect(() => resolve("../part.flac")).toThrow();
  beds.dispose();
  expect(track.dispose).toHaveBeenCalledOnce();
});

it("ignores a stale decode after leaving the scene or shutting down", async () => {
  let resolve!: () => void;
  const pending = new Promise<void>((done) => {
    resolve = done;
  });
  const track = {
    load: vi.fn(() => pending),
    play: vi.fn(),
    duck: vi.fn(),
    dispose: vi.fn(),
  };
  const beds = createBeds(ctx, output, { menu: cue }, async () => track);
  beds.update({ scene: "menu" });
  await vi.waitFor(() => expect(track.load).toHaveBeenCalledOnce());
  beds.update({ scene: "deck" });
  beds.dispose();
  resolve();
  await pending;
  expect(track.play).not.toHaveBeenCalled();
  expect(track.dispose).toHaveBeenCalledOnce();
});
