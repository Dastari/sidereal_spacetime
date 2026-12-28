import { afterEach, expect, it, vi } from "vitest";
import { sampleBank } from "./sample-bank";

afterEach(() => vi.unstubAllGlobals());

function phone() {
  vi.stubGlobal("navigator", { maxTouchPoints: 1 });
  const fetch = vi.fn(async (url: string) => ({
    ok: true,
    arrayBuffer: async () => Uint8Array.of(Number(url.split("-")[0])).buffer,
  }));
  vi.stubGlobal("fetch", fetch);
  const decodeAudioData = vi.fn(
    async (data: ArrayBuffer) =>
      ({
        length: new Uint8Array(data)[0] * 250_000,
        numberOfChannels: 1,
      }) as AudioBuffer,
  );
  return { bank: sampleBank({ decodeAudioData }), fetch, decodeAudioData };
}

it("leaves a refused preload out until there is actual space, even after the retry clock advances", async () => {
  const { bank, fetch, decodeAudioData } = phone();
  await bank.preload("14-played");
  const sound = bank.get("14-played");
  await bank.preload("18-spare");
  await bank.preload("8-deferred");
  expect(bank.get("8-deferred")).toBeUndefined();
  const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 600_000);
  try {
    for (let i = 0; i < 90; i++) await bank.preload("8-deferred");
  } finally {
    later.mockRestore();
  }
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(decodeAudioData).toHaveBeenCalledTimes(3);
  await bank.preload("9-hit", false, "play");
  expect(bank.get("14-played")).toBe(sound);
  expect(bank.get("18-spare")).toBeUndefined();
  await bank.preload("8-deferred");
  expect(bank.stats().bytes).toBe(31_000_000);
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(decodeAudioData).toHaveBeenCalledTimes(5);
});

it("promotes an in-flight preload and counts a shared playing buffer until the last release", async () => {
  const { bank, fetch, decodeAudioData } = phone();
  await bank.preload("20-bed", true, "play");
  const bed = bank.get("20-bed")!;
  const a = bank.hold(bed),
    b = bank.hold(bed);
  await bank.preload("12-alarm", false, "play");
  const loading = bank.preload("10-hit");
  expect(bank.preload("10-hit", false, "play")).toBe(loading);
  await loading;
  expect(bank.get("10-hit")).toBeDefined();
  expect(bank.get("12-alarm")).toBeUndefined();
  a();
  a();
  await bank.preload("15-jump", false, "play");
  await bank.preload("15-jump", false, "play");
  expect(bank.stats().bytes).toBe(30_000_000);
  expect(decodeAudioData).toHaveBeenCalledTimes(4);
  b();
  await bank.preload("15-jump", false, "play");
  expect(bank.get("15-jump")).toBeDefined();
  expect(bank.stats().bytes).toBe(25_000_000);
  expect(fetch).toHaveBeenCalledTimes(4);
});
