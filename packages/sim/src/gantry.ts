/** The geometry of a gantry, worked out from its plan once: what stands in the way on the floor, where one walks
 * up there, and its edges for the drawing. Metres of the wing. */
import {
  CRANE_RAIL_M,
  HOLD_GANTRY,
  HOLD_WALK_OFFSET_M,
  GANTRY_CABIN_M,
  type Gantry,
  type GantryStair,
  type GantryStairKind,
} from "@sidereal/content/gantry";
import type {
  StationPlan,
  StationPoint,
  StationRect,
  StationSide,
} from "@sidereal/content/station-plan";
import type { DeckColliderSegment } from "./construction-collision";
import {
  STAIR_BOARD_RISE_M,
  stairAxis,
  stairBarriers,
  type StairLoad,
} from "./station-stairs";
import { OUT, RAIL_HALF_M, stairSide } from "./station-rails";

/** Floor before the first step that still counts, so that a body at the foot stands on something. */
export const GANTRY_FOOT_M = 1;
const SIDES = ["s", "e", "n", "w"] as const;
export const OPPOSITE: Record<StationSide, StationSide> = {
  n: "s",
  s: "n",
  e: "w",
  w: "e",
};
/** One side of a rectangle, counter-clockwise: the rectangle is on its left. */
export function rectSide(
  [x0, y0, x1, y1]: StationRect,
  side: StationSide,
): [StationPoint, StationPoint] {
  return {
    s: [
      [x0, y0],
      [x1, y0],
    ],
    e: [
      [x1, y0],
      [x1, y1],
    ],
    n: [
      [x1, y1],
      [x0, y1],
    ],
    w: [
      [x0, y1],
      [x0, y0],
    ],
  }[side] as [StationPoint, StationPoint];
}
const inside = (x: number, y: number, r: StationRect) =>
  x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];

export interface GantryEdge {
  side: StationSide;
  /** Counter-clockwise, on the outer line of the tiles. */
  a: StationPoint;
  b: StationPoint;
  /** Stairs begin here: no rail. */
  open: boolean;
}
export interface GantryModel {
  gantry: Gantry;
  tiles: StationPoint[];
  edges: GantryEdge[];
  /** Corners of the rails, inside the tiles. */
  posts: StationPoint[];
  cabins: { rect: StationRect; door: StationSide }[];
  /** Everything one can stand on, with the floor at the foot of each stair. */
  walk: {
    floors: StationRect[];
    segments: DeckColliderSegment[];
  };
  /** What people on the floor of the room walk into. */
  ground: DeckColliderSegment[];
  clearances: ReturnType<typeof stairBarriers>[];
  below: Record<StairLoad, DeckColliderSegment[]>;
}

const cabinRect = ([x, y]: StationPoint): StationRect => [
  x,
  y,
  x + GANTRY_CABIN_M,
  y + GANTRY_CABIN_M,
];
/** The tile over a cell, by its lower corner. */
const key = (x: number, y: number) => `${x},${y}`;

export function gantryModel(
  gantry: Gantry,
  /** Its stairs may stand against a wall of the room. */
  byWalls = false,
): GantryModel {
  const { id, heightM, stairs } = gantry;
  const tiles = new Map<string, StationPoint>(),
    cabins = (gantry.cabins ?? []).map(({ at, door }) => ({
      rect: cabinRect(at),
      door,
    })),
    inCabin = (x: number, y: number) =>
      cabins.some(({ rect }) => inside(x + 0.5, y + 0.5, rect));
  for (const [x0, y0, x1, y1] of gantry.floors)
    for (let x = x0; x < x1; x++)
      for (let y = y0; y < y1; y++)
        if (!inCabin(x, y)) tiles.set(key(x, y), [x, y]);
  /** The tile sides at which a stair arrives. */
  const heads = new Set<string>();
  for (const { rect, up } of stairs) {
    const [a, b] = rectSide(rect, up),
      n = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]));
    for (let i = 0; i < n; i++) {
      const x = Math.min(a[0], b[0]) + (a[0] === b[0] ? 0 : i),
        y = Math.min(a[1], b[1]) + (a[1] === b[1] ? 0 : i);
      const [tx, ty] = [x + (up === "w" ? -1 : 0), y + (up === "s" ? -1 : 0)];
      heads.add(`${key(tx, ty)}:${OPPOSITE[up]}`);
    }
  }
  const edges: GantryEdge[] = [],
    posts = new Map<string, StationPoint>();
  const bare = new Map<string, boolean | undefined>();
  for (const [x, y] of tiles.values())
    for (const side of SIDES) {
      const [dx, dy] = OUT[side];
      if (tiles.has(key(x + dx, y + dy)) || inCabin(x + dx, y + dy)) continue;
      bare.set(`${key(x, y)}:${side}`, heads.has(`${key(x, y)}:${side}`));
    }
  for (const [x, y] of tiles.values())
    for (const [i, side] of SIDES.entries()) {
      const open = bare.get(`${key(x, y)}:${side}`);
      if (open === undefined) continue;
      const [a, b] = rectSide([x, y, x + 1, y + 1], side);
      // Runs of one kind become one edge: only its first tile makes it.
      const back = OUT[SIDES[(i + 3) % 4]!],
        on = OUT[SIDES[(i + 1) % 4]!];
      const of = (n: number) =>
        bare.get(`${key(x + on[0] * n, y + on[1] * n)}:${side}`);
      if (bare.get(`${key(x + back[0], y + back[1])}:${side}`) === open)
        continue;
      let n = 1;
      while (of(n) === open) n++;
      const end: StationPoint = [
        b[0] + on[0] * (n - 1),
        b[1] + on[1] * (n - 1),
      ];
      edges.push({ side, a, b: end, open });
      if (open) continue;
      for (const [p, way] of [
        [a, 1],
        [end, -1],
      ] as const) {
        const at: StationPoint = [
          p[0] - OUT[side][0] * POST_IN_M + on[0] * way * POST_IN_M,
          p[1] - OUT[side][1] * POST_IN_M + on[1] * way * POST_IN_M,
        ];
        // At an inner corner the rails of two tiles end short of each other: one post closes the gap.
        const [bx, by] = [
          x + (way > 0 ? back[0] : on[0] * n),
          y + (way > 0 ? back[1] : on[1] * n),
        ];
        if (
          tiles.has(key(bx, by)) &&
          bare.get(`${key(bx, by)}:${side}`) === undefined
        )
          at.splice(
            0,
            2,
            p[0] - OUT[side][0] * POST_IN_M - on[0] * way * POST_IN_M,
            p[1] - OUT[side][1] * POST_IN_M - on[1] * way * POST_IN_M,
          );
        posts.set(at.map((v) => v.toFixed(2)).join(), at);
      }
    }

  const rail = (name: string, a: StationPoint, b: StationPoint) => ({
    id: `gantry:${id}:${name}`,
    a,
    b,
    halfWidthM: RAIL_HALF_M,
  });
  const sidesOf = (stair: GantryStair, i: number, rect: StationRect) =>
    SIDES.filter(
      (side) => side !== stair.up && side !== OPPOSITE[stair.up],
    ).map((side) => {
      const [a, b] = rectSide(rect, side);
      return {
        ...rail(`stair-${i}:${side}`, a, b),
        ...(byWalls && stairSide(side, a, b)),
      };
    });
  const walls = stairs.flatMap((stair, i) => sidesOf(stair, i, stair.rect)),
    // The step that leaves the stair ends beside it, where the wall of the room counts.
    wallsAbove = byWalls
      ? stairs.flatMap((stair, i) => sidesOf(stair, i, withFoot(stair)))
      : walls;
  const cabinWalls = cabins.flatMap(({ rect, door }, i) =>
    SIDES.flatMap((side) => {
      const [a, b] = rectSide(rect, side);
      if (side !== door) return [rail(`cabin-${i}:${side}`, a, b)];
      const at = (t: number): StationPoint => [
        a[0] + ((b[0] - a[0]) * t) / GANTRY_CABIN_M,
        a[1] + ((b[1] - a[1]) * t) / GANTRY_CABIN_M,
      ];
      return [
        rail(`cabin-${i}:${side}:1`, a, at(1)),
        rail(`cabin-${i}:${side}:2`, at(2), b),
      ];
    }),
  );
  const rails = edges
    .filter(({ open }) => !open)
    .map(({ a, b }, i) => rail(`edge-${i}`, a, b));
  const outline = edges.map(({ a, b }, i) => rail(`under-${i}`, a, b));
  const clearances: ReturnType<typeof stairBarriers>[] = [];
  const below: Record<StairLoad, DeckColliderSegment[]> = {
    standing: [],
    crouched: [],
    loaded: [],
  };
  for (const [i, stair] of stairs.entries()) {
    const { rect, up } = stair;
    // The low bridge has a closed perimeter and the ladder has a cage.
    const open = byWalls && heightM >= 3 && stair.kind !== "ladder";
    const parts = open
      ? stairBarriers(
          "gantry:" + id + ":" + i,
          rect,
          up,
          heightM,
          stairAxis(rect, up).run,
          true,
        )
      : undefined;
    if (parts) clearances.push(parts);
    const closed = [
      ...sidesOf(stair, i, rect),
      rail(`stair-${i}:${up}`, ...rectSide(rect, up)),
    ];
    for (const load of ["standing", "crouched", "loaded"] as const)
      below[load].push(...(parts?.[load].segments ?? closed));
  }
  if (heightM < 3)
    for (const group of Object.values(below)) group.push(...outline);
  return {
    gantry,
    tiles: [...tiles.values()],
    edges,
    posts: [...posts.values()],
    cabins,
    walk: {
      floors: [
        ...gantry.floors,
        ...cabins.map(({ rect }) => rect),
        ...stairs.map(withFoot),
      ],
      segments: [...rails, ...wallsAbove, ...cabinWalls],
    },
    ground: below.standing,
    below,
    clearances,
  };
}
/** Posts stand in the line of the rails, not on the edge of the tile. */
const POST_IN_M = 0.07;

function withFoot({ rect: [x0, y0, x1, y1], up }: GantryStair): StationRect {
  const f = GANTRY_FOOT_M;
  return [
    up === "e" ? x0 - f : x0,
    up === "n" ? y0 - f : y0,
    up === "w" ? x1 + f : x1,
    up === "s" ? y1 + f : y1,
  ];
}

/** What of the gantries and cranes stands on the floor. */
export function overheadBlockers(plan: StationPlan) {
  const box = ([x, y]: StationPoint, half: number, heightM: number) => ({
    rect: [x - half, y - half, x + half, y + half] as StationRect,
    heightM,
  });
  return [
    ...(plan.gantries ?? []).map(({ legs = [], heightM, ...at }) => ({
      ...at,
      boxes: legs.map((leg) => box(leg, 0.18, heightM - 0.14)),
    })),
    ...(plan.cranes ?? []).map(({ at: column, pillars = [], ...at }) => ({
      ...at,
      boxes: [
        ...pillars.map((p) => box(p, 0.24, CRANE_RAIL_M)),
        ...(column
          ? [
              at.kind === "jib"
                ? box(column, 0.32, 3.1)
                : box(column, 0.48, 2.2),
            ]
          : []),
      ],
    })),
  ];
}

const known = new WeakMap<StationPlan, ReadonlyMap<string, GantryModel>>();
export function stationGantries(
  plan: StationPlan,
): ReadonlyMap<string, GantryModel> {
  let models = known.get(plan);
  if (!models)
    known.set(
      plan,
      (models = new Map(
        (plan.gantries ?? []).map((g) => [g.id, gantryModel(g, true)]),
      )),
    );
  return models;
}
/** 0 at the foot, 1 at the top. */
function climbed({ rect, up }: GantryStair, x: number, y: number) {
  const [x0, y0, x1, y1] = rect,
    run = up === "n" || up === "s" ? y1 - y0 : x1 - x0,
    at = { n: y - y0, e: x - x0, s: y1 - y, w: x1 - x }[up];
  return Math.max(0, Math.min(1, at / run));
}
const stairAt = ({ gantry }: GantryModel, x: number, y: number) =>
  gantry.stairs.find(({ rect }) => inside(x, y, rect));

/** Is a body on this gantry after a step? From the floor one gets on only by its stairs. */
export function onGantry(
  model: GantryModel,
  x: number,
  y: number,
  was: boolean,
): boolean {
  const stair = stairAt(model, x, y);
  if (stair)
    return (
      was ||
      model.gantry === HOLD_GANTRY ||
      stair.kind === "ladder" ||
      model.gantry.heightM < 3 ||
      climbed(stair, x, y) * model.gantry.heightM <= STAIR_BOARD_RISE_M
    );
  return (
    was &&
    (model.gantry.floors.some((r) => inside(x, y, r)) ||
      model.cabins.some(({ rect }) => inside(x, y, rect)))
  );
}
/** What is left of the speed on the floor plan. A caged ladder rises 3 m over 1 m: at a run one is up in two seconds. */
export const GANTRY_PACE: Record<GantryStairKind, number> = {
  stair: 0.7,
  steep: 0.5,
  ladder: 0.1,
};
/** Metres in which a body slows down at the first step and speeds up at the last. */
const PACE_EASE_M: Record<GantryStairKind, number> = {
  stair: 0.5,
  steep: 0.3,
  ladder: 0.1,
};
/** The pace at a point for somebody on this gantry; 1 on its floors. */
export function gantryPace(
  { gantry }: GantryModel,
  x: number,
  y: number,
  riding = true,
) {
  let pace = 1;
  for (const stair of gantry.stairs) {
    if (!inside(x, y, stair.rect)) continue;
    if (
      !riding &&
      stair.kind !== "ladder" &&
      climbed(stair, x, y) * gantry.heightM > STAIR_BOARD_RISE_M
    )
      continue;
    const { rect, up, kind } = stair,
      run = up === "n" || up === "s" ? rect[3] - rect[1] : rect[2] - rect[0],
      s = climbed(stair, x, y) * run,
      eased = Math.min(1, Math.min(s, run - s) / PACE_EASE_M[kind]);
    pace = Math.min(pace, 1 - (1 - GANTRY_PACE[kind]) * eased);
  }
  return pace;
}
/** The ladder of this gantry that a point is on, and how far up, 0 to 1. */
export function gantryLadder({ gantry }: GantryModel, x: number, y: number) {
  const stair = gantry.stairs.find(
    ({ kind, rect }) => kind === "ladder" && inside(x, y, rect),
  );
  return stair && { stair, climbed: climbed(stair, x, y) };
}
/** Top of the step under a point in line with a stair, for feet, metres over the floor of the room. The steps are
 * those of the models (scripts/art_library/station_furnish/gantry.py). A ladder has none. */
export function gantryTread(
  { heightM, stairs }: Pick<Gantry, "heightM" | "stairs">,
  index: number,
  x: number,
  y: number,
) {
  const t = climbed(stairs[index]!, x, y),
    n = Math.round(heightM / 0.2);
  return t <= 0 ? 0 : (Math.min(n, Math.floor(t * n) + 1) * heightM) / n;
}
/** Metres over the floor of the room. */
export function gantryHeight(model: GantryModel, x: number, y: number) {
  const stair = stairAt(model, x, y);
  return model.gantry.heightM * (stair ? climbed(stair, x, y) : 1);
}

/** In this ship the first metre of the floor is the entry to the stairs.
 * A visit on the walkway and one underneath share the same deck and room. */
const hold = gantryModel(HOLD_GANTRY);
export function holdTread(x: number, y: number, above: boolean) {
  y -= HOLD_WALK_OFFSET_M;
  if (!onGantry(hold, x, y, above)) return 0;
  return inside(x, y, HOLD_GANTRY.stairs[0]!.rect)
    ? gantryTread(HOLD_GANTRY, 0, x, y)
    : HOLD_GANTRY.heightM;
}
/** Fixed stair guards and legs. The upper rails are used only by people on the grating. */
export function holdRails(): StationRect[] {
  const [x0, y0, x1, y1] = HOLD_GANTRY.stairs[0]!.rect,
    a = y0 + HOLD_WALK_OFFSET_M,
    b = y1 + HOLD_WALK_OFFSET_M;
  return [
    [x0, a, x1, a + RAIL_HALF_M],
    [x0, b - RAIL_HALF_M, x1, b],
    ...(HOLD_GANTRY.legs ?? []).map(([x, y]): StationRect => [
      x - 0.08,
      y + HOLD_WALK_OFFSET_M - 0.08,
      x + 0.08,
      y + HOLD_WALK_OFFSET_M + 0.08,
    ]),
  ];
}
export function holdSegments(
  above: boolean,
  project: (p: StationPoint) => readonly [number, number],
) {
  const at = ([x, y]: StationPoint): StationPoint => [
    ...project([x, y + HOLD_WALK_OFFSET_M]),
  ];
  return (above ? hold.walk.segments : hold.ground).map((s) => ({
    ...s,
    a: at(s.a),
    b: at(s.b),
  }));
}
