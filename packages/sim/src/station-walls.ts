/**
 * The walls of a station room where they meet (#3014), by the rules of `wall-joints.ts`.
 *
 * A room draws its own half of each wall. In each of its corners stands a post that owns the
 * corner, and the frame of a door owns the wall beside it. Walls stop at both. For the eye only:
 * the plan, its doors and what a body meets stay as they are.
 */
import {
  jointKey,
  wallJoints,
  type JointOutline,
  type JointPoint,
  type JointWall,
} from "./wall-joints";

/** Metres. The pieces of the kit and the plain ones keep to these sizes. */
export const STATION_JOINT = {
  /** A wall stands out so far from its line. */
  wallM: 0.17,
  /** Both legs of a corner post, up to where its soft edge begins. */
  postM: 0.285,
  /** The frame of a door laps so far over the wall beside it. */
  frameM: 0.225,
} as const;
/** A piece of a wall shorter than this has no pattern of its own. */
const LEAST_M = 1.5;
/** Plates may be squeezed to this share before one of them is left out. */
const SQUEEZE = 0.85;

export interface StationRoomSide {
  /** Into the room; the side runs with the room to its left. */
  normal: JointPoint;
  turn: number;
  walls: readonly { from: JointPoint; length: number; glass: boolean }[];
  openings: readonly { at: JointPoint; width: number; framed: boolean }[];
}
export interface StationWallPart {
  /** The first wall of the plan in it, which gives it its look. */
  wall: number;
  from: JointPoint;
  length: number;
  /** So many metres of plates fill it. */
  metres: number;
}

/** How many metres of plates fill what is left of a wall. A wall keeps its pattern where all
 * of its plates give a little; else it gets another one, never a sliver. */
export const plateMetres = (whole: number, left: number) => {
  const metres = Math.max(1, Math.round(whole));
  return left >= metres * SQUEEZE ? metres : Math.max(1, Math.round(left));
};

/** What owns a corner of a room, and the angle between its two walls, radians. */
export interface StationCornerPost {
  at: JointPoint;
  angle: number;
  /** No post, but the frame of a door in the other wall, which stands out so far from it. */
  frameM?: number;
}
/** Soft edges are as wide as this: what stops at a face reaches so far behind it. */
const EDGE_M = 0.02;
/** Where a wall comes out behind the front of a door frame that stands in its corner:
 * at the nearest and at the farthest place across the wall, metres from the corner. */
export function beyondFrame(angle: number, frameM: number): [number, number] {
  const at = [0, STATION_JOINT.wallM].map(
    (deep) => (frameM + deep * Math.cos(angle)) / Math.sin(angle),
  );
  return [Math.min(...at), Math.max(...at)];
}
/** What a room draws of the walls on one of its sides, between the posts and the frames there. */
export function stationWallParts(
  { normal, turn, walls, openings }: StationRoomSide,
  corners: readonly StationCornerPost[],
): StationWallPart[] {
  const { wallM, postM, frameM } = STATION_JOINT,
    way: JointPoint = [Math.cos(turn), Math.sin(turn)],
    /** Metres along the side and into the room, from a point. */
    place = ([x, y]: JointPoint, along: number, deep: number): JointPoint => [
      x + way[0] * along + normal[0] * deep,
      y + way[1] * along + normal[1] * deep,
    ],
    box = (at: JointPoint, from: number, to: number): JointOutline => [
      place(at, from, 0),
      place(at, to, 0),
      place(at, to, wallM),
      place(at, from, wallM),
    ],
    solids = [
      ...corners.map(({ at, angle, frameM }) => {
        if (frameM !== undefined) {
          const leg = beyondFrame(angle, frameM)[0] - EDGE_M;
          return box(at, -leg, leg);
        }
        // Each leg ends along the other wall. In a wide corner it is shorter in front.
        const leg = postM + Math.min(0, wallM / Math.tan(angle));
        return box(at, -leg, leg);
      }),
      ...openings.map(({ at, width, framed }) => {
        const half = width / 2 + (framed ? frameM : 0);
        return box(at, -half, half);
      }),
    ],
    along = ([x, y]: JointPoint) => x * way[0] + y * way[1],
    { runs, posts } = wallJoints(
      walls.map(({ from, length }, i): JointWall => ({
        ...{ id: `${i}`, look: "", half: wallM / 2, top: 1 },
        a: place(from, 0, wallM / 2),
        b: place(from, length, wallM / 2),
      })),
      solids,
      { proud: 0, reach: 0.6 },
    );
  return runs.flatMap(({ walls: ids, a, b, start, end }) => {
    // What ends at a rail or a curtain keeps its full length.
    const free = (p: JointPoint) => posts.has(jointKey(p)),
      [first, last] = [
        along(a) + (free(a) ? 0 : start),
        along(b) - (free(b) ? 0 : end),
      ],
      parts: { wall: number; from: number; to: number; whole: number }[] = [];
    for (const wall of [...new Set(ids.map((id) => Number(id.split("#")[0])))]
      .map((i) => ({ i, at: along(walls[i]!.from), ...walls[i]! }))
      .sort((p, q) => p.at - q.at)) {
      const from = Math.max(first, wall.at),
        to = Math.min(last, wall.at + wall.length),
        before = parts.at(-1);
      if (to - from < 0.01) continue;
      const alike =
        before &&
        walls[before.wall]!.glass === wall.glass &&
        Math.abs(before.to - from) < 0.01;
      if (alike && (to - from < LEAST_M || before.to - before.from < LEAST_M)) {
        // The longer one tells how it looks.
        if (to - from > before.to - before.from) before.wall = wall.i;
        before.to = to;
        before.whole += wall.length;
      } else parts.push({ wall: wall.i, ...{ from, to }, whole: wall.length });
    }
    return parts.map(({ wall, from, to, whole }): StationWallPart => ({
      wall,
      from: place(walls[wall]!.from, from - along(walls[wall]!.from), 0),
      length: to - from,
      metres: plateMetres(whole, to - from),
    }));
  });
}
