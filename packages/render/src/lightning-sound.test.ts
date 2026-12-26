import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { it, expect, vi } from "vitest";
import { sampleBank } from "./sample-bank";
import {
  createLightning,
  createThunderPicker,
  crackBias,
  lightningUrl,
  layout,
  thunderTakes,
  type ThunderPart,
} from "./lightning-sound";

it("balances the initial crack by less than 6 dB and leaves the rest of each stereo take alone", () => {
  expect(layout("automatic", 8)).toBe(8);
  expect(layout("surround", 6)).toBe(6);
  expect(layout("surround", 2)).toBe("speakers");
  expect(layout("headphones", 6)).toBe("headphones");
  for (const angle of [-Math.PI / 2, Math.PI / 2]) {
    const b = crackBias("near", angle, 0.2);
    expect(Math.sign(b)).toBe(Math.sign(angle));
    expect(Math.abs(20 * Math.log10((1 + b) / (1 - b)))).toBeLessThan(6);
    expect(crackBias("far", angle, 0)).toBe(0);
    expect(crackBias("near", angle, 0.8)).toBe(0);
  }
});

it("excludes the previous three takes independently for every range and sprite", () => {
  const pick = createThunderPicker();
  for (const key of ["near", "group", "far", "return", "static"] as const) {
    const recent: number[] = [];
    for (let i = 0; i < 50; i++) {
      const take = pick(key);
      expect(take).toBeGreaterThan(0);
      expect(take).toBeLessThanOrEqual(thunderTakes[key]);
      expect(recent.slice(-3)).not.toContain(take);
      recent.push(take);
    }
  }
});
it("pins both codecs for ten full discharges, five rolls and two small sprites", () => {
  const site = new URL("../../../apps/client/public/", import.meta.url);
  const total = { opus: 0, mp3: 0 };
  const names = new Set<string>();
  expect(thunderTakes).toEqual({
    near: 6,
    group: 4,
    far: 5,
    return: 6,
    static: 4,
  });
  for (const key of ["near", "group", "far", "return", "static"] as const) {
    const sprite = key === "static" || key === "return";
    for (let take = 1; take <= (sprite ? 1 : thunderTakes[key]); take++) {
      const url = new URL(lightningUrl(key, take).slice(1), site);
      const rows = JSON.parse(readFileSync(new URL("bank.json", url), "utf8"));
      const name = sprite ? key : key + "-" + take;
      const row = rows[name];
      expect(row).toMatchObject({
        count: sprite ? thunderTakes[key] : 1,
        channels: 2,
      });
      if (!sprite) expect(row.frames / 48000).toBeGreaterThanOrEqual(10);
      for (const ext of ["opus", "mp3"] as const) {
        const b = readFileSync(new URL(name + "." + ext, url));
        const digest = createHash("sha256").update(b).digest("hex");
        expect(digest).toBe(row[ext].sha256);
        names.add(digest);
        total[ext] += b.length;
      }
    }
  }
  expect(names.size).toBe(34);
  // Continuous stereo takes replace five mono layers. Middle and hull reuse them.
  expect(total.opus).toBeLessThanOrEqual(2115929);
  expect(total.mp3).toBeLessThanOrEqual(2792500);
});
it("warms on entry, never repeats a take, keeps the clock through the hull and fades the oldest when a fourth starts", () => {
  const param = () => ({
    value: 0,
    setTargetAtTime: vi.fn(),
    setValueAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  });
  const node = () => ({
    connect: (out: AudioNode) => out,
    disconnect: vi.fn(),
    gain: param(),
    playbackRate: param(),
    frequency: param(),
    Q: param(),
    stop: vi.fn(),
    start: vi.fn(),
  });
  const ctx = {
    currentTime: 0,
    createGain: node,
    createBiquadFilter: vi.fn(node),
    createChannelMerger: node,
    createChannelSplitter: node,
    createBufferSource: vi.fn(node),
  };
  const context = ctx as unknown as BaseAudioContext;
  const bank = sampleBank(context);
  const preload = vi.spyOn(bank, "preload").mockResolvedValue();
  vi.spyOn(bank, "get").mockImplementation((url) =>
    url.includes("near")
      ? ({ duration: 17, url } as unknown as AudioBuffer)
      : undefined,
  );
  const out = node() as unknown as AudioNode;
  const storm = createLightning(context, out, out);
  const bolt: ThunderPart = {
    key: "near",
    angle: 1,
    delay: 1,
    level: 1,
    cutoff: 10500,
  };
  const frame = {
    parts: [bolt],
    strength: 1,
    alpha: 0,
    inside: false,
    busy: false,
  };
  expect(preload).not.toHaveBeenCalled();
  storm.moment(frame);
  expect(preload).toHaveBeenCalledTimes(6);
  expect(ctx.createBufferSource).not.toHaveBeenCalled();
  ctx.currentTime = 1.3;
  storm.moment({ ...frame, parts: [], inside: true });
  const first = ctx.createBufferSource.mock.results[0].value;
  expect(first.start.mock.calls[0][1]).toBeCloseTo(
    0.3 * first.playbackRate.value + 0.05,
  );
  expect(ctx.createBiquadFilter.mock.results[0].value.frequency.value).toBe(
    2500,
  );
  for (const t of [2, 3, 4]) {
    ctx.currentTime = t;
    storm.moment({ ...frame, parts: [{ ...bolt, delay: 0 }] });
  }
  expect(
    ctx.createBiquadFilter.mock.results[0].value.frequency.setTargetAtTime,
  ).toHaveBeenCalledWith(10500, 2, 0.04);
  expect(ctx.createBufferSource).toHaveBeenCalledTimes(4);
  expect(first.stop).toHaveBeenCalledWith(6);
  expect(
    ctx.createBufferSource.mock.results[1].value.stop,
  ).not.toHaveBeenCalled();
  const starts = ctx.createBufferSource.mock.results;

  for (let j = 1; j < starts.length; j++)
    expect(starts[j].value.buffer.url).not.toBe(starts[j - 1].value.buffer.url);
  storm.dispose();
});
