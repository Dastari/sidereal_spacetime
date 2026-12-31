import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { roomResponse } from "./room-echo";

type Processor = {
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    params: Record<string, number[]>,
  ): boolean;
};
const sampleRate = 48000;
it("diffuses one impulse and decays at the room rate without generating a sustained tone", () => {
  let Room!: new () => Processor;
  runInNewContext(
    readFileSync(
      new URL(
        "../../../apps/client/public/audio/room-r001.js",
        import.meta.url,
      ),
      "utf8",
    ),
    {
      sampleRate,
      AudioWorkletProcessor: class {
        port = {};
      },
      registerProcessor: (_name: string, ctor: typeof Room) => {
        Room = ctor;
      },
    },
  );
  for (const [width, length, height, soft, target, filled] of [
    [2, 2.8, 2.5, 0, 0.35],
    [2.5, 23, 3, 0, 0.9],
    [12, 20, 5, 0, 1.5],
    [42, 76, 17, 0, 3],
    [30, 36, 24, 0.44, 2],
    [44, 46, 10, 0.07, 1.3, 0.13],
  ]) {
    const r = roomResponse({ width, length, height, soft, filled });
    expect(r.decay).toBeCloseTo(target, 0);
    const processor = new Room(),
      input = new Float32Array(sampleRate * 4),
      left = new Float32Array(input.length),
      right = new Float32Array(input.length);
    input[0] = 1;
    processor.process([[input]], [[left, right]], {
      decay: [r.decay],
      damping: [r.damping],
      flutter: [r.flutter],
    });
    // Reverse-integrate the stereo impulse. Fit the late tail between
    // -25 and -55 dB so the early reflections do not skew the estimate.
    let energy = 0;
    for (let i = left.length - 1; i >= 0; i--) {
      energy += left[i] ** 2 + right[i] ** 2;
      left[i] = energy;
    }
    expect(energy).toBeGreaterThan(0);
    const time = (db: number) =>
      left.findIndex((e) => e <= energy * 10 ** (-db / 10)) / sampleRate;
    const measured = 2 * (time(55) - time(25));
    expect(measured).toBeGreaterThan(target * 0.85);
    expect(measured).toBeLessThan(target * 1.15);
    expect(time(60)).toBeLessThan(3.5);
  }
});
