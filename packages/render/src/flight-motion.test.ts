import { it, expect } from "vitest";
import { createFlightMotion, seenFieldSpeed } from "./flight-motion";
import { DUST_SIDE, dustAnchor, dustCell } from "./environment/dust";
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

it("absorbs repeated 200 ms delivery gaps across frame rates and cruise speeds without predicting past the server", () => {
  for (const [hz, cruise] of [
    [59, 90],
    [120, 90],
    [59, 200],
    [120, 200],
  ] as const) {
    const motion = createFlightMotion(),
      out = pose(0);
    let tick = -1,
      prev = 0,
      min = Infinity,
      max = 0;
    for (let i = 0; i < 10 * hz; i++) {
      const now = i * (1000 / hz),
        next = Math.floor(now / 50);
      if (next !== tick && next % 40 >= 3) {
        tick = next;
        motion.receive(
          stamp(tick),
          { x: (cruise * tick) / 20, y: 0, heading: 0, vx: cruise, vy: 0 },
          now,
        );
      }
      if (!motion.sample(out, now)) continue;
      if (out.x > (cruise * tick) / 20) throw new Error("extrapolated");
      if (i >= 4 * hz) {
        const speed = (out.x - prev) * hz;
        min = Math.min(speed, min);
        max = Math.max(speed, max);
      }
      prev = out.x;
    }
    expect(min).toBeGreaterThan(cruise * 0.955);
    expect(max).toBeLessThan(cruise * 1.045);
  }
});
it("distinguishes a render suspension from packet loss and drains the reserve", () => {
  const motion = createFlightMotion(),
    out = pose(0);
  const receive = (tick: number) =>
    motion.receive(stamp(tick), { ...pose(tick), vx: 20, vy: -20 }, 50 * tick);
  receive(0);
  motion.sample(out, 10);
  receive(4);
  expect(motion.metrics(200)?.targetMs).toBe(100);
  motion.sample(out, 490);
  expect(motion.metrics(490)).toMatchObject({
    held: true,
    ageMs: 290,
    bufferMs: 0,
  });
  receive(10);
  expect(motion.metrics(500)?.targetMs).toBe(250);
  for (let i = 11; i <= 620; i++) {
    motion.sample(out, i * 50 - 10);
    receive(i);
  }
  expect(motion.metrics(31000)?.targetMs).toBe(100);
  motion.receive(undefined, out, 31010);
  expect(motion.metrics(31010)).toBeUndefined();
});

it("keeps cruise and dust motion even across periodic late ticks across frame rates", () => {
  for (const hz of [30, 59, 120, 144]) {
    for (const period of [20, 30, 40]) {
      const motion = createFlightMotion(),
        out = pose(0);
      let tick = -1,
        steps = -1,
        sum = 0,
        min = Infinity,
        max = 0;
      for (let i = 0; i < 18 * hz; i++) {
        const now = (i * 1000) / hz;
        // Miss one physics step every 1–2 s. Only the accepted distance
        // may be rendered, so the long-run speed must reflect the loss.
        while (now >= (tick + 1) * 50) {
          if (++tick % period === 10) continue;
          motion.receive(
            stamp(tick),
            { x: ++steps * 4.5, y: 0, heading: 0, vx: 90, vy: 0 },
            now,
          );
        }
        const before = out.x;
        motion.sample(out, now);
        if (out.x > steps * 4.5) throw Error("extrapolated");
        // Track the same world cell on both frames, including a rebase.
        const center = DUST_SIDE / 2;
        const crossed =
          dustAnchor(out.x, 32, DUST_SIDE) - dustAnchor(before, 32, DUST_SIDE);
        const drift =
          dustCell(center, before, 0, 32).x -
          dustCell(center - crossed, out.x, 0, 32).x;
        const speed = (drift * hz) / 90;
        if (i > hz && speed < 0.92 - 1e-8) throw Error("playback stalled");
        if (i >= 6 * hz) {
          sum += speed;
          min = Math.min(min, speed);
          max = Math.max(max, speed);
        }
      }
      expect(max - min).toBeLessThan(0.03);
      expect(sum / (12 * hz)).toBeCloseTo(1 - 1 / period, 3);
    }
  }
});

it("absorbs repeated runs of late packets across frame rates even when no ticks are skipped", () => {
  for (const hz of [59, 120]) {
    const motion = createFlightMotion(),
      out = pose(0);
    let tick = 0,
      min = Infinity,
      max = 0;
    // Each gap is below the normal 100 ms reserve, but the delivery delay
    // builds across several frames before the transport catches up.
    const lateness = [0, 20, 40, 60, 90, 120, 90, 60, 30, 0];
    for (let i = 0; i < 14 * hz; i++) {
      const now = (1000 * i) / hz,
        before = out.x;
      while (tick * 50 + (lateness[tick % 40] ?? 0) <= now) {
        motion.receive(
          stamp(tick),
          { x: 4.5 * tick, y: 0, heading: 0, vx: 90, vy: 0 },
          now,
        );
        tick++;
      }
      motion.sample(out, now);
      expect(out.x).toBeLessThanOrEqual((tick - 1) * 4.5);
      if (i > 4 * hz) {
        const speed = ((out.x - before) * hz) / 90;
        min = Math.min(min, speed);
        max = Math.max(max, speed);
      }
    }
    expect(min).toBeGreaterThan(0.919);
    expect(max).toBeLessThan(1.081);
  }
});

it("tracks sustained missed steps in both turn directions, then resumes full speed", () => {
  for (const omega of [-1, 1]) {
    const motion = createFlightMotion(),
      out = pose(0);
    let steps = 0,
      previous = 0;
    for (let i = 0; i < 18 * 120; i++) {
      const now = (i * 1000) / 120;
      if (i % 6 === 0) {
        const tick = i / 6;
        // First 12 s at half cadence, then full steps coalesced in pairs.
        if (tick > 240 || tick % 2 === 0) steps++;
        if (tick % 2 === 0) {
          const angle = 3 + steps * omega * 0.05;
          motion.receive(
            stamp(tick),
            {
              ...pose(0, Math.atan2(Math.sin(angle), Math.cos(angle))),
              omega,
            },
            now,
          );
        }
      }
      motion.sample(out, now);
      const delta = out.heading - previous;
      previous = out.heading;
      const speed = 120 * omega * Math.atan2(Math.sin(delta), Math.cos(delta));
      if (now > 2000 && now < 12000) {
        expect(speed).toBeGreaterThan(0.45);
        expect(speed).toBeLessThan(0.55);
      }
      if (now > 15000) expect(speed).toBeCloseTo(1, 1);
    }
    expect(motion.metrics(18000)?.bufferMs).toBeLessThan(170);
    motion.sample(out, 18500);
    expect(motion.metrics(18500)?.held).toBe(true);
  }
});

it("plays accepted field travel across packet gaps and drops the reserve on exit", () => {
  const motion = createFlightMotion(),
    out = pose(0);
  const transit = (tick: number) => ({
    x: tick * 10000,
    y: 0,
    heading: -Math.PI / 2,
    vx: 0,
    vy: 0,
    transitSpeed: 200000,
  });
  for (let frame = 0; frame <= 120; frame++) {
    const now = (frame * 1000) / 120,
      before = out.x;
    if (frame % 6 === 0 && frame !== 66)
      motion.receive(stamp(frame / 6), transit(frame / 6), now);
    motion.sample(out, now);
    if (frame > 18) expect(((out.x - before) * 120) / 200000).toBeCloseTo(1, 1);
  }
  const stopped = { ...transit(20), transitSpeed: undefined };
  motion.receive(stamp(20), stopped, 1001);
  motion.sample(out, 1002);
  expect(out.x).toBe(stopped.x);
  motion.receive(stamp(21), { ...stopped, x: stopped.x + 200 }, 1050);
  motion.sample(out, 1050);
  expect(out.x).toBe(stopped.x + 200);
});

it("reads the field speed of another ship from its places, and nothing from a jump", () => {
  const at = (y: number, tick: number, vy = 0) => ({
    ...{ x: 0, y, heading: 0, vx: 0, vy, tick: BigInt(tick) },
  });
  expect(seenFieldSpeed(at(0, 1), at(100, 2))).toBe(2000);
  expect(seenFieldSpeed(at(0, 1), at(100, 3))).toBe(1000);
  for (const next of [at(100, 2, 200), at(2, 2), at(5000, 2)])
    expect(seenFieldSpeed(at(0, 1), next)).toBeUndefined();
});

it("shows no step where a field that ran down hands over to ordinary cruise", () => {
  const motion = createFlightMotion(),
    out = { x: 0, y: 0, heading: 0 };
  // The last steps of a field, then 200 m/s.
  const speeds = [3752, 2198, 1088, 422, 200, 200, 200, 200, 200, 200, 200];
  let y = 0,
    fastest = Infinity;
  for (let frame = 0; frame < speeds.length * 6; frame++) {
    const now = (frame * 1000) / 120,
      before = out.y,
      tick = frame / 6;
    if (Number.isInteger(tick)) {
      const speed = speeds[tick];
      if (tick) y += (speeds[tick - 1] + speed) * 0.025;
      motion.receive(
        stamp(tick),
        speed > 200
          ? { x: 0, y, heading: 0, vx: 0, vy: 0, transitSpeed: speed }
          : { x: 0, y, heading: 0, vx: 0, vy: 200 },
        now,
      );
    }
    motion.sample(out, now);
    const shown = (out.y - before) * 120;
    // It only gets slower, and never stands or jumps.
    if (frame > 20) {
      expect(shown).toBeLessThan(fastest * 1.1);
      expect(shown).toBeGreaterThan(150);
      fastest = Math.min(fastest, shown);
    }
  }
});
