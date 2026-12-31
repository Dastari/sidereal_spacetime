/**
 * (#3025) Breaks a pane of glass into pieces round the place that was hit: numbers only. Tempered glass falls apart into
 * small crooked blocks, laminated glass into long sheets that run away from the hit. All pieces together are the whole pane, without
 * gaps, so the same mesh shows it cracked, bursting and lying on the floor.
 * (#3338) Of a screen only thin splinters jump off round the hit: the rest of it stays, dark and cracked, where it hangs.
 */
export type GlassKind = "tempered" | "laminated" | "screen";
export interface PaneShape {
  /** Half its width, and from which to which height it goes, in metres; the hit in the same measure. */
  half: number;
  low: number;
  high: number;
  hit: readonly [along: number, up: number];
  /** Its lower and upper edge climb by this much for each metre along it: beside a stair. */
  slope?: number;
  kind: GlassKind;
  /** The most pieces. */
  most: number;
  seed: number;
}
export interface PanePieces {
  positions: Float32Array;
  normals: Float32Array;
  /** Middle along and up, its size, a dice. */
  piece: Float32Array;
  /** Another dice, 1 when it stays in the frame, 2 for a spark or else minus how far out its furthest corner is, 1 at the rim of its face, 1 on its narrow sides. */
  trait: Float32Array;
  /** Those that stay in the frame come first. */
  indices: Uint32Array;
  /** So many of the indices belong to what stays. */
  staying: number;
  count: number;
}
type Point = readonly [number, number];
export const GLASS_THICK_M = {
  tempered: 0.03,
  laminated: 0.014,
  screen: 0.004,
} as const;
/** So far round the hit a screen loses its splinters, and so many sparks jump out of it. */
export const SPLINTER_M = 0.2;
const SPARKS = 14;

function dice(seed: number) {
  let a = Math.imul(seed + 1, 0x9e3779b1) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** What of a convex piece lies in the pane. */
function clip(points: Point[], { half, low, high }: PaneShape) {
  let out = points;
  for (const [axis, sign, end] of [
    [0, 1, half],
    [0, -1, half],
    [1, 1, high],
    [1, -1, -low],
  ] as const) {
    const from = out;
    out = [];
    for (let i = 0; i < from.length; i++) {
      const a = from[i]!,
        b = from[(i + 1) % from.length]!,
        p = end - sign * a[axis],
        q = end - sign * b[axis];
      if (p >= 0) out.push(a);
      if (p * q < 0) {
        const t = p / (p - q);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    if (out.length < 3) return [];
  }
  return out;
}
const areaOf = (p: readonly Point[]) =>
  Math.abs(
    p.reduce((sum, a, i) => {
      const b = p[(i + 1) % p.length]!;
      return sum + a[0] * b[1] - b[0] * a[1];
    }, 0),
  ) / 2;

/** How far apart the middles of two blocks lie: a third where it was hit of what it is far away from there. */
const APART = { near: 0.34, farM: 1.1 };
/** Small blocks of any shape, smallest where it was hit: each is all that lies nearer to its middle than to any other. */
function blocks(shape: PaneShape, roll: () => number): Point[][] {
  const wide = shape.half * 2,
    tall = shape.high - shape.low,
    size = Math.max(0.085, 1.12 * Math.sqrt((wide * tall) / shape.most)),
    apart = (x: number, y: number) =>
      size *
      (APART.near +
        (1 - APART.near) *
          Math.min(
            1,
            Math.hypot(x - shape.hit[0], y - shape.hit[1]) / APART.farM,
          )),
    /** The middles in boxes as wide as the largest distance, with a border of empty ones. */
    BORDER = 3,
    columns = Math.ceil(wide / size) + 2 * BORDER,
    boxes: Point[][] = Array.from(
      { length: columns * (Math.ceil(tall / size) + 2 * BORDER) },
      () => [],
    ),
    boxOf = (x: number, y: number) =>
      (Math.floor((y - shape.low) / size) + BORDER) * columns +
      Math.floor((x + shape.half) / size) +
      BORDER,
    middles: Point[] = [];
  for (let tries = 0; tries < shape.most * 9; tries++) {
    if (middles.length === shape.most) break;
    // Every third throw goes near the hit, where there is room for many.
    const close = tries % 3 === 0,
      turn = roll() * 2 * Math.PI,
      out = Math.sqrt(roll()) * APART.farM,
      x = close ? shape.hit[0] + Math.cos(turn) * out : (roll() - 0.5) * wide,
      y = close
        ? shape.hit[1] + Math.sin(turn) * out
        : shape.low + roll() * tall;
    if (Math.abs(x) >= shape.half || y <= shape.low || y >= shape.high)
      continue;
    const least = apart(x, y);
    const box = boxOf(x, y);
    let free = true;
    for (let j = -1; j <= 1 && free; j++)
      for (let i = -1; i <= 1 && free; i++)
        for (const p of boxes[box + j * columns + i]!)
          if ((p[0] - x) ** 2 + (p[1] - y) ** 2 < least * least) free = false;
    if (!free) continue;
    boxes[box]!.push([x, y]);
    middles.push([x, y]);
  }
  return middles.map(([x, y]) => {
    let cell: Point[] = [
      [-shape.half, shape.low],
      [shape.half, shape.low],
      [shape.half, shape.high],
      [-shape.half, shape.high],
    ];
    const near: Point[] = [],
      box = boxOf(x, y);
    for (let j = -BORDER; j <= BORDER; j++)
      for (let i = -BORDER; i <= BORDER; i++) {
        const row = Math.floor(box / columns) + j,
          column = (box % columns) + i;
        if (row >= 0 && column >= 0 && column < columns)
          near.push(...(boxes[row * columns + column] ?? []));
      }
    const from = (list: readonly Point[]) =>
      list
        .map(([p, q]) => [p - x, q - y, (p - x) ** 2 + (q - y) ** 2] as const)
        .filter(([, , far]) => far > 0)
        .sort((a, b) => a[2] - b[2]);
    // Few pieces on a large pane may have a neighbour that is further away than these boxes.
    const others = from(middles.length < 60 ? middles : near);
    for (const [dx, dy, far] of others) {
      // Who is twice as far away as the last corner takes nothing more.
      if (
        far >
        4 * Math.max(...cell.map(([p, q]) => (p - x) ** 2 + (q - y) ** 2))
      )
        break;
      const before = cell;
      cell = [];
      for (let i = 0; i < before.length; i++) {
        const a = before[i]!,
          b = before[(i + 1) % before.length]!,
          p = far / 2 - (a[0] - x) * dx - (a[1] - y) * dy,
          q = far / 2 - (b[0] - x) * dx - (b[1] - y) * dy;
        if (p >= 0) cell.push(a);
        if (p * q < 0) {
          const t = p / (p - q);
          cell.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
      }
    }
    return cell;
  });
}
/** Long pieces between cracks that run out from the hit, cut across here and there. */
function sheets(shape: PaneShape, roll: () => number): Point[][] {
  const far = Math.hypot(shape.half * 2, shape.high - shape.low) * 1.5,
    rings = [
      0, 0.05, 0.13, 0.26, 0.45, 0.72, 1.08, 1.55, 2.2, 3.1, 4.4, 6.4, 9.5,
    ],
    spokes = 13,
    turn = Array.from({ length: spokes }, (_, i) => i + 0.62 * (roll() - 0.5)),
    // Cracks wander a little on their way.
    wander = turn.map(() => rings.map(() => (roll() - 0.5) * 0.16)),
    reach = turn.map(() => rings.map(() => 0.82 + 0.36 * roll())),
    at = (spoke: number, ring: number): Point => {
      const s = ((spoke % spokes) + spokes) % spokes,
        a =
          (((spoke < spokes ? turn[s]! : turn[s]! + spokes) +
            (ring > 1 ? wander[s]![ring]! : 0)) /
            spokes) *
          2 *
          Math.PI,
        r = rings[ring]! * (ring ? reach[s]![ring]! : 0);
      return [shape.hit[0] + Math.cos(a) * r, shape.hit[1] + Math.sin(a) * r];
    },
    out: Point[][] = [];
  for (let s = 0; s < spokes; s++) {
    let from = 0;
    for (let ring = 1; ring < rings.length; ring++) {
      const last = ring === rings.length - 1 || rings[ring]! > far;
      // Some run on into the next ring: longer sheets.
      if (!last && ring > 2 && roll() < 0.4) continue;
      const a = at(s, from),
        b = at(s, ring),
        c = at(s + 1, ring),
        d = at(s + 1, from),
        // The rings between belong to the outline of the neighbours too.
        left = [],
        right = [];
      for (let k = from + 1; k < ring; k++) {
        left.push(at(s, k));
        right.unshift(at(s + 1, k));
      }
      const whole = [a, ...left, b, c, ...right, ...(from ? [d] : [])];
      if (ring > 4 && roll() < 0.7) {
        // Large ones break once more, slantwise.
        out.push([a, ...left, b, c], [a, c, ...right, ...(from ? [d] : [])]);
      } else out.push(whole);
      from = ring;
      if (last) break;
    }
  }
  return out;
}

/** Thin and long, like needles: they point away from the hit. */
function splinters(shape: PaneShape, roll: () => number): Point[][] {
  const out: Point[][] = [];
  for (let i = 0, n = Math.min(34, shape.most); i < n; i++) {
    const turn = ((i + roll()) / n) * 2 * Math.PI * 3,
      from = SPLINTER_M * (0.05 + 0.75 * roll() * roll()),
      long = 0.03 + 0.07 * roll(),
      wide = 0.006 + 0.016 * roll(),
      [c, s] = [Math.cos(turn), Math.sin(turn)],
      at = (u: number, v: number): Point => [
        shape.hit[0] + c * u - s * v,
        shape.hit[1] + s * u + c * v,
      ];
    out.push([
      at(from, -wide * roll()),
      at(from + long, 0),
      at(from + long * (0.2 + 0.3 * roll()), wide),
    ]);
  }
  for (let i = 0; i < SPARKS; i++) {
    const [u, v] = [(roll() - 0.5) * 0.12, (roll() - 0.5) * 0.12],
      [x, y] = [shape.hit[0] + u, shape.hit[1] + v];
    out.push([
      [x - 0.004, y - 0.004],
      [x + 0.004, y - 0.004],
      [x + 0.004, y + 0.018],
      [x - 0.004, y + 0.018],
    ]);
  }
  return out;
}
const CUTS = { tempered: blocks, laminated: sheets, screen: splinters };

export function panePieces(shape: PaneShape): PanePieces {
  const roll = dice(shape.seed),
    screen = shape.kind === "screen",
    slope = shape.slope ?? 0,
    cut = CUTS[shape.kind](shape, roll)
      .map((p) => (screen ? p : clip(p, shape)))
      .filter((p) => p.length > 2 && areaOf(p) > 1e-5)
      .slice(0, shape.most * 2),
    corners = cut.reduce((n, p) => n + p.length, 0),
    points = corners * 3 + cut.length,
    positions = new Float32Array(points * 3),
    normals = new Float32Array(points * 3),
    piece = new Float32Array(points * 4),
    trait = new Float32Array(points * 4),
    teeth: number[] = [],
    others: number[] = [];
  const thick = GLASS_THICK_M[shape.kind] / 2;
  let at = 0;
  for (const [place, p] of cut.entries()) {
    const x = p.reduce((n, q) => n + q[0], 0) / p.length,
      y = p.reduce((n, q) => n + q[1], 0) / p.length,
      size = Math.sqrt(areaOf(p)),
      reach = Math.max(...p.map(([u, v]) => Math.hypot(u - x, v - y))),
      a = roll(),
      b = roll(),
      framed = p.some(
        ([u, v]) =>
          shape.half - Math.abs(u) < 1e-4 ||
          v - shape.low < 1e-4 ||
          shape.high - v < 1e-4,
      ),
      hung = Math.max(...p.map(([, v]) => v)) > shape.high - 1e-4,
      // Teeth in the frame: small ones, fewer above, where their weight pulls them out.
      stays =
        !screen &&
        framed &&
        size < (shape.kind === "tempered" ? 0.2 : 0.62) &&
        Math.hypot(x - shape.hit[0], y - shape.hit[1]) > 0.35 &&
        roll() < (shape.kind === "tempered" ? 0.42 : 0.72) * (hung ? 0.6 : 1),
      sparks = screen && place >= cut.length - SPARKS,
      indices = stays ? teeth : others,
      put = (
        u: number,
        v: number,
        w: number,
        normal: readonly number[],
        rim: number,
        side: number,
      ) => {
        positions.set([u, v + slope * u, w], at * 3);
        normals.set(normal, at * 3);
        piece.set([x, y + slope * x, size, a], at * 4);
        trait.set([b, stays ? 1 : sparks ? 2 : -reach, rim, side], at * 4);
        return at++;
      },
      middle = put(x, y, thick, [0, 0, 1], 0, 0),
      face = p.map(([u, v]) => put(u, v, thick, [0, 0, 1], 1, 0)),
      rim = p.map(([u, v]) => {
        const d = Math.hypot(u - x, v - y) || 1,
          n = [(u - x) / d, (v - y) / d, 0];
        return [put(u, v, thick, n, 1, 1), put(u, v, -thick, n, 1, 1)] as const;
      });
    for (let i = 0; i < p.length; i++) {
      const j = (i + 1) % p.length;
      indices.push(middle, face[i]!, face[j]!);
      indices.push(
        rim[i]![0],
        rim[i]![1],
        rim[j]![1],
        rim[i]![0],
        rim[j]![1],
        rim[j]![0],
      );
    }
  }
  return {
    ...{ positions, normals, piece, trait, count: cut.length },
    indices: Uint32Array.from([...teeth, ...others]),
    staying: teeth.length,
  };
}
