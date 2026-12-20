import { expect, it } from "vitest";
import { backgroundStreak, createBackgroundMotion } from "./background-motion";
import { arrivalPreload } from "./arrival-preload";

const still = { vx: 0, vy: 0, heading: 0, reducedMotion: false };
it("scales star streaks with accepted speed and honours reduced motion", () => {
  expect(backgroundStreak({ ...still, vy: 30 })).toBe(0);
  let previous = 0;
  for (const speed of [60, 90, 150, 200, 2000, 50_000, 200_000]) {
    const next = backgroundStreak({ ...still, transitSpeed: speed });
    expect(next).toBeGreaterThan(previous);
    previous = next;
  }
  expect(previous).toBeCloseTo(1);
  expect(backgroundStreak({ ...still, vy: 5000 })).toBeCloseTo(0.12);
  expect(
    backgroundStreak({ ...still, transitSpeed: 2e5, reducedMotion: true }),
  ).toBe(0);
  expect(backgroundStreak({ ...still, vx: NaN })).toBe(0);
});
it("eases in, settles quickly on drop-out and follows the bow", () => {
  const move = createBackgroundMotion();
  const fast = { ...still, heading: Math.PI / 2, transitSpeed: 2e5, dt: 0.05 };
  const first = move(fast);
  expect(first.amount).toBeGreaterThan(0);
  expect(first.amount).toBeLessThan(0.3);
  expect(first.x).toBeCloseTo(-1);
  for (let i = 0; i < 60; i++) move(fast);
  let frames = 0;
  while (move({ ...still, dt: 0.05 }).amount > 0) frames++;
  expect(frames).toBeGreaterThan(2);
  expect(frames).toBeLessThan(25);
  move(fast);
  expect(move({ ...fast, reducedMotion: true }).amount).toBe(0);
});
it("prepares a destination only near the end of a guided run", () => {
  const goal = { x: 0, y: 10_000_000 };
  expect(arrivalPreload({ x: 0, y: 0 }, goal, 2e5)).toBeUndefined();
  expect(arrivalPreload({ x: 0, y: 7_000_000 }, goal, 2e5)).toBe(goal);
  expect(
    arrivalPreload({ x: 0, y: 7_000_000 }, goal, undefined),
  ).toBeUndefined();
  expect(arrivalPreload({ x: 0, y: 0 }, undefined, 2e5)).toBeUndefined();
});
