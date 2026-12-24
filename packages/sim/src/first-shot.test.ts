import { FIRST_SHOT, HIT_DIRECTION } from "@sidereal/content/first-shot";
import { expect, test } from "vitest";
import {
  anglesOf,
  firstShotLimit,
  outOfNotice,
  sideOf,
  struckBy,
  type Strike,
  type Struck,
} from "./first-shot";

const ms = (n: number) => BigInt(Math.round(n * 1000));
const T0 = ms(1_000_000);
const hidden: Strike = { angle: 0, space: false, hidden: true };
const fresh = { health: 100, lastHurtMicros: 0n, lastFiredMicros: 0n };

/** Attack somebody at these moments; what is left of their health after each hit. */
function attack(
  hits: readonly (readonly [atMs: number, damage: number, strike?: Strike])[],
  start: Partial<typeof fresh> = {},
) {
  let struck: Struck | undefined;
  const t = { ...fresh, ...start };
  return hits.map(([at, damage, strike = hidden]) => {
    const now = T0 + ms(at);
    // As the server does: a row that is due is gone.
    if (struck && now >= struck.hitMicros + ms(HIT_DIRECTION.keptMs))
      struck = undefined;
    struck = struckBy(struck, strike, t, now);
    const taken = firstShotLimit(struck, t.health, damage, now);
    if (taken > 0) t.lastHurtMicros = now;
    return (t.health -= taken);
  });
}

test("a side covers the directions round its middle, and goes round", () => {
  const step = (2 * Math.PI) / HIT_DIRECTION.sides;
  expect(sideOf(0)).toBe(0);
  expect(sideOf(Math.PI / 2)).toBe(HIT_DIRECTION.sides / 4);
  expect(sideOf(-Math.PI / 2)).toBe((3 * HIT_DIRECTION.sides) / 4);
  expect(sideOf(step * 0.49)).toBe(0);
  expect(sideOf(-step * 0.49)).toBe(0);
  expect(sideOf(step * 0.51)).toBe(1);
  expect(sideOf(2 * Math.PI + step)).toBe(1);
  expect(anglesOf((1 << 0) | (1 << 5))).toEqual([0, 5 * step]);
  expect(anglesOf(1 << 15)).toEqual([15 * step]);
});

test("hits of one moment keep each their side; a later one starts anew", () => {
  const at = (before: Struck | undefined, angle: number | undefined, t = 0) =>
    struckBy(before, { ...hidden, angle }, fresh, T0 + ms(t));
  const two = at(at(undefined, 0), Math.PI / 2);
  expect(anglesOf(two.sides)).toEqual([0, Math.PI / 2]);
  expect(anglesOf(at(two, Math.PI, 50).sides)).toEqual([Math.PI]);
  expect(at(undefined, undefined).sides).toBe(0);
});

test("whoever is far away or behind something cannot be noticed", () => {
  expect(outOfNotice(FIRST_SHOT.noticeM, true)).toBe(false);
  expect(outOfNotice(FIRST_SHOT.noticeM + 0.1, true)).toBe(true);
  expect(outOfNotice(3, false)).toBe(true);
});

test("a hidden attack leaves half for its time, then counts in full", () => {
  expect(
    attack([
      [0, 80],
      [500, 80],
      [FIRST_SHOT.lastsMs - 1, 80],
      [FIRST_SHOT.lastsMs, 30],
      [FIRST_SHOT.lastsMs + 100, 80],
    ]),
  ).toEqual([50, 50, 50, 20, -60]);
  // Half of what is there, not of the maximum.
  expect(attack([[0, 80]], { health: 40 })).toEqual([20]);
  expect(attack([[0, 30]])).toEqual([70]);
});

test("several hidden attackers share one limit and cannot halve it twice", () => {
  const from = (angle: number): Strike => ({ ...hidden, angle });
  expect(
    attack([
      [0, 80, from(0)],
      [0, 80, from(2)],
      [300, 80, from(4)],
      // Somebody in plain sight joins in: the same limit.
      [600, 80, { ...hidden, hidden: false }],
    ]),
  ).toEqual([50, 50, 50, 50]);
});

test("it does not hold in plain sight, nor for who already knows of the fight", () => {
  expect(attack([[0, 80, { ...hidden, hidden: false }]])).toEqual([20]);
  const soon = T0 - ms(FIRST_SHOT.quietMs - 1),
    long = T0 - ms(FIRST_SHOT.quietMs);
  expect(attack([[0, 80]], { lastHurtMicros: soon })).toEqual([20]);
  expect(attack([[0, 80]], { lastFiredMicros: soon })).toEqual([20]);
  expect(
    attack([[0, 80]], { lastHurtMicros: long, lastFiredMicros: long }),
  ).toEqual([50]);
  // First a hit in sight, then a hidden one: they were warned.
  expect(
    attack([
      [0, 10, { ...hidden, hidden: false }],
      [200, 80],
    ]),
  ).toEqual([90, 10]);
});

test("nobody becomes immortal: a second time comes only after a long quiet", () => {
  // Every two seconds, as slow as a hidden shooter likes.
  const left = attack(
    Array.from({ length: 6 }, (_, i) => [i * 2_000, 30] as const),
  );
  expect(left[0]).toBe(70);
  expect(left[3]).toBeLessThanOrEqual(0);
});
