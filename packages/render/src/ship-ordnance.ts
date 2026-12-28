import { createSmoke } from "./ship-smoke";
import { dice } from "./ship-impacts";
import { MISSILE_TRAIL } from "./environment/fog-stir";
import {
  Shape,
  type CombatBatch,
  type RibbonPoint,
} from "./ship-activation-batch";

export type MissileEvent = {
  id: string;
  payload: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  launchedMicros: bigint;
  updatedMicros: bigint;
};
export type OrdnanceImpactEvent = {
  shipId?: string;
  id: string;
  payload: string;
  x: number;
  y: number;
  radiusM: number;
  hit: boolean;
  impactMicros: bigint;
};

type XY = { x: number; y: number };
type Flight = {
  row: MissileEvent;
  start: number;
  interval: number;
  from: XY & { vx: number; vy: number };
  vx: number;
  vy: number;
  salvo: boolean;
  /** Seen from high up it stands for the rounds beside it, too near to tell apart. */
  leads: boolean;
  phase: number;
  x: number;
  y: number;
  seen: number;
  /** How much of its light is there, and when that was counted last. */
  share: number;
  counted: number;
  remainder: number;
  history: ({ at: number } & XY)[];
};
type Blast = {
  row: OrdnanceImpactEvent;
  start: number;
  last?: XY;
  /** Colour of the shield that stopped it: the wave of an EMP runs into it. */
  shield?: number;
};
const gold = 0xff8624,
  blue = 0x209cff,
  violet = 0xc266ff;
const colour = (payload: string) =>
  payload === "emp" ? blue : payload === "cluster" ? violet : gold;
const scratch = (): RibbonPoint => ({
  x: 0,
  z: 0,
  nx: 0,
  nz: 0,
  distance: 0,
  energy: 0,
});
const HEIGHT = 3.6;
/** From this scale of the view on, the rounds of a pod are so near to each other that they would run
 * into stripes. Then they keep this many metres of space for each step of the scale: about 4 points. */
const CROWD_SCALE = 1.3,
  CROWD_M = 0.2;
/** Nothing that is drawn flies beside it. One that is drawn stays so until they are much nearer. */
function free(f: Flight, drawn: readonly Flight[], gap: number, along: number) {
  const speed = Math.hypot(f.vx, f.vy) || 1,
    ux = f.vx / speed,
    uy = f.vy / speed,
    side = gap * (f.leads ? 0.8 : 1);
  return !drawn.some((o) => {
    const dx = o.x - f.x,
      dy = o.y - f.y;
    return (
      Math.abs(dx * uy - dy * ux) < side && Math.abs(dx * ux + dy * uy) < along
    );
  });
}

// Interpolate between authoritative 20 Hz samples, briefly coast through
// jitter, then stop. Never advance an unobserved missile toward a target.
function sample(f: Flight, now: number) {
  const elapsed = now - f.start;
  const blend = f.interval ? Math.min(1, elapsed / f.interval) : 1;
  const ahead = Math.max(0, Math.min(35, elapsed - f.interval)) / 1000;
  const { row, from } = f;
  f.vx = from.vx + (row.vx - from.vx) * blend;
  f.vy = from.vy + (row.vy - from.vy) * blend;
  f.x = from.x + (row.x - from.x) * blend + row.vx * ahead;
  f.y = from.y + (row.y - from.y) * blend + row.vy * ahead;
}
function update(f: Flight, row: MissileEvent, now: number) {
  f.seen = now;
  // Advance the old segment first. A fresh sample on every display frame
  // must never hold the projectile at the start of its path.
  sample(f, now);
  if (row.updatedMicros > f.row.updatedMicros) {
    f.from.vx = f.vx;
    f.from.vy = f.vy;
    f.from.x = f.x;
    f.from.y = f.y;
    f.interval = Math.max(
      15,
      Math.min(75, Number(row.updatedMicros - f.row.updatedMicros) / 1000),
    );
    f.start = now;
    f.row = row;
  }
  const last = f.history.at(-1);
  if (!last || now - last.at >= 22) {
    const p =
      f.history.length >= 12 ? f.history.shift()! : { at: 0, x: 0, y: 0 };
    p.at = now;
    p.x = f.x;
    p.y = f.y;
    f.history.push(p);
  }
}

/** One that flies into sight or out of it takes this long (ms). It is only light: its strength changes, where
 * solid things fill up in dots (`appear-fade.ts`). */
const FADE_MS = 300;
/** A round that left its tube less than this ago was launched in sight (ms). */
const LAUNCHED_MS = 400;
/** Counts how much of it is there. False when nothing is left. */
function count(f: Flight, now: number, seen: boolean) {
  const way = Math.min(100, Math.max(0, now - f.counted)) / FADE_MS;
  f.counted = now;
  f.share = Math.min(1, Math.max(0, f.share + (seen ? way : -way)));
  return seen || f.share > 0;
}

function drawMissile(
  batch: CombatBatch,
  f: Flight,
  now: number,
  frame: XY,
  scale: number,
  reduced: boolean,
  a: RibbonPoint,
  b: RibbonPoint,
) {
  const { vx, vy, leads, share } = f,
    salvo = f.salvo && !leads;
  const { payload } = f.row;
  const speed = Math.hypot(vx, vy);
  const dx = speed ? vx / speed : 0,
    dz = speed ? -vy / speed : -1;
  const x = f.x - frame.x,
    z = frame.y - f.y;
  // The pods fire up to twelve rounds just 16 cm apart. Narrow their
  // nozzles and fade each wake so overlapping trails do not bleach out.
  const width = f.salvo ? (leads ? 0.65 : 0.5) * Math.sqrt(scale) : scale;
  const body = (f.salvo ? 0.98 : 1.25) * scale;
  const tip = colour(payload);
  // The leading nose coincides with the tracked server position.
  const bx = x - dx * body,
    bz = z - dz * body;
  if (!reduced) {
    a.x = bx;
    a.z = bz;
    a.nx = -dz * 0.15 * width;
    a.nz = dx * 0.15 * width;
    a.energy = (salvo ? 0.58 : 0.78) * share;
    let trail = 0;
    for (let i = f.history.length - 1; i >= 0; i--) {
      const p = f.history[i],
        age = (now - p.at) / 275;
      if (age >= 1) break;
      b.x = p.x - frame.x - dx * body;
      b.z = frame.y - p.y - dz * body;
      const ux = a.x - b.x,
        uz = a.z - b.z,
        length = Math.hypot(ux, uz);
      if (length < 0.04) continue;
      trail += length;
      if (trail > 25) {
        const remaining = 1 - (trail - 25) / length;
        b.x = a.x - ux * remaining;
        b.z = a.z - uz * remaining;
      }
      const w = ((0.14 + age * 0.34) * width) / length;
      b.nx = -uz * w;
      b.nz = ux * w;
      b.energy =
        (salvo ? 0.43 : 0.6) *
        share *
        Math.max(0, 1 - Math.max(age, trail / 25)) ** 1.4;
      batch.ribbon(
        Shape.Wake,
        HEIGHT,
        a,
        b,
        payload === "emp" ? 0x247bff : 0x7189ce,
      );
      const tmp = a;
      a = b;
      b = tmp;
      if (trail >= 25) break;
    }
    const flame = (0.63 + 0.23 * Math.cos(now * 0.063 + f.phase)) * scale;
    batch.strip(
      Shape.Trail,
      bx - dx * flame,
      HEIGHT,
      bz - dz * flame,
      dx,
      dz,
      flame,
      0.26 * width,
      tip,
      (salvo ? 0.93 : 1.55) * share,
    );
  }
  batch.flash(
    bx,
    HEIGHT,
    bz,
    0.51 * width,
    tip,
    (reduced ? 0.5 : salvo ? 0.88 : 1.4) * share,
  );
  batch.strip(
    Shape.Missile,
    bx,
    HEIGHT,
    bz,
    dx,
    dz,
    body,
    0.235 * width,
    tip,
    (salvo ? 0.78 : 1.2) * share,
  );
}

function drawImpact(
  batch: CombatBatch,
  b: Blast,
  now: number,
  frame: XY,
  scale: number,
  reduced: boolean,
) {
  const { row, last } = b;
  const x = row.x - frame.x,
    z = frame.y - row.y;
  const emp = row.payload === "emp",
    cluster = row.payload === "cluster";
  const tint = (emp && b.shield) || colour(row.payload),
    pale = b.shield ?? 0x6fb4ff;
  // A torpedo is not a larger firework: its wave also takes longer.
  const slow = Math.max(0.8, Math.sqrt(Math.max(1, row.radiusM) / 7));
  const t = (now - b.start) / ((emp ? 980 : 640) * slow);
  // With reduced motion the still light of the impact says enough.
  if (t >= 1 || reduced) return false;
  // Shot down: its warhead never went off.
  if (row.payload === "intercept") return false;
  // Join the last received position to the server contact. No fabricated
  // trajectory for expired missiles or contacts outside the observed set.
  if (last && t < 0.11) {
    const dx = row.x - last.x,
      dz = last.y - row.y,
      d = Math.hypot(dx, dz);
    if (d > 0.05 && d < 36)
      batch.strip(
        Shape.Tracer,
        last.x - frame.x,
        HEIGHT,
        frame.y - last.y,
        dx / d,
        dz / d,
        d,
        0.21 * scale,
        tint,
        1 - t / 0.11,
      );
  }
  const radius = Math.max(0.15, row.radiusM);
  const fade = (1 - t) ** (emp ? 1.3 : 2.4);
  const front = radius * (1 - (1 - t) ** 3);
  const pressure = (r: number, energy: number, col: number) => {
    const extent = r / 0.94;
    batch.strip(
      Shape.Shock,
      x - extent,
      HEIGHT,
      z,
      1,
      0,
      extent * 2,
      extent,
      col,
      energy,
    );
  };
  pressure(front, fade * (emp ? 1.4 : 0.42), tint);
  if (emp) pressure(radius * (1 - (1 - t) ** 1.6), fade * 0.92, pale);
  // The rest of the burst is an impact like that of a gun (ship-impacts.ts).
  if (!emp && !cluster) return true;
  if (emp)
    batch.flash(
      ...([x, HEIGHT, z, Math.min(radius, 3.7 * scale) * (0.7 + t)] as const),
      ...([tint, 1.9 * fade * fade] as const),
    );
  const phase = Number(row.impactMicros % 997n) * 0.017;
  const count = cluster ? 8 : 9;
  for (let i = 0; i < count; i++) {
    const angle = (i * Math.PI * 2) / count + phase;
    const dx = Math.sin(angle),
      dz = Math.cos(angle);
    const extent = (0.68 + 0.28 * Math.cos(i * 2.72)) * radius;
    if (emp) {
      // Short bolts jump about inside of the wave, never twice in the same place.
      const flick = Math.floor((now - b.start) / 70),
        h = dice(flick * 13 + i * 7 + phase),
        g = dice(flick * 5 + i * 11 + phase);
      if (h < 0.35) continue;
      const long = 0.25 + 0.45 * g,
        bolt = (k: number): readonly [number, number] => {
          const a = angle + h * 1.4 + (long * k) / 3,
            r =
              front *
              (0.62 + 0.3 * g + 0.2 * (dice(flick * 3 + i * 17 + k) - 0.5));
          return [x + Math.sin(a) * r, z + Math.cos(a) * r];
        };
      let [ax, az] = bolt(0);
      for (let k = 1; k < 4; k++) {
        const [bx, bz] = bolt(k),
          length = Math.hypot(bx - ax, bz - az);
        if (length > 0.01)
          batch.strip(
            ...([Shape.Beam, ax, HEIGHT, az] as const),
            ...([(bx - ax) / length, (bz - az) / length, length] as const),
            ...([0.13 * scale, tint, 1.5 * fade] as const),
          );
        [ax, az] = [bx, bz];
      }
    } else {
      const distance = extent * Math.min(1, t * 2.6);
      const tail = Math.min(distance, 1.28 * scale * fade);
      batch.strip(
        Shape.Tracer,
        x + dx * (distance - tail),
        HEIGHT,
        z + dz * (distance - tail),
        dx,
        dz,
        tail,
        0.155 * scale,
        0xffb640,
        fade * 2.5,
      );
      // Each small charge goes off by itself.
      const age = (t - 0.3 - (i % 4) * 0.055) / 0.5;
      if (age > 0 && age < 1)
        batch.piece(
          Shape.Fire,
          ...([x + dx * extent, HEIGHT + 0.2, z + dz * extent] as const),
          Math.min(radius * 0.3, 1.5 * scale) * (0.5 + 0.7 * age),
          ...([angle, gold, age, (i * 0.37) % 1] as const),
        );
    }
  }
  return true;
}

export function createOrdnance() {
  const smoke = createSmoke();
  const tracks = new Map<string, Flight>();
  const impacts = new Map<string, bigint>();
  const blasts: Blast[] = [];
  const a = scratch(),
    b = scratch();
  const draw = (
    missiles: readonly MissileEvent[],
    events: readonly OrdnanceImpactEvent[],
    frame: XY,
    now: number,
    wallMs: number,
    batch: CombatBatch,
    scale: number,
    reduced: boolean,
    /** Told once for each burst, with the way that the missile came. Tells the colour of a shield there. */
    land?: (
      event: OrdnanceImpactEvent,
      dx: number,
      dz: number,
    ) => number | undefined,
  ) => {
    for (const event of events) {
      if (impacts.get(event.id) === event.impactMicros) continue;
      impacts.set(event.id, event.impactMicros);
      const last = tracks.get(event.id);
      // One that flew to the end of its range burns out.
      if (event.hit) tracks.delete(event.id);
      if (
        !event.hit ||
        Math.abs(wallMs - Number(event.impactMicros) / 1000) > 1200
      )
        continue;
      // Adjacent rounds from the same salvo share a pressure front.
      // Distinct contacts still explode at their own accepted positions.
      if (
        blasts.some(
          (b) =>
            b.row.payload === event.payload &&
            now - b.start < 80 &&
            Math.hypot(b.row.x - event.x, b.row.y - event.y) <
              Math.min(2, event.radiusM * 0.25),
        )
      )
        continue;
      if (blasts.length >= 24) blasts.shift();
      const speed = last ? Math.hypot(last.vx, last.vy) : 0;
      const shield = land?.(
        event,
        speed ? last!.vx / speed : 0,
        speed ? -last!.vy / speed : 1,
      );
      batch.fog.blast(
        ...([event.x, event.y, Math.max(3, event.radiusM * 0.8)] as const),
        event.payload === "emp" ? 0.55 : 1,
      );
      blasts.push({
        row: event,
        start: now,
        last: last ? { x: last.x, y: last.y } : undefined,
        shield,
      });
    }
    if (impacts.size > events.length)
      for (const id of impacts.keys())
        if (!events.some((e) => e.id === id)) impacts.delete(id);
    const size = Math.min(2.4, scale),
      crowded = scale > CROWD_SCALE,
      drawn: Flight[] = [];
    for (const row of missiles) {
      if (impacts.has(row.id)) continue;
      let flight = tracks.get(row.id);
      if (!flight) {
        if (tracks.size >= 192) continue;
        flight = {
          row,
          start: now,
          seen: now,
          remainder: 0,
          interval: 50,
          x: row.x,
          y: row.y,
          vx: row.vx,
          vy: row.vy,
          from: { x: row.x, y: row.y, vx: row.vx, vy: row.vy },
          salvo: missiles.some(
            (m) =>
              m.id !== row.id &&
              m.launchedMicros === row.launchedMicros &&
              Math.hypot(m.x - row.x, m.y - row.y) < 2,
          ),
          leads: false,
          share:
            wallMs - Number(row.launchedMicros) / 1000 > LAUNCHED_MS ? 0 : 1,
          counted: now,
          phase: tracks.size * 2.4,
          history: [],
        };
        tracks.set(row.id, flight);
      }
      const { x, y } = flight;
      update(flight, row, now);
      count(flight, now, true);
      batch.fog.trail(
        `missile:${row.id}`,
        ...([flight.x, flight.y, MISSILE_TRAIL] as const),
      );
      if (crowded && flight.salvo) {
        flight.leads = free(flight, drawn, CROWD_M * scale, size);
        if (!flight.leads) continue;
        drawn.push(flight);
      } else flight.leads = false;
      if (!reduced) smoke.trail(flight, x, y, now, size);
      drawMissile(batch, flight, now, frame, size, reduced, a, b);
    }
    for (const [id, f] of tracks) {
      if (f.seen === now) continue;
      if (!count(f, now, false)) tracks.delete(id);
      else if (!crowded || !f.salvo || f.leads) {
        // It stays where it was seen last: where it flies now, the player does not know.
        sample(f, now);
        drawMissile(batch, f, now, frame, size, reduced, a, b);
      }
    }
    for (let i = blasts.length - 1; i >= 0; i--)
      if (!drawImpact(batch, blasts[i], now, frame, size, reduced))
        blasts.splice(i, 1);
    smoke.draw(batch, frame, now, HEIGHT, reduced);
  };
  return Object.assign(draw, {
    position(id: string) {
      const track = tracks.get(id);
      if (!track || track.seen !== track.counted) return;
      return { x: track.x, y: track.y, height: HEIGHT };
    },
  });
}
