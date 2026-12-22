import { expect, test } from "vitest";
import { lateIntentWalkMicros, stepWalkMicros } from "./walking-catch-up";

const ms = (n: number) => BigInt(n) * 1000n;

test("the normal cadence always pays the whole interval and never walks on receipt", () => {
  for (const received of [-250, 0, 1, 25, 50])
    expect(stepWalkMicros(0n, ms(received), ms(50))).toBe(ms(50));
  expect(lateIntentWalkMicros(0n, ms(-20), ms(50))).toBe(0n);
  // Scheduler jitter is paid exactly, in both directions.
  expect(stepWalkMicros(0n, ms(-20), ms(37))).toBe(ms(37));
  expect(stepWalkMicros(0n, ms(-20), ms(63))).toBe(ms(63));
  // The first step of a new database has no previous time to measure from.
  expect(stepWalkMicros(undefined, 0n, ms(9000))).toBe(ms(50));
  expect(lateIntentWalkMicros(undefined, 0n, ms(9000))).toBe(0n);
});

test("a repeated or older world time pays nothing", () => {
  expect(stepWalkMicros(ms(100), ms(90), ms(100))).toBe(0n);
  expect(stepWalkMicros(ms(100), ms(90), ms(60))).toBe(0n);
  expect(lateIntentWalkMicros(ms(100), ms(90), ms(60))).toBe(0n);
});

test("heartbeats split a late interval without losing or repeating any of it", () => {
  for (const receipts of [
    [],
    [40],
    [51],
    [100],
    [30, 130],
    [60, 120, 180],
    [200],
  ])
    for (const now of [120, 200]) {
      let previous = ms(-60),
        paid = 0n;
      for (const at of receipts.filter((r) => r <= now)) {
        paid += lateIntentWalkMicros(0n, previous, ms(at));
        previous = ms(at);
      }
      paid += stepWalkMicros(0n, previous, ms(now));
      expect(paid, `${receipts} @ ${now}`).toBe(ms(now));
    }
});

test("a long stall is bounded, however many commands arrive in it", () => {
  expect(stepWalkMicros(0n, ms(-60), ms(5000))).toBe(ms(200));
  let previous = ms(-60),
    paid = 0n;
  for (let at = 10; at < 5000; at += 10) {
    paid += lateIntentWalkMicros(0n, previous, ms(at));
    previous = ms(at);
  }
  paid += stepWalkMicros(0n, previous, ms(5000));
  expect(paid).toBeGreaterThanOrEqual(ms(200));
  expect(paid).toBeLessThanOrEqual(ms(250));
});

test("a command first pressed late is paid only from its receipt", () => {
  expect(stepWalkMicros(0n, ms(170), ms(200))).toBe(ms(30));
  expect(stepWalkMicros(0n, ms(480), ms(500))).toBe(ms(20));
  expect(stepWalkMicros(0n, ms(300), ms(500))).toBe(ms(50));
});
