import { expect, test } from "vitest";
import { movementProbe } from "./crowd-input";
import { createIntentTransmitter } from "../apps/client/src/intent-transmitter";

test("a probe needs a successful reply and ignores old replies after movement", () => {
  const probe = movementProbe();
  const first = probe.sent(10),
    second = probe.sent(110),
    late = probe.sent(210);
  expect(probe.movement(220)).toBeUndefined();
  first(false);
  expect(probe.age(250)).toBe(140);
  second(true);
  expect(probe.movement(290)).toBe(180);
  const current = probe.sent(310);
  late(true);
  expect(probe.movement(340)).toBeUndefined();
  current(false);
  expect(probe.age(360)).toBe(0);
});

test("reordered receipts still time the earliest acknowledged movement", () => {
  const probe = movementProbe();
  const first = probe.sent(0),
    second = probe.sent(100);
  second(true);
  first(true);
  expect(probe.age(240)).toBe(240);
  expect(probe.movement(250)).toBe(250);
  expect(probe.movement(251)).toBeUndefined();
});

test("held pilot controls reach a slow server before its first reply and stay bounded", async () => {
  const c = {};
  let now = 0,
    stalled = 0;
  const calls: number[] = [];
  const transmitter = createIntentTransmitter({
    now: () => now,
    send: async () => {
      calls.push(now);
      await new Promise<void>(() => {});
    },
    onError: () => {
      throw Error("unexpected refusal");
    },
    onStalled: () => {
      stalled++;
    },
  });
  const intent = { throttle: 0.45, turn: 0.2, dx: 0, dy: 0, sprint: false };
  for (; now <= 8100; now += 50) {
    transmitter.offer(c, intent, true);
    await Promise.resolve();
  }
  // A transmitter can reserve queue space for steering and braking.
  expect(calls.length).toBeLessThanOrEqual(32);
  expect(calls.at(-1)).toBeGreaterThanOrEqual(3000);
  expect(calls.slice(0, 4)).toEqual([0, 100, 200, 300]);
  expect(stalled).toBe(1);
  transmitter.dispose();
});
