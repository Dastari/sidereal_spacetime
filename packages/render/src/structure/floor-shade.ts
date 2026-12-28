/**
 * Soft shade on the floor along the walls. It begins at the face of the wall, runs
 * round every corner, follows a slanted hull and stays inside the rooms.
 */
import type { StructureInput } from "@sidereal/sim/structure/build";

type Pt = readonly [number, number];
export interface FloorShade {
  /** Plan metres, x and y of each corner. */
  points: number[];
  /** 0 to 1, one of each corner. */
  alphas: number[];
  indices: number[];
  /** How far its floor stands over the deck there, metres: a carpet covers what
   * is drawn on the deck itself. Nothing where there is no room. */
  over(x: number, y: number): number | undefined;
}
/** Metres from the line of a wall, and how dark it is there. A wall is about an
 * eighth thick on each side, with its fittings a little more. */
const STOPS = [
    [0.1, 0.56],
    [0.19, 0.56],
    [0.38, 0.29],
    [0.92, 0],
  ] as const,
  /** Across a doorway there is less of it. */
  DOORWAY = 0.35,
  /** From a full wall into an open way it fades over this many metres. */
  FADE_M = 0.8,
  /** Three layers of a carpet, see `floors.ts`. */
  CARPET = 0.44 / 16,
  FULL = 2 * Math.PI;

export interface ShadeWall {
  a: Pt;
  b: Pt;
  /** Whether there is a room on the left and on the right of a to b. */
  rooms: readonly [boolean, boolean];
  /** How dark it is in the middle of a door or an open way; nothing for a wall. */
  open?: number;
}
interface Way {
  angle: number;
  solid: boolean;
  left: boolean;
  right: boolean;
}
const at = ([x, y]: Pt) => `${x.toFixed(3)},${y.toFixed(3)}`,
  joint = (a: Pt, b: Pt) => [at(a), at(b)].sort().join("|"),
  turn = (angle: number) => ((angle % FULL) + FULL) % FULL;

function wallsOf({ rooms, edges, doors, volumes }: StructureInput) {
  const walls = new Map<string, ShadeWall>(),
    inside = (x: number, y: number) =>
      rooms.some(
        ({ rect: [x0, y0, x1, y1] }) => x > x0 && x < x1 && y > y0 && y < y1,
      );
  for (const { a, b, rooms: r } of edges)
    walls.set(joint(a, b), {
      a,
      b,
      rooms: [r[0] !== null, r[1] !== null],
    });
  for (const { a, b, rooms: r } of doors)
    walls.set(joint(a, b), {
      a,
      b,
      rooms: [r[0] !== null, r[1] !== null],
      open: DOORWAY,
    });
  // The hull goes round counter-clockwise: its rooms lie on the left.
  const outline = volumes.find((v) => v.rooms)?.outline ?? [];
  outline.forEach((from, i) => {
    const to = outline[(i + 1) % outline.length]!,
      [dx, dy] = [to[0] - from[0], to[1] - from[1]],
      long = Math.hypot(dx, dy),
      // Along the tiles in steps of one, as several rooms may lie on one side.
      steps =
        Math.min(Math.abs(dx), Math.abs(dy)) < 1e-6 ? Math.round(long) : 1;
    for (let k = 0; k < steps; k++) {
      const point = (t: number): Pt => [
          from[0] + (dx * t) / steps,
          from[1] + (dy * t) / steps,
        ],
        [a, b, m] = [point(k), point(k + 1), point(k + 0.5)];
      if (!inside(m[0] - (dy / long) * 0.3, m[1] + (dx / long) * 0.3)) continue;
      const key = joint(a, b);
      if (!walls.has(key)) walls.set(key, { a, b, rooms: [true, false] });
    }
  });
  return [...walls.values()];
}

/** The strips along walls and round their ends. `face`: how much further than on a
 * ship its panels stand off the line of a wall. */
export function shadeAlong(walls: readonly ShadeWall[], face = 0) {
  const points: number[] = [],
    alphas: number[] = [],
    indices: number[] = [],
    /** Two rows of corners, each as long as `STOPS`, and the strips between them. */
    strip = (rows: readonly (readonly Pt[])[], dark: readonly number[]) => {
      rows.forEach((row, r) => {
        const first = points.length / 2;
        row.forEach((p, s) => {
          points.push(p[0], p[1]);
          alphas.push(STOPS[s]![1] * dark[r]!);
          if (!r || !s) return;
          const n = row.length;
          // Where a strip fades out into an opening, the last point of
          // the previous row and both points of this row are clear.
          if (dark[r] || s < n - 1)
            indices.push(first + s - 1, first + s, first + s - n);
          indices.push(first + s - 1, first + s - n, first + s - 1 - n);
        });
      });
    },
    stops = STOPS.map(([d]) => d + face),
    /** At each end the ways the walls go from there, with a room on the left or right. */
    ends = new Map<string, Way[]>();
  for (const { a, b, rooms, open } of walls)
    for (const [p, q, left, right] of [
      [a, b, ...rooms],
      [b, a, rooms[1], rooms[0]],
    ] as const) {
      const way = {
          angle: turn(Math.atan2(q[1] - p[1], q[0] - p[0])),
          left,
          right,
          solid: open === undefined,
        },
        list = ends.get(at(p));
      if (list) list.push(way);
      else ends.set(at(p), [way]);
    }
  /** The next wall around the end of one, and how far it is; alone, the wall itself. */
  const next = (p: Pt, angle: number, side: 1 | -1) =>
    ends
      .get(at(p))!
      .map((way) => {
        const by = turn((way.angle - angle) * side);
        return { way, by: by < 1e-6 || by > FULL - 1e-6 ? FULL : by };
      })
      .reduce((a, b) => (b.by < a.by ? b : a));
  for (const { a, b, rooms, open } of walls) {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]),
      [ux, uy] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long],
      angle = Math.atan2(uy, ux);
    for (const side of [1, -1] as const) {
      if (!rooms[side > 0 ? 0 : 1]) continue;
      const // In a corner the shades of both walls meet on the line between them.
        mitre = (p: Pt, way: number, to: 1 | -1) => {
          const open = next(p, way, to).by;
          return open < Math.PI - 1e-3 ? 1 / Math.tan(open / 2) : 0;
        },
        [start, end] = [
          mitre(a, angle, side),
          mitre(b, angle + Math.PI, side === 1 ? -1 : 1),
        ],
        row = (t: number) =>
          stops.map((d): Pt => {
            const low = Math.min(start * d, long / 2),
              along = low + (long - low - Math.min(end * d, long / 2)) * t;
            return [
              a[0] + ux * along - uy * d * side,
              a[1] + uy * along + ux * d * side,
            ];
          });
      if (open === undefined) strip([row(0), row(1)], [1, 1]);
      else {
        // It begins as dark as the wall beside it.
        const [from, to] = [a, b].map((p) =>
            ends.get(at(p))!.some(({ solid }) => solid) ? 1 : open,
          ) as [number, number],
          soft = Math.min(0.5, FADE_M / long);
        if (from > open || open) strip([row(0), row(soft)], [from, open]);
        if (open && soft < 0.5) strip([row(soft), row(1 - soft)], [open, open]);
        if (to > open || open) strip([row(1 - soft), row(1)], [open, to]);
      }
    }
  }
  // Round the outside of a corner, and round the end of a wall.
  for (const [key, angles] of ends) {
    const p = key.split(",").map(Number) as [number, number];
    for (const { angle, left } of angles) {
      const { by: open, way } = next(p, angle, 1);
      if (open <= Math.PI + 1e-3 || !(left || way.right)) continue;
      // With a room on one side only, as far as the end of that wall.
      const whole = open - Math.PI,
        by = left && way.right ? whole : Math.min(whole, Math.PI / 2),
        from = angle + Math.PI / 2 + (left ? 0 : whole - by),
        n = Math.max(1, Math.ceil(by / 0.55));
      strip(
        Array.from({ length: n + 1 }, (_, i) => {
          const to = from + (by * i) / n;
          return stops.map((d): Pt => [
            p[0] + Math.cos(to) * d,
            p[1] + Math.sin(to) * d,
          ]);
        }),
        Array.from({ length: n + 1 }, () => 1),
      );
    }
  }
  return { points, alphas, indices };
}

export function floorShade(input: StructureInput): FloorShade {
  return {
    ...shadeAlong(wallsOf(input)),
    over(x, y) {
      const room = input.rooms.find(
        ({ rect: [x0, y0, x1, y1] }) => x > x0 && x < x1 && y > y0 && y < y1,
      );
      return room && (room.finish?.floor === "carpet" ? CARPET : 0);
    },
  };
}
