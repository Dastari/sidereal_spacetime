import { expect, it } from "vitest";
import {
  arrives,
  gently,
  placeOnWay,
  setsDown,
  setsOff,
  type WayPoint,
} from "./way";

const way: WayPoint[] = [
  { x: 0, y: 0, h: 1, s: 0 },
  { x: 0, y: 0, h: 1, s: 1 },
  { x: 12, y: 0, h: 2, s: 2 },
  { x: 12, y: -12, h: 2, s: 3 },
];
const at = (s: number) => placeOnWay(way, s, { x: 0, y: 0, h: 0 });

it("begins and ends exactly on the way, so that the next phase goes on without a jump", () => {
  expect(at(-3)).toEqual({ x: 0, y: 0, h: 1 });
  expect(at(0)).toEqual({ x: 0, y: 0, h: 1 });
  expect(at(3)).toEqual({ x: 12, y: -12, h: 2 });
  expect(at(99)).toEqual({ x: 12, y: -12, h: 2 });
});

it("never leaves the way of the server by more than half a metre, and never jumps", () => {
  let last = at(0);
  for (let s = 0; s <= 3; s += 0.01) {
    const p = at(s),
      // The nearest point of the two legs.
      first = Math.hypot(p.x - Math.min(12, Math.max(0, p.x)), p.y),
      second = Math.hypot(p.x - 12, p.y - Math.min(0, Math.max(-12, p.y)));
    expect(Math.min(first, second)).toBeLessThanOrEqual(0.501);
    expect(Math.hypot(p.x - last.x, p.y - last.y, p.h - last.h)).toBeLessThan(
      0.4,
    );
    last = p;
  }
});

it("gathers way and slows down, and is at both ends when the server says so", () => {
  const way = [
    { x: 0, y: 0, h: 0, s: 0 },
    { x: 0, y: 0, h: 1, s: 0.5 },
    { x: 24, y: 0, h: 1, s: 1.5 },
    { x: 24, y: 0, h: 0, s: 2 },
  ];
  for (const s of [0, 0.5, 1.5, 1.8]) expect(gently(way, s)).toBeCloseTo(s);
  const steps = Array.from(
    { length: 21 },
    (_, i) => gently(way, 0.5 + i / 20) - gently(way, 0.5 + (i - 1) / 20),
  ).slice(1);
  expect(Math.min(...steps)).toBeGreaterThan(0);
  expect(steps[0]!).toBeLessThan(0.3 * steps[10]!);
  expect(steps[19]!).toBeCloseTo(steps[0]!);
});

it("knows when a load on the deck sets off for a crate in another room, and that a waiting one does not", () => {
  // As the server sends them (packages/world/src/salvage-intake.ts).
  const landing = [
      { x: 12.6, y: -9, h: 1.2, s: 0 },
      { x: 9.55, y: -9, h: 1.2, s: 0.81 },
      { x: 5.5, y: -10, h: 1.2, s: 1.53 },
      { x: 5.5, y: -10, h: 0, s: 1.8 },
    ],
    delivery = [
      { x: 5.5, y: -10, h: 0, s: 0 },
      { x: 5.5, y: -10, h: 0, s: 13.7 },
      { x: 5.5, y: -10, h: 1.2, s: 14.5 },
      { x: 4, y: -9, h: 1.5, s: 14.86 },
      { x: 1, y: -7, h: 1.5, s: 15.8 },
      { x: 1, y: -7, h: 1.5, s: 16.6 },
    ];
  expect(setsOff(landing)).toBeUndefined();
  expect(setsOff([{ x: 5.5, y: -10, h: 0, s: 0 }])).toBeUndefined();
  expect(setsOff(delivery)).toBe(14.5);
  expect(arrives(delivery)).toBe(15.8);
  expect([landing, delivery].map(setsDown)).toEqual([true, true]);
  // No free deck: it hangs in the hold, and sets off from there.
  const hangs = landing.slice(0, 3);
  expect(setsDown(hangs)).toBe(false);
  expect(
    setsOff([...hangs, { ...hangs[2]!, s: 9 }, { x: 4, y: -9, h: 1.5, s: 10 }]),
  ).toBe(9);
});
