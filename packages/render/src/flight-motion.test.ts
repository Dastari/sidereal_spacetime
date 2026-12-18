import { it, expect } from "vitest";
import { createFlightMotion } from "./flight-motion";
const pose = (x: number, heading = 0) => ({ x, y: -x, heading });
const stamp = (tick: number, scope = "wren") => ({ scope, tick: BigInt(tick) });
it("interpolates across the heading seam and holds at the last accepted pose", () => {
  const motion = createFlightMotion(),
    out = pose(0);
  motion.receive(stamp(0), pose(0, Math.PI - 0.2), 0);
  motion.receive(stamp(1), pose(4, -Math.PI + 0.2), 50);
  motion.sample(out, 125);
  expect(out.x).toBeCloseTo(2);
  expect(out.y).toBeCloseTo(-2);
  expect(out.heading).toBeCloseTo(Math.PI);
  motion.sample(out, 500);
  expect(out.x).toBe(4);
});
it("forgets prior poses at scope changes, discontinuities and exit", () => {
  const motion = createFlightMotion(),
    out = pose(0);
  motion.receive(stamp(0), pose(0), 0);
  motion.receive(stamp(1, "other"), pose(4), 50);
  motion.sample(out, 50);
  expect(out.x).toBe(4);
  motion.receive(stamp(2, "other"), pose(1000), 100);
  motion.sample(out, 100);
  expect(out.x).toBe(1000);
  motion.receive(undefined, pose(1001), 101);
  expect(motion.sample(out, 101)).toBe(false);
});
it("smooths 90m/s travel under uneven packet arrivals and repeated state updates", () => {
  const motion = createFlightMotion(),
    out = pose(0);
  let tick = -1,
    old = 0,
    prev = 0,
    oldError = 0,
    newError = 0;
  const dt = 1000 / 120;
  for (let i = 0; i < 1200; i++) {
    const t = i * dt;
    const jitter = [0, 12, 2, 22, 4, 6, 28, 1];
    if (t >= (tick + 1) * 50 + jitter[(tick + 1) % jitter.length]) tick++;
    const target = 4.5 * tick;
    motion.receive(stamp(tick), pose(target), t);
    motion.sample(out, t);
    const step = (target - old) * (1 - Math.exp(-dt * 0.018));
    old += step;
    if (i > 120) {
      expect(out.x).toBeLessThanOrEqual(target);
      expect(out.x).toBeGreaterThan(prev);
      newError += Math.abs(out.x - prev - 0.75);
      oldError += Math.abs(step - 0.75);
    }
    prev = out.x;
  }
  expect(newError).toBeLessThan(oldError * 0.1);
});
