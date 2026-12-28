import {
  canOccupyDeck,
  type DeckColliderSegment,
  type DeckCollisionFrame,
  type DeckObstacle,
} from "./construction-collision";
import { VAULT_LANDING_M, type Vault } from "./vault";

/**
 * The height of cover, metres. Everything made to hide behind and to go over has this height:
 * a crouched body is below it, the muzzle of a standing one above it, and both ways of
 * vaulting are made for it. Content, collision, shots and tests all read it from here.
 */
export const COVER_HEIGHT_M = 1.1;

/** What a body can go over, by its size alone. */
export const VAULTABLE = Object.freeze({
  lowestM: 0.3,
  highestM: 1.2,
  deepestM: 1.3,
  /** What is no higher than a counter may be deeper, as two couches back to back. */
  low: { highestM: 0.9, deepestM: 2 },
});
/** So deep a thing of this height may be. */
export const vaultableDepthM = (heightM: number) =>
  heightM <= VAULTABLE.low.highestM + 1e-6
    ? VAULTABLE.low.deepestM
    : VAULTABLE.deepestM;
type Point = readonly [number, number];
type Place = { x: number; y: number };

/** So far ahead of the body its near side may be, from the middle of the body. */
const REACH_M = { climb: 0.8, leap: 1.45 } as const;
/** A leap needs this much floor before the obstacle. */
const LEAP_RUN_M = 0.7;
/** The way over is square to the side it starts from; so far off one may look, cosine. */
const FACING = Math.cos((50 * Math.PI) / 180);
const BODY_M = 0.3;
/** Things this near behind each other are gone over as one. */
const GAP_M = 0.3;
/** The near rail of a running belt, where the hand goes. */
const RAIL_M = 0.1;
/** Room between the landing place and the middle of anybody there. */
const PERSON_M = 0.6;
/** Where the floor straight behind is taken, as by a chair, the way over bends a little: radians. */
const BENDS = [0, 0.12, -0.12, 0.24, -0.24, 0.36, -0.36];

/** Metres along a ray at which it enters and leaves a convex polygon. */
function through(
  o: DeckObstacle,
  x: number,
  y: number,
  dx: number,
  dy: number,
): [number, number] | undefined {
  let enter = -Infinity,
    leave = Infinity,
    area = 0;
  const { vertices: v } = o;
  for (let i = 0; i < v.length; i++) {
    const a = v[i]!,
      b = v[(i + 1) % v.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const turn = Math.sign(area);
  for (let i = 0; i < v.length; i++) {
    const a = v[i]!,
      b = v[(i + 1) % v.length]!,
      // Points out of the polygon.
      nx = (b[1] - a[1]) * turn,
      ny = (a[0] - b[0]) * turn,
      gap = (a[0] - x) * nx + (a[1] - y) * ny,
      speed = dx * nx + dy * ny;
    if (Math.abs(speed) < 1e-9) {
      if (gap < 0) return undefined;
    } else if (speed < 0) enter = Math.max(enter, gap / speed);
    else leave = Math.min(leave, gap / speed);
  }
  return enter < leave ? [enter, leave] : undefined;
}
/** The same for a way as wide as a body. */
function across(o: DeckObstacle, from: Place, dx: number, dy: number) {
  let found: [number, number] | undefined;
  for (const side of [-0.25, 0, 0.25]) {
    const part = through(o, from.x - dy * side, from.y + dx * side, dx, dy);
    if (!part) continue;
    found = found
      ? [Math.min(found[0], part[0]), Math.max(found[1], part[1])]
      : part;
  }
  return found;
}
const crosses = (
  a: Point,
  b: Point,
  { a: c, b: d, halfWidthM }: DeckColliderSegment,
) => {
  const side = (p: Point, q: Point, r: Point) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  if (
    side(a, b, c) * side(a, b, d) <= 0 &&
    side(c, d, a) * side(c, d, b) <= 0 &&
    // On one line, but apart.
    (side(a, b, c) !== 0 || side(a, b, d) !== 0)
  )
    return true;
  const away = (p: Point, q: Point, r: Point) => {
    const x = r[0] - q[0],
      y = r[1] - q[1],
      t = Math.max(
        0,
        Math.min(
          1,
          ((p[0] - q[0]) * x + (p[1] - q[1]) * y) / (x * x + y * y || 1),
        ),
      );
    return Math.hypot(p[0] - q[0] - x * t, p[1] - q[1] - y * t);
  };
  return (
    Math.min(away(c, a, b), away(d, a, b), away(a, c, d), away(b, c, d)) <
    halfWidthM + 0.2
  );
};

/** Whether a solid thing of this height can be gone over at all. */
export const vaultableHeight = (topM: number | undefined): topM is number =>
  topM !== undefined &&
  topM >= VAULTABLE.lowestM - 1e-6 &&
  topM <= VAULTABLE.highestM + 1e-6;

/**
 * The way over what stands before a body, or undefined when there is none. The size of the
 * solid things decides, not what they are: high enough to be in the way, not above the chest,
 * not too deep, with free floor behind and no wall, railing, shut door or person on the way.
 * The server decides with this and the client asks the same question for its prompt.
 */
export function findVault(
  frame: DeckCollisionFrame,
  from: Place,
  /** Where the body wants to go: 0 looks along +Y, clockwise. */
  bearing: number,
  sprinting: boolean,
  people: Iterable<Place> = [],
  /** So much further away the obstacle may be: the server is a little behind the player. */
  slackM = 0,
): Vault | undefined {
  const lookX = Math.sin(bearing),
    lookY = Math.cos(bearing),
    reach = slackM + (sprinting ? REACH_M.leap : REACH_M.climb);
  const around = frame.obstacles.filter((o) => {
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    // The walking prompt scans the whole deck. Read coordinates directly
    // so distant obstacles cost no per-corner iterator or temporary pair.
    for (let i = 0; i < o.vertices.length; i++) {
      const point = o.vertices[i]!,
        x = point[0],
        y = point[1];
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return (
      from.x > x0 - 4 && from.x < x1 + 4 && from.y > y0 - 4 && from.y < y1 + 4
    );
  });
  // The side it goes over, and from it the direction.
  let best: { near: number; dx: number; dy: number } | undefined;
  for (const o of around) {
    if (!vaultableHeight(o.topM)) continue;
    const middle = o.vertices.reduce(
      (sum, [x, y]) => [
        sum[0] + x / o.vertices.length,
        sum[1] + y / o.vertices.length,
      ],
      [0, 0],
    );
    o.vertices.forEach((a, i) => {
      const b = o.vertices[(i + 1) % o.vertices.length]!,
        long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (long < 0.3) return;
      let dx = (b[1] - a[1]) / long,
        dy = (a[0] - b[0]) / long;
      if (dx * (middle[0]! - a[0]) + dy * (middle[1]! - a[1]) < 0) {
        dx = -dx;
        dy = -dy;
      }
      if (dx * lookX + dy * lookY < FACING) return;
      const near = (a[0] - from.x) * dx + (a[1] - from.y) * dy;
      if (near < 0.05 || near > reach || (best && best.near <= near)) return;
      if (!through(o, from.x, from.y, dx, dy)) return;
      best = { near, dx, dy };
    });
  }
  if (!best) return undefined;
  const way = (bend: number, quick: boolean) =>
    wayOver(frame, around, from, best!, bend, quick, people);
  // To the side it looks at first. The client asks along its own way, so both find the same.
  const side = best.dx * lookY - best.dy * lookX < -1e-6 ? -1 : 1;
  for (const quick of sprinting && best.near >= LEAP_RUN_M - slackM
    ? [true, false]
    : [false]) {
    if (!quick && best.near > REACH_M.climb + slackM) continue;
    // Beside a chair behind a counter, sooner than over both.
    let deep: Vault | undefined;
    for (const bend of BENDS) {
      const over = way(bend * side, quick);
      if (over && over.farM - over.nearM <= VAULTABLE.deepestM + 0.1)
        return over;
      deep ??= over;
    }
    if (deep) return deep;
  }
  return undefined;
}

/** One way over, or undefined where there is no room for it. */
function wayOver(
  frame: DeckCollisionFrame,
  around: readonly DeckObstacle[],
  from: Place,
  square: { near: number; dx: number; dy: number },
  bend: number,
  quick: boolean,
  people: Iterable<Place>,
): Vault | undefined {
  const c = Math.cos(bend),
    s = Math.sin(bend),
    dx = square.dx * c - square.dy * s,
    dy = square.dy * c + square.dx * s,
    near = square.near / c;
  // Everything on that way, as one thing.
  const way = around
    .flatMap((o) => {
      const part = across(o, from, dx, dy);
      return part && part[1] > 0 ? [{ o, part }] : [];
    })
    .sort((a, b) => a.part[0] - b.part[0]);
  let far = near,
    heightM = 0;
  const gone: { part: [number, number]; topM: number; runs?: true }[] = [];
  for (const { o, part } of way) {
    if (part[0] > far + GAP_M) break;
    // Too high, or a hole in the floor.
    if (o.topM === undefined || o.topM > VAULTABLE.highestM + 1e-6)
      return undefined;
    far = Math.max(far, part[1]);
    heightM = Math.max(heightM, o.topM);
    gone.push({ part, topM: o.topM, runs: o.runs });
  }
  const high = gone.filter(({ topM }) => topM > heightM - 0.05),
    highNearM = Math.min(...high.map(({ part }) => part[0])),
    highFarM =
      gone.every(({ runs }) => runs) && far - near <= VAULTABLE.deepestM
        ? highNearM + RAIL_M
        : Math.max(...high.map(({ part }) => part[1]));
  if (
    far - near > vaultableDepthM(heightM) / c + 1e-6 ||
    !vaultableHeight(heightM)
  )
    return undefined;
  const ownEdge = (id: string) =>
    id.startsWith("obstacle:") || around.some((o) => id.startsWith(`${o.id}:`));
  const length = far + VAULT_LANDING_M[quick ? "leap" : "climb"],
    to: [number, number] = [from.x + dx * length, from.y + dy * length];
  if (
    !canOccupyDeck(
      frame,
      { shipId: frame.shipId, deckId: frame.deckId, position: to },
      BODY_M,
    ) ||
    // Stairs and lifts are walked.
    (frame.pace &&
      (frame.pace(from.x, from.y) !== 1 || frame.pace(...to) !== 1)) ||
    frame.segments.some(
      (edge) => !ownEdge(edge.id) && crosses([from.x, from.y], to, edge),
    )
  )
    return undefined;
  for (const p of people)
    if (Math.hypot(p.x - to[0], p.y - to[1]) < PERSON_M) return undefined;
  return {
    fromX: from.x,
    fromY: from.y,
    toX: to[0],
    toY: to[1],
    nearM: near,
    farM: far,
    heightM,
    highNearM,
    highFarM,
    quick,
  };
}
