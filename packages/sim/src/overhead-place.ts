/** Gantries and cranes of a room while somebody works on a station (#1823, #876): where a new one goes, what holds
 * it up, and why it does not fit. Pure; the step that follows runs through `editStation` on both sides. */
import {
  CRANE_LOAD_KG,
  GANTRY_STAIRS,
  type Crane,
  type CraneKind,
  type Gantry,
  type GantryHeight,
  type GantryStair,
  type GantryStairKind,
} from "@sidereal/content/gantry";
import type {
  StationPlan,
  StationPoint,
  StationRect,
  StationRoom,
  StationSide,
} from "@sidereal/content/station-plan";
import { LINE_DESIGNS, lineObstacles, lineRoom } from "./factory-line-designs";
import { gantryModel, OPPOSITE } from "./gantry";

/** All gantries and cranes of one room. */
export interface RoomOverhead {
  readonly gantries: readonly Gantry[];
  readonly cranes: readonly Crane[];
}
export const roomOverhead = (
  plan: StationPlan,
  room: string,
): RoomOverhead => ({
  gantries: (plan.gantries ?? []).filter((g) => g.room === room),
  cranes: (plan.cranes ?? []).filter((c) => c.room === room),
});
export function withRoomOverhead(
  plan: StationPlan,
  room: string,
  { gantries, cranes }: RoomOverhead,
): StationPlan {
  const next = { ...plan };
  next.gantries = [
    ...(plan.gantries ?? []).filter((g) => g.room !== room),
    ...gantries,
  ];
  next.cranes = [
    ...(plan.cranes ?? []).filter((c) => c.room !== room),
    ...cranes,
  ];
  // A plan without any looks as one from before them.
  if (!next.gantries.length) delete next.gantries;
  if (!next.cranes.length) delete next.cranes;
  return next;
}
/** A person can stand under it and carry something. */
export const FULL_HEIGHT_M = 3;
const LEG_HALF_M = 0.2,
  LEG_APART_M = 7,
  /** Before a door. */
  DOOR_FREE_M = 1.6,
  WALL_M = 0.6;
/** Smallest field of a crane bridge. */
const BRIDGE_M = 6;

/** Boxes on the floor of a room where nothing else can stand, besides those of `standing`. */
function takenIn(plan: StationPlan, room: StationRoom): StationRect[] {
  const taken: StationRect[] = [];
  for (const { id, layout, origin } of LINE_DESIGNS)
    if (lineRoom(id) === room.id)
      for (const { vertices } of lineObstacles(id, layout, origin)) {
        const [x, y] = [0, 1].map((k) => vertices.map((v) => v[k]!));
        taken.push([
          Math.min(...x!),
          Math.min(...y!),
          Math.max(...x!),
          Math.max(...y!),
        ]);
      }
  for (const { a, b, at, axis, width } of plan.doors)
    if (a === room.id || b === room.id) {
      const [w, d] =
        axis === "x" ? [width / 2, DOOR_FREE_M] : [DOOR_FREE_M, width / 2];
      taken.push([at[0] - w, at[1] - d, at[0] + w, at[1] + d]);
    }
  return taken;
}
const meets = (a: StationRect, b: StationRect) =>
  Math.min(a[2], b[2]) > Math.max(a[0], b[0]) &&
  Math.min(a[3], b[3]) > Math.max(a[1], b[1]);
const around = ([x, y]: StationPoint, half: number): StationRect => [
  x - half,
  y - half,
  x + half,
  y + half,
];
const cm = (v: number) => Math.round(v * 100) / 100;

/** With legs under the edges of one part, at most 7 m apart, beside what stands on the floor. */
export function withLegs(
  plan: StationPlan,
  room: StationRoom,
  gantry: Gantry,
  part: StationRect,
  standing: readonly StationRect[],
): Gantry {
  const blocked = [
      ...takenIn(plan, room),
      ...standing,
      ...gantry.stairs.map(({ rect }) => rect),
    ],
    legs = [...(gantry.legs ?? [])],
    here = ([x, y]: StationPoint) =>
      x > part[0] && y > part[1] && x < part[2] && y < part[3];
  for (const { a, b } of gantryModel(gantry).edges) {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (long < 1.5) continue;
    const [ux, uy] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long],
      // The walkway is on the left of its edge.
      at = (t: number): StationPoint => [
        cm(a[0] + ux * t - uy * LEG_HALF_M),
        cm(a[1] + uy * t + ux * LEG_HALF_M),
      ],
      free = (p: StationPoint) =>
        here(p) &&
        blocked.every((r) => !meets(r, around(p, LEG_HALF_M))) &&
        legs.every(([x, y]) => Math.hypot(x - p[0], y - p[1]) >= 1.2),
      gaps = Math.max(1, Math.ceil((long - 2 * LEG_HALF_M) / LEG_APART_M));
    for (let i = 0; i <= gaps; i++) {
      const best = LEG_HALF_M + ((long - 2 * LEG_HALF_M) * i) / gaps;
      // The nearest free place to where it would stand best.
      for (let off = 0; off <= 16; off++) {
        const found = [best + off / 10, best - off / 10]
          .filter(
            (t) => t >= LEG_HALF_M - 0.01 && t <= long - LEG_HALF_M + 0.01,
          )
          .map(at)
          .find(free);
        if (!found) continue;
        legs.push(found);
        break;
      }
    }
  }
  return { ...gantry, legs };
}

const freeId = (list: readonly { id: string }[], kind: string) => {
  let n = 1;
  while (list.some(({ id }) => id === `${kind}-${n}`)) n++;
  return `${kind}-${n}`;
};
const inRoom = (r: StationRect, [x0, y0, x1, y1]: StationRect) =>
  r[0] >= x0 && r[1] >= y0 && r[2] <= x1 && r[3] <= y1;
const touches = (a: StationRect, b: StationRect) => {
  const x = Math.min(a[2], b[2]) - Math.max(a[0], b[0]),
    y = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  return (x > 0 && y >= 0) || (x >= 0 && y > 0);
};
export interface OverheadSpot {
  /** What it covers, for the drawing on the floor plan. */
  readonly rect: StationRect;
  readonly overhead?: RoomOverhead;
  readonly wrong?: string;
}
export interface WalkwayTool {
  readonly longM: number;
  readonly heightM: GantryHeight;
  readonly turned: boolean;
  readonly stair: GantryStairKind;
}
/** A walkway 2 m wide under the pointer. One that touches another of the same height becomes a part of it; else it
 * gets stairs at its end. */
export function walkwayAt(
  plan: StationPlan,
  room: StationRoom,
  at: StationPoint,
  { longM, heightM, turned, stair }: WalkwayTool,
  standing: readonly StationRect[],
): OverheadSpot {
  const [w, d] = turned ? [2, longM] : [longM, 2],
    x = Math.round(at[0] - w / 2),
    y = Math.round(at[1] - d / 2),
    rect: StationRect = [x, y, x + w, y + d];
  if (!inRoom(rect, room.rect))
    return { rect, wrong: "It does not fit into the room here" };
  const all = roomOverhead(plan, room.id),
    beside = all.gantries.find(
      (g) =>
        g.heightM === heightM && g.floors.some((floor) => touches(floor, rect)),
    );
  if (beside?.stairs.some((s) => meets(s.rect, rect)))
    return { rect, wrong: "The stairs of the other walkway are here" };
  const put = (next: Gantry): OverheadSpot => ({
    rect,
    overhead: {
      ...all,
      gantries: beside
        ? all.gantries.map((g) => (g === beside ? next : g))
        : [...all.gantries, next],
    },
  });
  if (beside)
    return put(
      withLegs(
        plan,
        room,
        { ...beside, floors: [...beside.floors, rect] },
        rect,
        standing,
      ),
    );
  const taken = [...takenIn(plan, room), ...standing],
    { runM, wideM } = GANTRY_STAIRS[stair],
    run = runM(heightM),
    ends: GantryStair[] = (["w", "s", "e", "n"] as StationSide[])
      // From the end of the walkway first, then from its long side.
      .sort((a, b) => Number(isEnd(b, turned)) - Number(isEnd(a, turned)))
      .map((side) => ({
        kind: stair,
        rect: stairBeside(rect, side, run, wideM),
        up: OPPOSITE[side],
      })),
    good = ends.find(
      ({ rect: s, up }) =>
        inRoom(withFootOf(s, up), room.rect) &&
        !taken.some((t) => meets(t, withFootOf(s, up))),
    );
  if (!good) return { rect, wrong: "There is no room for its stairs here" };
  return put(
    withLegs(
      plan,
      room,
      {
        ...{ id: freeId(plan.gantries ?? [], `${room.id}-gantry`) },
        ...{ wing: room.wing, deck: room.deck, room: room.id, heightM },
        ...{ floors: [rect], stairs: [good] },
      },
      rect,
      standing,
    ),
  );
}
const isEnd = (side: StationSide, turned: boolean) =>
  turned ? side === "s" || side === "n" : side === "w" || side === "e";
function stairBeside(
  [x0, y0, x1, y1]: StationRect,
  side: StationSide,
  run: number,
  wide: number,
): StationRect {
  return {
    w: [x0 - run, y0, x0, y0 + wide],
    e: [x1, y0, x1 + run, y0 + wide],
    s: [x0, y0 - run, x0 + wide, y0],
    n: [x0, y1, x0 + wide, y1 + run],
  }[side] as StationRect;
}
/** With 1 m of floor to step on. */
function withFootOf(
  [x0, y0, x1, y1]: StationRect,
  up: StationSide,
): StationRect {
  return [
    x0 - Number(up === "e"),
    y0 - Number(up === "n"),
    x1 + Number(up === "w"),
    y1 + Number(up === "s"),
  ];
}

/** A crane under the pointer. A bridge crane takes the longest field that the room has. */
export function craneAt(
  plan: StationPlan,
  room: StationRoom,
  at: StationPoint,
  kind: Exclude<CraneKind, "dock">,
  standing: readonly StationRect[],
): OverheadSpot {
  const all = roomOverhead(plan, room.id),
    base = {
      ...{ id: freeId(plan.cranes ?? [], `${room.id}-crane`), kind },
      ...{ wing: room.wing, deck: room.deck, room: room.id },
    },
    put = (rect: StationRect, crane: Crane): OverheadSpot => ({
      rect,
      overhead: { ...all, cranes: [...all.cranes, crane] },
    }),
    taken = [
      ...takenIn(plan, room),
      ...standing,
      ...all.gantries.flatMap((g) => g.stairs.map(({ rect }) => rect)),
    ];
  if (kind !== "bridge") {
    const spot: StationPoint = [
        Math.floor(at[0]) + 0.5,
        Math.floor(at[1]) + 0.5,
      ],
      rect = around(spot, 0.5);
    if (!inRoom(rect, room.rect))
      return { rect, wrong: "It does not fit into the room here" };
    if (taken.some((t) => meets(t, rect)))
      return { rect, wrong: "Something stands here" };
    return put(rect, { ...base, at: spot });
  }
  const [x0, y0, x1, y1] = room.rect,
    field: StationRect = [x0 + 1, y0 + 1, x1 - 1, y1 - 1],
    [w, d] = [field[2] - field[0], field[3] - field[1]];
  if (Math.min(w, d) < BRIDGE_M)
    return {
      rect: field,
      wrong: `A bridge crane needs a room of ${BRIDGE_M + 2} m or more`,
    };
  if (all.cranes.some((c) => c.kind === "bridge"))
    return { rect: field, wrong: "This room has a bridge crane" };
  const along = w >= d ? "x" : "y",
    long = Math.max(w, d),
    gaps = Math.ceil(long / 9),
    pillars: StationPoint[] = [];
  for (let i = 0; i <= gaps; i++)
    for (const side of [0, 1]) {
      const near = (long * i) / gaps;
      for (let off = 0; off <= 24; off++) {
        const found = [near + off / 8, near - off / 8]
          .filter((t) => t >= 0 && t <= long)
          .map((t): StationPoint =>
            along === "x"
              ? [cm(field[0] + t), field[side ? 3 : 1]]
              : [field[side ? 2 : 0], cm(field[1] + t)],
          )
          .find((p) => !taken.some((r) => meets(r, around(p, 0.3))));
        if (!found) continue;
        pillars.push(found);
        break;
      }
    }
  return put(field, { ...base, field, along, pillars });
}

/** What the thing is called on the screen of the designer. */
export const CRANE_NAMES: Record<CraneKind, string> = {
  bridge: "Bridge crane",
  jib: "Jib crane",
  arm: "Robot arm",
  dock: "Dock crane",
};
export const craneWords = (kind: CraneKind) =>
  `${CRANE_NAMES[kind]}, lifts ${CRANE_LOAD_KG[kind].toLocaleString("en")} kg`;

export interface OverheadFault {
  readonly key: string;
  readonly text: string;
}
/** What does not fit together in a room with gantries and cranes. `standing`: furniture on its floor. */
export function overheadFaults(
  plan: StationPlan,
  room: StationRoom,
  standing: readonly StationRect[],
): OverheadFault[] {
  const { gantries, cranes } = roomOverhead(plan, room.id);
  if (!gantries.length && !cranes.length) return [];
  const faults: OverheadFault[] = [],
    say = (key: string, text: string) =>
      faults.push({ key: `overhead:${key}`, text: `${room.name}: ${text}` }),
    taken = [...takenIn(plan, room), ...standing];
  // Ships fly in there, and the pad comes down with the ship on it.
  if (
    plan.berths.some(
      ({ kind, room: bay, hangar }) =>
        kind === "pad" && (bay === room.id || hangar === room.id),
    )
  )
    say("pad", "ships need the whole room of a landing pad");
  for (const g of gantries) {
    g.stairs.forEach(({ rect, up }, i) => {
      if (taken.some((t) => meets(t, withFootOf(rect, up))))
        say(`stair:${g.id}:${i}`, "something stands in the way of the stairs");
      if (
        !g.floors.some((floor) => meets(floor, withFootOf(rect, OPPOSITE[up])))
      )
        say(`lost:${g.id}:${i}`, "stairs lead to no walkway");
    });
    if (!connected(g)) say(`parts:${g.id}`, "a walkway falls into two parts");
    if (!g.legs?.length && !g.brackets?.length)
      say(`air:${g.id}`, "nothing holds this walkway up");
    if (
      g.heightM < FULL_HEIGHT_M &&
      plan.doors.some(
        ({ a, b, at }) =>
          (a === room.id || b === room.id) &&
          g.floors.some((floor) => meets(floor, around(at, DOOR_FREE_M))),
      )
    )
      say(`door:${g.id}`, "a low walkway closes a door");
  }
  for (const c of cranes)
    if (c.at && taken.some((t) => meets(t, around(c.at!, WALL_M / 2))))
      say(`foot:${c.id}`, "a crane stands in something else");
  return faults;
}
/** Every part of it is reached from every other. */
function connected({ floors, cabins = [] }: Gantry) {
  const parts = [
      ...floors,
      ...cabins.map(({ at: [x, y] }): StationRect => [x, y, x + 3, y + 3]),
    ],
    seen = new Set([0]),
    ways = [0];
  while (ways.length) {
    const from = parts[ways.pop()!];
    parts.forEach((to, i) => {
      if (!from || seen.has(i) || !touches(from, to)) return;
      seen.add(i);
      ways.push(i);
    });
  }
  return seen.size >= parts.length;
}

// --------------------------------------------------------------- from the wire

const MOST = 24;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const numbers = (v: unknown, n: number): number[] | undefined =>
  Array.isArray(v) &&
  v.length === n &&
  v.every((x) => typeof x === "number" && Number.isFinite(x))
    ? (v as number[])
    : undefined;
const listOf = (v: unknown, most = MOST): Record<string, unknown>[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > most || !v.every(isRecord))
    throw new Error("Invalid list in a gantry or crane");
  return v;
};
const oneOf = <T>(v: unknown, all: readonly T[]): T => {
  if (!all.includes(v as T)) throw new Error("Invalid gantry or crane");
  return v as T;
};
const need = <T>(v: T | undefined): T => {
  if (v === undefined) throw new Error("Invalid gantry or crane");
  return v;
};
const rects = (v: unknown): StationRect[] => {
  if (!Array.isArray(v) || v.length > 64)
    throw new Error("Invalid walkway of a gantry");
  return v.map((r) => {
    const [x0, y0, x1, y1] = need(numbers(r, 4)) as StationRect;
    if (x1 <= x0 || y1 <= y0 || (x1 - x0) * (y1 - y0) > 4000)
      throw new Error("Invalid walkway of a gantry");
    return [x0, y0, x1, y1];
  });
};
const points = (v: unknown, most: number): StationPoint[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > most)
    throw new Error("Invalid gantry or crane");
  return v.map((p) => [...need(numbers(p, 2))] as StationPoint);
};
const nameOf = (v: unknown) => {
  if (typeof v !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(v))
    throw new Error("Invalid gantry or crane id");
  return v;
};
const text = (v: unknown) => {
  if (typeof v !== "string" || !v || v.length > 96)
    throw new Error("Invalid gantry or crane");
  return v;
};
/** The gantries and cranes that a client sends for a room: known fields only. */
export function readRoomOverhead(raw: unknown, room: string): RoomOverhead {
  if (!isRecord(raw)) throw new Error("Invalid gantries of a room");
  const sides = ["n", "e", "s", "w"] as const,
    // `editStation` puts in where the room is.
    place = { wing: "", deck: 0, room };
  return {
    gantries: listOf(raw.gantries).map((g): Gantry => {
      const cabins = listOf(g.cabins, 4).map((c) => ({
          at: need(points([c.at], 1)[0]),
          door: oneOf(c.door, sides),
        })),
        brackets = listOf(g.brackets, 64).map((b) => ({
          at: need(points([b.at], 1)[0]),
          wall: oneOf(b.wall, sides),
          outM: oneOf(b.outM, [1, 2] as const),
        })),
        legs = points(g.legs, 200);
      return {
        ...{ id: nameOf(g.id), ...place },
        heightM: oneOf(g.heightM, [1.5, 3] as const),
        floors: rects(g.floors),
        stairs: listOf(g.stairs, 16).map((s) => ({
          kind: oneOf(s.kind, ["stair", "steep", "ladder"] as const),
          rect: need(rects([s.rect])[0]),
          up: oneOf(s.up, sides),
        })),
        ...(cabins.length && { cabins }),
        ...(legs.length && { legs }),
        ...(brackets.length && { brackets }),
      };
    }),
    cranes: listOf(raw.cranes).map((c): Crane => {
      const pillars = points(c.pillars, 64);
      return {
        ...{ id: nameOf(c.id), ...place },
        kind: oneOf(c.kind, ["bridge", "jib", "arm", "dock"] as const),
        ...(c.field !== undefined && { field: need(rects([c.field])[0]) }),
        ...(c.along !== undefined && {
          along: oneOf(c.along, ["x", "y"] as const),
        }),
        ...(c.at !== undefined && { at: need(points([c.at], 1)[0]) }),
        ...(pillars.length && { pillars }),
        ...(c.desk !== undefined && { desk: text(c.desk) }),
        ...(c.orders !== undefined && {
          orders: listOf(c.orders, 8).map((o) => ({
            from: text(o.from),
            to: text(o.to),
            ...(o.goods !== undefined && { goods: text(o.goods) }),
          })),
        }),
      };
    }),
  };
}
