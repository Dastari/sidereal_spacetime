import { Shape, type CombatBatch } from "./ship-activation-batch";

const CAPACITY = 1024;
/** Metres between two puffs of a trail, of one missile and of a salvo. */
const SPACING_M = 1.3,
  SALVO_SPACING_M = 1.8;
/** A puff of a trail lies along it and reaches well over its neighbours, or the
 * trail falls apart into dabs (#841). Half its length, in spacings. */
const REACH = 1.7;
/** The thread of a puff that is a cloud by now: below this nobody sees it. */
const THREAD = 0.21,
  THREAD_UNSEEN = 0.02;
type Point = { x: number; y: number };
type Emitter = Point & {
  salvo: boolean;
  /** Its trail stands for those of the rounds beside it. */
  leads?: boolean;
  remainder: number;
  /** Puffs it has left behind. */
  puffs?: number;
  vx: number;
  vy: number;
};
/**
 * How far a trail is thinned: at 1 every second puff is gone, at 2 three of four. Each puff has its turn by its
 * place in the trail and fades, and those that stay take over its part, so nothing jumps.
 */
const turnOf = (n: number) => (n & 1 ? 1 : n & 2 ? 2 : 9);
const thinTo = (kept: number) =>
  kept >= 0.5 ? 2 * (1 - kept) : Math.min(2, 1 + 4 * (0.5 - kept));
/** Puffs stand apart by this part of their radius at most, or the trail falls apart into dabs. On weak machines
 * and far from what the player looks at, in a fight over its budget, they may stand a little wider. Much more than this reads as single dabs. */
const APART = 1.05,
  WIDER = 0.2;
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
    off: 0,
    dense: 1,
    turn: 9,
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
    turn: number,
  ) {
    const p = pool[head];
    head = (head + 1) % CAPACITY;
    count = Math.min(count + 1, CAPACITY);
    p.angle = ++serial * 2.399963;
    p.start = start;
    p.x = x;
    p.y = y;
    p.thin = thin;
    p.turn = turn;
    p.alongX = alongX;
    p.alongY = alongY;
    p.life = 1600 + 280 * Math.sin(serial * 3.71);
    // It winds slowly, and has thick and thin places, over several puffs each.
    const way = serial * (thin ? 0.31 : 0.23);
    p.off = Math.sin(way) + 0.6 * Math.sin(way * 2.63 + 1);
    p.dense = 0.78 + 0.34 * Math.sin(way * 1.7 + 2);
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
          turnOf((f.puffs = (f.puffs ?? 0) + 1)),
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
      const { budget } = batch,
        weak = 1 - budget.detail.pieces;
      let remaining = 0;
      for (let i = count; i > 0; i--) {
        const p = pool[(head + CAPACITY - i) % CAPACITY],
          t = (now - p.start) / p.life;
        if (t >= 1) continue;
        if (!remaining) remaining = i;
        const x0 = p.x - frame.x,
          z0 = frame.y - p.y,
          spacing = p.thin ? SALVO_SPACING_M : SPACING_M,
          r = (0.55 + 1.9 * t ** 0.8) * (p.thin ? 0.87 : 1),
          // Late clouds are so wide that four or five of them would lie on each other.
          apart =
            APART + WIDER * Math.max(weak, budget.load * budget.aside(x0, z0)),
          kept = Math.min(1, Math.max(0.25, spacing / (apart * r))),
          part = Math.min(1, p.turn - thinTo(kept));
        if (part <= 0) continue;
        // A fine thread behind the engine. Then it swells, winds and falls apart into clouds.
        const dx = p.alongX,
          dz = -p.alongY,
          reach = Math.max(r, REACH * spacing),
          drift = 1.5 * t * p.off + 0.3 * t * Math.sin(p.angle),
          x = x0 - dz * drift,
          z = z0 + dx * drift,
          cloud = Math.min(1, Math.max(0, (t - 0.12) / 0.4)),
          energy = (p.thin ? 0.4 : 1) * p.dense;
        if (cloud) {
          const alpha = 0.3 * energy * cloud * (1 - t) ** 1.4;
          batch.piece(
            ...([Shape.Billow, x, height + 0.05, z, 1.25 * r] as const),
            ...([p.angle, 0x8d9cb4] as const),
            // As dense as all that it stands for.
            part * (1 - (1 - alpha) ** (1 / kept)),
            (p.angle * 0.37) % 1,
          );
        }
        const thread = energy * (1 - t) ** 1.6 * (1 - 0.72 * cloud);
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
          part * THREAD * (thread - (THREAD_UNSEEN / THREAD) * (1 - thread)),
        );
      }
      count = remaining;
    },
  };
}
