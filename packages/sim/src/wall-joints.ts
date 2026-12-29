/**
 * Where walls meet (#3014). Walls stand on the edges of tiles; each point where some of them
 * meet is solved once, for ships, stations and the ship builder alike:
 *
 * - One thing owns the point: what stands there already (the lining of the hull, a door post),
 *   or else a post. Walls that go on straight, or into the frame of a door, need none.
 * - Every wall stops at the face of the owner. Nothing lies in anything else, and no two
 *   faces share a plane. Before a slanted face a small wedge closes what is left.
 * - A post stands out a little from its walls on all sides, and is as high as the highest.
 *
 * Pure and for the eye only: collision, doors, sight and rooms never read it.
 */
export type JointPoint = readonly [number, number];
export type JointOutline = readonly JointPoint[];
/** What a wall looks like. Two walls in one line are one wall only when they look the same. */
export interface JointWall {
  id: string;
  a: JointPoint;
  b: JointPoint;
  look: string;
  /** Its frame owns both of its ends, where a wall comes straight at it. */
  door?: boolean;
  /** Half of its depth, and its height. Any unit, the same for everything. */
  half: number;
  top: number;
}
export type JointKind = "end" | "corner" | "tee" | "cross" | "change";
export interface JointPost {
  key: string;
  at: JointPoint;
  kind: JointKind;
  /** From its middle to its faces. */
  half: number;
  /** Turns left. */
  outline: JointOutline;
  /** Of the highest wall that meets here. */
  top: number;
  walls: readonly string[];
}
export interface JointRun {
  /** The walls it is made of, from `a` to `b`. */
  walls: readonly string[];
  a: JointPoint;
  b: JointPoint;
  look: string;
  door: boolean;
  half: number;
  top: number;
  /** So much is taken off at `a` and at `b`; less than nothing makes it longer. */
  start: number;
  end: number;
  /** Does all of its end lie against something at `a` and at `b`? Then nobody sees it. */
  closed: readonly [boolean, boolean];
  /** Closes the rest before a slanted face, at `a` and at `b`. */
  wedges: readonly [JointOutline | undefined, JointOutline | undefined];
}
export interface WallJoints {
  posts: ReadonlyMap<string, JointPost>;
  runs: readonly JointRun[];
  /** Walls that lie on another one: it is drawn, and they are not. A plan should have none. */
  doubles: readonly { id: string; on: string }[];
}
export interface JointRules {
  /** How far a post stands out from its walls. */
  proud: number;
  /** So far from its point a wall may stop, or go on, to meet a solid thing. */
  reach: number;
}

const EPS = 1e-6;
const near = (a: number, b: number) => Math.abs(a - b) < EPS;
export const jointKey = ([x, y]: JointPoint) =>
  `${Math.round(x * 1e4) / 1e4 + 0},${Math.round(y * 1e4) / 1e4 + 0}`;
const wayOf = (a: JointPoint, b: JointPoint): JointPoint => {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
};
const cross = (a: JointPoint, b: JointPoint) => a[0] * b[1] - a[1] * b[0];
const along = (p: JointPoint, a: JointPoint, way: JointPoint) =>
  (p[0] - a[0]) * way[0] + (p[1] - a[1]) * way[1];

interface Piece extends JointWall {
  /** The wall of the plan that it is a part of. */
  of: string;
}
/** Walls end where another one touches them, so that every meeting is a meeting of ends. */
function split(walls: readonly JointWall[]): Piece[] {
  const tips = walls.flatMap(({ a, b }) => [a, b]);
  return walls.flatMap((wall) => {
    const { a, b } = wall,
      long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (long < EPS) return [];
    const way = wayOf(a, b),
      cuts = new Set([0, long]),
      add = (s: number) => {
        if (s > EPS && s < long - EPS && ![...cuts].some((c) => near(c, s)))
          cuts.add(s);
      };
    // The frame of a door is one thing.
    if (!wall.door) {
      for (const p of tips)
        if (near(cross([p[0] - a[0], p[1] - a[1]], way), 0))
          add(along(p, a, way));
      for (const other of walls) {
        if (other === wall || other.door) continue;
        const by = [other.b[0] - other.a[0], other.b[1] - other.a[1]] as const,
          turn = cross(way, by);
        if (near(turn, 0)) continue;
        const to = [other.a[0] - a[0], other.a[1] - a[1]] as const,
          s = cross(to, by) / turn,
          t = cross(to, way) / turn;
        if (t > EPS && t < 1 - EPS) add(s);
      }
    }
    const at = [...cuts].sort((p, q) => p - q),
      point = (s: number): JointPoint =>
        s === 0 ? a : s === long ? b : [a[0] + way[0] * s, a[1] + way[1] * s];
    return at.slice(1).map((s, i) => ({
      ...wall,
      id: at.length > 2 ? `${wall.id}#${i}` : wall.id,
      of: wall.id,
      a: point(at[i]!),
      b: point(s),
    }));
  });
}

/** How far an outline is from a point, and in which direction it is nearest. */
function nearest(outline: JointOutline, at: JointPoint) {
  let inside = false,
    off = Infinity,
    to: JointPoint = at;
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length]!,
      [dx, dy] = [q[0] - p[0], q[1] - p[1]],
      long = dx * dx + dy * dy,
      t = long ? ((at[0] - p[0]) * dx + (at[1] - p[1]) * dy) / long : 0,
      f = Math.min(1, Math.max(0, t)),
      spot = [p[0] + dx * f, p[1] + dy * f] as const,
      d = Math.hypot(spot[0] - at[0], spot[1] - at[1]);
    if (d < off) [off, to] = [d, spot];
    if (
      p[1] > at[1] !== q[1] > at[1] &&
      at[0] < p[0] + (dx * (at[1] - p[1])) / dy
    )
      inside = !inside;
  });
  return { off: inside ? 0 : off, to };
}
const covers = (outline: JointOutline, at: JointPoint) =>
  nearest(outline, at).off < EPS;
/** Does the wall that leaves `at` begin at this? Then it covers the point, or it stands
 * right behind it, and the gap is closed. */
function standsAt(
  outline: JointOutline,
  at: JointPoint,
  way: JointPoint,
  reach: number,
) {
  const { off, to } = nearest(outline, at);
  return off < EPS || (off < reach && along(to, at, way) < -off * 0.7);
}

/** How far solid things reach along a wall from `at`, at one place across it: those that
 * stand at its beginning, and what joins on to them. No wall is seen in a gap thinner than half of it. */
function face(
  solids: readonly { outline: JointOutline; first: boolean }[],
  at: JointPoint,
  way: JointPoint,
  across: number,
  gap: number,
) {
  let far = -Infinity;
  const rest: [number, number][] = [];
  for (const { outline, first } of solids) {
    let low = Infinity,
      high = -Infinity;
    outline.forEach((p, i) => {
      const q = outline[(i + 1) % outline.length]!,
        side = (v: JointPoint) =>
          cross(way, [v[0] - at[0], v[1] - at[1]]) - across,
        [s, t] = [side(p), side(q)];
      if (s > 0 === t > 0) return;
      const f = s / (s - t),
        u = along(
          [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f],
          at,
          way,
        );
      low = Math.min(low, u);
      high = Math.max(high, u);
    });
    if (first) far = Math.max(far, high);
    else if (high > low) rest.push([low, high]);
  }
  for (const [low, high] of rest.sort((p, q) => p[0] - q[0]))
    if (low < far + gap + 1e-3 && high > far) far = high;
  return far;
}
/** Where a wall that leaves `at` begins, and the wedge that closes a slant. */
function stop(
  everything: readonly JointOutline[],
  at: JointPoint,
  way: JointPoint,
  half: number,
  reach: number,
): { by: number; closed: boolean; wedge?: JointOutline } | undefined {
  const solids = everything.flatMap((outline) => {
      const first = standsAt(outline, at, way, reach);
      return first || nearest(outline, at).off < reach
        ? [{ outline, first }]
        : [];
    }),
    spots = new Set([-half + 1e-4, 0, half - 1e-4]);
  for (const { outline } of solids)
    for (const p of outline) {
      const v = cross(way, [p[0] - at[0], p[1] - at[1]]);
      for (const beside of [v - 1e-4, v + 1e-4])
        if (Math.abs(beside) < half && Math.abs(along(p, at, way)) < reach)
          spots.add(beside);
    }
  const line = [...spots]
      .sort((p, q) => p - q)
      .map((v) => [face(solids, at, way, v, half), v] as const),
    deep = Math.max(...line.map(([u]) => u));
  if (deep === -Infinity) return undefined;
  if (line.some(([u]) => u === -Infinity)) return { by: deep, closed: false };
  const level = line.map(([u, v]) => [Math.max(u, -reach), v] as const);
  // Less than this is no gap that anybody sees.
  if (level.every(([u]) => deep - u < half * 0.06))
    return { by: deep, closed: true };
  const place = ([u, v]: readonly [number, number]): JointPoint => [
    at[0] + way[0] * u - way[1] * v,
    at[1] + way[1] * u + way[0] * v,
  ];
  // Places in one line with their neighbours say nothing.
  const thin = (line: typeof level): typeof level => {
      const [p, q] = [line[0]!, line.at(-1)!],
        long = Math.hypot(q[0] - p[0], q[1] - p[1]),
        off = line.map(
          ([u, v]) =>
            Math.abs((q[0] - p[0]) * (v - p[1]) - (u - p[0]) * (q[1] - p[1])) /
            long,
        ),
        far = off.indexOf(Math.max(...off));
      return off[far]! < half * 0.01
        ? [p, q]
        : [...thin(line.slice(0, far + 1)), ...thin(line.slice(far)).slice(1)];
    },
    rim = thin(level);
  // Where the solid thing reaches as far as the wall does, there is nothing to close.
  const full = ([u]: readonly [number, number]) => deep - u < half * 0.01;
  while (rim.length > 2 && full(rim[0]!) && full(rim[1]!)) rim.shift();
  while (rim.length > 2 && full(rim.at(-1)!) && full(rim.at(-2)!)) rim.pop();
  return {
    by: deep,
    closed: true,
    wedge: [
      place([deep, rim[0]![1]]),
      place([deep, rim.at(-1)![1]]),
      ...rim
        .filter((p) => !full(p))
        .map(place)
        .reverse(),
    ],
  };
}

const square = ([x, y]: JointPoint, half: number): JointOutline => [
  [x - half, y - half],
  [x + half, y - half],
  [x + half, y + half],
  [x - half, y + half],
];

/** What is left of a post beside a solid thing: it ends at the face, like a wall. */
function beside(
  post: JointOutline,
  at: JointPoint,
  solids: readonly JointOutline[],
): JointOutline {
  let left = post;
  for (const outline of solids) {
    let best = -EPS,
      edge: readonly [JointPoint, JointPoint] | undefined;
    outline.forEach((p, i) => {
      const q = outline[(i + 1) % outline.length]!;
      if (near(p[0], q[0]) && near(p[1], q[1])) return;
      const off = -cross(wayOf(p, q), [at[0] - p[0], at[1] - p[1]]);
      if (off > best) [best, edge] = [off, [p, q]];
    });
    if (!edge) continue;
    const [p, q] = edge,
      way = wayOf(p, q),
      off = (v: JointPoint) => -cross(way, [v[0] - p[0], v[1] - p[1]]);
    const kept = left.flatMap((v, i): JointPoint[] => {
      const w = left[(i + 1) % left.length]!,
        [s, t] = [off(v), off(w)],
        f = s / (s - t);
      return [
        ...(s >= -EPS ? [v] : []),
        ...((s > EPS && t < -EPS) || (s < -EPS && t > EPS)
          ? [[v[0] + (w[0] - v[0]) * f, v[1] + (w[1] - v[1]) * f] as const]
          : []),
      ];
    });
    if (kept.length > 2) left = kept;
  }
  return left;
}

export function wallJoints(
  walls: readonly JointWall[],
  /** What stands there already and owns the points it covers: outlines, turning left. */
  solids: readonly JointOutline[],
  { proud, reach }: JointRules,
): WallJoints {
  const doubles: { id: string; on: string }[] = [],
    taken = new Map<string, Piece>(),
    /** The highest wall stays; of two that are equal, the first. */
    ranked = split(walls)
      .map((piece, i) => ({ piece, i }))
      .sort((p, q) => q.piece.top - p.piece.top || p.i - q.i);
  for (const { piece } of ranked) {
    const key = [jointKey(piece.a), jointKey(piece.b)].sort().join("|"),
      first = taken.get(key);
    if (!first) taken.set(key, piece);
    else if (!doubles.some((d) => d.id === piece.of && d.on === first.of))
      doubles.push({ id: piece.of, on: first.of });
  }
  const kept = new Set(taken.values()),
    pieces = ranked
      .filter(({ piece }) => kept.has(piece))
      .sort((p, q) => p.i - q.i)
      .map(({ piece }) => piece);

  const points = new Map<
    string,
    { at: JointPoint; ends: { piece: Piece; way: JointPoint }[] }
  >();
  for (const piece of pieces)
    for (const [p, q] of [
      [piece.a, piece.b],
      [piece.b, piece.a],
    ] as const) {
      const key = jointKey(p);
      let point = points.get(key);
      if (!point) points.set(key, (point = { at: p, ends: [] }));
      point.ends.push({ piece, way: wayOf(p, q) });
    }

  const posts = new Map<string, JointPost>(),
    /** Points where two equal walls go on in one line. */
    through = new Set<string>(),
    owned = (
      at: JointPoint,
      ends: readonly { piece: Piece; way: JointPoint }[],
    ) =>
      // What stands in the point itself, or so close behind a single wall that it goes on
      // to it.
      solids.some(
        (outline) =>
          covers(outline, at) ||
          (ends.length === 1 &&
            standsAt(outline, at, ends[0]!.way, ends[0]!.piece.half + proud)),
      );
  for (const [key, { at, ends }] of points) {
    if (owned(at, ends)) continue;
    const [p, q] = ends,
      line =
        ends.length === 2 &&
        near(p!.way[0] + q!.way[0], 0) &&
        near(p!.way[1] + q!.way[1], 0),
      alike =
        line &&
        !p!.piece.door &&
        !q!.piece.door &&
        p!.piece.look === q!.piece.look &&
        near(p!.piece.half, q!.piece.half) &&
        near(p!.piece.top, q!.piece.top);
    if (alike) through.add(key);
    if (alike || (line && (p!.piece.door || q!.piece.door))) continue;
    const half = Math.max(...ends.map(({ piece }) => piece.half)) + proud;
    posts.set(key, {
      key,
      at,
      kind:
        ends.length === 1
          ? "end"
          : line
            ? "change"
            : (["corner", "tee", "cross"] as const)[
                Math.min(ends.length, 4) - 2
              ]!,
      half,
      outline: beside(square(at, half), at, solids),
      top: Math.max(...ends.map(({ piece }) => piece.top)),
      walls: ends.map(({ piece }) => piece.of),
    });
  }

  const all = [...solids, ...[...posts.values()].map((post) => post.outline)],
    left = [...pieces],
    runs: JointRun[] = [];
  while (left.length) {
    const first = left.shift()!;
    let { a, b } = first;
    const made = [first.of],
      way = wayOf(a, b);
    for (let grown = !first.door; grown;) {
      grown = false;
      for (let i = 0; i < left.length; i++) {
        const { a: c, b: d, of, door } = left[i]!;
        if (door || !near(cross(way, wayOf(c, d)), 0)) continue;
        const [ka, kb, kc, kd] = [a, b, c, d].map(jointKey) as [
          string,
          string,
          string,
          string,
        ];
        if (through.has(kb) && (kb === kc || kb === kd)) {
          b = kb === kc ? d : c;
          made.push(of);
        } else if (through.has(ka) && (ka === kc || ka === kd)) {
          a = ka === kc ? d : c;
          made.unshift(of);
        } else continue;
        left.splice(i, 1);
        grown = true;
        break;
      }
    }
    const at = (p: JointPoint, by: JointPoint) => {
        const end = stop(all, p, by, first.half, reach);
        // A door beside a wall, and what stands too far off, leave the end where it is.
        return end && end.by > -(first.half + proud)
          ? end
          : { by: 0, closed: false };
      },
      [begins, ends] = [at(a, way), at(b, [-way[0], -way[1]])];
    runs.push({
      ...{ a, b, look: first.look, door: !!first.door },
      ...{ half: first.half, top: first.top },
      walls: [...new Set(made)],
      start: begins.by,
      end: ends.by,
      closed: [begins.closed, ends.closed],
      wedges: [begins.wedge, ends.wedge],
    });
  }
  return { posts, runs, doubles };
}

/** `count` equal parts of a length: a pattern stays whole, and no sliver is left at its end. */
export function evenParts(length: number, wanted: number): number[] {
  const count = Math.max(1, Math.round(length / wanted));
  return Array.from({ length: count }, () => length / count);
}
