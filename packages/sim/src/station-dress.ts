/**
 * The furniture of a station room while somebody works on it (#876). From the pieces of a room it
 * works out what the game reads: what stops a body, what hangs on a wall and what hides a print. And
 * it says what is wrong: a door that is blocked, a seat nobody gets to. The same rules made the rooms
 * that ship with the game: `scripts/art_library/station_furnish/dress.py`; a test compares both.
 */
import type {
  StationFurnish,
  StationFurnishBlocker,
  StationFurnishRow,
  StationFurnishWall,
} from "@sidereal/content/station-furnish";
import {
  STATION_PIECES,
  stationPieceName,
} from "@sidereal/content/station-furnish-pieces";
import {
  stationDoorPassable,
  type StationPlan,
  type StationPoint,
  type StationRect,
  type StationRoom,
} from "@sidereal/content/station-plan";
import { stationPeople } from "@sidereal/content/station-posts";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { overheadBlockers } from "./gantry";
import {
  furnishOf,
  stationFixtureSize,
  stationToWing,
} from "./station-structure";

/** Where the back of furniture stands: the face of the wall, from the wall line. */
export const WALL_FACE_M = 0.17;
export const ROOM_PIECES_MOST = 400;
const FACE = 0.165,
  BODY = 0.35,
  STEP = 0.125;
/** Goes away with its wall although it stands on the floor. */
const PANELS = new Set(["slats.2", "plant.hang"]);
/** And in rooms with a mood of their own: cut low, only the feet of these would be behind the wall. */
const ROUGH_PANELS =
  /^(shelf$|junk\.(soot|riser)|locker\.row|cabinet\.power|vend\.|den\.(door\.|column|cables\.|tags\.|welded\.|locker\.stall|hexframe|backbar))/;
/** Stands under or round a machine of the plan. */
const ROUND_MACHINES = /^(plinth\.|frame\.battery)/;
/** May stand at any angle and off the grid. */
const LOOSE =
  /^(bag|barrel|bin|cart|chair|crate|drum|good|lifter|mug|pallet|pipe|plant|rug|stool|tray|tree|trolley)\b/;

const tidy = (n: number) => Math.round(n * 1000) / 1000 + 0;
const turned = (x: number, y: number, deg: number): StationPoint => {
  const a = (deg * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
};
const factsOf = (piece: string) => STATION_PIECES.get(piece);
export const looseStationPiece = (piece: string) => {
  const facts = factsOf(piece);
  if (!facts || LOOSE.test(piece) || !facts.boxes.length) return true;
  const [x0, y0, , x1, y1] = facts.bounds;
  return Math.max(x1 - x0, y1 - y0) < 0.9;
};

/** What the floor plan shows of a piece, and its top above the floor. */
export function stationPieceFootprint([
  piece,
  x,
  y,
  z,
  turn,
]: StationFurnishRow): {
  readonly rect: StationRect;
  readonly corners: readonly StationPoint[];
  readonly topM: number;
} {
  const [x0, y0, , x1, y1, top] = factsOf(piece)?.bounds ?? [0, 0, 0, 0, 0, 0],
    corners = (
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ] as const
    ).map(([a, b]): StationPoint => {
      const [dx, dy] = turned(a, b, turn);
      return [x + dx, y + dy];
    }),
    xs = corners.map((p) => p[0]),
    ys = corners.map((p) => p[1]);
  return {
    corners,
    rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    topM: z + top,
  };
}

/** What stands on each piece, by number, down to the last cup: it goes along. */
function carriers(rows: readonly StationFurnishRow[]): (number | undefined)[] {
  const prints = rows.map(stationPieceFootprint);
  return rows.map(([piece, x, y, z], i) => {
    // What hangs down stands on nothing.
    if (z < 0.05 || (factsOf(piece)?.bounds[2] ?? 0) < -0.1) return undefined;
    let best: number | undefined;
    prints.forEach(({ rect: [x0, y0, x1, y1], topM }, j) => {
      if (
        j === i ||
        rows[j]![3] > z - 0.02 ||
        topM < z - 0.12 ||
        x < x0 - 0.02 ||
        x > x1 + 0.02 ||
        y < y0 - 0.02 ||
        y > y1 + 0.02
      )
        return;
      // The tray on the counter, not the floor under both.
      if (best === undefined || rows[j]![3] > rows[best]![3]) best = j;
    });
    return best;
  });
}
/** A piece and everything on it. */
export function withLoad(
  rows: readonly StationFurnishRow[],
  piece: number,
): ReadonlySet<number> {
  const on = carriers(rows),
    all = new Set([piece]);
  for (let grown = true; grown;) {
    grown = false;
    on.forEach((under, i) => {
      if (under === undefined || all.has(i) || !all.has(under)) return;
      all.add(i);
      grown = true;
    });
  }
  return all;
}
/** Moves and turns a piece with everything on it. */
export function movePiece(
  rows: readonly StationFurnishRow[],
  piece: number,
  to: StationPoint,
  turnDeg = rows[piece]![4],
): StationFurnishRow[] {
  const load = withLoad(rows, piece),
    [, x, y, , was] = rows[piece]!;
  return rows.map((row, i) => {
    if (!load.has(i)) return row;
    const [kind, px, py, z, turn, ...paint] = row,
      [dx, dy] = turned(px - x, py - y, turnDeg - was);
    return [
      kind,
      tidy(to[0] + dx),
      tidy(to[1] + dy),
      z,
      tidy((((turn + turnDeg - was) % 360) + 360) % 360),
      ...paint,
    ] as StationFurnishRow;
  });
}
/** Where a piece ends up when it is let go at a point: its back at a near wall, its sides on half
 * metres. Loose things only keep to the decimetre. */
export function snapPiece(
  room: Pick<StationRoom, "rect">,
  [piece, , , z, turn]: StationFurnishRow,
  at: StationPoint,
): StationPoint {
  if (looseStationPiece(piece) || turn % 90)
    return [Math.round(at[0] * 10) / 10, Math.round(at[1] * 10) / 10];
  const { rect } = stationPieceFootprint([piece, 0, 0, z, turn]),
    back = (turn / 90) % 4,
    /** n, w, s, e: the axis and end of the room behind the piece. */
    [axis, end] = [
      [1, 3],
      [0, 0],
      [1, 1],
      [0, 2],
    ][back]!;
  return ([0, 1] as const).map((k) => {
    const lo = Math.round((at[k] + rect[k]) * 2) / 2 - rect[k];
    if (k !== axis) return tidy(lo);
    const wall =
      room.rect[end!]! +
      (end! > 1 ? -WALL_FACE_M - rect[k + 2]! : WALL_FACE_M - rect[k]);
    return tidy(Math.abs(at[k] - wall) < 0.75 ? wall : lo);
  }) as StationPoint;
}
/** The furniture of a room whose walls were moved: what stood at a wall goes with it. */
export function moveWithWalls(
  rows: readonly StationFurnishRow[],
  from: StationRect,
  to: StationRect,
): StationFurnishRow[] {
  let next = [...rows];
  const on = carriers(rows);
  rows.forEach((row, i) => {
    if (on[i] !== undefined) return;
    const { rect } = stationPieceFootprint(row),
      by = ([0, 1] as const).map((k) => {
        const low = rect[k] - from[k] < 0.5,
          high = from[k + 2]! - rect[k + 2]! < 0.5;
        return low === high
          ? 0
          : low
            ? to[k] - from[k]
            : to[k + 2]! - from[k + 2]!;
      });
    if (by[0] || by[1])
      next = movePiece(next, i, [row[1] + by[0]!, row[2] + by[1]!]);
  });
  return next;
}

// ------------------------------------------------- what the game reads

interface Box {
  readonly x: number;
  readonly y: number;
  readonly hw: number;
  readonly hd: number;
  readonly c: number;
  readonly s: number;
  readonly top: number;
  readonly turn: number;
}
function box(
  [x0, y0, x1, y1]: readonly number[],
  top: number,
  at: StationPoint,
  turn: number,
): Box {
  const [x, y] = turned((x0! + x1!) / 2, (y0! + y1!) / 2, turn),
    a = (turn * Math.PI) / 180;
  return {
    ...{ x: at[0] + x, y: at[1] + y },
    ...{ hw: (x1! - x0!) / 2, hd: (y1! - y0!) / 2 },
    ...{ c: Math.cos(a), s: Math.sin(a), top, turn },
  };
}
const reach = ({ hw, hd, c, s }: Box): StationPoint => [
  hw * Math.abs(c) + hd * Math.abs(s),
  hw * Math.abs(s) + hd * Math.abs(c),
];
const hits = (boxes: readonly Box[], x: number, y: number, grow = 0) =>
  boxes.some((b) => {
    const dx = x - b.x,
      dy = y - b.y;
    return (
      Math.abs(dx * b.c + dy * b.s) < b.hw + grow &&
      Math.abs(dy * b.c - dx * b.s) < b.hd + grow
    );
  });
/** Boxes low enough to stop a body. */
const boxesOf = ([piece, x, y, z, turn]: StationFurnishRow): Box[] =>
  z < 1
    ? (factsOf(piece)?.boxes ?? [])
        .filter(([, , , , h]) => h + z > 0.2)
        .map((b) => box(b, b[4] + z, [x, y], turn))
    : [];

type Dressed = Required<NonNullable<StationPlan["furnish"]>>;
/** The rows as the game reads them, with what follows from them. */
export function dressRoom(room: StationRoom, rows: StationFurnishRow[]) {
  const [rx0, ry0, rx1, ry1] = room.rect,
    prints = rows.map(stationPieceFootprint),
    blockers = rows.flatMap((row) =>
      boxesOf(row).map(({ x, y, hw, hd, top, turn }): StationFurnishBlocker => {
        const flat = tidy(turn % 180);
        return [
          ...([
            tidy(x),
            tidy(y),
            tidy(2 * hw),
            tidy(2 * hd),
            tidy(top),
          ] as const),
          ...(flat ? [flat] : []),
        ] as StationFurnishBlocker;
      }),
    ),
    under = carriers(rows),
    wallOf = (i: number): StationFurnishWall | undefined => {
      if (under[i] !== undefined) return wallOf(under[i]);
      const [piece, , , , turn] = rows[i]!,
        [x0, y0, x1, y1] = prints[i]!.rect,
        at = (
          {
            0: ["n", ry1 - y1],
            90: ["w", x0 - rx0],
            180: ["s", y0 - ry0],
            270: ["e", rx1 - x1],
          } as Record<number, [StationFurnishWall, number]>
        )[Math.round(turn % 360)];
      return at &&
        at[1] < 0.5 &&
        (factsOf(piece)!.bounds[2] > 0.25 ||
          PANELS.has(piece) ||
          (!!room.mood && ROUGH_PANELS.test(piece))) &&
        !piece.startsWith("rack.end")
        ? at[0]
        : undefined;
    },
    hung: Partial<Record<StationFurnishWall, number[]>> = {};
  rows.forEach((_, i) => {
    const wall = wallOf(i);
    if (wall) (hung[wall] ??= []).push(i);
  });
  let high = prints
    .filter(
      ({ rect: [x0, y0, x1, y1], topM }) =>
        topM > 1.5 &&
        Math.min(x0 - rx0, y0 - ry0, rx1 - x1, ry1 - y1) < (topM - 1.4) / 0.7,
    )
    .map(({ rect, topM }) =>
      [...rect, topM].map((v) => Math.round(v * 10) / 10),
    );
  // Neighbours in a row are one box.
  for (const k of [0, 1]) {
    const by = [1 - k, 3 - k, 4, k];
    high.sort((a, b) => {
      const n = by.find((i) => a[i] !== b[i]);
      return n === undefined ? 0 : a[n]! - b[n]!;
    });
    const joined: number[][] = [];
    for (const a of high) {
      const b = joined.at(-1);
      if (
        b &&
        [1 - k, 3 - k, 4].every((i) => Math.abs(a[i]! - b[i]!) < 0.35) &&
        b[k]! - 0.5 < a[k + 2]! &&
        a[k]! < b[k + 2]! + 0.5
      ) {
        b[k] = Math.min(a[k]!, b[k]!);
        b[k + 2] = Math.max(a[k + 2]!, b[k + 2]!);
        b[1 - k] = Math.min(a[1 - k]!, b[1 - k]!);
        b[3 - k] = Math.max(a[3 - k]!, b[3 - k]!);
        b[4] = Math.max(a[4]!, b[4]!);
      } else joined.push([...a]);
    }
    high = joined;
  }
  return {
    rows,
    blockers,
    hung,
    high: high as Dressed["high"][string],
  };
}
/** Writes the furniture of a room into a plan. Without rows, what ships with the plan is back. */
export function withRoomFurniture(
  plan: StationPlan,
  room: StationRoom,
  rows: readonly StationFurnishRow[] | undefined,
): StationPlan {
  const { furnish, ...rest } = plan,
    next: Dressed = {
      ...{ rooms: { ...furnish?.rooms }, blockers: { ...furnish?.blockers } },
      ...{ hung: { ...furnish?.hung }, high: { ...furnish?.high } },
      goods: {},
    };
  for (const of of [next.rooms, next.blockers, next.hung, next.high])
    delete of[room.id];
  if (rows) {
    const made = dressRoom(room, [...rows]);
    next.rooms[room.id] = made.rows;
    next.blockers[room.id] = made.blockers;
    // Also an empty one: it stands in place of what ships with the plan.
    next.hung[room.id] = made.hung;
    next.high[room.id] = made.high;
  }
  for (const kind of new Set(
    Object.values(next.rooms).flatMap((all) => all.map(([piece]) => piece)),
  )) {
    const { goods } = factsOf(kind) ?? {};
    if (goods) next.goods[kind] = goods as Dressed["goods"][string];
  }
  return Object.keys(next.rooms).length ? { ...rest, furnish: next } : rest;
}
/** The rows of a room, checked one by one: they come from a client or a file. */
export function readFurnitureRows(raw: unknown): StationFurnishRow[] {
  if (!Array.isArray(raw)) throw new Error("Invalid furniture");
  if (raw.length > ROOM_PIECES_MOST)
    throw new Error(`A room holds at most ${ROOM_PIECES_MOST} pieces`);
  return raw.map((given): StationFurnishRow => {
    const [piece, x, y, z, turn, paint] = Array.isArray(given) ? given : [];
    if (typeof piece !== "string" || !factsOf(piece))
      throw new Error("There is no such piece of furniture");
    if (
      ![x, y, z, turn].every(
        (v) => typeof v === "number" && Math.abs(v) < 10_000,
      ) ||
      z < -1 ||
      z > 8 ||
      (paint !== undefined &&
        !(typeof paint === "string" && /^[a-z:]{1,24}$/.test(paint)))
    )
      throw new Error("Invalid place of a piece of furniture");
    const row: StationFurnishRow = [
      ...([piece, tidy(x), tidy(y), tidy(z)] as const),
      tidy(((turn % 360) + 360) % 360),
    ];
    if (paint !== undefined) row.push(paint);
    return row;
  });
}
/** A plan from a file: everything that follows from its furniture is worked out again. */
export function dressPlan(plan: StationPlan): StationPlan {
  const { furnish, ...bare } = plan;
  return Object.entries(furnish?.rooms ?? {}).reduce<StationPlan>(
    (next, [id, rows]) => {
      const room = plan.rooms.find((r) => r.id === id);
      return room
        ? withRoomFurniture(next, room, readFurnitureRows(rows))
        : next;
    },
    bare,
  );
}
export const roomRows = (
  plan: StationPlan,
  room: string,
): readonly StationFurnishRow[] => furnishOf(plan)?.rooms[room] ?? [];

// ------------------------------------------------- what is wrong

export interface FurnitureFault {
  /** Says what and where, so that an old fault is known again. */
  readonly key: string;
  readonly text: string;
}
const NEAR: Readonly<Record<string, number>> = {
  ...{ sit: 1.2, lie: 1.2, sleep: 2, staff: 0.75, customer: 1 },
};

/** What the plan itself puts into a room: fixtures, and the holes of open halls. */
function boxesOfPlan(plan: StationPlan, room: StationRoom): Box[] {
  const out: Box[] = [];
  for (const f of plan.fixtures) {
    if (f.room !== room.id) continue;
    if (f.kind === "scanner-gate")
      out.push(
        box([-1.14, -0.6, -0.6, 0.6], 2.6, f.at, f.rotationDeg),
        box([0.6, -0.6, 1.14, 0.6], 2.6, f.at, f.rotationDeg),
      );
    for (const post of f.posts ?? [])
      out.push(box([-0.16, -0.16, 0.16, 0.16], 2.6, post, 0));
    const size = stationFixtureSize(f);
    if (size && f.kind !== "drone-pad" && f.kind !== "sign-hanging")
      out.push(
        box(
          [-size[0] / 2, -size[1] / 2, size[0] / 2, size[1] / 2],
          size[2],
          f.at,
          f.rotationDeg,
        ),
      );
  }
  for (const hole of plan.rooms)
    if (
      hole.kind === "void" &&
      hole.deck === room.deck &&
      hole.wing === room.wing
    )
      out.push(box(hole.rect, 1, [0, 0], 0));
  // Legs of gantries and pillars of cranes, and stairs with nothing below them.
  for (const { room: id, boxes } of overheadBlockers(plan))
    if (id === room.id)
      for (const { rect, heightM } of boxes)
        out.push(box(rect, heightM, [0, 0], 0));
  for (const { room: id, stairs, heightM } of plan.gantries ?? [])
    if (id === room.id)
      for (const { rect } of stairs) out.push(box(rect, heightM, [0, 0], 0));
  return out;
}
/** Where furniture stands on the floor of a room, as upright boxes. */
export const standingInRoom = (
  plan: StationPlan,
  room: string,
): StationRect[] =>
  roomRows(plan, room)
    .flatMap(boxesOf)
    .map((b) => {
      const [x, y] = reach(b);
      return [b.x - x, b.y - y, b.x + x, b.y + y];
    });
const TREE_TOP_M = 9;

/** Everything that keeps people from using a room as it is furnished. */
export function furnitureFaults(
  plan: StationPlan,
  room: StationRoom,
  rows: readonly StationFurnishRow[] = roomRows(plan, room.id),
  /** What else stands on the floor, from corner to corner in metres of the wing: machines. */
  standing: readonly StationRect[] = [],
): FurnitureFault[] {
  if (room.kind === "void") return [];
  const faults = new Map<string, string>(),
    say = (key: string, text: string) => {
      if (!faults.has(key)) faults.set(key, `${room.name}: ${text}`);
    },
    [x0, y0, x1, y1] = room.rect,
    fixed = boxesOfPlan(plan, room),
    mine: Box[] = standing.map((rect) => box(rect, 2, [0, 0], 0)),
    count = new Map<string, number>();
  for (const row of rows) {
    const [piece] = row,
      name = stationPieceName(piece),
      n = (count.get(piece) ?? 0) + 1,
      id = `${piece}-${n}`,
      own = boxesOf(row),
      // What has no box counts by its middle.
      spots = own.length
        ? own.map((b) => ({ x: b.x, y: b.y, reach: reach(b) }))
        : [{ x: row[1], y: row[2], reach: [0, 0] as StationPoint }],
      least = own.length ? FACE - 0.06 : 0;
    count.set(piece, n);
    mine.push(...own);
    for (const { x, y, reach: at } of spots) {
      if (
        x - at[0] < x0 + least ||
        y - at[1] < y0 + least ||
        x + at[0] > x1 - least ||
        y + at[1] > y1 - least
      )
        say(`wall:${id}`, `${name} stands in a wall`);
      if (!own.length) continue;
      for (const b of fixed) {
        const r = reach(b);
        // What grows in a planter of the plan, and what goes round a machine.
        if (
          b.top === TREE_TOP_M &&
          Math.abs(x - b.x) + at[0] < b.hw &&
          Math.abs(y - b.y) + at[1] < b.hd
        )
          continue;
        if (
          ROUND_MACHINES.test(piece) &&
          at[0] > Math.abs(x - b.x) + b.hw &&
          at[1] > Math.abs(y - b.y) + b.hd
        )
          continue;
        if (
          Math.abs(x - b.x) < at[0] + r[0] + 0.03 &&
          Math.abs(y - b.y) < at[1] + r[1] + 0.03
        )
          say(`fixed:${id}`, `${name} stands in something built in`);
      }
      for (const link of plan.links) {
        if (
          link.wing !== room.wing ||
          !link.stops.some(({ deck }) => deck === room.deck)
        )
          continue;
        const [a, b, c, d] = link.rect,
          // One free side is enough for a hoist; stairs and lifts need all.
          m = link.kind === "hoist" ? 0.05 : 0.9;
        if (
          Math.min(c, x1) > Math.max(a, x0) &&
          Math.min(d, y1) > Math.max(b, y0) &&
          x + at[0] > a - m &&
          x - at[0] < c + m &&
          y + at[1] > b - m &&
          y - at[1] < d + m
        )
          say(`link:${id}`, `${name} stands in the way of ${link.name}`);
      }
    }
  }
  for (const b of plan.berths)
    if (
      b.room === room.id &&
      hits(mine, b.at[0] - 1.5 * b.normal[0], b.at[1] - 1.5 * b.normal[1], 1.4)
    )
      say(`berth:${b.id}`, "furniture stands in front of a berth");
  for (const bay of plan.cargoBays ?? [])
    if (plan.berths.some((b) => b.id === bay.berth && b.room === room.id)) {
      const [a, b, c, d] = bay.landing;
      for (const m of mine) {
        const [ex, ey] = reach(m);
        if (m.x + ex > a && m.x - ex < c && m.y + ey > b && m.y - ey < d)
          say(`landing:${bay.id}`, "furniture stands where crates land");
      }
    }
  for (const route of plan.routes) {
    if (route.deck !== room.deck || (route.wing ?? room.wing) !== room.wing)
      continue;
    route.points.slice(1).forEach(([bx, by], i) => {
      const [ax, ay] = route.points[i]!,
        n = Math.max(
          1,
          Math.floor(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) / 0.25),
        );
      for (let k = 0; k <= n; k++) {
        const x = ax + ((bx - ax) * k) / n,
          y = ay + ((by - ay) * k) / n;
        if (x > x0 && x < x1 && y > y0 && y < y1 && hits(mine, x, y, BODY))
          say(
            `route:${route.id}:${i}`,
            "furniture stands on a painted way through the station",
          );
      }
    });
  }
  for (const f of plan.fixtures) {
    if (!f.connection || f.room !== room.id) continue;
    const size = stationFixtureSize(f);
    if (!size) continue;
    const [w, d, h] = size,
      b = box([-w / 2, -d / 2, w / 2, d / 2], h, f.at, f.rotationDeg),
      [ex, ey] = reach(b);
    const other = boxesOfPlan(
      { ...plan, fixtures: plan.fixtures.filter((a) => a !== f) },
      room,
    );
    if (
      b.x - ex < x0 + FACE ||
      b.y - ey < y0 + FACE ||
      b.x + ex > x1 - FACE ||
      b.y + ey > y1 - FACE
    )
      say("wall:" + f.id, "this would be inside a wall");
    if (
      [...other, ...mine].some((o) => {
        const [a, d] = reach(o);
        return (
          Math.abs(o.x - b.x) < ex + a - 0.001 &&
          Math.abs(o.y - b.y) < ey + d - 0.001
        );
      })
    )
      say("taken:" + f.id, "something already stands there");
    if (
      plan.links.some(
        (l) =>
          l.wing === room.wing &&
          l.stops.some((stop) => stop.deck === room.deck) &&
          b.x + ex > l.rect[0] - 0.45 &&
          b.x - ex < l.rect[2] + 0.45 &&
          b.y + ey > l.rect[1] - 0.45 &&
          b.y - ey < l.rect[3] + 0.45,
      )
    )
      say("shaft:" + f.id, "keep the lift or stairs clear");
  }
  const wing = plan.wings.find((w) => w.id === room.wing);
  for (const { id, role, place, round } of stationPeople(plan).posts) {
    if (!wing || round || "seat" in place || place.deck !== room.deck) continue;
    const [x, y] = stationToWing(wing, place.at);
    if (x > x0 && x < x1 && y > y0 && y < y1 && hits(mine, x, y, 0.1))
      say(`post:${id}`, `furniture stands where the ${role} stands`);
  }
  walkFaults(plan, room, rows, [...mine, ...fixed], say);
  return [...faults].map(([key, text]) => ({
    key: `furniture:${room.id}:${key}`,
    text,
  }));
}

/** Every door reaches every other one, and every place to use is reached. */
function walkFaults(
  plan: StationPlan,
  room: StationRoom,
  rows: readonly StationFurnishRow[],
  boxes: readonly Box[],
  say: (key: string, text: string) => void,
) {
  const [x0, y0, x1, y1] = room.rect,
    nx = Math.floor((x1 - x0) / STEP),
    ny = Math.floor((y1 - y0) / STEP),
    edge = FACE + BODY,
    shut = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const x = (i + 0.5) * STEP,
        y = (j + 0.5) * STEP;
      if (x <= edge || x >= x1 - x0 - edge || y <= edge || y >= y1 - y0 - edge)
        shut[j * nx + i] = 1;
    }
  for (const b of boxes) {
    const [ex, ey] = reach({ ...b, hw: b.hw + BODY, hd: b.hd + BODY }),
      cell = (v: number) => Math.floor(v / STEP - 0.5);
    for (
      let j = Math.max(0, cell(b.y - ey - y0));
      j < Math.min(ny, cell(b.y + ey - y0) + 2);
      j++
    )
      for (
        let i = Math.max(0, cell(b.x - ex - x0));
        i < Math.min(nx, cell(b.x + ex - x0) + 2);
        i++
      )
        if (hits([b], x0 + (i + 0.5) * STEP, y0 + (j + 0.5) * STEP, BODY))
          shut[j * nx + i] = 1;
  }
  const nameOf = (id: string) =>
      plan.rooms.find((r) => r.id === id)?.name ?? id,
    doors: { id: string; to: string; x: number; y: number }[] = [];
  for (const q of plan.doors) {
    if (
      (q.a !== room.id && q.b !== room.id) ||
      !stationDoorPassable(q.kind) ||
      q.kind === "counter"
    )
      continue;
    const to = nameOf(q.a === room.id ? q.b : q.a),
      [x, y] = q.at,
      flat = q.axis === "x",
      into: StationPoint = flat
        ? [0, y - y0 < 0.5 ? 1 : -1]
        : [x - x0 < 0.5 ? 1 : -1, 0],
      half = q.width / 2 - 0.45,
      n = Math.max(1, Math.floor(half * 8) * 2 + 1);
    let blocked = 0;
    // The whole opening, 1.2 m deep.
    for (let k = 0; k < n; k++) {
      const t = -half + (2 * half * k) / Math.max(1, n - 1);
      if (
        [0.6, 0.9, 1.2].some((deep) =>
          hits(
            boxes,
            x + (flat ? t : 0) + into[0] * deep,
            y + (flat ? 0 : t) + into[1] * deep,
            0.3,
          ),
        )
      )
        blocked++;
    }
    // Furniture may take up to half of an arch or a very wide door.
    if (blocked && ((q.kind !== "arch" && q.width < 10) || blocked > n / 2))
      say(`door:${q.id}`, `the door to ${to} is blocked`);
    doors.push({ id: q.id, to, x: x + into[0], y: y + into[1] });
  }
  const working = plan.fixtures.filter(
    (f) => f.room === room.id && f.connection,
  );
  if (working.length && !doors.length)
    say("work-door", "nobody can reach this service through a door");
  const [first, ...others] = doors;
  if (!first) return;
  const seen = new Uint8Array(nx * ny),
    at = (x: number, y: number) =>
      [Math.floor((x - x0) / STEP), Math.floor((y - y0) / STEP)] as const,
    todo = [at(first.x, first.y)];
  for (let next = todo.pop(); next; next = todo.pop())
    for (const [dx, dy] of [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const i = next[0] + dx,
        j = next[1] + dy,
        k = j * nx + i;
      if (i < 0 || j < 0 || i >= nx || j >= ny || seen[k] || shut[k]) continue;
      seen[k] = 1;
      todo.push([i, j]);
    }
  const reached = (x: number, y: number, within: number) => {
    const n = Math.floor(within / STEP),
      [i, j] = at(x, y);
    for (let b = Math.max(0, j - n); b <= Math.min(ny - 1, j + n); b++)
      for (let a = Math.max(0, i - n); a <= Math.min(nx - 1, i + n); a++)
        if (seen[b * nx + a]) return true;
    return false;
  };
  for (const { id, to, x, y } of others)
    if (!reached(x, y, 0.25))
      say(`way:${id}`, `there is no way from ${first.to} to ${to}`);
  for (const f of working) {
    const depth = stationFixtureSize(f)?.[1] ?? 1;
    for (const side of f.kind === "work-counter" ? [-1, 1] : [-1]) {
      const [x, y] = turned(0, side * (depth / 2 + 0.7), f.rotationDeg);
      if (!reached(f.at[0] + x, f.at[1] + y, 0.2))
        say(
          "reach:" + f.id,
          side === 1
            ? "the shopkeeper cannot stand behind this counter"
            : "nobody can reach the front of this service",
        );
    }
  }
  const count = new Map<string, number>();
  for (const [piece, px, py, z, turn] of rows) {
    const n = (count.get(piece) ?? 0) + 1;
    count.set(piece, n);
    if (z >= 0.3) continue;
    for (const [kind, ux, uy] of factsOf(piece)?.use ?? []) {
      const [dx, dy] = turned(ux, uy, turn),
        x = px + dx,
        y = py + dy,
        // Customers of a counter opening stand in the next room.
        open = plan.doors.some((o) => {
          const k = o.axis === "x" ? 0 : 1,
            here = [x, y];
          return (
            o.kind === "counter" &&
            (o.a === room.id || o.b === room.id) &&
            Math.abs(here[k]! - o.at[k]) < o.width / 2 &&
            Math.abs(here[1 - k]! - o.at[1 - k]!) < 0.5
          );
        });
      if (
        !open &&
        !reached(x, y, piece.startsWith("booth") ? 2 : (NEAR[kind] ?? 0.3))
      )
        say(
          `use:${piece}-${n}:${kind}`,
          `nobody gets to ${stationPieceName(piece)}`,
        );
    }
  }
}

/** Without a counter among the furniture the game thinks of one that nobody sees. */
const served = (layout: ReturnType<typeof shopLayout>) =>
  !!layout?.desks.some(
    ({ piece }) => layout.pieces.find(({ id }) => id === piece)?.placed,
  );

/** Why the furniture of a room cannot change like this: people sit on it, a shop sells from it. */
export function furnitureNeeded(
  before: StationPlan,
  after: StationPlan,
  room: string,
): string | undefined {
  const was = roomRows(before, room),
    now = roomRows(after, room),
    nth = (rows: typeof was, piece: string, n: number) =>
      rows.filter(([p]) => p === piece)[n - 1]?.join(),
    fewer = (piece: string) =>
      now.filter(([p]) => p === piece).length <
      was.filter(([p]) => p === piece).length;
  for (const { role, place, round } of stationPeople(after).posts)
    for (const stop of round?.stops ?? [place]) {
      const [, piece, n] =
        ("seat" in stop &&
          stop.seat.startsWith(`${room}/`) &&
          /^[^/]+\/(.+)-(\d+)\//.exec(stop.seat)) ||
        [];
      // Seats are counted by kind, so the next one takes the number of one that is gone.
      if (
        piece &&
        fewer(piece) &&
        nth(was, piece, +n!) !== nth(now, piece, +n!)
      )
        return `${role} sits on this kind of furniture here. Give them another place in People first`;
    }
  for (const shop of STATION_SHOPS) {
    if (
      shop.planId !== after.id ||
      !("room" in shop.place) ||
      shop.place.room !== room
    )
      continue;
    const of = (plan: StationPlan) =>
        shopLayout({ plan, furnish: furnishOf(plan) }, shop),
      old = of(before),
      next = of(after);
    if (served(old) && !served(next)) return `${shop.name} needs its counter`;
    if (old?.displays.length && !next?.displays.length)
      return `${shop.name} needs furniture that shows its goods`;
  }
  return undefined;
}
