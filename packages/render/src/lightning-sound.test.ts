import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { it, expect, vi } from "vitest";
import { sampleBank } from "./sample-bank";
import {
  createLightning,
  lightningUrl,
  layout,
  speakerLevels,
  type ThunderPart,
} from "./lightning-sound";
it("uses a real centre, rears and sides and sends only filtered bass to the sub", () => {
  expect(layout("automatic", 8)).toBe(8);
  expect(layout("surround", 2)).toBe("speakers");
  expect(layout("headphones", 6)).toBe("headphones");
  expect(layout("speakers", 8)).toBe("speakers");
  for (const count of [6, 8] as const) {
    for (let d = -180; d <= 180; d++) {
      const g = speakerLevels((d * Math.PI) / 180, count);
      expect(g[3]).toBe(0);
      expect(g.reduce((s, v) => s + v * v, 0)).toBeCloseTo(1);
    }
    expect(speakerLevels(0, count)[2]).toBeCloseTo(1);
    expect(speakerLevels(Math.PI, count)[4]).toBeCloseTo(Math.SQRT1_2);
  }
  expect(speakerLevels(-Math.PI / 2, 8)[6]).toBeCloseTo(1);
  expect(speakerLevels(Math.PI / 2, 8)[7]).toBeCloseTo(1);
});
it("pins all five cuts of each independently timed layer, including the long return", () => {
  const site = new URL("../../../apps/client/public/", import.meta.url);
  const total = { opus: 0, mp3: 0 };
  for (const key of ["crack", "fork", "rip", "body", "swell"] as const) {
    const url = new URL(lightningUrl(key).slice(1), site);
    const rows = JSON.parse(readFileSync(new URL("bank.json", url), "utf8"));
    expect(rows[key].count).toBe(5);
    if (key === "body" || key === "swell")
      expect(rows[key].frames).toBe((key === "body" ? 4.75 : 5.46) * 48000);
    for (const ext of ["opus", "mp3"] as const) {
      const b = readFileSync(new URL(key + "." + ext, url));
      expect(createHash("sha256").update(b).digest("hex")).toBe(
        rows[key][ext].sha256,
      );
      total[ext] += b.length;
    }
  }
  // Five 4.75 + 5.46 s pairs replace five 9.6 s rolls. Echoes reuse crack and fork.
  expect(total.opus).toBeLessThanOrEqual(685280);
  expect(total.mp3).toBeLessThanOrEqual(689620);
});

it("carries a delayed return into the helm and retires only the oldest sounding strike", () => {
  const param = () => ({
    value: 0,
    setTargetAtTime: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  });
  const node = () => ({
    connect: (out: AudioNode) => out,
    disconnect: vi.fn(),
    gain: param(),
    frequency: param(),
    Q: param(),
    pan: param(),
    playbackRate: param(),
    stop: vi.fn(),
    start: vi.fn(),
  });
  const ctx = {
    currentTime: 0,
    createGain: node,
    createBiquadFilter: vi.fn(node),
    createStereoPanner: vi.fn(node),
    createBufferSource: vi.fn(node),
  };
  const context = ctx as unknown as BaseAudioContext;
  const bank = sampleBank(context);
  vi.spyOn(bank, "preload").mockResolvedValue();
  vi.spyOn(bank, "get").mockImplementation((url) =>
    url.includes("body") ? ({ duration: 5 * 4.75 } as AudioBuffer) : undefined,
  );
  const out = node() as unknown as AudioNode;
  const storm = createLightning(context, out, out);
  const body: ThunderPart = {
    key: "body",
    angle: 1,
    elevation: 0,
    rate: 1,
    delay: 1,
    echo: false,
    level: 1,
    cutoff: 480,
    hull: { level: 1.1, cutoff: 177 },
  };
  const frame = {
    parts: [body],
    strength: 1,
    alpha: 0,
    inside: false,
    busy: false,
  };
  storm.moment(frame);
  ctx.currentTime = 1.3;
  storm.moment({ ...frame, parts: [], alpha: 1, inside: true });
  const first = ctx.createBufferSource.mock.results[0].value;
  expect(first.start).toHaveBeenCalledWith(1.3, expect.any(Number), 4.45);
  expect(ctx.createBiquadFilter.mock.results[0].value.frequency.value).toBe(
    177,
  );
  expect(
    ctx.createStereoPanner.mock.results[0].value.pan.setTargetAtTime,
  ).toHaveBeenCalledWith(0, 1.3, 0.014);
  for (const t of [2, 3]) {
    ctx.currentTime = t;
    storm.moment({ ...frame, parts: [{ ...body, delay: 0 }] });
    expect(first.stop).toHaveBeenCalledTimes(t - 2);
  }
  expect(
    ctx.createBufferSource.mock.results[1].value.stop,
  ).not.toHaveBeenCalled();
  storm.dispose();
});
