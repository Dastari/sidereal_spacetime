/** The holes in the hull of a lost ship, as they lie in its plan. */
import {
  hullEdgeDistance,
  hullSurfaceAt,
  type EvaShipModel,
  type P2,
} from "@sidereal/sim/eva";
import { noise } from "./torn-metal";

/** A hole through the whole hull. Places are x and minus y of the ship, metres. */
export interface Tear {
  readonly at: P2;
  /** Convex, all round. */
  readonly outline: readonly P2[];
  /** Beyond each side: x * p[0] + z * p[1] > p[2]. */
  readonly sides: readonly (readonly [number, number, number])[];
  readonly reach: number;
  /** Strips of one hole have the same number. */
  readonly hole: number;
  /** The crack across the back of the ship. */
  readonly crack?: true;
}
export function tear(at: P2, outline: readonly P2[], hole: number): Tear {
  return {
    ...{ at, outline, hole },
    reach: Math.max(
      ...outline.map(([x, z]) => Math.hypot(x - at[0], z - at[1])),
    ),
    sides: outline.map(([x, z], i) => {
      const [p, q] = outline[(i + 1) % outline.length]!,
        l = Math.hypot(p - x, q - z) || 1;
      let nx = (q - z) / l,
        nz = -(p - x) / l;
      if (nx * (at[0] - x) + nz * (at[1] - z) > 0) [nx, nz] = [-nx, -nz];
      return [nx, nz, nx * x + nz * z] as const;
    }),
  };
}
export const inTear = ({ sides }: Tear, x: number, z: number, more = 0) =>
  sides.every(([p, q, d]) => x * p + z * q <= d + more);

/** Whether nothing that has to stay is this near to a place: a gun, a dish, an outer door. */
type Free = (x: number, y: number, reach: number) => boolean;

/** The holes near a place, quickly: a large ship has a hundred strips, and most places are near none. */
export function tearsNear(tears: readonly Tear[], within: number) {
  const CELL = 2,
    cells = new Map<number, Tear[]>(),
    key = (i: number, j: number) => i * 4096 + j,
    none: readonly Tear[] = [];
  for (const one of tears) {
    const {
        at: [x, z],
      } = one,
      far = one.reach + within,
      [a, b, c, d] = [x - far, x + far, z - far, z + far].map((n) =>
        Math.floor(n / CELL),
      ) as [number, number, number, number];
    for (let i = a; i <= b; i++)
      for (let j = c; j <= d; j++) {
        const known = cells.get(key(i, j));
        if (known) known.push(one);
        else cells.set(key(i, j), [one]);
      }
  }
  return (x: number, z: number) =>
    cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? none;
}

/** The seams between the plates of a hull lie so far apart, and in between is a rib. */
const SEAM_M = 1,
  HALF_SEAM_M = 0.5;
/** Numbers of the holes that no piece flew out of. */
const RIP = 100,
  CRACK = 200,
  BITE = 300;
const seam = (v: number, step: number) => Math.round(v / step) * step;

/**
 * Metal tears along its seams. A hole is a row of strips across, each one plate wide: some end straight on a
 * seam, some are ripped off slantwise, and the first and the last run out in a point.
 */
function gash(
  [x, z]: Readonly<P2>,
  [halfLong, halfWide]: Readonly<P2>,
  /** Its long way is that of x. */
  acrossShip: boolean,
  seed: number,
  free: Free,
): Tear[] {
  const place = (u: number, v: number): P2 => (acrossShip ? [u, v] : [v, u]),
    [mu, mv] = acrossShip ? [x, z] : [z, x],
    count = Math.max(3, Math.round((2 * halfLong) / SEAM_M)),
    from = seam(mu - (count * SEAM_M) / 2, SEAM_M),
    all: Tear[] = [];
  let middle = mv;
  /** Its two edges at each seam across it. */
  const rows = Array.from({ length: count + 1 }, (_, i) => {
    const end = i === 0 || i === count,
      n = seed * 13.7 + i;
    if (i > 1) middle += (noise(n + 3) - 0.5) * halfWide * 0.75;
    const wide = (k: number) =>
      halfWide * (end ? 0.06 + 0.2 * noise(k) : 0.6 + 0.65 * noise(k));
    return {
      // A point reaches some way into the next plate.
      u: from + i * SEAM_M + (end ? (i ? 1 : -1) * 0.45 * noise(n + 7) : 0),
      low: middle - wide(n + 11),
      high: middle + wide(n + 17),
    };
  });
  for (let i = 0; i < count; i++) {
    const [a, b] = [rows[i]!, rows[i + 1]!],
      n = seed * 7.3 + i * 5,
      end = i === 0 || i === count - 1,
      // One side of a strip after the other: along a seam, or slantwise from corner to corner.
      side = (p: number, q: number, salt: number, way: -1 | 1): [P2, number] =>
        !end && noise(n + salt) > 0.4
          ? [
              Array(2).fill(seam((p + q) / 2, HALF_SEAM_M)) as [number, number],
              way,
            ]
          : [[p, q], way],
      um = (a.u + b.u) / 2,
      vm = (a.low + a.high + b.low + b.high) / 4,
      open = (v: number) =>
        [-0.35, 0.35].every((w) => {
          const [px, pz] = place(um + w, v);
          return free(px, -pz, 0.2);
        });
    if (!open(vm)) continue;
    const [low, high] = [
      side(a.low, b.low, 1, -1),
      side(a.high, b.high, 2, 1),
    ].map(([ends, way]) => {
      // As far as it may go.
      let far = Math.max(0.1, ...ends.map((v) => (v - vm) * way));
      for (let d = 0.25; d < far + 0.25; d += 0.25)
        if (!open(vm + way * Math.min(d, far))) {
          far = Math.max(0.1, d - 0.25);
          break;
        }
      return ends.map(
        (v) => vm + way * Math.min(far, Math.max(0.05, (v - vm) * way)),
      ) as [number, number];
    }) as [P2, P2];
    all.push(
      tear(
        place(um, vm),
        [
          // Into each other a little, or a hair of the hull would stay between two strips.
          place(a.u - 0.02, low[0]),
          place(b.u + 0.02, low[1]),
          place(b.u + 0.02, high[1]),
          place(a.u - 0.02, high[0]),
        ],
        seed,
      ),
    );
  }
  return all;
}
/** From one hole to the next: along a seam, and round the corner of a plate along the other one. */
function rip([ax, az]: P2, [bx, bz]: P2, seed: number, free: Free): Tear[] {
  const all: Tear[] = [],
    corner: P2 = [seam(bx, HALF_SEAM_M), seam(az, HALF_SEAM_M)];
  for (const [leg, [from, to]] of (
    [
      [[ax, corner[1]], corner],
      [corner, [corner[0], bz]],
    ] as const
  ).entries()) {
    const l = Math.hypot(to[0] - from[0], to[1] - from[1]),
      count = Math.max(1, Math.round(l / 1.2));
    if (l < 0.3) continue;
    const [dx, dz] = [(to[0] - from[0]) / l, (to[1] - from[1]) / l],
      wide = (i: number, side: number) =>
        0.12 + 0.42 * noise(seed * 3 + leg * 11 + i * 2 + side);
    for (let i = 0; i < count; i++) {
      const [s, t] = [(i / count) * l - 0.03, ((i + 1) / count) * l + 0.03],
        at = (d: number, w: number): P2 => [
          from[0] + dx * d - dz * w,
          from[1] + dz * d + dx * w,
        ],
        m = at((s + t) / 2, 0);
      if (!free(m[0], -m[1], 0.6)) continue;
      all.push(
        tear(
          m,
          [
            at(s, wide(i, 0)),
            at(t, wide(i + 1, 0)),
            at(t, -wide(i + 1, 1)),
            at(s, -wide(i, 1)),
          ],
          seed,
        ),
      );
    }
  }
  return all;
}

/** The holes of one design, always the same: where pieces broke off, the crack, and bites out of the edge. */
export function tearsOf(
  hull: EvaShipModel,
  pieces: readonly { at: P2; half: P2; angle: number }[],
  /** Nothing that moves by itself may stand here: a gun, a dish. */
  clear: (x: number, y: number, reach: number) => boolean,
): readonly Tear[] {
  // The hull holds round its outer doors: they are the way into the wreck, and would hang in the air.
  const free: Free = (x, y, reach) =>
    clear(x, y, reach) &&
    !hull.entries.some(
      ({ hatch }) => Math.hypot(hatch[0] - x, hatch[1] - y) < reach + 0.9,
    );
  const R = hull.radiusM,
    tears = pieces.flatMap(({ at: [x, y], half, angle }, i) =>
      // Longer than the piece that flew off: the metal beside it is torn as well.
      gash(
        ...([
          [x, -y],
          [half[0] * 1.35, half[1] * 0.95],
        ] as const),
        ...([Math.abs(Math.cos(angle)) > 0.7, i + 1, free] as const),
      ),
    );
  // Two or three of them are one long tear.
  const joined = new Set<number>();
  for (const [i, { at: a }] of pieces.entries()) {
    if (joined.size >= Math.ceil(pieces.length / 3)) break;
    const [next] = [...pieces.entries()]
      .filter(([j]) => j > i && !joined.has(j))
      .map(([j, { at: b }]) => ({
        ...{ j, b },
        far: Math.hypot(a[0] - b[0], a[1] - b[1]),
      }))
      .sort((p, q) => p.far - q.far);
    if (!next || next.far > R * 0.75) continue;
    joined.add(next.j);
    tears.push(...rip([a[0], -a[1]], [next.b[0], -next.b[1]], RIP + i, free));
  }
  // The crack: from side to side, in short pieces that do not follow each other straight.
  const back = [0.16, -0.1, 0.27, -0.24, 0.05]
    .map((share) => {
      const y = share * R,
        inside = Array.from(
          { length: 81 },
          (_, i) => ((i - 40) / 40) * R,
        ).filter((x) => hullSurfaceAt(hull, [x, y]) !== undefined);
      return { y, from: inside[0] ?? 0, to: inside.at(-1) ?? 0 };
    })
    .filter(({ from, to }) => to > from);
  const line =
    back.find(({ y, from, to }) =>
      [0.15, 0.4, 0.6, 0.85].every((u) => free(from + (to - from) * u, y, 0.4)),
    ) ?? back[0];
  if (line) {
    const wide = Math.min(1.25, 0.34 + R * 0.032),
      from = line.from - 0.8,
      to = line.to + 0.8,
      count = Math.max(
        4,
        Math.round((to - from) / Math.min(2.6, 1.1 + R * 0.06)),
      ),
      joint = (i: number) => [
        from + ((to - from) * i) / count,
        -line.y + (noise(i + 511) - 0.5) * wide * 3.4,
        // Narrow here and there, wide at the ends.
        wide * (0.28 + 0.75 * noise(i + 523)) * (i < 1 || i >= count ? 1.5 : 1),
      ];
    // What still holds the two halves together.
    const holds = 1 + Math.floor(noise(R) * (count - 2));
    for (let i = 0; i < count; i++) {
      if (i === holds) continue;
      const [ax, az, a] = joint(i) as [number, number, number],
        [bx, bz, b] = joint(i + 1) as [number, number, number];
      if (!free((ax + bx) / 2, -(az + bz) / 2, wide)) continue;
      tears.push({
        ...tear(
          [(ax + bx) / 2, (az + bz) / 2],
          [
            [ax - 0.02, az - a / 2],
            [bx + 0.02, bz - b / 2],
            [bx + 0.02, bz + b / 2],
            [ax - 0.02, az + a / 2],
          ],
          CRACK + i,
        ),
        crack: true,
      });
    }
  }
  // Bites, which change the outline of the ship.
  const bites = R < 9 ? 3 : R < 20 ? 4 : 6,
    taken: { x: number; y: number; size: number }[] = [],
    found: Tear[] = [];
  for (let i = 0; i < 240 && taken.length < bites; i++) {
    const way = noise(i + 601) * Math.PI * 2,
      far = hullEdgeDistance(hull, [
        Math.sin(way) * R * 1.4,
        Math.cos(way) * R * 1.4,
      ]);
    if (!far) break;
    const [x, y] = far.point,
      size =
        Math.min(3.4, Math.max(0.85, R * 0.15)) * (0.75 + 0.6 * noise(i + 613));
    if (
      !free(x, y, size * (i < 120 ? 1.1 : 0.7)) ||
      taken.some(
        (o) => Math.hypot(o.x - x, o.y - y) < (o.size + size) * 0.95,
      ) ||
      tears.some(
        (o) => Math.hypot(o.at[0] - x, o.at[1] + y) < (o.reach + size) * 0.8,
      )
    )
      continue;
    const [nx, nz] = [x / R, y / R];
    taken.push({ x, y, size });
    found.push(
      ...gash(
        // Rather long than deep, and more of it on the hull than beside it.
        ...([[x - nx * size * 0.2, -(y - nz * size * 0.2)]] as const),
        ...([[size * 1.05, size * 0.66]] as const),
        ...([Math.abs(nz) > Math.abs(nx), BITE + i, free] as const),
      ),
    );
  }
  return [...tears, ...found];
}
/** Each hole as a whole: its middle, and how far it reaches from there. */
export function wholeHoles(tears: readonly Tear[]) {
  const found = new Map<number, { outline: P2[]; crack?: true }>();
  for (const { hole, outline, crack } of tears) {
    const known = found.get(hole);
    if (known) known.outline.push(...outline);
    else found.set(hole, { outline: [...outline], ...(crack && { crack }) });
  }
  return [...found.values()].map(({ outline, crack }) => {
    const middle = (k: 0 | 1) =>
        outline.reduce((sum, p) => sum + p[k], 0) / outline.length,
      at: P2 = [middle(0), middle(1)];
    return {
      ...{ at, outline, crack },
      reach: Math.max(
        ...outline.map(([x, z]) => Math.hypot(x - at[0], z - at[1])),
      ),
    };
  });
}
