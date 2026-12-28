import { prefabEvaModel, type P2 } from "@sidereal/sim/eva";
import type {
  ShipPrefabDocumentV1,
  PrefabComponentCatalog,
} from "@sidereal/content/ship-prefab";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { dice } from "./ship-impacts";
import {
  Shape,
  type CombatBatch,
  type RibbonPoint,
} from "./ship-activation-batch";

export type ShieldImpactEvent = {
  key: string;
  shipId: string;
  sequence: bigint;
  activatedMicros: bigint;
  localX: number;
  localY: number;
  strength: number;
  absorbed: number;
  kind: string;
  sector: number;
  offsetM: number;
};
/** What a field lies around. */
export type ShieldHull = {
  hull: readonly {
    outline: { outer: readonly P2[] };
    roofM: number;
  }[];
  radiusM: number;
};
/** A wing of a station: its field answers only around the hit. */
export type StationField = { root: TransformNode; field: ShieldHull };
type Target =
  | {
      doc: ShipPrefabDocumentV1;
      catalog: PrefabComponentCatalog;
      root: TransformNode;
    }
  | StationField;
/** Metres that the wave runs along a station's wall, and its widest front. */
const STATION_REACH_M = 22,
  STATION_FRONT_M = 3;

type ArcPoint = {
  x: number;
  y: number;
  nx: number;
  ny: number;
  distance: number;
};
type Loop = { points: ArcPoint[]; length: number; rim: P2[] };
const clamp = (x: number) => Math.min(1, Math.max(0, x));
// One taut, counterclockwise wrap around the whole ship. Supporting edges
// bridge the recesses between pods and wings. EVA and weapons still collide
// against the detailed hull, including the gaps.
function envelope(model: ShieldHull, offset: number): P2[] {
  const vertices = model.hull
    .flatMap((h) => h.outline.outer)
    .sort(([x, y], [u, v]) => x - u || y - v);
  function chain() {
    const result: P2[] = [];
    for (const p of vertices) {
      while (result.length >= 2) {
        const a = result[result.length - 2],
          b = result[result.length - 1];
        if ((b[0] - a[0]) * (p[1] - a[1]) > (b[1] - a[1]) * (p[0] - a[0]))
          break;
        result.pop();
      }
      result.push(p);
    }
    result.pop();
    return result;
  }
  const lower = chain();
  vertices.reverse();
  const ring = lower.concat(chain());
  if (ring.length < 3) return [];
  if (offset <= 0) return ring;
  const rim: P2[] = [];
  const normals = ring.map(([x, y], i) => {
    const [u, v] = ring[(i + 1) % ring.length];
    return Math.atan2(x - u, v - y);
  });
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = ring[i],
      a = normals[(i + ring.length - 1) % ring.length];
    const delta = normals[i] - a;
    const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
    const steps = Math.max(1, Math.ceil(turn / 0.36));
    for (let j = 0; j <= steps; j++) {
      const dir = a + (turn * j) / steps;
      rim.push([x + Math.cos(dir) * offset, y + Math.sin(dir) * offset]);
    }
  }
  return rim;
}

/** Metres of the bright front of a wave, by the way round the field. */
const frontOf = (length: number, widest = Infinity) =>
  Math.max(1.05, Math.min(widest, length * 0.065));
export function shieldLoops(
  model: ShieldHull,
  offset: number,
  widest?: number,
): Loop[] {
  const rim = envelope(model, offset);
  if (!rim.length) return [];
  let round = 0;
  rim.forEach(([x, y], i) => {
    const [u, v] = rim[(i + 1) % rim.length]!;
    round += Math.hypot(u - x, v - y);
  });
  // Its light changes over the width of the front: finer steps only cost.
  const step = Math.max(0.42, model.radiusM / 48, frontOf(round, widest) / 4);
  const points: ArcPoint[] = [];
  let length = 0;
  for (let i = 0; i < rim.length; i++) {
    const [x, y] = rim[i],
      [u, v] = rim[(i + 1) % rim.length];
    const size = Math.hypot(u - x, v - y),
      steps = Math.ceil(size / step);
    for (let j = 0; j < steps; j++) {
      points.push({
        x: x + ((u - x) * j) / steps,
        y: y + ((v - y) * j) / steps,
        nx: 0,
        ny: 0,
        distance: length + (size * j) / steps,
      });
    }
    length += size;
  }
  for (let i = 0; i < points.length; i++) {
    const p = points[i],
      prev = points[(i + points.length - 1) % points.length],
      next = points[(i + 1) % points.length];
    const norm = Math.hypot(next.x - prev.x, next.y - prev.y) || 1;
    p.nx = (next.y - prev.y) / norm;
    p.ny = (prev.x - next.x) / norm;
  }
  return [{ points, length, rim }];
}

export function shieldTint(strength: number) {
  const fraction = clamp(strength);
  const mixed = [
      255 - 227 * fraction,
      38 + 141 * fraction,
      42 + 213 * fraction,
    ],
    grey = (mixed[0]! + mixed[1]! + mixed[2]!) / 3,
    // Half way between two colours it would be grey.
    [red, green, blue] = mixed.map((c) =>
      Math.round(Math.min(255, Math.max(0, grey + (c - grey) * 1.45))),
    );
  return (red! << 16) | (green! << 8) | blue!;
}
// Fill the same convex boundary as the ribbon, two fan triangles per quad.
// A repeated last point closes an odd triangle without covering it twice.
function roofSpans(rim: P2[]) {
  const spans: P2[][] = [];
  for (let i = 1; i + 1 < rim.length; i += 2)
    spans.push([rim[0], rim[i], rim[i + 1], rim[i + 2] ?? rim[i + 1]]);
  return spans;
}
const cache = new WeakMap<
  ShieldHull,
  { offset: number; loops: Loop[]; spans: P2[][]; roof: number }
>();
function wave(target: Target, row: ShieldImpactEvent, now: number) {
  const local = "field" in target,
    model: ShieldHull = local
      ? target.field
      : prefabEvaModel(target.doc, target.catalog);
  const offset = row.offsetM;
  let entry = cache.get(model);
  if (entry?.offset !== offset) {
    const loops = shieldLoops(
      model,
      offset,
      local ? STATION_FRONT_M : undefined,
    );
    entry = {
      offset,
      loops,
      spans: loops.flatMap((l) => roofSpans(l.rim)),
      roof: Math.max(3.45, ...model.hull.map((h) => h.roofM)) + offset,
    };
    cache.set(model, entry);
  }
  let d = Infinity,
    origin = 0,
    hitX = row.localX,
    hitY = row.localY,
    loop: Loop | undefined;
  for (const candidate of entry.loops)
    candidate.points.forEach((p, i) => {
      // The nearest place of the whole rim, not only of its corners.
      const next = candidate.points[(i + 1) % candidate.points.length]!,
        dx = next.x - p.x,
        dy = next.y - p.y,
        size2 = dx * dx + dy * dy || 1,
        u = clamp(((row.localX - p.x) * dx + (row.localY - p.y) * dy) / size2),
        x = p.x + dx * u,
        y = p.y + dy * u,
        error = (x - row.localX) ** 2 + (y - row.localY) ** 2;
      if (error < d) {
        d = error;
        origin = p.distance + Math.sqrt(size2) * u;
        hitX = x;
        hitY = y;
        const points = [...candidate.points];
        // The light starts in a corner of its own.
        if (u > 0.001 && u < 0.999)
          points.splice(i + 1, 0, {
            ...{ x, y, distance: origin },
            nx: p.nx + (next.nx - p.nx) * u,
            ny: p.ny + (next.ny - p.ny) * u,
          });
        else ({ x: hitX, y: hitY, distance: origin } = u < 0.5 ? p : next);
        loop = { ...candidate, points };
      }
    });
  if (!loop) return;
  return {
    root: target.root,
    ship: row.shipId,
    loop,
    origin,
    start: now,
    // No flash over the whole roof of a station.
    spans: local ? [] : entry.spans,
    reach: local ? STATION_REACH_M : loop.length * 0.57,
    width: frontOf(loop.length, local ? STATION_FRONT_M : undefined),
    roof: entry.roof,
    hitX,
    hitY,
    diameter: Math.max(1, 2 * model.radiusM),
    tint: shieldTint(row.strength),
    broken: row.strength < BROKEN,
    /** Its flash may be a big one. */
    bright: false,
    seed: Number(row.sequence % 9973n),
    power:
      1.15 +
      0.45 * clamp(row.absorbed / 80) +
      (row.strength < BROKEN ? 0.4 : 0),
  };
}
/** What is left of its light for those inside, who look at it from below its roof: more would white out
 * their room, and the last red one would colour the whole picture. */
const INSIDE = 0.3;
/** The field has nothing left here after this hit: it breaks. */
const BROKEN = 0.015,
  SHARDS = 30,
  SHARD_S = 1.4;
type Pulse = NonNullable<ReturnType<typeof wave>>;
/** Pieces of a field that gave way fly off its rim, the first where it was hit. */
function shatter(
  { root, loop, origin, tint, width, reach, roof, seed }: Pulse,
  seconds: number,
  batch: CombatBatch,
  reduced: boolean,
  light: number,
) {
  const c = Math.cos(root.rotation.y),
    s = Math.sin(root.rotation.y),
    { points, length } = loop,
    middle = points.findIndex((p) => p.distance >= origin),
    span = Math.min(0.24, (reach * 0.5) / length) * points.length,
    size = width ** 0.6;
  for (let i = 0; i < SHARDS; i++) {
    const h = dice(seed + i * 13),
      g = dice(seed * 3 + i * 7),
      along = (i / (SHARDS - 1) - 0.5) * 2,
      t = seconds - 0.28 * Math.abs(along) - 0.05 * h,
      v = t / (SHARD_S * (0.45 + 0.55 * g));
    if (t <= 0 || v >= 1) continue;
    const at = Math.round(middle + along * span) + points.length * 2,
      p = points[at % points.length]!,
      // Out of the field and away from the hit, slower and slower.
      far = reduced ? 0 : size * (2 + 7 * h) * (1 - (1 - v) ** 1.8),
      slide = reduced ? 0 : along * size * (1 + 4 * g) * v,
      x = p.x + p.nx * far - p.ny * slide,
      y = p.y + p.ny * far + p.nx * slide,
      r = size * (0.3 + 0.75 * g * g),
      flip = 0.3 + 0.7 * Math.abs(Math.cos(t * (2 + 5 * h) + g * 6)),
      turn = g * 6.283 + (reduced ? 0 : (h - 0.5) * 7 * t),
      px = root.position.x + c * x - s * y,
      pz = root.position.z - s * x - c * y,
      left = (1 - v) ** 1.3;
    batch.piece(
      ...([Shape.Chip, px, roof + 0.1, pz, r, turn, tint] as const),
      ...([0.62 * left * light, h, r * flip] as const),
    );
    // Two edges of it shine, like broken glass.
    const wide = r * flip * 0.8;
    for (const [side, along, lean, long] of [
      [1, 0, 0.12, 0.95],
      [-0.1, -0.85, 1.35, 0.7 * flip],
    ] as const)
      batch.piece(
        Shape.Beam,
        px + Math.cos(turn) * wide * side + Math.sin(turn) * r * along,
        roof + 0.12,
        pz - Math.sin(turn) * wide * side + Math.cos(turn) * r * along,
        ...([r * long, turn + lean, tint, 1.3 * left * light, 0] as const),
        0.07 * size,
      );
  }
}
const blank = (): RibbonPoint => ({
  x: 0,
  z: 0,
  nx: 0,
  nz: 0,
  distance: 0,
  energy: 0,
});
export function createShieldWaves() {
  const seen = new Map<string, bigint>();
  const waves: Pulse[] = [];
  let a = blank(),
    b = blank(),
    brightAt = -Infinity;
  return (
    rows: readonly ShieldImpactEvent[],
    resolve: (id: string) => Target | undefined,
    now: number,
    wallMs: number,
    batch: CombatBatch,
    scale: number,
    reduced: boolean,
    cabinShip?: string,
    /** Milliseconds until the shot is there: no field lights up before it is hit. */
    delay: (row: ShieldImpactEvent) => number = () => 0,
  ) => {
    for (const row of rows) {
      if (row.absorbed <= 0 || (seen.get(row.key) ?? -1n) >= row.sequence)
        continue;
      if (Math.abs(wallMs - Number(row.activatedMicros) / 1000) > 1300)
        continue;
      const target = resolve(row.shipId);
      if (!target) continue;
      seen.set(row.key, row.sequence);
      const pulse = wave(target, row, now + delay(row));
      if (pulse) {
        // Several sides of a ship may give way at once: no more than three big flashes a second.
        if (pulse.broken && Math.abs(pulse.start - brightAt) > 340) {
          pulse.bright = true;
          brightAt = pulse.start;
        }
        if (waves.length >= 16) waves.shift();
        waves.push(pulse);
      }
    }
    if (seen.size > rows.length)
      for (const key of seen.keys())
        if (!rows.some((r) => r.key === key)) seen.delete(key);
    for (let k = waves.length - 1; k >= 0; k--) {
      const pulse = waves[k],
        { root, loop, origin, tint } = pulse;
      const t = (now - pulse.start) / (reduced ? 480 : 1450);
      if (t >= 1 || root.isDisposed() || resolve(pulse.ship)?.root !== root) {
        waves.splice(k, 1);
        continue;
      }
      if (t < 0) continue;
      const inside = pulse.ship === cabinShip,
        light = inside ? INSIDE : 1;
      const c = Math.cos(root.rotation.y),
        s = Math.sin(root.rotation.y);
      if (!reduced && !inside)
        for (const span of pulse.spans)
          batch.shieldSurface(
            span,
            pulse.roof,
            root.position.x,
            root.position.z,
            c,
            s,
            pulse.hitX,
            pulse.hitY,
            pulse.diameter,
            tint,
            t,
          );
      if (pulse.broken)
        shatter(pulse, (now - pulse.start) / 1000, batch, reduced, light);
      const radius = reduced ? 0 : t * pulse.reach;
      const { width } = pulse;
      const fade = (1 - t * t) * pulse.power * light;
      const { points, length } = loop,
        way = (distance: number) => {
          const d = Math.abs(distance - origin);
          return Math.min(d, length - d);
        };
      const at = (
        px: number,
        py: number,
        nx: number,
        ny: number,
        distance: number,
        path: number,
        first: boolean,
      ) => {
        const phase = (path - radius) / width;
        // A sharp blue-white front, smaller echo and lingering contact afterglow.
        const front = Math.max(0, 1 - Math.abs(phase));
        const echo = Math.max(0, 1 - Math.abs(phase + 1.65));
        const near = Math.max(0, 1 - path / (width * 2));
        const wake = phase < 0 ? Math.max(0, 1 + phase / 4.8) : front;
        const strong =
            fade *
            (front * front * 0.9 +
              echo * echo * 0.36 +
              wake * wake * 0.35 +
              near * near * (1 - t) * 0.78),
          // Several hits at once do not burn the colour out to white.
          intensity = strong / (1 + 0.45 * strong);
        const span = (0.87 + 0.46 * front) * Math.min(2, scale);
        b.x = root.position.x + c * px - s * py;
        b.z = root.position.z - s * px - c * py;
        b.nx = span * (c * nx - s * ny);
        b.nz = span * (-s * nx - c * ny);
        b.energy = intensity;
        b.distance = distance;
        if (!first) batch.ribbon(Shape.Shield, pulse.roof, a, b, tint);
        const tmp = a;
        a = b;
        b = tmp;
      };
      for (let i = 0; i <= points.length; i++) {
        const p = points[i % points.length]!,
          distance = i === points.length ? length : p.distance,
          path = way(distance);
        if (i) {
          // The front has a corner of its own wherever it is, or it would flicker as it runs.
          const o = points[i - 1]!,
            before = way(o.distance),
            u = (radius - before) / (path - before || 1);
          if (u > 0.001 && u < 0.999)
            at(
              ...([o.x + (p.x - o.x) * u, o.y + (p.y - o.y) * u] as const),
              ...([
                o.nx + (p.nx - o.nx) * u,
                o.ny + (p.ny - o.ny) * u,
              ] as const),
              ...([o.distance + (distance - o.distance) * u, radius] as const),
              false,
            );
        }
        at(...([p.x, p.y, p.nx, p.ny, distance, path, !i] as const));
        if (!path && i < points.length)
          batch.flash(
            a.x,
            pulse.roof,
            a.z,
            (pulse.bright && !inside ? 1.6 * pulse.width + 1.5 : 1.85) *
              Math.min(2, scale),
            tint,
            (1 - t) ** 3 * (reduced ? 0.36 : 1.7 * light),
          );
      }
    }
  };
}
