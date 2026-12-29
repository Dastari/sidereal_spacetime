import {
  gantryHeight,
  onGantry,
  stationGantries,
  type GantryModel,
} from "./gantry";
import {
  stationDoorGlazed,
  stationDoorSides,
  stationHangars,
  stationLinkOpening,
  stationStairRun,
  type StationDoor,
  type StationLink,
  type StationPlan,
  type StationPoint,
  type StationRect,
  type StationRoom,
  type StationSide,
} from "@sidereal/content/station-plan";
import { stationGateRed, type StationGateState } from "./station-checkpoint";
import type { DeckColliderSegment } from "./construction-collision";
export {
  STAIR_BOARD_RISE_M,
  STEP,
  stairCount,
  stairLoadOf,
  type StairLoad,
} from "./station-stairs";
import {
  STAIR_BOARD_RISE_M,
  stairBarriers,
  stairCount,
  type StairLoad,
} from "./station-stairs";
import { RAIL_HALF_M, stairSide } from "./station-rails";
import {
  stationDockDeck,
  stationToWing,
  type CompiledStation,
  type StationBoundaryKind,
} from "./station-structure";
import {
  stationDoorClearance,
  stationDoorOpen,
  stationDoorTiming,
  type StationDoorState,
  type StationDoorTiming,
} from "./station-door";
import {
  restingLift,
  stationLiftDoor,
  stationLiftHeight,
  stationLiftSpec,
  type StationLiftSpec,
  type StationLiftState,
} from "./station-lift";

/** Everything a person passes through, worked out once per plan revision: doors,
 * stairs, lift shafts and arches in wing metres. The live part is only the door
 * and lift states and the clock. Server and client use the same functions. */

/** Where a body is. Its height is not part of it: `stationHeight` works that out. */
export interface StationPlace {
  wing: string;
  /** Always a real deck. On a stair it changes half way, in a lift on arrival. */
  deck: number;
  x: number;
  y: number;
  /** The stair or lift the body is on, else "". */
  link: string;
}
export interface StationLive {
  /** Monotonic revision incremented whenever door, lift or gate state changes.
   * Callers that mutate a live view in place bump this; omitted when unknown. */
  readonly revision?: number;
  door(id: string): StationDoorState | undefined;
  lift(id: string): StationLiftState | undefined;
  gate(id: string): StationGateState | undefined;
}
/** One set of leaves. A plan door has one; an airlock has two (`id` and `id~b`). */
export interface StationDoorway {
  id: string;
  door: StationDoor;
  timing: StationDoorTiming;
  a: StationPoint;
  b: StationPoint;
  /** 0: the wall runs along x; 1: along y. */
  axis: 0 | 1;
  /** Room behind it that people may always leave, whatever the lock or permit. */
  inner: string;
  /** Asks for permission, except on the way out. */
  staffOnly: boolean;
  /** Leads to the hangar under this pad: only for people whose ship is there. */
  pad?: string;
  /** The other leaves of the same airlock. */
  pair?: string;
  /** The lock between the two. */
  chamber?: StationRect;
}
export interface StationStair {
  link: StationLink;
  lower: number;
  upper: number;
  /** Climbing metres; beyond them the landing is flat. */
  run: number;
  rise: number;
  margins: [number, number];
  ground: ReturnType<typeof stairBarriers>;
  rails: DeckColliderSegment[];
}
export interface StationShaft {
  buttons?: readonly { deck: number; room: StationRect; at: StationPoint }[];
  link: StationLink;
  spec: StationLiftSpec;
  /** Deck where an unused cabin stands. */
  home: number;
  /** Door opening at each deck. */
  doors: ReadonlyMap<
    number,
    { side: StationSide; a: StationPoint; b: StationPoint }
  >;
}
/** A scanner gate: two thick posts, `a` to `b` is the clear way between them. */
export interface StationGate {
  id: string;
  wing: string;
  deck: number;
  a: StationPoint;
  b: StationPoint;
  axis: 0 | 1;
}
interface Cell {
  gates: StationGate[];
  segments: DeckColliderSegment[];
  floors: StationRect[];
  doorways: StationDoorway[];
  stairs: StationStair[];
  shafts: StationShaft[];
}
export interface StationWays {
  plan: StationPlan;
  /** Heights count from the floor of this deck, where the ships dock. */
  zeroDeck: number;
  doorways: ReadonlyMap<string, StationDoorway>;
  stairs: ReadonlyMap<string, StationStair>;
  shafts: ReadonlyMap<string, StationShaft>;
  gates: ReadonlyMap<string, StationGate>;
  /** Raised walkways, by id and, keyed `wing:deck`, by where they stand. */
  gantries: ReadonlyMap<string, GantryModel>;
  gantriesOn: ReadonlyMap<string, readonly GantryModel[]>;
  rooms: ReadonlyMap<string, StationRoom>;
  cells: ReadonlyMap<string, Cell>;
  /** The same for a whole deck, keyed `wing:deck`. */
  decks: ReadonlyMap<string, Cell>;
}

export const BODY_RADIUS_M = 0.3;
const LEAF_HALF_M = 0.08;
/** A body this close to the line of the leaves is in their way. */
const IN_THE_WAY_M = BODY_RADIUS_M + LEAF_HALF_M + 0.07;
/** Scanner gate: clear width, post thickness and depth. */
export const GATE_SIZE_M = { clear: 1.2, post: 0.5, deep: 1.2 } as const;
const CELL_M = 8;
/** Every cell also holds what lies this near to it. More than any sensor reach,
 * and more than a body walks in the longest single step. */
const REACH_M = 4;
const NONE: Cell = {
  segments: [],
  floors: [],
  doorways: [],
  stairs: [],
  shafts: [],
  gates: [],
};
const cellKey = (wing: string, deck: number, cx: number, cy: number) =>
  `${wing}:${deck}:${cx}:${cy}`;
const within = (x: number, y: number, r: StationRect, pad = 0) =>
  x >= r[0] - pad && x <= r[2] + pad && y >= r[1] - pad && y <= r[3] + pad;

/** So far the side of a stair keeps from the line of a wall it runs along: past its plates. */
const STAIR_OFF_WALL_M = 0.2;
/** The parts of a line along a link's edge where the rooms have nothing of their
 * own: a wall in the same place needs no pane before it, nor a rail one more. */
export function bareAlong(
  station: CompiledStation | undefined,
  link: StationLink,
  deck: number,
  [axis, line, from, to]: readonly [0 | 1, number, number, number],
  kinds: readonly StationBoundaryKind[],
) {
  let bare: [number, number][] = [[from, to]];
  if (!station) return bare;
  const wing = station.plan.wings.find(({ id }) => id === link.wing)!;
  for (const { wing: own, kind, a, b } of station.decks.get(deck)?.walls ??
    []) {
    if (own !== link.wing || !kinds.includes(kind)) continue;
    const [p, q] = [stationToWing(wing, a), stationToWing(wing, b)],
      off = [p, q].map((v) => Math.abs(v[1 - axis]! - line));
    if (Math.max(...off) > 0.05) continue;
    const [start, end] = [p[axis], q[axis]].sort((v, w) => v - w) as [
      number,
      number,
    ];
    bare = bare.flatMap(([s, t]): [number, number][] => [
      [s, Math.min(t, start)],
      [Math.max(s, end), t],
    ]);
  }
  return bare.filter(([s, t]) => t - s > 0.05);
}

/** Wall plates move a stringer away from the edge of a flight. Distances
 * from the smaller and the larger transverse coordinate, in wing metres. */
export function stairMargins(
  station: CompiledStation | undefined,
  link: StationLink,
  lower: number,
): [number, number] {
  const [x0, y0, x1, y1] = link.rect;
  const axis = link.up === "n" || link.up === "s" ? 1 : 0;
  const [from, to] = axis ? [y0, y1] : [x0, x1];
  function gap(line: number) {
    const bare = bareAlong(
      station,
      link,
      lower,
      [axis, line, from, to],
      ["wall", "hull"],
    ).reduce((sum, [s, t]) => sum + t - s, 0);
    return bare < to - from - 0.5 ? STAIR_OFF_WALL_M : 0;
  }
  return axis ? [gap(x0), gap(x1)] : [gap(y0), gap(y1)];
}

export function compileStationWays(
  plan: StationPlan,
  station?: CompiledStation,
): StationWays {
  const rooms = new Map(plan.rooms.map((room) => [room.id, room]));
  const zeroDeck = stationDockDeck(plan),
    hangars = stationHangars(plan);
  const doorways = new Map<string, StationDoorway>(),
    stairs = new Map<string, StationStair>(),
    shafts = new Map<string, StationShaft>(),
    gates = new Map<string, StationGate>(),
    cells = new Map<string, Cell>(),
    decks = new Map<string, Cell>();
  const near = (
    wing: string,
    deck: number,
    [x0, y0, x1, y1]: StationRect,
    put: (cell: Cell) => void,
  ) => {
    const into = (map: Map<string, Cell>, key: string) => {
      let cell = map.get(key);
      if (!cell)
        map.set(
          key,
          (cell = {
            segments: [],
            floors: [],
            doorways: [],
            stairs: [],
            shafts: [],
            gates: [],
          }),
        );
      put(cell);
    };
    const at = (v: number) => Math.floor(v / CELL_M);
    into(decks, `${wing}:${deck}`);
    for (let cx = at(x0 - REACH_M); cx <= at(x1 + REACH_M); cx++)
      for (let cy = at(y0 - REACH_M); cy <= at(y1 + REACH_M); cy++)
        into(cells, cellKey(wing, deck, cx, cy));
  };
  const wall = (
    wing: string,
    deck: number,
    id: string,
    a: StationPoint,
    b: StationPoint,
    halfWidthM: number,
  ) => {
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) return;
    const segment: DeckColliderSegment = { id, a, b, halfWidthM };
    near(
      wing,
      deck,
      [
        Math.min(a[0], b[0]),
        Math.min(a[1], b[1]),
        Math.max(a[0], b[0]),
        Math.max(a[1], b[1]),
      ],
      (cell) => cell.segments.push(segment),
    );
  };

  for (const door of plan.doors) {
    const axis = door.axis === "x" ? 0 : 1,
      half = door.width / 2,
      ends = (at: StationPoint): [StationPoint, StationPoint] =>
        axis === 0
          ? [
              [at[0] - half, at[1]],
              [at[0] + half, at[1]],
            ]
          : [
              [at[0], at[1] - half],
              [at[0], at[1] + half],
            ];
    const [a, b] = ends(door.at);
    if (door.kind === "window") {
      wall(door.wing, door.deck, `window:${door.id}`, a, b, LEAF_HALF_M);
      continue;
    }
    if (door.kind === "arch" || door.kind === "counter") continue;
    const roomA = rooms.get(door.a)!,
      roomB = rooms.get(door.b)!;
    const { inner, staffOnly } = stationDoorSides(door, roomA, roomB);
    const timing = stationDoorTiming(door.kind, door.width);
    const add = (
      id: string,
      at: StationPoint,
      extra: Partial<StationDoorway> = {},
    ) => {
      const [p, q] = ends(at);
      const way: StationDoorway = {
        id,
        door,
        timing,
        a: p,
        b: q,
        axis,
        inner,
        staffOnly,
        ...(hangars.has(inner) && { pad: hangars.get(inner)!.id }),
        ...extra,
      };
      doorways.set(id, way);
      near(door.wing, door.deck, [p[0], p[1], q[0], q[1]], (cell) =>
        cell.doorways.push(way),
      );
    };
    if (door.kind !== "airlock" || !door.chamber) {
      add(door.id, door.at);
      continue;
    }
    const across = 1 - axis;
    const into = roomB.rect[across]! >= door.at[across]! ? 1 : -1;
    const far: StationPoint = [...door.at];
    far[across] = far[across]! + into * door.chamber;
    const [fa, fb] = ends(far);
    const chamber: StationRect = [
      Math.min(a[0], fa[0]),
      Math.min(a[1], fa[1]),
      Math.max(b[0], fb[0]),
      Math.max(b[1], fb[1]),
    ];
    const other = `${door.id}~b`;
    add(door.id, door.at, { pair: other, chamber });
    add(other, far, { pair: door.id, chamber });
    wall(door.wing, door.deck, `lock:${door.id}:1`, a, fa, LEAF_HALF_M);
    wall(door.wing, door.deck, `lock:${door.id}:2`, b, fb, LEAF_HALF_M);
  }

  for (const link of plan.links) {
    const decks = link.stops.map((s) => s.deck),
      lower = Math.min(...decks),
      upper = Math.max(...decks);
    if (link.kind === "stair") {
      const run = stationStairRun(link),
        rise = (upper - lower) * plan.deckPitchM,
        margins = stairMargins(station, link, lower);
      stairs.set(link.id, {
        link,
        lower,
        upper,
        run,
        rise,
        margins,
        rails: [],
        ground: stairBarriers(
          "under:" + link.id,
          link.rect,
          link.up!,
          rise,
          run,
          false,
          margins,
        ),
      });
    } else {
      const spec = stationLiftSpec(link.kind, decks, plan.deckPitchM, zeroDeck);
      const doors = new Map<
        number,
        { side: StationSide; a: StationPoint; b: StationPoint }
      >();
      for (const deck of decks) {
        const open = stationLinkOpening(link, deck);
        if (!open) continue;
        const length = Math.hypot(open.b[0] - open.a[0], open.b[1] - open.a[1]);
        const width = Math.min(
          length - 0.8,
          link.kind === "goods-lift" ? 5 : 2.4,
        );
        const mid: StationPoint = [
            (open.a[0] + open.b[0]) / 2,
            (open.a[1] + open.b[1]) / 2,
          ],
          ux = (open.b[0] - open.a[0]) / length,
          uy = (open.b[1] - open.a[1]) / length;
        doors.set(deck, {
          side: open.side,
          a: [mid[0] - (ux * width) / 2, mid[1] - (uy * width) / 2],
          b: [mid[0] + (ux * width) / 2, mid[1] + (uy * width) / 2],
        });
      }
      const buttons = plan.fixtures.flatMap((f) => {
        if (f.kind !== "work-lift" || f.connection !== link.id) return [];
        const room = rooms.get(f.room);
        return room ? [{ deck: f.deck, room: room.rect, at: f.at }] : [];
      });
      shafts.set(link.id, {
        ...(buttons.length && { buttons }),
        link,
        spec,
        home: decks.includes(2) ? 2 : lower,
        doors,
      });
    }
    for (const deck of decks) {
      const stair = stairs.get(link.id),
        shaft = shafts.get(link.id);
      near(link.wing, deck, link.rect, (cell) => {
        cell.floors.push(link.rect);
        if (stair) cell.stairs.push(stair);
        if (shaft) cell.shafts.push(shaft);
      });
      // Four sides, with a gap where people step on and off. A hoist has none.
      const opening = stair
        ? stationLinkOpening(link, deck)
        : link.kind === "hoist"
          ? undefined
          : shaft?.doors.get(deck);
      const [x0, y0, x1, y1] = link.rect;
      const sides: [StationSide, StationPoint, StationPoint][] = [
        ["s", [x0, y0], [x1, y0]],
        ["n", [x0, y1], [x1, y1]],
        ["w", [x0, y0], [x0, y1]],
        ["e", [x1, y0], [x1, y1]],
      ];
      const along = stair && (link.up === "n" || link.up === "s" ? "we" : "ns");
      for (const [side, a, b] of sides) {
        const id = `${link.kind}:${link.id}:${deck}:${side}`;
        const piece = (name: string, from: StationPoint, to: StationPoint) => {
          const rail = along?.includes(side)
            ? stairSide(side, from, to)
            : { a: from, b: to, halfWidthM: RAIL_HALF_M };
          if (stair && deck === lower && side !== opening?.side)
            stair.rails.push({ id: name, ...rail });
          else wall(link.wing, deck, name, rail.a, rail.b, rail.halfWidthM);
        };
        if (opening?.side !== side) {
          piece(id, a, b);
          continue;
        }
        piece(`${id}:1`, a, opening.a);
        piece(`${id}:2`, opening.b, b);
      }
    }
  }
  for (const fixture of plan.fixtures) {
    if (fixture.kind !== "scanner-gate") continue;
    const axis = Math.round(fixture.rotationDeg / 90) % 2 ? 1 : 0;
    const at = (along: number, across: number): StationPoint =>
      axis === 0
        ? [fixture.at[0] + along, fixture.at[1] + across]
        : [fixture.at[0] + across, fixture.at[1] + along];
    const { clear, post, deep } = GATE_SIZE_M,
      half = post / 2;
    const gate: StationGate = {
      id: fixture.id,
      wing: fixture.wing,
      deck: fixture.deck,
      a: at(-clear / 2, 0),
      b: at(clear / 2, 0),
      axis,
    };
    gates.set(gate.id, gate);
    near(
      fixture.wing,
      fixture.deck,
      [...at(-clear / 2 - post, -deep), ...at(clear / 2 + post, deep)],
      (cell) => cell.gates.push(gate),
    );
    for (const side of [-1, 1])
      wall(
        fixture.wing,
        fixture.deck,
        `gate:${gate.id}:${side}`,
        at(side * (clear / 2 + half), half - deep / 2),
        at(side * (clear / 2 + half), deep / 2 - half),
        half,
      );
  }
  const gantries = stationGantries(plan),
    gantriesOn = new Map<string, GantryModel[]>();
  for (const model of gantries.values()) {
    const key = `${model.gantry.wing}:${model.gantry.deck}`;
    gantriesOn.set(key, [...(gantriesOn.get(key) ?? []), model]);
  }
  return {
    plan,
    zeroDeck,
    doorways,
    stairs,
    shafts,
    gates,
    gantries,
    gantriesOn,
    rooms,
    cells,
    decks,
  };
}

const cellAt = (
  ways: StationWays,
  p: Pick<StationPlace, "wing" | "deck" | "x" | "y">,
) =>
  ways.cells.get(
    cellKey(p.wing, p.deck, Math.floor(p.x / CELL_M), Math.floor(p.y / CELL_M)),
  ) ?? NONE;

/** Gaps a railing around an opening in the floor must leave: the tops of stairs
 * and lift doors on this deck. */
export function stationWayGaps(ways: StationWays, wing: string, deck: number) {
  return ways.plan.links.flatMap((link) => {
    const opening =
      link.wing === wing && link.kind !== "hoist"
        ? stationLinkOpening(link, deck)
        : undefined;
    return opening ? [opening] : [];
  });
}
/** Where the floor of this deck is missing, because a stair or shaft comes up. */
export function stationFloorHoles(
  ways: StationWays,
  wing: string,
  deck: number,
) {
  return ways.plan.links
    .filter(
      (link) =>
        link.wing === wing &&
        link.stops.some((s) => s.deck === deck) &&
        link.stops.some((s) => s.deck < deck),
    )
    .map((link) => link.rect);
}

export const liftOf = (shaft: StationShaft, live: StationLive) =>
  live.lift(shaft.link.id) ?? restingLift(shaft.home);

/** The two halves of a sliding door, as far as they reach now. */
function leaves(
  id: string,
  a: StationPoint,
  b: StationPoint,
  open: number,
): DeckColliderSegment[] {
  if (open >= 1) return [];
  const part = (1 - open) / 2;
  const at = (t: number): StationPoint => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
  ];
  if (!open) return [{ id, a, b, halfWidthM: LEAF_HALF_M }];
  return [
    { id: `${id}:1`, a, b: at(part), halfWidthM: LEAF_HALF_M },
    { id: `${id}:2`, a: at(1 - part), b, halfWidthM: LEAF_HALF_M },
  ];
}
function distance(x: number, y: number, s: DeckColliderSegment) {
  const dx = s.b[0] - s.a[0],
    dy = s.b[1] - s.a[1];
  const t = Math.max(
    0,
    Math.min(
      1,
      ((x - s.a[0]) * dx + (y - s.a[1]) * dy) /
        Math.max(1e-12, dx * dx + dy * dy),
    ),
  );
  return Math.hypot(x - s.a[0] - dx * t, y - s.a[1] - dy * t);
}

/** What this lane adds to the walls and floors of a deck around one body. Covers
 * every way within 4 m; ask again after each step. Without x and y it is the
 * whole deck of that wing. */
export function stationWayCollision(
  ways: StationWays,
  live: StationLive,
  place: { wing: string; deck: number; x?: number; y?: number },
  now: bigint,
  link = "",
  load: StairLoad = "standing",
): { floors: readonly StationRect[]; segments: DeckColliderSegment[] } {
  const { x, y } = place;
  const cell =
    x === undefined || y === undefined
      ? (ways.decks.get(`${place.wing}:${place.deck}`) ?? NONE)
      : cellAt(ways, { ...place, x, y });
  const moving: DeckColliderSegment[] = [];
  const rails: DeckColliderSegment[] = [];
  for (const stair of cell.stairs)
    if (place.deck === stair.lower)
      rails.push(
        ...(link === stair.link.id ? stair.rails : stair.ground[load].segments),
      );
  for (const way of cell.doorways)
    moving.push(
      ...leaves(
        `door:${way.id}`,
        way.a,
        way.b,
        stationDoorClearance(live.door(way.id), way.timing, now),
      ),
    );
  for (const shaft of cell.shafts) {
    const door = shaft.link.kind !== "hoist" && shaft.doors.get(place.deck);
    if (!door) continue;
    const lift = liftOf(shaft, live);
    // Closing doors are ahead of what is drawn, like `stationDoorClearance`.
    const at = lift.phase === "closing" ? now + 150_000n : now;
    moving.push(
      ...leaves(
        `lift:${shaft.link.id}`,
        door.a,
        door.b,
        stationLiftDoor(shaft.spec, lift, place.deck, at),
      ),
    );
  }
  for (const gate of cell.gates)
    if (stationGateRed(live.gate(gate.id)))
      moving.push({
        id: `gate:${gate.id}`,
        a: gate.a,
        b: gate.b,
        halfWidthM: LEAF_HALF_M,
      });
  return {
    floors: cell.floors,
    segments: [
      ...cell.segments,
      ...rails,
      // Leaves that reached a body all the same (a long server pause) let it go;
      // they open again on the next look.
      ...moving.filter(
        (s) =>
          x === undefined ||
          y === undefined ||
          distance(x, y, s) >= BODY_RADIUS_M + s.halfWidthM - 1e-6,
      ),
    ],
  };
}

/** Fraction of the flight climbed, measured along its run. */
export function stairProgress(stair: StationStair, x: number, y: number) {
  const [x0, y0, x1, y1] = stair.link.rect;
  const s = { n: y - y0, e: x - x0, s: y1 - y, w: x1 - x }[stair.link.up!];
  return Math.max(0, Math.min(1, s / stair.run));
}
/** Part of the walking or running speed that is left on the steps of a stair. */
export const STAIR_PACE = 0.7;
/** Metres in which a body slows down at the first step and speeds up at the last. */
const STAIR_PACE_EASE_M = 0.5;
/** The pace at a point on a stair; 1 beside it and on its flat landing. */
export function stationStairPace(
  stair: StationStair,
  x: number,
  y: number,
  riding = true,
) {
  if (!within(x, y, stair.link.rect)) return 1;
  const progress = stairProgress(stair, x, y);
  if (!riding && progress * stair.rise > STAIR_BOARD_RISE_M) return 1;
  const s = progress * stair.run,
    inside = Math.min(s, stair.run - s) / STAIR_PACE_EASE_M;
  return 1 - (1 - STAIR_PACE) * Math.max(0, Math.min(1, inside));
}
const deckFloor = (ways: StationWays, deck: number) =>
  (deck - ways.zeroDeck) * ways.plan.deckPitchM;

/** Call after a step was walked: is the body on a stair or in a cabin now, and
 * which deck does it belong to? The client predicts with the same call. */
export function settleStationPlace(
  ways: StationWays,
  live: StationLive,
  place: StationPlace,
): StationPlace {
  const cell = cellAt(ways, place);
  for (const stair of cell.stairs)
    if (within(place.x, place.y, stair.link.rect)) {
      // An unlinked walker can only board from the foot. The low end
      // separates that entry from every reachable point underneath.
      const progress = stairProgress(stair, place.x, place.y);
      if (
        place.deck === stair.lower &&
        place.link !== stair.link.id &&
        progress * stair.rise > STAIR_BOARD_RISE_M
      )
        continue;
      const deck = progress < 0.5 ? stair.lower : stair.upper;
      return deck === place.deck && place.link === stair.link.id
        ? place
        : { ...place, deck, link: stair.link.id };
    }
  for (const shaft of cell.shafts)
    if (
      shaft.link.kind !== "hoist" &&
      within(place.x, place.y, shaft.link.rect)
    ) {
      const lift = liftOf(shaft, live);
      const deck = lift.phase === "moving" ? place.deck : lift.to;
      return place.link === shaft.link.id && place.deck === deck
        ? place
        : { ...place, deck, link: shaft.link.id };
    }
  if (ways.gantries.size) {
    // Whoever is up there stays; from the floor one gets on by the stairs only.
    const on = (model: GantryModel) =>
      onGantry(model, place.x, place.y, place.link === model.gantry.id);
    const here = ways.gantriesOn.get(`${place.wing}:${place.deck}`) ?? [],
      model =
        here.find((m) => m.gantry.id === place.link && on(m)) ?? here.find(on);
    if (model)
      return place.link === model.gantry.id
        ? place
        : { ...place, link: model.gantry.id };
  }
  return place.link ? { ...place, link: "" } : place;
}

/** Metres above the floor of the dock deck: smooth on a slope, the cabin floor in a lift. */
export function stationHeight(
  ways: StationWays,
  live: StationLive,
  place: StationPlace,
  now: bigint,
): number {
  const stair = ways.stairs.get(place.link);
  if (stair)
    return (
      deckFloor(ways, stair.lower) +
      stairProgress(stair, place.x, place.y) * stair.rise
    );
  const shaft = ways.shafts.get(place.link);
  if (shaft) return stationLiftHeight(shaft.spec, liftOf(shaft, live), now);
  const gantry = ways.gantries.get(place.link);
  return (
    deckFloor(ways, place.deck) +
    (gantry ? gantryHeight(gantry, place.x, place.y) : 0)
  );
}

/** For feet on steps: the tread under a point of a stair. Hook for the animation. */
export function stationStairTread(stair: StationStair, x: number, y: number) {
  const count = stairCount(stair.rise);
  const index = Math.min(
    count,
    Math.floor(stairProgress(stair, x, y) * count + 1e-6),
  );
  return {
    index,
    count,
    treadM: stair.run / count,
    riserM: stair.rise / count,
    /** Height of the tread above the foot of the stair. */
    heightM: (index * stair.rise) / count,
  };
}

/** Is this a stair or a lift, which join decks? A gantry is a place in its room. */
export const joinsDecks = (ways: StationWays, linkId: string) =>
  !!linkId && !ways.gantries.has(linkId);

/** Rooms a body belongs to for the visibility rules. On a stair that is both ends;
 * in a cabin with shut doors it is none: it sees and is seen by nobody outside. */
export function stationPlaceRooms(
  ways: StationWays,
  live: StationLive,
  place: StationPlace,
): string[] {
  const stair = ways.stairs.get(place.link);
  if (stair) return stair.link.stops.map((s) => s.room);
  const shaft = ways.shafts.get(place.link);
  if (shaft) {
    const lift = liftOf(shaft, live);
    if (lift.phase === "moving" || lift.phase === "idle") return [];
    return shaft.link.stops
      .filter((s) => s.deck === lift.to)
      .map((s) => s.room);
  }
  for (const room of ways.plan.rooms)
    if (
      room.wing === place.wing &&
      room.deck === place.deck &&
      room.kind !== "void" &&
      within(place.x, place.y, room.rect)
    )
      return [room.id];
  return [];
}
/** Is this plan door open to sight? An airlock counts while either side is open. */
export function stationDoorSeesThrough(
  ways: StationWays,
  live: StationLive,
  door: StationDoor,
): boolean {
  if (["arch", "counter", "window"].includes(door.kind)) return true;
  const way = ways.doorways.get(door.id);
  if (!way) return true;
  const open = (w: StationDoorway) => stationDoorOpen(live.door(w.id));
  const other = way.pair && ways.doorways.get(way.pair);
  return stationDoorGlazed(door) || open(way) || (!!other && open(other));
}

/** From somebody to the lock of the hangar under a pad (m). Infinity on another deck. */
export function hangarLockGapM(
  ways: StationWays,
  padId: string,
  at: Pick<StationPlace, "wing" | "deck" | "x" | "y">,
) {
  let gap = Infinity;
  for (const { pad, door, axis, a, b } of ways.doorways.values()) {
    if (pad !== padId || door.wing !== at.wing || door.deck !== at.deck)
      continue;
    const across = axis === 0 ? 1 : 0,
      p = [at.x, at.y] as const;
    gap = Math.min(
      gap,
      Math.hypot(
        Math.max(a[axis] - p[axis], 0, p[axis] - b[axis]),
        p[across] - a[across],
      ),
    );
  }
  return gap;
}
/** Who stands this near to a lock can be let in there, and can let in (m). */
export const HANGAR_LOCK_REACH_M = 5;

export interface StationWalker extends StationPlace {
  id: string;
  /** May this person open staff doors here? */
  access?: (door: StationDoorway) => boolean;
  staff: boolean;
  /** There is a hangar for them under this pad. Asked at its door only. */
  hangar?: (padId: string) => boolean;
  /** Previous position on the same wing and deck since the last look (#639). */
  from?: StationPoint;
}
export interface StationDoorCrowd {
  way: StationDoorway;
  /** Somebody in reach may pass if the door is not locked. */
  welcome: boolean;
  /** Somebody in reach is staff or on the way out: a lock does not stop them. */
  free: boolean;
  /** Somebody who is neither stands right in front of it. */
  stranger: boolean;
  /** A body stands between the leaves. */
  blocked: boolean;
}

/** True when segment `a -> b` intersects the axis-aligned box spanning `[lo, hi]`
 * on `along` and `[lineAcross - halfDeep, lineAcross + halfDeep]` on `across`. */
function segmentCrossesBand(
  a: StationPoint,
  b: StationPoint,
  along: 0 | 1,
  lo: number,
  hi: number,
  lineAcross: number,
  halfDeep: number,
): boolean {
  const across = along === 0 ? 1 : 0;
  let t0 = 0,
    t1 = 1;
  const clip = (p0: number, dp: number, min: number, max: number) => {
    if (Math.abs(dp) < 1e-12) return p0 >= min && p0 <= max;
    const inv = 1 / dp;
    let loT = (min - p0) * inv,
      hiT = (max - p0) * inv;
    if (loT > hiT) [loT, hiT] = [hiT, loT];
    t0 = Math.max(t0, loT);
    t1 = Math.min(t1, hiT);
    return t0 <= t1;
  };
  return (
    clip(a[along], b[along] - a[along], lo, hi) &&
    clip(
      a[across],
      b[across] - a[across],
      lineAcross - halfDeep,
      lineAcross + halfDeep,
    )
  );
}

/** Candidate cells covering a walker's current position and swept `from` segment. */
function walkerCells(ways: StationWays, person: StationWalker): Cell[] {
  const end = cellAt(ways, person);
  if (!person.from) return [end];
  const [fx, fy] = person.from;
  if (fx === person.x && fy === person.y) return [end];
  const out: Cell[] = [end];
  const seen = new Set<Cell>([end]);
  const steps = Math.max(
    1,
    Math.ceil(Math.hypot(person.x - fx, person.y - fy) / 4),
  );
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    const c = cellAt(ways, {
      wing: person.wing,
      deck: person.deck,
      x: fx + (person.x - fx) * t,
      y: fy + (person.y - fy) * t,
    });
    if (!seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  }
  return out;
}

/** Doors somebody is in reach of. Doors nobody is near are not in the result and
 * cost nothing. */
export function senseStationDoors(
  ways: StationWays,
  people: readonly StationWalker[],
): Map<string, StationDoorCrowd> {
  const found = new Map<string, StationDoorCrowd>();
  for (const person of people) {
    const checked = person.from ? new Set<string>() : undefined;
    for (const cell of walkerCells(ways, person))
      for (const way of cell.doorways) {
        if (checked) {
          if (checked.has(way.id)) continue;
          checked.add(way.id);
        }
        const along = way.axis,
          across = along === 0 ? 1 : 0,
          at: StationPoint = [person.x, person.y];
        const off = Math.abs(at[across] - way.a[across]);
        const beside = Math.max(
          way.a[along] - at[along],
          at[along] - way.b[along],
        );
        const blocked = off < IN_THE_WAY_M && beside < BODY_RADIUS_M;
        // In a lock the half a person stands in tells which side they want.
        const inLock = !!way.chamber && within(person.x, person.y, way.chamber);
        // The lock stands in one of its two rooms: who waits beside it there is not at its far door.
        const besideLock =
          !!way.chamber &&
          !inLock &&
          (at[across] - way.a[across]) *
            (way.chamber[across] +
              way.chamber[across + 2]! -
              2 * way.a[across]) >
            0;
        const sweptNear =
          !!person.from &&
          !inLock &&
          segmentCrossesBand(
            person.from,
            at,
            along,
            way.a[along] - 0.4,
            way.b[along] + 0.4,
            way.a[across],
            way.timing.senseM,
          ) &&
          (inRooms(ways, way.door, person) ||
            inRooms(ways, way.door, {
              ...person,
              x: person.from[0],
              y: person.from[1],
            }));
        const near = inLock
          ? off <= way.door.chamber! / 2
          : !besideLock &&
            ((off <= way.timing.senseM &&
              beside <= 0.4 &&
              inRooms(ways, way.door, person)) ||
              sweptNear);
        if (!blocked && !near) continue;
        const free =
          (way.pad
            ? !!person.hangar?.(way.pad)
            : person.staff || !!person.access?.(way)) ||
          inLock ||
          within(person.x, person.y, ways.rooms.get(way.inner)!.rect);
        const crowd = found.get(way.id) ?? {
          way,
          welcome: false,
          free: false,
          stranger: false,
          blocked: false,
        };
        crowd.welcome ||= free || !way.staffOnly;
        crowd.free ||= free;
        crowd.stranger ||= !free && off < 1.3;
        crowd.blocked ||= blocked;
        found.set(way.id, crowd);
      }
  }
  return found;
}
/** Scanner gates somebody stands in, stands in front of, or walked through since the last look (#639). */
export function senseStationGates(
  ways: StationWays,
  people: readonly StationWalker[],
  mayPass: (person: StationWalker, gate: StationGate) => boolean,
) {
  const found = new Map<string, { scanning: boolean; refused: boolean }>();
  for (const person of people) {
    const checked = person.from ? new Set<string>() : undefined;
    for (const cell of walkerCells(ways, person))
      for (const gate of cell.gates) {
        if (checked) {
          if (checked.has(gate.id)) continue;
          checked.add(gate.id);
        }
        const along = gate.axis,
          across = along === 0 ? 1 : 0,
          at: StationPoint = [person.x, person.y],
          halfDeep = GATE_SIZE_M.deep / 2,
          approachHalf = halfDeep + 1;
        const inAt =
          at[along] >= gate.a[along] &&
          at[along] <= gate.b[along] &&
          Math.abs(at[across] - gate.a[across]) <= approachHalf;
        const inApproach =
          inAt ||
          (!!person.from &&
            segmentCrossesBand(
              person.from,
              at,
              along,
              gate.a[along],
              gate.b[along],
              gate.a[across],
              approachHalf,
            ));
        if (!inApproach) continue;
        const inScan =
          (at[along] >= gate.a[along] &&
            at[along] <= gate.b[along] &&
            Math.abs(at[across] - gate.a[across]) < halfDeep) ||
          (!!person.from &&
            segmentCrossesBand(
              person.from,
              at,
              along,
              gate.a[along],
              gate.b[along],
              gate.a[across],
              halfDeep,
            ));
        const may = mayPass(person, gate),
          sense = found.get(gate.id) ?? { scanning: false, refused: false };
        sense.scanning ||= may && inScan;
        sense.refused ||= !may;
        found.set(gate.id, sense);
      }
  }
  return found;
}
function inRooms(ways: StationWays, door: StationDoor, p: StationPlace) {
  return [door.a, door.b].some((id) =>
    within(p.x, p.y, ways.rooms.get(id)!.rect),
  );
}

/** Is anybody in the doorway of this shaft at the deck where its cabin stands? */
export function stationShaftBlocked(
  shaft: StationShaft,
  deck: number,
  people: Iterable<StationPlace>,
): boolean {
  const door = shaft.doors.get(deck);
  if (!door) return false;
  const line: DeckColliderSegment = {
    id: "",
    a: door.a,
    b: door.b,
    halfWidthM: 0,
  };
  for (const p of people)
    if (
      p.wing === shaft.link.wing &&
      p.deck === deck &&
      distance(p.x, p.y, line) < IN_THE_WAY_M
    )
      return true;
  return false;
}
export const DOOR_BUTTON_REACH_M = 2.2;
export const LIFT_CALL_REACH_M = 2.5;
/** Metres from somebody on a deck to the doors of a lift there. */
export function stationLiftGapM(shaft: StationShaft, place: StationPlace) {
  const door =
    place.wing === shaft.link.wing && shaft.link.kind !== "hoist"
      ? shaft.doors.get(place.deck)
      : undefined;
  if (!door) return Infinity;
  let gap = distance(place.x, place.y, {
    id: "",
    a: door.a,
    b: door.b,
    halfWidthM: 0,
  });
  for (const button of shaft.buttons ?? [])
    if (button.deck === place.deck && within(place.x, place.y, button.room))
      gap = Math.min(
        gap,
        Math.hypot(button.at[0] - place.x, button.at[1] - place.y),
      );
  return gap;
}
/** May somebody at this place press the call button of this deck? */
export function stationLiftInReach(
  shaft: StationShaft,
  place: StationPlace,
  reachM = LIFT_CALL_REACH_M,
): "cabin" | "landing" | undefined {
  if (shaft.link.kind === "hoist" || place.wing !== shaft.link.wing) return;
  if (place.link === shaft.link.id) return "cabin";
  if (within(place.x, place.y, shaft.link.rect)) return;
  return stationLiftGapM(shaft, place) <= reachM ? "landing" : undefined;
}
