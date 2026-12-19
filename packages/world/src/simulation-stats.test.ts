import { expect, it } from "vitest";
import { sampleSchedule } from "./simulation-stats";
it("separates schedule gaps and exhausted physics from completed simulation", () => {
  const step = { status: "stepped" as const, bodyCount: 4, impacts: 1 };
  let r = sampleSchedule(null, 1n, step);
  for (let i = 1; i < 20; i++) {
    r = sampleSchedule(r.window, BigInt(i) * 50000n, step);
    expect(r.sample).toBeUndefined();
  }
  r = sampleSchedule(r.window, 1100000n, { ...step, status: "exhausted" });
  expect(r.sample).toMatchObject({
    peakMs: 150,
    missedTicks: 2,
    overloadedSteps: 1,
    impacts: 20,
    bodies: 4,
  });
  expect(r.sample?.physicsHz).toBeCloseTo(19 / 1.1);
  expect(r.sample?.tickHz).toBeCloseTo(20 / 1.1);
  expect(r.window.count).toBe(0);
});
