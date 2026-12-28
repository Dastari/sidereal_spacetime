import { expect, test } from "vitest";
import { ageOf, echoShare } from "./sensor-echoes";
test("scanner contacts fill over half a second and leave a dim dated mark", () => {
  const start = { appearedMs: 1000 };
  expect([1000, 1250, 1500].map((t) => echoShare(start, t))).toEqual([
    0, 0.5, 1,
  ]);
  const lost = { seenMs: 2000 };
  expect(echoShare(lost, 2000)).toBe(1);
  expect(echoShare(lost, 2600)).toBeCloseTo(0.5);
  expect(echoShare(lost, 100000000)).toBeGreaterThan(0);
  expect(ageOf(2000, 5250)).toBe("3s ago");
  expect(ageOf(2000, 122000)).toBe("2 min ago");
});
