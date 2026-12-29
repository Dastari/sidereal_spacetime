/**
 * (#3025) Breaks a pane of glass into pieces round the place that was hit: numbers only. Tempered glass falls apart into
 * small blocks, laminated glass into long sheets that run away from the hit. All pieces together are the whole pane, without
 * gaps, so the same mesh shows it cracked, bursting and lying on the floor.
 */
export type GlassKind = "tempered" | "laminated";
export interface PaneShape {
  /** Half its width, and from which to which height it goes, in metres; the hit in the same measure. */
  half: number;
  low: number;
  high: number;
  hit: readonly [along: number, up: number];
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
  /** Another dice, 1 when it stays in the frame, 1 at the rim of its face, 1 on its narrow sides. */
  trait: Float32Array;
  indices: Uint32Array;
  count: number;
}
type Point = readonly [number, number];
export const GLASS_THICK_M = { tempered: 0.03, laminated: 0.014 } as const;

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

/** Small blocks in crooked rows, smallest where it was hit. */
function blocks(shape: PaneShape, roll: () => number): Point[][] {
  const wide = shape.half * 2,
    tall = shape.high - shape.low,
    size = Math.max(0.075, Math.sqrt((wide * tall) / shape.most)),
    columns = Math.ceil(wide / size),
    rows = Math.ceil(tall / size),
    grid = Array.from({ length: (columns + 1) * (rows + 1) }, (_, i): Point => {
      const c = i % (columns + 1),
        r = Math.floor(i / (columns + 1)),
        // Its border stays straight.
        x = c && c < columns ? c + (roll() - 0.5) * 0.62 : c,
        y = r && r < rows ? r + (roll() - 0.5) * 0.62 : r;
      return [
        -shape.half + (x * wide) / columns,
        shape.low + (y * tall) / rows,
      ];
    }),
    out: Point[][] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++) {
      const i = r * (columns + 1) + c,
        [p, q, s, t] = [
          grid[i]!,
          grid[i + 1]!,
          grid[i + columns + 2]!,
          grid[i + columns + 1]!,
        ],
        near = Math.hypot(p[0] - shape.hit[0], p[1] - shape.hit[1]) < 0.45;
      if (near || roll() < 0.12) out.push([p, q, s], [p, s, t]);
      else out.push([p, q, s, t]);
    }
  return out;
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

export function panePieces(shape: PaneShape): PanePieces {
  const roll = dice(shape.seed),
    cut = (shape.kind === "tempered" ? blocks : sheets)(shape, roll)
      .map((p) => clip(p, shape))
      .filter((p) => p.length > 2 && areaOf(p) > 1e-5)
      .slice(0, shape.most * 2),
    corners = cut.reduce((n, p) => n + p.length, 0),
    points = corners * 3 + cut.length,
    positions = new Float32Array(points * 3),
    normals = new Float32Array(points * 3),
    piece = new Float32Array(points * 4),
    trait = new Float32Array(points * 4),
    indices: number[] = [];
  const thick = GLASS_THICK_M[shape.kind] / 2;
  let at = 0;
  for (const p of cut) {
    const x = p.reduce((n, q) => n + q[0], 0) / p.length,
      y = p.reduce((n, q) => n + q[1], 0) / p.length,
      size = Math.sqrt(areaOf(p)),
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
        framed &&
        size < (shape.kind === "tempered" ? 0.2 : 0.62) &&
        Math.hypot(x - shape.hit[0], y - shape.hit[1]) > 0.35 &&
        roll() < (shape.kind === "tempered" ? 0.42 : 0.72) * (hung ? 0.6 : 1),
      put = (
        u: number,
        v: number,
        w: number,
        normal: readonly number[],
        rim: number,
        side: number,
      ) => {
        positions.set([u, v, w], at * 3);
        normals.set(normal, at * 3);
        piece.set([x, y, size, a], at * 4);
        trait.set([b, stays ? 1 : 0, rim, side], at * 4);
        return at++;
      },
      middle = put(x, y, thick, [0, 0, 1], 0, 0),
      face = p.map(([u, v]) => put(u, v, thick, [0, 0, 1], 1, 0)),
      rim = p.map(([u, v]) => {
        const d = Math.hypot(u - x, v - y) || 1,
          n = [(u - x) / d, (v - y) / d, 0];
        return [
          put(u, v, thick, n, 1, 1),
          put(u, v, -thick, n, 1, 1),
        ] as const;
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
    indices: Uint32Array.from(indices),
  };
}
