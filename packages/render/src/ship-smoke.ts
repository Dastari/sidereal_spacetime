import { Shape, type CombatBatch } from "./ship-activation-batch";

const CAPACITY = 1024;
/** Metres between two puffs of a trail, of one missile and of a salvo. */
const SPACING_M = 1.3,
  SALVO_SPACING_M = 1.8;
/** A puff of a trail lies along it and reaches well over its neighbours, or the
 * trail falls apart into dabs (#841). Half its length, in spacings. */
const REACH = 1.7;
type Point = { x: number; y: number };
type Emitter = Point & {
  salvo: boolean;
  /** Its trail stands for those of the rounds beside it. */
  leads?: boolean;
  remainder: number;
  vx: number;
  vy: number;
};
// A bounded ring shared by all missiles. Positions stay in double precision
// until submission so a moving camera cannot pull old smoke along with it.
export function createSmoke() {
  const pool = Array.from({ length: CAPACITY }, () => ({
    x: 0,
    y: 0,
    start: 0,
    angle: 0,
    life: 0,
    thin: false,
    alongX: 0,
    alongY: 0,
  }));
  let head = 0,
    count = 0,
    serial = 0;
  function puff(
    x: number,
    y: number,
    start: number,
    thin: boolean,
    alongX: number,
    alongY: number,
  ) {
    const p = pool[head];
    head = (head + 1) % CAPACITY;
    count = Math.min(count + 1, CAPACITY);
    p.angle = ++serial * 2.399963;
    p.start = start;
    p.x = x;
    p.y = y;
    p.thin = thin;
    p.alongX = alongX;
    p.alongY = alongY;
    p.life = 1640 + 180 * Math.sin(serial * 3.71);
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
      const spacing = f.salvo ? SALVO_SPACING_M : SPACING_M;
      const body =
        // Behind the engine with most of the first puff.
        ((f.salvo ? 0.98 : 1.25) * scale + 0.7 * REACH * spacing) /
        Math.max(0.01, Math.hypot(f.vx, f.vy));
      for (let i = spacing - f.remainder; i <= d; i += spacing)
        puff(
          x + (dx * i) / d - body * f.vx,
          y + (dy * i) / d - body * f.vy,
          now,
          f.salvo && !f.leads,
          dx / d,
          dy / d,
        );
      f.remainder = (f.remainder + d) % spacing;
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
        // It drifts off to the sides of the trail.
        const dx = p.alongX,
          dz = -p.alongY,
          r = (0.92 + 1.32 * t) * (p.thin ? 0.87 : 1),
          reach = Math.max(r, REACH * (p.thin ? SALVO_SPACING_M : SPACING_M)),
          drift = 0.45 * t * Math.sin(p.angle),
          x = p.x - frame.x - dz * drift,
          z = frame.y - p.y + dx * drift;
        batch.strip(
          Shape.Smoke,
          x - reach * dx,
          height,
          z - reach * dz,
          dx,
          dz,
          2 * reach,
          r,
          0xb2c3da,
          (p.thin ? 0.06 : 0.18) * (1 - t) ** 1.6,
        );
      }
      count = remaining;
    },
  };
}
