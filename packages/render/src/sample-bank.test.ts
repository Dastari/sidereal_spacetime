import { afterEach, expect, it, vi } from "vitest";
import { sampleBank, SAMPLE_CACHE_BYTES } from "./sample-bank";
afterEach(() => {
  vi.unstubAllGlobals();
});
it("shares requests across buses, recovers from codec failure and evicts by PCM size", async () => {
  const fetcher = vi.fn(async () => new Response(new Uint8Array([1])));
  vi.stubGlobal("fetch", fetcher);
  const ctx = {
    decodeAudioData: vi
      .fn()
      .mockRejectedValueOnce(new Error("codec"))
      .mockResolvedValue({ length: 1e6, numberOfChannels: 2 }),
  };
  const a = sampleBank(ctx),
    b = sampleBank(ctx);
  await Promise.all([a.preload("a.opus"), b.preload("a.opus")]);
  expect(fetcher.mock.calls).toEqual([["a.opus"], ["a.mp3"]]);
  await a.preload("b.opus");
  await b.preload("c.opus");
  expect(a.get("a.opus")).toBeDefined();
  await b.preload("d.opus");
  expect(a.get("b.opus")).toBeUndefined();
  expect(b.stats()).toEqual({
    sounds: 3,
    bytes: SAMPLE_CACHE_BYTES,
    waiting: 0,
  });
});
it("backs off when neither format loads", async () => {
  const fetcher = vi.fn().mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", fetcher);
  const bank = sampleBank({ decodeAudioData: vi.fn() });
  await bank.preload("x.opus");
  await bank.preload("x.opus");
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(bank.stats().waiting).toBe(0);
});

it("counts multiple users of a playing buffer and refuses over-budget decodes", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new Uint8Array([1]))),
  );
  const bank = sampleBank({
    decodeAudioData: vi.fn(
      async () => ({ length: 4e6, numberOfChannels: 1 }) as AudioBuffer,
    ),
  });
  await bank.preload("drive.opus");
  const drive = bank.get("drive.opus")!;
  const releaseA = bank.hold(drive),
    releaseB = bank.hold(drive);
  releaseA();
  releaseA();
  await bank.preload("belt.opus");
  expect(bank.get("drive.opus")).toBe(drive);
  expect(bank.get("belt.opus")).toBeUndefined();
  expect(bank.stats().bytes).toBe(16e6);
  releaseB();
  await bank.preload("press.opus");
  expect(bank.get("drive.opus")).toBeUndefined();
  expect(bank.get("press.opus")).toBeDefined();
});
