import { Shape, type CombatBatch } from "./ship-activation-batch";

const CAPACITY = 1024;
type Point = { x: number; y: number };
type Emitter = Point & {
  salvo: boolean;
  remainder: number;
  vx: number;
  vy: number;
};
// A bounded ring shared by all weapons. Positions stay in double precision
// until submission so a moving camera cannot pull old smoke along with it.
export function createSmoke() {
  const pool = Array.from({ length: CAPACITY }, () => ({
    x: 0,
    y: 0,
    start: 0,
    angle: 0,
    life: 0,
    burst: 0,
    thin: false,
  }));
  let head = 0,
    count = 0,
    serial = 0;
  function puff(
    x: number,
    y: number,
    start: number,
    thin: boolean,
    burst: number,
  ) {
    const p = pool[head];
    head = (head + 1) % CAPACITY;
    count = Math.min(count + 1, CAPACITY);
    p.angle = ++serial * 2.399963;
    p.start = start;
    p.x = x;
    p.y = y;
    p.burst = burst;
    p.thin = thin;
    p.life = (burst ? 1180 : 1640) + 180 * Math.sin(serial * 3.71);
  }
  return {
    trail(f: Emitter, x: number, y: number, now: number, scale: number) {
      const dx = f.x - x,
        dy = f.y - y,
        d = Math.hypot(dx, dy);
      if (!d) return;
      if (d > 30) {
        f.remainder = 0;
        return;
      }
      const spacing = f.salvo ? 1.8 : 1.3;
      const body =
        ((f.salvo ? 0.98 : 1.25) * scale) /
        Math.max(0.01, Math.hypot(f.vx, f.vy));
      for (let i = spacing - f.remainder; i <= d; i += spacing)
        puff(
          x + (dx * i) / d - body * f.vx,
          y + (dy * i) / d - body * f.vy,
          now,
          f.salvo,
          0,
        );
      f.remainder = (f.remainder + d) % spacing;
    },
    burst(at: Point, radius: number, now: number) {
      for (let i = 0; i < 14; i++)
        puff(
          at.x,
          at.y,
          now,
          false,
          Math.min(9, radius) * (0.24 + 0.31 * Math.sin(i * 1.7) ** 2),
        );
    },
    draw(
      batch: CombatBatch,
      frame: Point,
      now: number,
      height: number,
      reduced: boolean,
    ) {
      if (reduced) {
        count = 0;
        return;
      }
      let remaining = 0;
      for (let i = count; i > 0; i--) {
        const p = pool[(head + CAPACITY - i) % CAPACITY],
          t = (now - p.start) / p.life;
        if (t >= 1) continue;
        if (!remaining) remaining = i;
        const dx = Math.cos(p.angle),
          dz = Math.sin(p.angle);
        const drift = p.burst
          ? p.burst * (1 - (1 - t) ** 4)
          : t * (0.5 + 0.32 * Math.sin(p.angle * 3 + t * 6));
        const r = p.burst
          ? 0.54 + p.burst * Math.sqrt(t)
          : (0.92 + 1.32 * t) * (p.thin ? 0.87 : 1);
        const x = p.x - frame.x + dx * drift,
          z = frame.y - p.y + dz * drift;
        batch.strip(
          Shape.Smoke,
          x - r * dx,
          height,
          z - r * dz,
          dx,
          dz,
          2 * r,
          r,
          p.burst ? (t < 0.16 ? 0xff8732 : 0x615760) : 0xb2c3da,
          (p.burst ? 0.29 : p.thin ? 0.105 : 0.32) * (1 - t) ** 1.6,
        );
      }
      count = remaining;
    },
  };
}
