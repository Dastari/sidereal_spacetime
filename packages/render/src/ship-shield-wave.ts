import { prefabEvaModel, type EvaShipModel, type P2 } from "@sidereal/sim/eva";
import type {
  ShipPrefabDocumentV1,
  PrefabComponentCatalog,
} from "@sidereal/content/ship-prefab";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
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
type Target = {
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
  root: TransformNode;
};

type ArcPoint = {
  x: number;
  y: number;
  nx: number;
  ny: number;
  distance: number;
};
type Loop = { points: ArcPoint[]; length: number };
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const key = ([x, y]: P2) => x + "," + y;

// Prefab volumes abut along partial edges. Split those edges at each shared
// vertex and cancel opposing spans so the wave never cuts through a wing root.
function perimeter(model: EvaShipModel) {
  const rings = model.hull.map((h) => h.outline.outer);
  const corners = [...new Map(rings.flat().map((p) => [key(p), p])).values()];
  const edges = new Map<string, [P2, P2]>();
  for (const ring of rings)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length];
      const dx = b[0] - a[0],
        dy = b[1] - a[1],
        squared = dx * dx + dy * dy;
      if (!squared) continue;
      const along = ([x, y]: P2) => (x - a[0]) * dx + (y - a[1]) * dy;
      const nodes = corners.filter(
        (p) =>
          Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) < 1e-7 &&
          along(p) > 0 &&
          along(p) < squared,
      );
      nodes.sort((l, r) => along(l) - along(r));
      let from = a;
      for (const to of [...nodes, b]) {
        if (!edges.delete(key(to) + ":" + key(from)))
          edges.set(key(from) + ":" + key(to), [from, to]);
        from = to;
      }
    }
  const next = new Map<string, P2[]>();
  for (const [a, b] of edges.values()) {
    const neighbours = next.get(key(a)) ?? [];
    neighbours.push(b);
    next.set(key(a), neighbours);
  }
  const loops: P2[][] = [];
  for (const [seed] of edges.values()) {
    if (!next.get(key(seed))?.length) continue;
    const loop: P2[] = [];
    let a: P2 | undefined = seed;
    do {
      loop.push(a);
      a = next.get(key(a))?.pop();
    } while (a && key(a) !== key(seed));
    if (a && loop.length >= 3) loops.push(loop);
  }
  return loops;
}

// Convex corners roll over a fixed-radius shoulder. Concave corners
// intersect their parallel offset edges instead of bridging hull notches.
export function shieldLoops(model: EvaShipModel, offset: number): Loop[] {
  return perimeter(model).map((ring) => {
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
      if (turn > 0.001) {
        const steps = Math.ceil(turn / 0.48);
        for (let j = 0; j <= steps; j++) {
          const dir = a + (turn * j) / steps;
          rim.push([x + Math.cos(dir) * offset, y + Math.sin(dir) * offset]);
        }
      } else {
        const miter = offset / Math.max(0.4, Math.cos(turn / 2));
        rim.push([
          x + miter * Math.cos(a + turn / 2),
          y + miter * Math.sin(a + turn / 2),
        ]);
      }
    }
    const points: ArcPoint[] = [];
    let length = 0;
    for (let i = 0; i < rim.length; i++) {
      const [x, y] = rim[i],
        [u, v] = rim[(i + 1) % rim.length];
      const size = Math.hypot(u - x, v - y),
        steps = Math.ceil(size / Math.max(0.42, model.radiusM / 48));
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
    return { points, length };
  });
}

export function shieldTint(strength: number) {
  const fraction = clamp(strength);
  const red = Math.round(255 - 227 * fraction);
  const green = Math.round(38 + 141 * fraction);
  const blue = Math.round(42 + 213 * fraction);
  return (red << 16) | (green << 8) | blue;
}
// Scan between vertex heights once per prefab. Each even/odd span is
// exactly one trapezoid, including on tapered wings and around holes.
function roofSpans(model: EvaShipModel) {
  const spans: P2[][] = [];
  for (const { outline } of model.hull) {
    const rings = [outline.outer, ...outline.holes];
    const heights = [...new Set(rings.flat().map((p) => p[1]))].sort(
      (a, b) => a - b,
    );
    for (let i = 1; i < heights.length; i++) {
      const lo = heights[i - 1],
        hi = heights[i];
      const edges: [number, number][] = [];
      for (const ring of rings)
        for (let j = 0; j < ring.length; j++) {
          const [x, y] = ring[j],
            [u, v] = ring[(j + 1) % ring.length];
          if (Math.min(y, v) > lo || Math.max(y, v) < hi) continue;
          const slope = (u - x) / (v - y);
          edges.push([x + (lo - y) * slope, x + (hi - y) * slope]);
        }
      edges.sort((a, b) => a[0] + a[1] - b[0] - b[1]);
      for (let j = 1; j < edges.length; j += 2) {
        const [a, b] = edges[j - 1],
          [c, d] = edges[j];
        spans.push([
          [a, lo],
          [b, hi],
          [d, hi],
          [c, lo],
        ]);
      }
    }
  }
  return spans;
}
const cache = new WeakMap<
  EvaShipModel,
  { offset: number; loops: Loop[]; spans: P2[][]; roof: number }
>();
function wave(target: Target, row: ShieldImpactEvent, now: number) {
  const model = prefabEvaModel(target.doc, target.catalog);
  const offset = row.offsetM;
  let entry = cache.get(model);
  if (entry?.offset !== offset) {
    entry = {
      offset,
      loops: shieldLoops(model, offset),
      spans: roofSpans(model),
      roof: Math.max(3.45, ...model.hull.map((h) => h.roofM)) + offset,
    };
    cache.set(model, entry);
  }
  let d = Infinity,
    origin = 0,
    loop: Loop | undefined;
  for (const candidate of entry.loops)
    for (const p of candidate.points) {
      const error = (p.x - row.localX) ** 2 + (p.y - row.localY) ** 2;
      if (error < d) {
        d = error;
        origin = p.distance;
        loop = candidate;
      }
    }
  if (!loop) return;
  return {
    root: target.root,
    ship: row.shipId,
    loop,
    origin,
    start: now,
    spans: entry.spans,
    roof: entry.roof,
    hitX: row.localX,
    hitY: row.localY,
    diameter: Math.max(1, 2 * model.radiusM),
    tint: shieldTint(row.strength),
    power: 1.15 + 0.45 * clamp(row.absorbed / 80),
  };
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
  const waves: NonNullable<ReturnType<typeof wave>>[] = [];
  let a = blank(),
    b = blank();
  return (
    rows: readonly ShieldImpactEvent[],
    resolve: (id: string) => Target | undefined,
    now: number,
    wallMs: number,
    batch: CombatBatch,
    scale: number,
    reduced: boolean,
    cabinShip?: string,
  ) => {
    for (const row of rows) {
      if (row.absorbed <= 0 || (seen.get(row.key) ?? -1n) >= row.sequence)
        continue;
      if (Math.abs(wallMs - Number(row.activatedMicros) / 1000) > 1300)
        continue;
      const target = resolve(row.shipId);
      if (!target) continue;
      seen.set(row.key, row.sequence);
      const pulse = wave(target, row, now);
      if (pulse) {
        if (waves.length >= 10) waves.shift();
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
      const c = Math.cos(root.rotation.y),
        s = Math.sin(root.rotation.y);
      if (!reduced && pulse.ship !== cabinShip)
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
      const radius = reduced ? 0 : t * loop.length * 0.57;
      const width = Math.max(1.05, loop.length * 0.065);
      const fade = (1 - t * t) * pulse.power;
      for (let i = 0; i <= loop.points.length; i++) {
        const p = loop.points[i % loop.points.length];
        const d = Math.abs(p.distance - origin);
        const path = Math.min(d, loop.length - d);
        const phase = (path - radius) / width;
        // A sharp blue-white front, smaller echo and lingering contact afterglow.
        const front = Math.max(0, 1 - Math.abs(phase));
        const echo = Math.max(0, 1 - Math.abs(phase + 1.65));
        const near = Math.max(0, 1 - path / (width * 2));
        const wake = phase < 0 ? Math.max(0, 1 + phase / 4.8) : front;
        const intensity =
          fade *
          (front * front * 0.9 +
            echo * echo * 0.36 +
            wake * wake * 0.35 +
            near * near * (1 - t) * 0.78);
        const span = (0.87 + 0.46 * front) * Math.min(2, scale);
        b.x = root.position.x + c * p.x - s * p.y;
        b.z = root.position.z - s * p.x - c * p.y;
        b.nx = span * (c * p.nx - s * p.ny);
        b.nz = span * (-s * p.nx - c * p.ny);
        b.energy = intensity;
        b.distance = i === loop.points.length ? loop.length : p.distance;
        if (i && (a.energy > 0.002 || intensity > 0.002))
          batch.ribbon(Shape.Shield, pulse.roof, a, b, tint);
        if (!path && i < loop.points.length)
          batch.flash(
            b.x,
            pulse.roof,
            b.z,
            1.85 * Math.min(2, scale),
            tint,
            (1 - t) ** 3 * (reduced ? 0.36 : 1.7),
          );
        const tmp = a;
        a = b;
        b = tmp;
      }
    }
  };
}
