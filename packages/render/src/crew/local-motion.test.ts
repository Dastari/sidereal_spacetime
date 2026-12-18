import { expect, it } from "vitest";
import { advanceLocalCrew } from "./local-motion";

const before = {
  selfCharacterId: "first",
  constructionDeckId: "main",
  localX: 1,
  localY: 2,
};
const after = { ...before, localX: 1.5, localY: 1.5 };
it("smooths only between accepted samples with the same result at different frame rates", () => {
  const a = { ...before },
    b = { ...before };
  advanceLocalCrew(a, before, after, 0.05);
  for (let i = 0; i < 3; i++)
    advanceLocalCrew(b, i ? after : before, after, 1 / 60);
  expect(a.localX).toBeCloseTo(b.localX, 8);
  expect(a.localY).toBeCloseTo(b.localY, 8);
  expect(a.localX).toBeGreaterThan(1.37);
  expect(a.localX).toBeLessThan(1.5);
  const eva = { ...before, eva: {} };
  const drift = { ...eva };
  advanceLocalCrew(drift, eva, { ...after, eva: {} }, 0.05);
  expect(drift.localX).toBeGreaterThan(1);
  expect(drift.localX).toBeLessThan(a.localX);
});
it("never interpolates across a seat, EVA, deck, identity or relocation boundary", () => {
  for (const change of [
    { seated: true },
    { eva: {} },
    { constructionDeckId: "hab" },
    { selfCharacterId: "second" },
    { localX: 10 },
  ]) {
    const target = { ...after, ...change };
    const displayed = { ...before };
    expect(advanceLocalCrew(displayed, before, target, 0.001)).toBe(true);
    expect(displayed.localX).toBe(target.localX);
    expect(displayed.localY).toBe(target.localY);
    expect(advanceLocalCrew(displayed, target, before, 0.001)).toBe(true);
    expect(displayed.localX).toBe(before.localX);
  }
});
