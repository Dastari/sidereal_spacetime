import { expect, test } from "vitest";
import { strikeMoment } from "./area-strike";

test("a strike is announced by a weak leader that arrives as it hits", () => {
  const s = { startMs: 1_000, hitMs: 2_500, seed: 7 },
    at = (ms: number, calm = false) => strikeMoment(s, ms, calm);
  expect(at(999)).toBeUndefined();
  let run = 0;
  for (let ms = 1_000; ms < 2_500; ms += 50) {
    const m = at(ms)!;
    expect(m.run).toBeGreaterThanOrEqual(run);
    expect(m.light).toBeLessThan(0.3);
    run = m.run;
  }
  expect(run).toBeLessThan(1);
  const most = (calm: boolean) =>
    Math.max(
      ...Array.from({ length: 90 }, (_, i) => at(2_500 + i * 10, calm)!.light),
    );
  expect(at(2_500)!.run).toBe(1);
  expect(most(false)).toBeGreaterThan(0.8);
  expect(most(true)).toBeLessThan(0.3);
  // The flash is over, its glow stays in the fog and sinks.
  expect(at(4_000)!.light).toBe(0);
  expect(at(4_000)!.glow).toBeGreaterThan(at(6_000)!.glow);
  expect(at(7_600)).toBeUndefined();
});
