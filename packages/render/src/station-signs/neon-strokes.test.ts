import { expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  bendStroke,
  neonStrokes,
} from "@sidereal/content/station-neon-strokes";
import { neonFlicker } from "./neon";

it("bends every shop name of the plan into smooth tubes", () => {
  for (const f of KEYSTONE_PLAN.fixtures.filter((f) => f.kind === "neon")) {
    const neon = neonStrokes(f.text!, f.icon);
    expect(neon.strokes.length, f.text).toBeGreaterThan(2);
    for (const { points } of neon.strokes)
      for (const [x, y] of points) {
        expect(x).toBeGreaterThanOrEqual(-0.01);
        expect(x).toBeLessThanOrEqual(neon.width + 0.1);
        expect(y).toBeGreaterThanOrEqual(neon.low - 0.1);
        expect(y).toBeLessThanOrEqual(neon.high + 0.1);
      }
  }
});
it("writes any name a player could give a shop, and says what it cannot", () => {
  expect(neonStrokes("O'Rourke & Sons No. 47").width).toBeGreaterThan(5);
  expect(() => neonStrokes("Käse")).toThrow(/No neon letter "Ä"/);
});
it("has no sharp corners in a bent tube", () => {
  const bent = bendStroke(
    [
      [0, 0],
      [0, 6],
      [4, 6],
    ],
    1,
  );
  for (let i = 1; i + 1 < bent.length; i++) {
    const a = Math.atan2(
      bent[i][1] - bent[i - 1][1],
      bent[i][0] - bent[i - 1][0],
    );
    const b = Math.atan2(
      bent[i + 1][1] - bent[i][1],
      bent[i + 1][0] - bent[i][0],
    );
    expect(Math.abs(a - b)).toBeLessThan(0.6);
  }
});
it("flickers rarely, softly and slower than three times a second", () => {
  for (const seed of [3, 88, 1024]) {
    const dips: number[] = [];
    let unsteady = 0,
      was = 1;
    for (let i = 0; i < 12_000; i++) {
      const now = neonFlicker(seed, i / 100);
      expect(now).toBeGreaterThan(0.5);
      if (now < 0.98) unsteady++;
      if (was >= 0.9 && now < 0.9) dips.push(i / 100);
      was = now;
    }
    expect(unsteady / 12_000).toBeLessThan(0.04);
    for (const t of dips)
      expect(dips.filter((d) => d >= t && d < t + 1).length).toBeLessThan(4);
  }
});
