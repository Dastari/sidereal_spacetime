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

it("repairs a pending same-tick correction without discarding the trail or playing an older tick", () => {
  const motion = createFlightMotion(),
    out = pose(0);
  for (let i = 0; i <= 3; i++) motion.receive(stamp(i), pose(i), 50 * i);
  motion.sample(out, 150);
  expect(out.x).toBeCloseTo(1);
  motion.receive(stamp(3), pose(3.1), 155);
  motion.receive(stamp(2), pose(-15), 160);
  motion.sample(out, 165);
  expect(out.x).toBeCloseTo(1.3, 1);
  motion.sample(out, 225);
  const before = out.x;
  motion.receive(stamp(3), pose(3.3), 225);
  motion.sample(out, 225);
  expect(out.x).toBeCloseTo(before);
  motion.sample(out, 350);
  expect(out.x).toBe(3.3);
  motion.receive(stamp(3), pose(3.5), 350);
  motion.sample(out, 370);
  expect(out.x).toBeGreaterThan(3.3);
  expect(out.x).toBeLessThan(3.5);
  motion.sample(out, 450);
  expect(out.x).toBe(3.5);
});

it("keeps cruise speed through skipped wall-clock buckets and coalesced packets at 59 Hz", () => {
  const motion = createFlightMotion(),
    out = pose(0);
  const dt = 1000 / 59;
  let tick = -1,
    steps = -1,
    x = 0,
    worst = 0;
  for (let i = 0; i < 59 * 12; i++) {
    const now = i * dt;
    while (now >= (tick + 1) * 50) {
      tick++;
      // A server wakeup is missed once every 2s. Another tick reaches
      // the client in the following packet, after both steps ran.
      if (tick % 40 === 20) continue;
      steps++;
      if (tick % 40 === 10) continue;
      motion.receive(
        stamp(tick),
        { x: steps * 4.5, y: 0, heading: 0, vx: 90, vy: 0 },
        now,
      );
    }
    motion.sample(out, now);
    if (i > 59) worst = Math.max(worst, Math.abs((out.x - x) / (90 / 59) - 1));
    x = out.x;
    expect(x).toBeLessThanOrEqual(steps * 4.5);
  }
  expect(worst).toBeLessThan(0.09);
});
