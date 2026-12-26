import { describe, expect, it } from "vitest";
import {
  noteStepBefore,
  periodStarts,
  sleepingSteps,
  SLEEP_MICROS,
  STEP_MICROS,
  stepStarts,
  wakingSteps,
} from "./world-clock";

describe("the sleeping world's clock (#501)", () => {
  it("waits a second, then runs every step of it at its own time", () => {
    const last = 7_000_000n;
    for (let ms = 1n; ms < 1000n; ms += 37n)
      expect(sleepingSteps(last, last + ms * 1000n)).toEqual([]);
    const steps = sleepingSteps(last, last + SLEEP_MICROS);
    expect(steps).toHaveLength(20);
    expect(steps[0]).toBe(last + STEP_MICROS);
    expect(steps.at(-1)).toBe(last + SLEEP_MICROS);
  });

  it("never repeats a tick or loses a step over an hour of uneven calls", () => {
    let last = 1_780_272_000_012_345n,
      now = last,
      steps = 0,
      writes = 0,
      seed = 501;
    const start = last;
    while (now - start < 3_600_000_000n) {
      seed = (seed * 48271) % 2147483647;
      now += BigInt(40_000 + (seed % 90_000));
      const times = sleepingSteps(last, now);
      if (times.length) writes++;
      for (const time of times) {
        expect(time - last).toBeGreaterThanOrEqual(STEP_MICROS);
        expect(time - last).toBeLessThan(2n * STEP_MICROS);
        expect(time / STEP_MICROS).toBeGreaterThan(last / STEP_MICROS);
        last = time;
        steps++;
      }
    }
    // Each sleep drops less than one step at its end, as a late schedule always did.
    expect(steps).toBeGreaterThan(72_000 - writes);
    expect(steps).toBeLessThanOrEqual(72_000);
    expect(writes).toBeLessThanOrEqual(3_600);
  });

  it("takes one step after a stall, a stopped server or a clock that ran back", () => {
    const last = 50_000_000n;
    for (const now of [
      last + 2n * SLEEP_MICROS + 1n,
      last + 3_600_000_000n,
      last - 1n,
    ]) {
      expect(sleepingSteps(last, now)).toEqual([now]);
      expect(wakingSteps(last, now)).toEqual([]);
    }
    expect(sleepingSteps(undefined, last)).toEqual([last]);
    expect(wakingSteps(undefined, last)).toEqual([]);
  });

  it("gives the first login the steps that are still owed", () => {
    const last = 50_000_000n;
    expect(wakingSteps(last, last + 49_999n)).toEqual([]);
    expect(wakingSteps(last, last + 349_000n)).toHaveLength(6);
    expect(wakingSteps(last, last + 349_000n).at(-1)).toBe(last + 349_000n);
  });

  it("starts each period once, whatever the time between steps", () => {
    let previous: bigint | undefined,
      starts = 0;
    for (let now = 0n; now < 10_000_000n; now += 73_000n) {
      if (periodStarts(previous, now, 200_000n)) starts++;
      previous = now;
    }
    expect(starts).toBe(50);
    expect(periodStarts(400_000n, 400_000n, 200_000n)).toBe(false);
  });
});

it("starts each period once, however late the steps are, and each at its own offset (#1790)", () => {
  for (const stepMs of [50n, 130n, 150n, 200n])
    for (const slot of [0n, 7n, 19n]) {
      const starts: bigint[] = [];
      let last = 1_780_272_000_012_345n;
      const end = last + 30_000_000n;
      while (last < end) {
        const now = last + stepMs * 1000n;
        noteStepBefore(last);
        if (stepStarts(now, 1_000_000n, slot * STEP_MICROS))
          starts.push((now - slot * STEP_MICROS) / 1_000_000n);
        last = now;
      }
      noteStepBefore(undefined);
      expect(starts.length).toBeGreaterThanOrEqual(29);
      expect(new Set(starts).size).toBe(starts.length);
    }
});
