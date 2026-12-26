/** Which pieces a gantry and the still parts of a crane are made of, as rows of loose furniture: they are drawn
 * with the room they stand in, in its own meshes. */
import {
  CRANE_RAIL_M,
  type Crane,
  type Gantry,
} from "@sidereal/content/gantry";
import type { StationFurnishRow } from "@sidereal/content/station-furnish";
import type {
  StationPlan,
  StationPoint,
  StationSide,
} from "@sidereal/content/station-plan";
import { gantryModel } from "@sidereal/sim/gantry";

/** Degrees for a piece whose front looks to -Y. */
const FRONT: Record<StationSide, number> = { s: 0, e: 90, n: 180, w: 270 },
  /** For stairs, which climb to +X. */
  CLIMB: Record<StationSide, number> = { e: 0, n: 90, w: 180, s: 270 },
  /** For brackets, whose wall is at +Y. */
  WALL: Record<StationSide, number> = { n: 0, w: 90, s: 180, e: 270 };

/** A line in pieces of 4, 2 and 1 m: middle and length of each. */
function* lengths(total: number, sizes: readonly number[]) {
  let at = 0;
  for (const size of sizes)
    while (total - at >= size - 1e-6) {
      yield [at + size / 2, size] as const;
      at += size;
    }
}
const between = (a: StationPoint, b: StationPoint) => {
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return {
    long,
    at: (t: number): StationPoint => [
      a[0] + ((b[0] - a[0]) * t) / long,
      a[1] + ((b[1] - a[1]) * t) / long,
    ],
  };
};

/** The tiles in strips one tile wide, each as long as it can be: the middle line of each. */
export function strips(tiles: readonly StationPoint[]) {
  const left = new Set(tiles.map(String)),
    out: { a: StationPoint; b: StationPoint; turn: number }[] = [];
  const run = ([x, y]: StationPoint, dx: number, dy: number) => {
    let n = 0;
    while (left.has(`${x + dx * n},${y + dy * n}`)) n++;
    return n;
  };
  for (const tile of [...tiles].sort((p, q) => p[1] - q[1] || p[0] - q[0])) {
    if (!left.has(String(tile))) continue;
    const [x, y] = tile,
      [east, north] = [run(tile, 1, 0), run(tile, 0, 1)],
      [dx, dy, n] = east >= north ? [1, 0, east] : [0, 1, north];
    for (let i = 0; i < n; i++) left.delete(`${x + dx * i},${y + dy * i}`);
    out.push({
      a: [x + dy / 2, y + dx / 2],
      b: [x + dy / 2 + dx * n, y + dx / 2 + dy * n],
      turn: dx ? 0 : 90,
    });
  }
  return out;
}

export function gantryRows(gantry: Gantry): StationFurnishRow[] {
  const { tiles, edges, posts, cabins } = gantryModel(gantry),
    { heightM: z, stairs, legs = [], brackets = [] } = gantry,
    size = z === 3 ? "30" : "15",
    rows: StationFurnishRow[] = [];
  for (const { a, b, turn } of strips(tiles)) {
    const line = between(a, b);
    for (const [t, long] of lengths(line.long, [4, 2, 1]))
      rows.push([`gantry.grate.${long}`, ...line.at(t), z, turn]);
  }
  for (const { side, a, b, open } of edges) {
    const line = between(a, b);
    for (const [t, long] of lengths(line.long, [4, 2, 1]))
      rows.push([
        `gantry.${open ? "sill" : "edge"}.${long}`,
        ...line.at(t),
        z,
        FRONT[side],
      ]);
  }
  for (const [x, y] of posts) rows.push(["gantry.post", x, y, z, 0]);
  for (const { rect, up, kind } of stairs)
    rows.push([
      `gantry.${kind}.${size}`,
      (rect[0] + rect[2]) / 2,
      (rect[1] + rect[3]) / 2,
      0,
      CLIMB[up],
    ]);
  for (const { rect, door } of cabins) {
    const [x, y] = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2];
    rows.push(["gantry.cabin", x, y, z, FRONT[door]]);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        rows.push(["gantry.plate", x + i, y + j, z, 0]);
  }
  for (const [x, y] of legs) {
    // Its braces run along the edge that it carries.
    const near = edges.reduce<{ off: number; side: StationSide }>(
      (best, { side, a, b }) => {
        const along = side === "s" || side === "n" ? 0 : 1,
          [lo, hi] = [a[along], b[along]].sort((p, q) => p - q),
          at = along ? y : x,
          off =
            Math.abs((along ? x : y) - a[1 - along]!) +
            Math.max(0, lo! - at, at - hi!);
        return off < best.off ? { off, side } : best;
      },
      { off: Infinity, side: "s" },
    );
    rows.push([
      `gantry.leg.${size}`,
      x,
      y,
      0,
      near.side === "s" || near.side === "n" ? 0 : 90,
    ]);
  }
  for (const { at, wall, outM } of brackets)
    rows.push([`gantry.bracket.${outM}`, ...at, z, WALL[wall]]);
  return rows;
}

/** Runways, pillars, columns and feet. What moves is in cranes.ts. */
export function craneRows(crane: Crane): StationFurnishRow[] {
  const { kind, field, along = "x", at, pillars = [] } = crane,
    rows: StationFurnishRow[] = pillars.map(([x, y]) => [
      "crane.pillar",
      x,
      y,
      0,
      along === "x" ? 0 : 90,
    ]);
  if (kind === "bridge" && field) {
    const [x0, y0, x1, y1] = field,
      ends: [StationPoint, StationPoint][] =
        along === "x"
          ? [
              [
                [x0, y0],
                [x1, y0],
              ],
              [
                [x0, y1],
                [x1, y1],
              ],
            ]
          : [
              [
                [x0, y0],
                [x0, y1],
              ],
              [
                [x1, y0],
                [x1, y1],
              ],
            ];
    for (const [a, b] of ends) {
      const line = between(a, b);
      for (const [t, long] of lengths(line.long, [4, 1]))
        rows.push([
          `crane.runway.${long}`,
          ...line.at(t),
          CRANE_RAIL_M,
          along === "x" ? 0 : 90,
        ]);
    }
  }
  if (kind === "dock" && field) {
    const [x0, y0, x1, y1] = field;
    for (const x of along === "y" ? [x0, x1] : [])
      for (const [t] of lengths(y1 - y0, [2]))
        rows.push(["crane.track.2", x, y0 + t, 0, 90]);
  }
  if (kind === "jib") rows.push(["crane.jib.mast", ...at!, 0, 0]);
  if (kind === "arm") rows.push(["crane.arm.foot", ...at!, 0, 0]);
  return rows;
}

const known = new WeakMap<
  StationPlan,
  ReadonlyMap<string, StationFurnishRow[]>
>();
/** Everything of both that stands in a room. */
export function overheadRows(
  plan: StationPlan,
  roomId: string,
): readonly StationFurnishRow[] {
  let rooms = known.get(plan);
  if (!rooms) {
    const all = new Map<string, StationFurnishRow[]>();
    const put = (room: string, rows: StationFurnishRow[]) =>
      all.set(room, [...(all.get(room) ?? []), ...rows]);
    for (const g of plan.gantries ?? []) put(g.room, gantryRows(g));
    for (const c of plan.cranes ?? []) put(c.room, craneRows(c));
    known.set(plan, (rooms = all));
  }
  return rooms.get(roomId) ?? [];
}
