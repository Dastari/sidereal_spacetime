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
    [0.1, 0.5],
    [0.19, 0.5],
    [0.36, 0.24],
    [0.82, 0],
  ] as const,
  /** Across a doorway there is less of it. */
  DOORWAY = 0.35,
  /** Three layers of a carpet, see `floors.ts`. */
  CARPET = 0.44 / 16,
  FULL = 2 * Math.PI;

interface Wall {
  a: Pt;
  b: Pt;
  /** Whether there is a room on the left and on the right of a to b. */
  rooms: readonly [boolean, boolean];
  door: boolean;
}
const at = ([x, y]: Pt) => `${x.toFixed(3)},${y.toFixed(3)}`,
  joint = (a: Pt, b: Pt) => [at(a), at(b)].sort().join("|"),
  turn = (angle: number) => ((angle % FULL) + FULL) % FULL;

function wallsOf({ rooms, edges, doors, volumes }: StructureInput) {
  const walls = new Map<string, Wall>(),
    inside = (x: number, y: number) =>
      rooms.some(
        ({ rect: [x0, y0, x1, y1] }) => x > x0 && x < x1 && y > y0 && y < y1,
      );
  for (const { a, b, rooms: r } of edges)
    walls.set(joint(a, b), {
      a,
      b,
      rooms: [r[0] !== null, r[1] !== null],
      door: false,
    });
  for (const { a, b, rooms: r } of doors)
    walls.set(joint(a, b), {
      a,
      b,
      rooms: [r[0] !== null, r[1] !== null],
      door: true,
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
      if (!walls.has(key))
        walls.set(key, { a, b, rooms: [true, false], door: false });
    }
  });
  return [...walls.values()];
}

export function floorShade(input: StructureInput): FloorShade {
  const walls = wallsOf(input),
    points: number[] = [],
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
          indices.push(first + s - 1, first + s, first + s - n);
          indices.push(first + s - 1, first + s - n, first + s - 1 - n);
        });
      });
    },
    /** At each end the ways the walls go from there, and whether a room is on the left. */
    ends = new Map<string, { angle: number; room: boolean }[]>();
  for (const { a, b, rooms } of walls)
    for (const [p, q, room] of [
      [a, b, rooms[0]],
      [b, a, rooms[1]],
    ] as const) {
      const way = {
          angle: turn(Math.atan2(q[1] - p[1], q[0] - p[0])),
          room,
        },
        list = ends.get(at(p));
      if (list) list.push(way);
      else ends.set(at(p), [way]);
    }
  /** How far it is from a wall to the next one around its end. */
  const free = (p: Pt, angle: number, side: 1 | -1) =>
    Math.min(
      FULL,
      ...ends
        .get(at(p))!
        .map((other) => turn((other.angle - angle) * side))
        .filter((by) => by > 1e-6 && by < FULL - 1e-6),
    );
  for (const { a, b, rooms, door } of walls) {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]),
      [ux, uy] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long],
      angle = Math.atan2(uy, ux);
    for (const side of [1, -1] as const) {
      if (!rooms[side > 0 ? 0 : 1]) continue;
      const // In a corner the shades of both walls meet on the line between them.
        mitre = (p: Pt, way: number, to: 1 | -1) => {
          const open = free(p, way, to);
          return open < Math.PI - 1e-3 ? 1 / Math.tan(open / 2) : 0;
        },
        [start, end] = [
          mitre(a, angle, side),
          mitre(b, angle + Math.PI, side === 1 ? -1 : 1),
        ],
        row = (t: number) =>
          STOPS.map(([d]): Pt => {
            const low = Math.min(start * d, long / 2),
              along = low + (long - low - Math.min(end * d, long / 2)) * t;
            return [
              a[0] + ux * along - uy * d * side,
              a[1] + uy * along + ux * d * side,
            ];
          });
      if (door) strip([row(0), row(0.5), row(1)], [1, DOORWAY, 1]);
      else strip([row(0), row(1)], [1, 1]);
    }
  }
  // Round the outside of a corner, and round the end of a wall.
  for (const [key, angles] of ends) {
    const p = key.split(",").map(Number) as [number, number];
    for (const { angle, room } of angles) {
      const open = free(p, angle, 1);
      if (!room || open <= Math.PI + 1e-3) continue;
      const from = angle + Math.PI / 2,
        by = open - Math.PI,
        n = Math.max(1, Math.ceil(by / 0.55));
      strip(
        Array.from({ length: n + 1 }, (_, i) => {
          const to = from + (by * i) / n;
          return STOPS.map(([d]): Pt => [
            p[0] + Math.cos(to) * d,
            p[1] + Math.sin(to) * d,
          ]);
        }),
        Array.from({ length: n + 1 }, () => 1),
      );
    }
  }
  return {
    points,
    alphas,
    indices,
    over(x, y) {
      const room = input.rooms.find(
        ({ rect: [x0, y0, x1, y1] }) => x > x0 && x < x1 && y > y0 && y < y1,
      );
      return room && (room.finish?.floor === "carpet" ? CARPET : 0);
    },
  };
}
