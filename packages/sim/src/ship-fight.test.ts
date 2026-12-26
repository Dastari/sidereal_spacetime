import { expect, test } from "vitest";
import { SHIP_FIGHT, sizeShare, vitalLoss } from "./ship-fight";

/** Seconds until a part of 60 points is gone, with a gun for each `[damage, seconds between shots]`. */
function lasts(...guns: [number, number][]) {
  let hp = 60,
    usedS = 0;
  for (let tick = 0; tick < 2000; tick++) {
    const nowS = 1000 + tick / 20;
    for (const [damage, everyS] of guns) {
      if (tick % Math.round(everyS * 20)) continue;
      const hit = vitalLoss(damage, 60, usedS, nowS);
      hp -= hit.loss;
      usedS = hit.usedS;
      if (hp <= 1e-6) return nowS - 1000;
    }
  }
  return Infinity;
}

test("a vital part gives its crew time, whatever fires at it, and a small gun does not get in the way of a big one", () => {
  const first = SHIP_FIGHT.vitalS * (1 - SHIP_FIGHT.vitalHit);
  const heavy = lasts([100_000, 2]);
  expect(heavy).toBeGreaterThanOrEqual(first);
  expect(heavy).toBeLessThanOrEqual(SHIP_FIGHT.vitalS + 2);
  expect(lasts([100_000, 2], [1, 0.1])).toBeLessThanOrEqual(heavy);
  // Fire that is weaker than the limit is not held back at all.
  expect(lasts([1, 1])).toBeCloseTo(59);
});

test("the plates of a larger ship take off a part, and never the other way round", () => {
  expect(sizeShare("S", "S")).toBe(1);
  expect(sizeShare("L", "S")).toBe(1);
  expect(sizeShare("S", "L")).toBeLessThan(sizeShare("M", "L"));
  // Still a hit that counts: nobody is out of reach of a new player.
  expect(sizeShare("S", "XXL")).toBeGreaterThanOrEqual(0.25);
});
