import { expect, test } from "vitest";
import { intentWalk, stepWalk, WALK_FRESH_MICROS } from "./walking-catch-up";

const ms = (n: number) => BigInt(Math.round(n * 1000));
const none = { walk: 0n, owed: 0n };

/** The stored command as the module keeps it: receipts and steps at given server times. */
function held(received = -60) {
  let last = 0n,
    at = ms(received),
    owed = 0n,
    paid = 0n;
  return {
    beat(now: number, repeat = true) {
      const pay = intentWalk(last, at, owed, ms(now), repeat);
      paid += pay.walk;
      owed = pay.owed;
      at = ms(now);
      return pay.walk;
    },
    step(now: number) {
      const pay = stepWalk(
        last,
        at,
        owed,
        ms(now),
        ms(now) - at < WALK_FRESH_MICROS,
      );
      paid += pay.walk;
      owed = pay.owed;
      last = ms(now);
      return pay.walk;
    },
    paid: () => Number(paid) / 1000,
    owed: () => Number(owed) / 1000,
  };
}

test("the normal cadence always pays the whole interval and never walks on receipt", () => {
  for (const received of [-250, 0, 1, 25, 50])
    expect(stepWalk(0n, ms(received), 0n, ms(50), true)).toEqual({
      walk: ms(50),
      owed: 0n,
    });
  expect(intentWalk(0n, ms(-20), 0n, ms(50), true)).toEqual(none);
  // Scheduler jitter is paid exactly, in both directions.
  expect(stepWalk(0n, ms(-20), 0n, ms(37), true).walk).toBe(ms(37));
  expect(stepWalk(0n, ms(-20), 0n, ms(63), true).walk).toBe(ms(63));
  // The first step of a new database has no previous time to measure from.
  expect(stepWalk(undefined, 0n, 0n, ms(9000), true).walk).toBe(ms(50));
  expect(intentWalk(undefined, 0n, 0n, ms(9000), true)).toEqual(none);
});

test("a repeated or older world time pays nothing", () => {
  expect(stepWalk(ms(100), ms(90), 0n, ms(100), true)).toEqual(none);
  expect(stepWalk(ms(100), ms(90), 0n, ms(60), true)).toEqual(none);
  expect(intentWalk(ms(100), ms(90), 0n, ms(60), true)).toEqual(none);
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
      const key = held();
      for (const at of receipts.filter((r) => r <= now)) key.beat(at);
      key.step(now);
      expect(key.paid() + key.owed(), `${receipts} @ ${now}`).toBe(now);
      // A repeat this late leaves a little for the next one.
      expect(key.owed()).toBe(receipts[0] === 200 && now === 200 ? 50 : 0);
    }
});

test("a server standstill is walked by the repeats that waited for it, in either order", () => {
  for (const gap of [100, 200, 500, 800])
    for (const stepFirst of [true, false]) {
      const key = held();
      if (stepFirst) key.step(gap);
      // The client kept repeating the key; everything arrives together afterwards.
      for (let sent = 40, i = 1; sent < gap; sent += 100, i++)
        key.beat(gap + i / 10);
      if (!stepFirst) key.step(gap + 1);
      for (let t = 50; t <= 300; t += 50) {
        if (t % 100 === 0) key.beat(gap + t - 5);
        key.step(gap + t);
      }
      expect(key.paid(), `${gap} ${stepFirst}`).toBeCloseTo(gap + 300, 6);
      expect(key.owed()).toBe(0);
    }
});

test("a key released during a standstill stops close to where it was released", () => {
  for (const release of [100, 200, 400, 700])
    for (const stepFirst of [true, false]) {
      const key = held();
      if (stepFirst) key.step(800);
      for (let sent = 40; sent < release; sent += 100) key.beat(800.1);
      key.beat(800.2, false);
      // At most 0.15 s from the truth; the server cannot see when a queued command was sent.
      expect(Math.abs(key.paid() - release)).toBeLessThanOrEqual(150);
    }
});

test("a silent client stops after the lease and cannot spend silence in a burst (#477)", () => {
  const key = held(0);
  for (let t = 50; t <= 900; t += 50) key.step(t);
  expect(key.paid()).toBeLessThanOrEqual(300);
  expect(key.owed()).toBe(0);
  const before = key.paid();
  // A burst of rapid repeats after 900 ms of client silence must not lurch forward.
  for (let i = 0; i < 10; i++) expect(key.beat(900 + i / 10)).toBe(0n);
  expect(key.paid()).toBe(before);
  // Walking resumes smoothly at normal 1x speed on the following steps.
  for (let t = 950; t <= 1200; t += 50) {
    if (t % 100 === 0) expect(key.beat(t)).toBe(0n);
    expect(key.step(t)).toBe(ms(50));
  }
  expect(key.paid()).toBe(before + 300);
});

test("a long stall is bounded, however many commands arrive in it", () => {
  for (const every of [10, 100]) {
    const key = held();
    for (let at = every; at < 5000; at += every) key.beat(at);
    key.step(5000);
    expect(key.paid() + key.owed()).toBeLessThanOrEqual(5000);
  }
  // Nothing was received in it: at most one second is ever owed.
  const key = held();
  key.step(5000);
  expect(key.paid()).toBe(0);
  expect(key.owed()).toBe(1000);
});

test("a client that was silent for over a second is owed nothing", () => {
  const key = held(0);
  for (let t = 50; t <= 1200; t += 50) key.step(t);
  expect(key.owed()).toBe(0);
  expect(key.beat(1210)).toBe(0n);
  expect(key.step(1250)).toBe(ms(50));
});

test("a command first pressed late is paid only from its receipt", () => {
  expect(stepWalk(0n, ms(170), 0n, ms(200), true).walk).toBe(ms(30));
  expect(stepWalk(0n, ms(480), 0n, ms(500), true).walk).toBe(ms(20));
});
