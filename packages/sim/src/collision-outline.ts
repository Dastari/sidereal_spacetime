import type { RigidBody, ContactWork } from "./collision";
import type { EvaShipModel, P2 } from "./eva";

// One structural lattice cell of protection on each side of the silhouette.
const SKIN = 1 / 16;
const EPS = 1e-5;
export interface ContactOutline {
  parts: readonly P2[][];
  x: number;
  y: number;
  halfX: number;
  halfY: number;
}
const cache = new WeakMap<EvaShipModel, ContactOutline | undefined>();

// Most volumes (including both Wren wings) already are convex. Split only
// concave or hollow ones into exact trapezoids between successive vertex
// heights. Even/odd crossings keep notches and holes empty.
export function convexPieces({
  outer,
  holes,
}: EvaShipModel["hull"][number]["outline"]) {
  const convex = outer.every(([x, y], i) => {
    const [ax, ay] = outer[(i + 1) % outer.length],
      [bx, by] = outer[(i + 2) % outer.length];
    return (ax - x) * (by - y) - (ay - y) * (bx - x) >= -1e-10;
  });
  if (convex && !holes.length) return [outer];
  const loops = [outer, ...holes];
  const levels = [...new Set(loops.flat().map((p) => p[1]))].sort(
    (a, b) => a - b,
  );
  const result: P2[][] = [];
  for (let j = 1; j < levels.length; j++) {
    const low = levels[j - 1],
      high = levels[j],
      edges: P2[] = [];
    for (const loop of loops)
      for (let i = 0; i < loop.length; i++) {
        const [x, y] = loop[i],
          [x1, y1] = loop[(i + 1) % loop.length];
        if (Math.min(y, y1) > low || Math.max(y, y1) < high) continue;
        const slope = (x1 - x) / (y1 - y);
        edges.push([x + (low - y) * slope, x + (high - y) * slope]);
      }
    edges.sort((a, b) => a[0] + a[1] - b[0] - b[1]);
    for (let i = 1; i < edges.length; i += 2) {
      const [a, b] = edges[i - 1],
        [c, d] = edges[i];
      const quad: P2[] = [
        [a, low],
        [c, low],
        [d, high],
        [b, high],
      ];
      result.push(quad);
    }
  }
  return result;
}

/** Existing trusted EVA binding, including plating, pods and wings. Cache
 * only immutable authored metres, never live mass, velocity or orientation. */
export function contactOutline(
  model: EvaShipModel,
): ContactOutline | undefined {
  if (cache.has(model)) return cache.get(model);
  let count = 0;
  for (const { outline } of model.hull) {
    count += outline.outer.length;
    for (const hole of outline.holes) count += hole.length;
  }
  // Honour the legacy compiled capsule for unsupported or oversized custom
  // geometry. Never truncate a volume or silently drop a body.
  if (!count || count > 128) {
    cache.set(model, undefined);
    return;
  }
  const parts = model.hull.flatMap((part) => convexPieces(part.outline)),
    outline = outlineOf(parts);
  cache.set(model, outline);
  return outline;
}
/** Of convex parts; none when they are too many for the contact step. */
export function outlineOf(parts: readonly P2[][]): ContactOutline | undefined {
  if (!parts.length || parts.length > 64) return;
  const points = parts.flat(),
    xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    y0 = Math.min(...ys),
    y1 = Math.max(...ys);
  return {
    parts,
    x: (x0 + x1) / 2,
    y: (y0 + y1) / 2,
    halfX: (x1 - x0) / 2,
    halfY: (y1 - y0) / 2,
  };
}

export function sweptOutlineBounds(
  body: RigidBody,
  outline: ContactOutline,
  dt: number,
) {
  const x =
      outline.x + (body.lateralOffset ?? 0) - (body.authoredMidpointX ?? 0),
    y =
      outline.y +
      (body.longitudinalOffset ?? 0) -
      (body.authoredMidpointY ?? 0);
  const c = Math.cos(body.heading),
    s = Math.sin(body.heading);
  const cx = body.x + c * x - s * y,
    cy = body.y + s * x + c * y;
  const pad =
    SKIN +
    EPS +
    Number.EPSILON * 8 * Math.max(1, Math.abs(body.x), Math.abs(body.y)) +
    Math.min(2, Math.abs(body.omega) * dt) *
      Math.hypot(Math.abs(x) + outline.halfX, Math.abs(y) + outline.halfY);
  const hx = Math.abs(c) * outline.halfX + Math.abs(s) * outline.halfY + pad,
    hy = Math.abs(s) * outline.halfX + Math.abs(c) * outline.halfY + pad;
  return {
    minX: cx - hx + Math.min(0, body.vx * dt),
    maxX: cx + hx + Math.max(0, body.vx * dt),
    minY: cy - hy + Math.min(0, body.vy * dt),
    maxY: cy + hy + Math.max(0, body.vy * dt),
  };
}

type Vertex = { x: number; y: number; vx: number; vy: number };
type Part = {
  vertices: Vertex[];
  radius: number;
  omega: number;
  reach: number;
  speed: number;
  span: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
};
export type Hit = {
  nx: number;
  ny: number;
  distance: number;
  px: number;
  py: number;
};
function shapes(
  body: RigidBody,
  origin: RigidBody,
  t: number,
  dt: number,
): Part[] {
  const h = body.heading + t * body.omega,
    c = Math.cos(h),
    s = Math.sin(h);
  const dx =
      (body.lateralOffset ?? 0) -
      (body.outline ? (body.authoredMidpointX ?? 0) : 0),
    dy =
      (body.longitudinalOffset ?? 0) -
      (body.outline ? (body.authoredMidpointY ?? 0) : 0);
  const parts: readonly P2[][] =
    body.outline?.parts ??
    (body.halfLength
      ? [
          [
            [0, -body.halfLength],
            [0, body.halfLength],
          ],
        ]
      : [[[0, 0]]]);
  const speed = Math.hypot(body.vx - origin.vx, body.vy - origin.vy);
  const span =
    Math.hypot(body.x - origin.x, body.y - origin.y) + (t + dt) * speed;
  return parts.map((points) => {
    let reach = 0,
      x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    const vertices = points.map(([x, y]) => {
      const rx = c * (x + dx) - s * (y + dy),
        ry = s * (x + dx) + c * (y + dy);
      reach = Math.max(reach, rx * rx + ry * ry);
      const px = body.x - origin.x + t * body.vx + rx,
        py = body.y - origin.y + t * body.vy + ry;
      x0 = Math.min(x0, px);
      x1 = Math.max(x1, px);
      y0 = Math.min(y0, py);
      y1 = Math.max(y1, py);
      return {
        x: px,
        y: py,
        vx: body.vx - body.omega * ry,
        vy: body.vy + body.omega * rx,
      };
    });
    const radius = body.outline ? SKIN : body.radius;
    reach = Math.sqrt(reach);
    const pad = radius + EPS + Math.min(2, Math.abs(body.omega) * dt) * reach;
    return {
      vertices,
      radius,
      reach,
      omega: body.omega,
      speed,
      span,
      x0: x0 + Math.min(0, dt * body.vx) - pad,
      x1: x1 + Math.max(0, dt * body.vx) + pad,
      y0: y0 + Math.min(0, dt * body.vy) - pad,
      y1: y1 + Math.max(0, dt * body.vy) + pad,
    };
  });
}

// Sweep each separating plane in its owner's rotating frame. Every face
// point is stationary there. Bound the opposing vertex trajectory by its
// tangent and worst-case acceleration (relative spin, translation through
// the rotating frame, and centre distance). A straight pass needs no
// subdivision. Time to the lower quadratic bound is safe even on a graze.
function separation(a: Part, b: Part, dt: number) {
  let distance = -Infinity,
    nx = 0,
    ny = 0,
    step = 0;
  const skin = a.radius + b.radius;
  function axis(
    p: Vertex,
    x: number,
    y: number,
    sign: number,
    other: Part,
    omega: number,
    accel: number,
  ) {
    const len = Math.sqrt(x * x + y * y);
    if (len < 1e-12) return true;
    x /= len;
    y /= len;
    let gap = Infinity,
      safe = Infinity;
    for (const q of other.vertices) {
      const rx = q.x - p.x,
        ry = q.y - p.y;
      const d = x * rx + y * ry - skin;
      gap = Math.min(gap, d);
      if (d <= EPS) {
        safe = 0;
        if (gap <= distance) break;
        continue;
      }
      const v =
        x * (q.vx - p.vx) + y * (q.vy - p.vy) + omega * (x * ry - y * rx);
      const g = d - EPS / 2;
      if (g + dt * (v - 0.5 * accel * dt) > 0) continue;
      const root = Math.sqrt(v * v + 2 * accel * g);
      safe = Math.min(safe, v >= 0 ? (root + v) / accel : (2 * g) / (root - v));
    }
    if (safe > dt) return false;
    if (gap > distance) {
      distance = gap;
      nx = x * sign;
      ny = y * sign;
    }
    step = Math.max(step, safe);
    return true;
  }
  for (const sign of [1, -1]) {
    const owner = sign === 1 ? a : b,
      other = sign === 1 ? b : a;
    const { omega, vertices } = owner;
    const accel =
      (other.omega - omega) ** 2 * other.reach +
      2 * Math.abs(omega) * (a.speed + b.speed) +
      omega ** 2 * (a.span + b.span);
    for (let i = 0; i < vertices.length; i++) {
      const p = vertices[i],
        q = vertices[(i + 1) % vertices.length];
      if (!axis(p, q.y - p.y, p.x - q.x, sign, other, omega, accel)) return;
    }
    // Round obstacles can meet a corner rather than an edge. A point-body
    // has no edge normal, so also test radial axes from its centre.
    if (vertices.length <= 2)
      for (const p of vertices) {
        const end = p === vertices[0] ? vertices[1] : vertices[0];
        for (const q of other.vertices) {
          const x = q.x - p.x,
            y = q.y - p.y;
          if (end && x * (end.x - p.x) + y * (end.y - p.y) > 0) continue;
          if (!axis(p, x, y, sign, other, omega, accel)) return;
        }
      }
  }
  return { distance, nx, ny, step };
}

function support(p: Part, x: number, y: number, sign: number) {
  let d = -Infinity,
    min = Infinity,
    max = -Infinity;
  for (const v of p.vertices) {
    const distance = sign * (v.x * x + v.y * y);
    const tangent = -v.x * y + v.y * x;
    if (distance > d + EPS) {
      min = max = tangent;
    } else if (distance >= d - EPS) {
      min = Math.min(min, tangent);
      max = Math.max(max, tangent);
    }
    d = Math.max(d, distance);
  }
  return { min, max, d: sign * (d + p.radius) };
}

/** Sweep convex components independently, taking the earliest shared
 * time of impact. Translation-only sweeps need no distance subdivision. */
export function outlineImpact(
  a: RigidBody,
  b: RigidBody,
  dt: number,
  work: ContactWork,
) {
  let time = 0;
  for (let i = 0; i < 64; i++) {
    work.conservativeIterations++;
    const A = shapes(a, a, time, dt - time),
      B = shapes(b, a, time, dt - time);
    let step = Infinity,
      hit: Hit | undefined;
    for (const pa of A)
      for (const pb of B) {
        if (pa.x1 < pb.x0 || pa.x0 > pb.x1 || pa.y1 < pb.y0 || pa.y0 > pb.y1)
          continue;
        const result = separation(pa, pb, dt - time);
        if (!result) continue;
        const { distance, nx, ny } = result;
        if (distance > EPS) {
          step = Math.min(step, result.step);
          continue;
        }
        if (hit && distance >= hit.distance) continue;
        const u = support(pa, nx, ny, 1),
          v = support(pb, nx, ny, -1);
        // Average the shared contact patch, avoiding spurious corner torque.
        const tangent = (Math.max(u.min, v.min) + Math.min(u.max, v.max)) / 2;
        const d = (u.d + v.d) / 2;
        hit = {
          distance,
          nx,
          ny,
          px: a.x + nx * d - ny * tangent,
          py: a.y + ny * d + nx * tangent,
        };
      }
    if (hit && time === 0 && hit.distance < -SKIN) {
      // Existing saves may begin deeply interlocked. Clear the complete
      // pair along one shared direction, rather than oscillate between
      // opposing internal edges of adjacent trapezoids.
      const dx = b.x - a.x,
        dy = b.y - a.y,
        len = Math.hypot(dx, dy);
      const nx = len > EPS ? dx / len : 1,
        ny = len > EPS ? dy / len : 0;
      const hi = Math.max(...A.map((p) => support(p, nx, ny, 1).d));
      const lo = Math.min(...B.map((p) => support(p, nx, ny, -1).d));
      hit = {
        nx,
        ny,
        distance: lo - hi,
        px: a.x + (nx * (lo + hi)) / 2,
        py: a.y + (ny * (lo + hi)) / 2,
      };
    }
    if (hit) return { time, confirmed: true, hit };
    if (!Number.isFinite(step) || time + step > dt) return;
    time += step;
  }
  return { time, confirmed: false };
}
