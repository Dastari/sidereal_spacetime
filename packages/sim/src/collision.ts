import { wrapFlightHeading } from "./flight-angle";
import { sweptContactCandidates } from "./collision-broadphase";
import {
  outlineImpact,
  type ContactOutline,
  type Hit,
} from "./collision-outline";
export { contactOutline, convexPieces } from "./collision-outline";
/** Planar rigid outline/capsule/circle contacts. All positions and impulse math stay f64.
 * Multiple capsules (ships) and circles (movable asteroids). No render mesh
 * participates in authority. Conservative advancement handles fast translation
 * and rotating hulls without stepping through a collider.
 */
export interface RigidBody {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  omega: number;
  massKg: number;
  /** Server-authored ram resistance. Only contact impulses and separation
   * use this multiplier, never flight commands or propellant accounting. */
  contactMassFactor?: number;
  inertia: number;
  radius: number;
  halfLength: number;
  outline?: ContactOutline;
  /** Capsule midpoint offset along local +Y; x/y remain the physical COM. */
  longitudinalOffset?: number;
  /** Capsule midpoint offset along local +X, relative to the physical COM. */
  lateralOffset?: number;
  /** Pinned capsule midpoint in authored coordinates; compiled bodies carry both. */
  authoredMidpointX?: number;
  authoredMidpointY?: number;
  /** Only these bodies meet it; the rest pass. Left out: everything does. */
  solidFor?: ReadonlySet<string>;
}
const meets = (a: RigidBody, b: RigidBody) =>
  (!a.solidFor || a.solidFor.has(b.id)) &&
  (!b.solidFor || b.solidFor.has(a.id));
const EPS = 1e-5;
/** Closest points of two finite planar capsule spines. Parallel overlapping
 * spines use the overlap midpoint, avoiding arbitrary endpoint torque. */
function capsuleContact(a: RigidBody, b: RigidBody) {
  const spine = (body: RigidBody) => {
    const ux = -Math.sin(body.heading),
      uy = Math.cos(body.heading);
    const offset = body.longitudinalOffset ?? 0;
    return {
      x:
        body.x +
        Math.cos(body.heading) * (body.lateralOffset ?? 0) +
        ux * (offset - body.halfLength),
      y:
        body.y +
        Math.sin(body.heading) * (body.lateralOffset ?? 0) +
        uy * (offset - body.halfLength),
      dx: ux * 2 * body.halfLength,
      dy: uy * 2 * body.halfLength,
    };
  };
  const A = spine(a),
    B = spine(b);
  const aa = A.dx ** 2 + A.dy ** 2,
    bb = B.dx ** 2 + B.dy ** 2;
  const dot = A.dx * B.dx + A.dy * B.dy;
  const rx = B.x - A.x,
    ry = B.y - A.y;
  const cross = A.dx * B.dy - A.dy * B.dx;
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  let s = 0,
    t = 0;
  if (Math.abs(cross) <= 1e-12 * Math.sqrt(aa * bb)) {
    const start = (rx * A.dx + ry * A.dy) / aa,
      end = start + dot / aa;
    const lo = Math.max(0, Math.min(start, end)),
      hi = Math.min(1, Math.max(start, end));
    if (lo <= hi) {
      s = (lo + hi) / 2;
      t = clamp(
        ((A.x + s * A.dx - B.x) * B.dx + (A.y + s * A.dy - B.y) * B.dy) / bb,
      );
    } else {
      s = clamp((start + end) / 2);
      t = clamp(
        ((A.x + s * A.dx - B.x) * B.dx + (A.y + s * A.dy - B.y) * B.dy) / bb,
      );
    }
  } else {
    const intersectionS = (rx * B.dy - ry * B.dx) / cross;
    const intersectionT = (rx * A.dy - ry * A.dx) / cross;
    if (
      intersectionS >= 0 &&
      intersectionS <= 1 &&
      intersectionT >= 0 &&
      intersectionT <= 1
    ) {
      s = intersectionS;
      t = intersectionT;
    } else {
      const candidates = [
        [0, clamp((-rx * B.dx - ry * B.dy) / bb)],
        [1, clamp(((A.dx - rx) * B.dx + (A.dy - ry) * B.dy) / bb)],
        [clamp((rx * A.dx + ry * A.dy) / aa), 0],
        [clamp(((rx + B.dx) * A.dx + (ry + B.dy) * A.dy) / aa), 1],
      ];
      let best = Infinity;
      for (const [cs, ct] of candidates) {
        const distance =
          (A.x + cs * A.dx - B.x - ct * B.dx) ** 2 +
          (A.y + cs * A.dy - B.y - ct * B.dy) ** 2;
        if (distance < best) {
          best = distance;
          s = cs;
          t = ct;
        }
      }
    }
  }
  const ax = A.x + s * A.dx,
    ay = A.y + s * A.dy;
  const bx = B.x + t * B.dx,
    by = B.y + t * B.dy;
  const dx = bx - ax,
    dy = by - ay,
    distance = Math.hypot(dx, dy);
  let nx = distance > EPS ? dx / distance : Math.cos(a.heading);
  let ny = distance > EPS ? dy / distance : Math.sin(a.heading);
  if (distance <= EPS) {
    const side = (b.x - a.x) * nx + (b.y - a.y) * ny;
    const approach = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
    if (side < -EPS || (Math.abs(side) <= EPS && approach < 0)) {
      nx = -nx;
      ny = -ny;
    }
  }
  return {
    distance: distance - a.radius - b.radius,
    nx,
    ny,
    px: ax + nx * a.radius,
    py: ay + ny * a.radius,
  };
}

function contact(a: RigidBody, b: RigidBody) {
  if (b.halfLength > 0) {
    if (a.halfLength > 0) return capsuleContact(a, b);
    const c = contact(b, { ...a, halfLength: 0 }) as {
      distance: number;
      nx: number;
      ny: number;
      px: number;
      py: number;
    };
    return { ...c, nx: -c.nx, ny: -c.ny };
  }
  const ux = -Math.sin(a.heading),
    uy = Math.cos(a.heading);
  const center = (body: RigidBody) => ({
    x:
      body.x +
      Math.cos(body.heading) * (body.lateralOffset ?? 0) -
      Math.sin(body.heading) * (body.longitudinalOffset ?? 0),
    y:
      body.y +
      Math.sin(body.heading) * (body.lateralOffset ?? 0) +
      Math.cos(body.heading) * (body.longitudinalOffset ?? 0),
  });
  const ac = center(a),
    bc = center(b);
  const t = Math.max(
    -a.halfLength,
    Math.min(a.halfLength, (bc.x - ac.x) * ux + (bc.y - ac.y) * uy),
  );
  const ax = ac.x + ux * t,
    ay = ac.y + uy * t,
    dx = bc.x - ax,
    dy = bc.y - ay,
    d = Math.hypot(dx, dy);
  const nx = d > EPS ? dx / d : uy,
    ny = d > EPS ? dy / d : -ux;
  return {
    distance: d - a.radius - b.radius,
    nx,
    ny,
    px: ax + nx * a.radius,
    py: ay + ny * a.radius,
  };
}
function advance(body: RigidBody, dt: number) {
  return {
    ...body,
    x: body.x + body.vx * dt,
    y: body.y + body.vy * dt,
    heading: wrapFlightHeading(body.heading + body.omega * dt),
  };
}
export interface ContactWork {
  eventPasses: number;
  exhaustivePairs: number;
  broadphaseAxisChecks: number;
  narrowphasePairs: number;
  conservativeIterations: number;
}
function impactTime(a: RigidBody, b: RigidBody, dt: number, work: ContactWork) {
  const bound =
    Math.hypot(b.vx - a.vx, b.vy - a.vy) +
    Math.abs(a.omega) *
      Math.hypot(
        a.lateralOffset ?? 0,
        a.halfLength + Math.abs(a.longitudinalOffset ?? 0),
      ) +
    Math.abs(b.omega) *
      Math.hypot(
        b.lateralOffset ?? 0,
        b.halfLength + Math.abs(b.longitudinalOffset ?? 0),
      );
  let t = 0;
  for (let i = 0; i < 64; i++) {
    work.conservativeIterations++;
    const c = contact(advance(a, t), advance(b, t));
    if (c.distance < EPS) return { time: t, confirmed: true };
    if (bound < EPS) return undefined;
    const next = t + (c.distance / bound) * 0.95;
    if (next > dt) return undefined;
    t = next;
  }
  // This is a safe advancement limit, not evidence of contact. The caller must
  // freeze the remainder and report exhaustion without applying an impulse.
  return { time: t, confirmed: false };
}
function impulse(
  a: RigidBody,
  b: RigidBody,
  restitution: number,
  c = contact(a, b),
) {
  const raX = c.px - a.x,
    raY = c.py - a.y,
    rbX = c.px - b.x,
    rbY = c.py - b.y;
  const relative =
    (b.vx - b.omega * rbY - a.vx + a.omega * raY) * c.nx +
    (b.vy + b.omega * rbX - a.vy - a.omega * raX) * c.ny;
  const torqueA = raX * c.ny - raY * c.nx,
    torqueB = rbX * c.ny - rbY * c.nx;
  const factorA = a.contactMassFactor ?? 1,
    factorB = b.contactMassFactor ?? 1;
  const massA = a.massKg * factorA,
    massB = b.massKg * factorB;
  const inertiaA = a.inertia * factorA,
    inertiaB = b.inertia * factorB;
  const inverse = 1 / massA + 1 / massB;
  const j =
    relative < 0
      ? (-(1 + restitution) * relative) /
        (inverse + torqueA ** 2 / inertiaA + torqueB ** 2 / inertiaB)
      : 0;
  a.vx -= (j * c.nx) / massA;
  a.vy -= (j * c.ny) / massA;
  a.omega -= (j * torqueA) / inertiaA;
  b.vx += (j * c.nx) / massB;
  b.vy += (j * c.ny) / massB;
  b.omega += (j * torqueB) / inertiaB;
  // A 2 mm clearance keeps rotating flat contacts from chattering.
  const correction =
    Math.max(0, (a.outline || b.outline ? 0.002 : EPS * 4) - c.distance) /
    inverse;
  a.x -= (correction * c.nx) / massA;
  a.y -= (correction * c.ny) / massA;
  b.x += (correction * c.nx) / massB;
  b.y += (correction * c.ny) / massB;
  return j;
}
export interface MotionSegment {
  bodyId: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  kind: "drift" | "correction";
}
export function stepContacts(
  input: readonly RigidBody[],
  dt: number,
  restitution = 0.2,
  traceIds?: ReadonlySet<string>,
  tracePoint: (body: RigidBody) => { x: number; y: number } = (body) => body,
) {
  if (
    !Number.isFinite(dt) ||
    dt <= 0 ||
    dt > 1 / 30 ||
    restitution < 0 ||
    restitution > 1 ||
    !Number.isFinite(restitution)
  )
    throw new Error("Invalid contact step");
  if (
    input.length > 64 ||
    new Set(input.map((b) => b.id)).size !== input.length
  )
    throw new Error("Invalid contact body set");
  const bodies = input
    .map((b) => ({ ...b }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const b of bodies)
    if (
      ![
        b.x,
        b.y,
        b.vx,
        b.vy,
        b.heading,
        b.omega,
        b.massKg,
        b.inertia,
        b.radius,
        b.halfLength,
        b.longitudinalOffset ?? 0,
        b.lateralOffset ?? 0,
        b.authoredMidpointX ?? 0,
        b.authoredMidpointY ?? 0,
      ].every(Number.isFinite) ||
      Math.min(b.massKg, b.inertia, b.radius) <= 0 ||
      (b.contactMassFactor !== undefined &&
        (!(b.contactMassFactor >= 1) ||
          !Number.isFinite(
            Math.max(b.massKg, b.inertia) * b.contactMassFactor,
          ))) ||
      b.halfLength < 0
    )
      throw new Error("Invalid collider");
  const trace: MotionSegment[] = [];
  const record = (a: RigidBody, b: RigidBody, kind: MotionSegment["kind"]) => {
    if (!traceIds?.has(a.id)) return;
    const from = tracePoint(a),
      to = tracePoint(b);
    if (from.x !== to.x || from.y !== to.y)
      trace.push({
        bodyId: a.id,
        from: { x: from.x, y: from.y },
        to: { x: to.x, y: to.y },
        kind,
      });
  };
  const drift = (i: number, duration: number) => {
    const before = bodies[i];
    bodies[i] = advance(before, duration);
    record(before, bodies[i], "drift");
  };
  let remaining = dt,
    impacts = 0;
  const work: ContactWork = {
    eventPasses: 0,
    exhaustivePairs: 0,
    broadphaseAxisChecks: 0,
    narrowphasePairs: 0,
    conservativeIterations: 0,
  };
  for (let event = 0; event < 48 && remaining > 1e-9; event++) {
    let first = remaining + 1,
      pair: [number, number] | undefined,
      confirmed = false;
    let hit: Hit | undefined;
    const candidates = sweptContactCandidates(bodies, remaining);
    work.eventPasses++;
    work.exhaustivePairs += (bodies.length * (bodies.length - 1)) / 2;
    work.broadphaseAxisChecks += candidates.axisChecks;
    work.narrowphasePairs += candidates.pairs.length;
    for (const [i, j] of candidates.pairs) {
      if (!meets(bodies[i]!, bodies[j]!)) continue;
      const time: { time: number; confirmed: boolean; hit?: Hit } | undefined =
        (bodies[i].outline || bodies[j].outline ? outlineImpact : impactTime)(
          bodies[i]!,
          bodies[j]!,
          remaining,
          work,
        );
      if (time && time.time < first) {
        first = time.time;
        pair = [i, j];
        confirmed = time.confirmed;
        hit = time.hit;
        // Sorted pairs make this the first possible zero-time impact.
        if (first === 0) break;
      }
    }
    if (!pair || first > remaining) {
      for (let i = 0; i < bodies.length; i++) drift(i, remaining);
      remaining = 0;
      break;
    }
    for (let i = 0; i < bodies.length; i++) drift(i, first);
    remaining -= first;
    if (!confirmed) return { bodies, impacts, exhausted: true, work, trace };
    const [a, b] = pair;
    const beforeA = { ...bodies[a] },
      beforeB = { ...bodies[b] };
    if (impulse(bodies[a], bodies[b], restitution, hit) > EPS) impacts++;
    record(beforeA, bodies[a], "correction");
    record(beforeB, bodies[b], "correction");
  }
  return { bodies, impacts, exhausted: remaining > 1e-9, work, trace };
}

/**
 * Resolve one moving body against its own nearby immovable obstacles (such as
 * procedural field rocks) outside the shared 64-body contact island.
 * Fixed obstacles never move and never collide with each other, so per-mover
 * swept contact resolution stops every ship against rocks it sees without
 * consuming shared island slots (#1180, #361, #1169).
 */
export function resolveFixedObstacles(
  before: RigidBody,
  after: RigidBody,
  obstacles: readonly RigidBody[],
  dt: number,
  restitution = 0.2,
): { body: RigidBody; impacts: number; changed: boolean } {
  if (!obstacles.length || !Number.isFinite(dt) || dt <= 0)
    return { body: after, impacts: 0, changed: false };
  const bound =
    after.radius +
    after.halfLength +
    Math.abs(after.longitudinalOffset ?? 0) +
    Math.abs(after.lateralOffset ?? 0) +
    1;
  const minX = Math.min(before.x, after.x) - bound;
  const maxX = Math.max(before.x, after.x) + bound;
  const minY = Math.min(before.y, after.y) - bound;
  const maxY = Math.max(before.y, after.y) + bound;
  const near: RigidBody[] = [];
  for (const obs of obstacles) {
    if (
      obs.x + obs.radius < minX ||
      obs.x - obs.radius > maxX ||
      obs.y + obs.radius < minY ||
      obs.y - obs.radius > maxY
    )
      continue;
    near.push(obs);
    if (near.length >= 8) break;
  }
  if (!near.length) return { body: after, impacts: 0, changed: false };

  const rawDelta = after.heading - before.heading;
  const TWO_PI = Math.PI * 2;
  const headingDelta =
    ((((rawDelta + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
  const substeps = Math.max(1, Math.ceil(dt * 60));
  const subDt = dt / substeps;
  const solidFor = new Set([after.id]);
  const fixedNear = near.map((o) =>
    o.solidFor === solidFor ? o : { ...o, vx: 0, vy: 0, omega: 0, solidFor },
  );
  let mover: RigidBody = {
    ...after,
    x: before.x,
    y: before.y,
    heading: before.heading,
    vx: (after.x - before.x) / dt,
    vy: (after.y - before.y) / dt,
    omega: headingDelta / dt,
  };
  let impacts = 0;
  let separated = false;
  for (let step = 0; step < substeps; step++) {
    const res = stepContacts([mover, ...fixedNear], subDt, restitution);
    const next = res.bodies.find((b) => b.id === mover.id)!;
    if (res.impacts > 0) impacts += res.impacts;
    if (
      res.impacts === 0 &&
      Math.hypot(
        next.x - (mover.x + mover.vx * subDt),
        next.y - (mover.y + mover.vy * subDt),
      ) > 1e-6
    ) {
      separated = true;
    }
    mover = next;
  }
  if (impacts === 0 && !separated)
    return { body: after, impacts: 0, changed: false };
  return {
    body: mover,
    impacts: Math.max(1, impacts),
    changed: true,
  };
}
