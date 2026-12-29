/**
 * Pure station shell compiler and geometry helpers with zero station plan JSONs,
 * shop catalogs, NPC rosters, or fixture work tables. Shared by `station-structure.ts`
 * and the off-thread exterior worker so the worker stays lightweight.
 */
import {
  berthOpensToSpace,
  stationDoorGlazed,
  stationDoorPassable,
  stationLinkOpening,
  stationPlanErrorsSteps,
  type StationBerth,
  type StationDoorKind,
  type StationLinkKind,
  type StationPlan,
  type StationPoint,
  type StationRect,
  type StationRoom,
  type StationSide,
  type StationWing,
} from "@sidereal/content/station-plan-rules";
import type { StationFurnish } from "@sidereal/content/station-furnish";
import type {
  DeckColliderSegment,
  DeckObstacle,
} from "./construction-collision";

/** Clear width of a hatch: a collar, liner gate or suit lock. */
export const BERTH_HATCH_M = 3;
/** Half the thickness of every wall. Walls stand centred on tile edges. */
export { STATION_WALL_HALF_M } from "./station-rails";
export const STATION_BODY_RADIUS_M = 0.3;
/** Half the width of the foot of an overhead sign's post. */
export const SIGN_POST_HALF_M = 0.16;

/** Where a person, item, container, drone or shop is on a station. */
export interface StationLocation {
  stationId: string;
  deck: number;
  /** Station frame, metres. */
  x: number;
  y: number;
}
export type StationBoundaryKind =
  | "wall" // full height, opaque
  | "hull" // full height, opaque, space on the other side
  | "rail" // waist high, at the edge of a void
  | "curtain"; // force curtain of an open bay; blocks walkers, not ships
export interface StationWall {
  id: string;
  deck: number;
  wing: string;
  kind: StationBoundaryKind;
  a: StationPoint;
  b: StationPoint;
  /** Rooms on the left and right going from a to b. Undefined is outside. */
  rooms: [string | undefined, string | undefined];
  /** Outer walls only: people see out, and `glassMode` says what shows in. */
  glass?: true;
}
/** A door, window, arch or counter in a wall, or a joint between two wings. */
export interface StationOpening {
  id: string;
  deck: number;
  /** A berth is the hatch of a collar, gate or suit lock in the outer wall. */
  kind: StationDoorKind | "joint" | "berth";
  a: StationPoint;
  b: StationPoint;
  /** The second room of a berth is "": outside. */
  rooms: [string, string];
  /** A person may ever pass. Whether it is open now is live state. */
  passable: boolean;
  /** Seen through while it is shut. */
  glazed?: boolean;
}
/** The footprint of a stair, lift or hoist on one deck it stops at. */
export interface StationLinkArea {
  id: string;
  kind: StationLinkKind;
  deck: number;
  room: string;
  polygon: StationPoint[];
}
export interface StationBlocker {
  /** Fixture id, or void id. */
  id: string;
  deck: number;
  room: string;
  kind: string;
  polygon: StationPoint[];
  /** Height above the floor. Shots pass over it. 0 for a hole, and for a person
   * at a post: in the way of feet, but not of shots or eyes. */
  heightM: number;
  /** Not to be climbed over, whatever its size. */
  notOver?: true;
  /** It carries goods along (`DeckObstacle.runs`). */
  runs?: true;
}
export interface CompiledStationRoom extends StationRoom {
  /** Outline in the station frame, counter-clockwise. */
  polygon: StationPoint[];
  /** Convex floor pieces: the outline without the holes to the deck below. */
  floors: StationPoint[][];
  /** The same without the holes that stairs, lifts and hoists come up through.
   * For drawing only: people walk there on what the ways lane adds. */
  drawnFloors: StationPoint[][];
  /** Rooms on the deck below that show through this void. */
  below: string[];
}
export interface CompiledStationDeck {
  deck: number;
  elevationM: number;
  rooms: CompiledStationRoom[];
  walls: StationWall[];
  openings: StationOpening[];
  links: StationLinkArea[];
  blockers: StationBlocker[];
}
export interface CompiledStation {
  plan: StationPlan;
  /** Loose furniture of the same plan and revision. */
  furnish?: StationFurnish;
  /** Deck number to deck. */
  decks: ReadonlyMap<number, CompiledStationDeck>;
  rooms: ReadonlyMap<string, CompiledStationRoom>;
  /** Room or joint under a point. A void counts as its own room. */
  roomAt(deck: number, x: number, y: number): CompiledStationRoom | undefined;
}

/** Live state that decides where a person can walk. Owned by the ways lane. */
export interface StationPassages {
  /** Doors that are open far enough to walk through. Arches, counters and
   * joints are always open and need not be listed. */
  doors: ReadonlySet<string>;
  /** Links whose footprint may be entered on a deck, as `stationLinkKey`. */
  links?: ReadonlySet<string>;
  /** More collision near a point, or for the whole deck without one: door
   * leaves, stair sides, collar tubes, ships in a bay. */
  extra?: (
    deck: number,
    at?: { x: number; y: number },
    link?: string,
    load?: import("./station-stairs").StairLoad,
  ) => {
    /** Convex, counter-clockwise. */
    floors?: StationPoint[][];
    segments?: DeckColliderSegment[];
    obstacles?: DeckObstacle[];
    /** Part of the walking speed left at a point: stairs are slower. */
    pace?: (x: number, y: number) => number;
  };
  /** `extra` has its own collision for these: core then shuts none of them. */
  ownDoors?: boolean;
  ownLinks?: boolean;
}

/** Ships fly on one plane, and every berth is on that deck: height zero. */
export const stationDockDeck = (plan: StationPlan) =>
  plan.rooms.find(({ id }) => id === plan.berths[0]?.room)?.deck ??
  plan.wings[0]!.decks[0]!;
export const stationDeckElevation = (plan: StationPlan, deck: number) =>
  (deck - stationDockDeck(plan)) * plan.deckPitchM;

export function wingToStation(
  wing: StationWing,
  [x, y]: StationPoint,
): StationPoint {
  const turn = (wing.angleDeg * Math.PI) / 180,
    c = Math.cos(turn),
    s = Math.sin(turn);
  return [wing.origin[0] + c * x - s * y, wing.origin[1] + s * x + c * y];
}
export function stationToWing(
  wing: StationWing,
  [x, y]: StationPoint,
): StationPoint {
  const turn = (wing.angleDeg * Math.PI) / 180,
    c = Math.cos(turn),
    s = Math.sin(turn),
    dx = x - wing.origin[0],
    dy = y - wing.origin[1];
  return [c * dx + s * dy, c * dy - s * dx];
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
/** Lightweight berth frame in station coordinates (matches `berthFrame` in `station-docking.ts`). */
export function berthFrameCore(
  plan: Pick<StationPlan, "wings">,
  berth: Pick<StationBerth, "id" | "wing" | "at" | "normal">,
): { at: StationPoint; out: StationPoint; along: StationPoint } {
  const wing = plan.wings.find(({ id }) => id === berth.wing);
  if (!wing) throw Error(`Berth ${berth.id} is on a missing wing`);
  const turn = (wing.angleDeg * Math.PI) / 180,
    c = Math.cos(turn),
    s = Math.sin(turn);
  const ax = c * berth.at[0] - s * berth.at[1] + wing.origin[0],
    ay = s * berth.at[0] + c * berth.at[1] + wing.origin[1];
  const ox = c * berth.normal[0] - s * berth.normal[1],
    oy = s * berth.normal[0] + c * berth.normal[1];
  return {
    at: [round6(ax), round6(ay)],
    out: [round6(ox), round6(oy)],
    along: [round6(oy), round6(-ox)],
  };
}

export const stationRectCorners = ([
  x0,
  y0,
  x1,
  y1,
]: StationRect): StationPoint[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
const overlap = (a: StationRect, b: StationRect): StationRect | undefined => {
  const r: StationRect = [
    Math.max(a[0], b[0]),
    Math.max(a[1], b[1]),
    Math.min(a[2], b[2]),
    Math.min(a[3], b[3]),
  ];
  return r[2] > r[0] && r[3] > r[1] ? r : undefined;
};
/** What is left of `from` without `hole`, as at most four rectangles. */
function without(from: StationRect, hole: StationRect): StationRect[] {
  const cut = overlap(from, hole);
  if (!cut) return [from];
  return (
    [
      [from[0], from[1], from[2], cut[1]],
      [from[0], cut[3], from[2], from[3]],
      [from[0], cut[1], cut[0], cut[3]],
      [cut[2], cut[1], from[2], cut[3]],
    ] as StationRect[]
  ).filter(([x0, y0, x1, y1]) => x1 > x0 && y1 > y0);
}
/** What is left of a rectangle without some others, as rectangles. */
export const rectsWithout = (
  from: StationRect,
  holes: readonly StationRect[],
) =>
  holes.reduce((left, hole) => left.flatMap((r) => without(r, hole)), [from]);

function jointAxis(room: StationRoom, at: StationPoint): "x" | "y" {
  if (at[1] === room.rect[1] || at[1] === room.rect[3]) return "x";
  if (at[0] === room.rect[0] || at[0] === room.rect[2]) return "y";
  throw new Error(`Station plan: joint is not on a wall of ${room.id}`);
}
const isBayMouth = (
  room: CompiledStationRoom,
  axis: "x" | "y",
  line: number,
  mouths: ReadonlyMap<string, StationPoint>,
) =>
  room.kind === "bay" && mouths.get(room.id)?.[axis === "x" ? 1 : 0] === line;

function addWall(
  deck: CompiledStationDeck,
  wing: StationWing,
  axis: "x" | "y",
  line: number,
  start: number,
  end: number,
  side: { left?: CompiledStationRoom; right?: CompiledStationRoom },
  cuts: readonly { axis: "x" | "y"; at: StationPoint; width: number }[],
  mouths: ReadonlyMap<string, StationPoint>,
) {
  const { left, right } = side,
    along = axis === "x" ? 0 : 1;
  const other = left?.kind === "void" ? right : left,
    hole = left?.kind === "void" || right?.kind === "void";
  const holeRoom = left?.kind === "void" ? left : right;
  const surrounds =
    hole && other && holeRoom && !!overlap(other.rect, holeRoom.rect);
  const outside = !left || !right;
  const kind: StationBoundaryKind = surrounds
    ? "rail"
    : !outside
      ? "wall"
      : isBayMouth((left ?? right)!, axis, line, mouths)
        ? "curtain"
        : "hull";
  let parts: [number, number][] = [[start, end]];
  for (const cut of cuts)
    if (cut.axis === axis && cut.at[1 - along] === line) {
      const from = cut.at[along]! - cut.width / 2,
        to = cut.at[along]! + cut.width / 2;
      parts = parts
        .flatMap(([p, q]): [number, number][] =>
          to <= p || from >= q
            ? [[p, q]]
            : [
                [p, Math.min(q, from)],
                [Math.max(p, to), q],
              ],
        )
        .filter(([p, q]) => q - p > 1e-6);
    }
  const room = left ?? right!,
    facing: StationSide = axis === "x" ? (left ? "s" : "n") : left ? "e" : "w";
  const panes =
    kind === "hull" ? (room.outer?.filter((o) => o.side === facing) ?? []) : [];
  const isGlass = (u: number) =>
    panes.some(({ from = -Infinity, to = Infinity }) => u > from && u < to);
  for (const { from, to } of panes)
    for (const edge of [from, to])
      if (edge !== undefined)
        parts = parts.flatMap(([p, q]): [number, number][] =>
          p < edge && edge < q
            ? [
                [p, edge],
                [edge, q],
              ]
            : [[p, q]],
        );
  for (const [p, q] of parts) {
    const point = (u: number): StationPoint =>
      wingToStation(wing, axis === "x" ? [u, line] : [line, u]);
    deck.walls.push({
      id: `${wing.id}@${deck.deck}:${axis}${line}:${p}`,
      deck: deck.deck,
      wing: wing.id,
      kind,
      a: point(p),
      b: point(q),
      rooms: [left?.id, right?.id],
      ...(isGlass((p + q) / 2) ? { glass: true as const } : {}),
    });
  }
}

function counterClockwise(points: StationPoint[]): StationPoint[] {
  const kept = points.filter(
    (p, i) =>
      !points
        .slice(0, i)
        .some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.01),
  );
  if (kept.length < 3) return [];
  let area = 0;
  kept.forEach((p, i) => {
    const q = kept[(i + 1) % kept.length]!;
    area += p[0] * q[1] - q[0] * p[1];
  });
  if (Math.abs(area) < 0.02) return [];
  return area > 0 ? kept : kept.reverse();
}
const insideConvex = (p: StationPoint, polygon: readonly StationPoint[]) =>
  polygon.every((a, i) => {
    const b = polygon[(i + 1) % polygon.length]!;
    return (
      (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= -1e-9
    );
  });

export interface CompiledStationShellResult {
  station: CompiledStation;
  wings: Map<string, StationWing>;
  decks: Map<number, CompiledStationDeck>;
}

/**
 * Compiles the geometry shell (rooms, walls, openings, joints, links, `roomAt`)
 * without interior furniture/shop/NPC blockers. Used both by `station-structure.ts`
 * (which appends blockers) and by the exterior worker (which only needs the shell).
 */
export function* compileStationShellSteps(
  plan: StationPlan,
  furnish?: StationFurnish,
  validate = true,
): Generator<void, CompiledStationShellResult> {
  if (validate) {
    const errors = yield* stationPlanErrorsSteps(plan);
    if (errors.length) throw new Error(`Station plan: ${errors[0]}`);
  }
  const wings = new Map(plan.wings.map((wing) => [wing.id, wing]));
  const rooms = new Map<string, CompiledStationRoom>();
  const decks = new Map<number, CompiledStationDeck>();
  for (const deck of new Set(plan.wings.flatMap((wing) => wing.decks)))
    decks.set(deck, {
      deck,
      elevationM: stationDeckElevation(plan, deck),
      rooms: [],
      walls: [],
      openings: [],
      links: [],
      blockers: [],
    });

  const mouths = new Map(
    plan.berths
      .filter(({ kind }) => berthOpensToSpace(kind))
      .map(({ room, at }) => [room, at]),
  );

  const grids = new Map<string, Int16Array>();
  const list: CompiledStationRoom[] = [];
  const width = (wing: StationWing) => wing.bounds[2] - wing.bounds[0];
  const cell = (wing: StationWing, x: number, y: number) =>
    x < wing.bounds[0] ||
    y < wing.bounds[1] ||
    x >= wing.bounds[2] ||
    y >= wing.bounds[3]
      ? -1
      : Math.floor(y - wing.bounds[1]) * width(wing) +
        Math.floor(x - wing.bounds[0]);
  const gridKey = (wing: string, deck: number) => `${wing}@${deck}`;
  for (const wing of plan.wings)
    for (const deck of wing.decks)
      grids.set(
        gridKey(wing.id, deck),
        new Int16Array(width(wing) * (wing.bounds[3] - wing.bounds[1])),
      );
  const ordered = [...plan.rooms].sort(
    (a, b) => Number(a.kind === "void") - Number(b.kind === "void"),
  );
  for (const room of ordered) {
    yield;
    const wing = wings.get(room.wing)!,
      here = (other: StationRoom) =>
        other.wing === room.wing && other.deck === room.deck,
      place = (rect: StationRect) =>
        stationRectCorners(rect).map((p) => wingToStation(wing, p));
    const holes =
      room.kind === "void"
        ? []
        : plan.rooms.filter((v) => v.kind === "void" && here(v));
    const wells =
      room.kind === "void"
        ? []
        : plan.links.filter(
            ({ wing: at, stops }) =>
              at === room.wing &&
              stops.some(({ deck }) => deck === room.deck) &&
              stops.some(({ deck }) => deck < room.deck),
          );
    const compiled: CompiledStationRoom = {
      ...room,
      polygon: place(room.rect),
      floors:
        room.kind === "void"
          ? []
          : rectsWithout(
              room.rect,
              holes.map(({ rect }) => rect),
            ).map(place),
      drawnFloors:
        room.kind === "void"
          ? []
          : rectsWithout(
              room.rect,
              [...holes, ...wells].map(({ rect }) => rect),
            ).map(place),
      below:
        room.kind === "void"
          ? plan.rooms
              .filter(
                (under) =>
                  under.wing === room.wing &&
                  under.deck === room.deck - 1 &&
                  under.kind !== "void" &&
                  overlap(under.rect, room.rect),
              )
              .map(({ id }) => id)
          : [],
    };
    rooms.set(room.id, compiled);
    decks.get(room.deck)!.rooms.push(compiled);
    list.push(compiled);
    const grid = grids.get(gridKey(room.wing, room.deck))!;
    for (let y = room.rect[1]; y < room.rect[3]; y++)
      for (let x = room.rect[0]; x < room.rect[2]; x++)
        grid[cell(wing, x, y)] = list.length;
  }

  for (const wing of plan.wings)
    for (const number of wing.decks) {
      yield;
      const deck = decks.get(number)!,
        grid = grids.get(gridKey(wing.id, number))!,
        at = (x: number, y: number) =>
          list[(grid[cell(wing, x, y)] ?? 0) - 1] as
            CompiledStationRoom | undefined;
      const cuts = [
        ...plan.doors
          .filter((d) => d.wing === wing.id && d.deck === number)
          .map(({ axis, at, width }) => ({ axis, at, width })),
        ...plan.berths
          .filter(
            (b) =>
              !berthOpensToSpace(b.kind) &&
              b.wing === wing.id &&
              rooms.get(b.room)!.deck === number,
          )
          .map(({ normal, at }) => ({
            axis: normal[0] ? ("y" as const) : ("x" as const),
            at,
            width: BERTH_HATCH_M,
          })),
        ...plan.links
          .filter((link) => link.wing === wing.id && link.kind !== "hoist")
          .flatMap((link) => {
            const open = stationLinkOpening(link, number);
            if (!open) return [];
            const { side, a, b } = open;
            return [
              {
                axis:
                  side === "n" || side === "s"
                    ? ("x" as const)
                    : ("y" as const),
                at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as StationPoint,
                width: Math.hypot(b[0] - a[0], b[1] - a[1]),
              },
            ];
          }),
        ...plan.joints
          .filter((j) => j.deck === number)
          .flatMap((j) =>
            [j.a, j.b]
              .filter((end) => end.wing === wing.id)
              .map((end) => ({
                axis: jointAxis(rooms.get(end.room)!, end.at),
                at: end.at,
                width: j.width,
              })),
          ),
      ];
      const [x0, y0, x1, y1] = wing.bounds;
      for (const axis of ["x", "y"] as const) {
        const [lineFrom, lineTo, from, to] =
          axis === "x" ? [y0, y1, x0, x1] : [x0, x1, y0, y1];
        for (let line = lineFrom; line <= lineTo; line++) {
          if ((line - lineFrom) % 4 === 0) yield;
          let run:
            | {
                start: number;
                left?: CompiledStationRoom;
                right?: CompiledStationRoom;
              }
            | undefined;
          for (let u = from; u <= to; u++) {
            const left =
                u === to
                  ? undefined
                  : axis === "x"
                    ? at(u, line)
                    : at(line - 1, u),
              right =
                u === to
                  ? undefined
                  : axis === "x"
                    ? at(u, line - 1)
                    : at(line, u);
            if (run && (run.left !== left || run.right !== right)) {
              addWall(deck, wing, axis, line, run.start, u, run, cuts, mouths);
              run = undefined;
            }
            if (!run && left !== right) run = { start: u, left, right };
          }
        }
      }
    }

  for (const door of plan.doors) {
    const wing = wings.get(door.wing)!,
      half = door.width / 2,
      along: StationPoint = door.axis === "x" ? [half, 0] : [0, half];
    decks.get(door.deck)!.openings.push({
      id: door.id,
      deck: door.deck,
      kind: door.kind,
      a: wingToStation(wing, [door.at[0] - along[0], door.at[1] - along[1]]),
      b: wingToStation(wing, [door.at[0] + along[0], door.at[1] + along[1]]),
      rooms: [door.a, door.b],
      passable: stationDoorPassable(door.kind),
      glazed: stationDoorGlazed(door),
    });
  }
  for (const { id, kind, wing: wingId, room, normal, at } of plan.berths) {
    if (berthOpensToSpace(kind)) continue;
    const wing = wings.get(wingId)!,
      { deck } = rooms.get(room)!,
      half = BERTH_HATCH_M / 2,
      along: StationPoint = normal[0] ? [0, half] : [half, 0];
    decks.get(deck)!.openings.push({
      id,
      deck,
      kind: "berth",
      a: wingToStation(wing, [at[0] - along[0], at[1] - along[1]]),
      b: wingToStation(wing, [at[0] + along[0], at[1] + along[1]]),
      rooms: [room, ""],
      passable: true,
    });
  }
  for (const joint of plan.joints) {
    yield;
    const end = ({ wing, room, at }: typeof joint.a) => {
      const half = joint.width / 2,
        [hx, hy] =
          jointAxis(rooms.get(room)!, at) === "x" ? [half, 0] : [0, half];
      return [
        wingToStation(wings.get(wing)!, [at[0] - hx, at[1] - hy]),
        wingToStation(wings.get(wing)!, [at[0] + hx, at[1] + hy]),
      ] as [StationPoint, StationPoint];
    };
    const deck = decks.get(joint.deck)!,
      [a0, a1] = end(joint.a);
    let [b0, b1] = end(joint.b);
    const apart = (p: StationPoint, q: StationPoint) =>
      Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (apart(a0, b0) + apart(a1, b1) > apart(a0, b1) + apart(a1, b0))
      [b0, b1] = [b1, b0];
    const polygon = counterClockwise([a0, a1, b1, b0]);
    const first = rooms.get(joint.a.room)!;
    if (polygon.length >= 3) {
      const room: CompiledStationRoom = {
        ...first,
        id: `joint:${joint.id}`,
        kind: "room",
        code: "",
        polygon,
        floors: [polygon],
        drawnFloors: [polygon],
        below: [],
      };
      rooms.set(room.id, room);
      deck.rooms.push(room);
      for (const [i, [p, q]] of [
        [a0, b0],
        [a1, b1],
      ].entries())
        if (apart(p!, q!) > 0.01) {
          const ahead = polygon.some(
              (corner, n) =>
                corner === p && polygon[(n + 1) % polygon.length] === q,
            ),
            [from, to] = ahead ? [p!, q!] : [q!, p!];
          deck.walls.push({
            id: `joint:${joint.id}:${i}`,
            deck: joint.deck,
            wing: joint.a.wing,
            kind: "hull",
            a: from,
            b: to,
            rooms: [room.id, undefined],
          });
        }
      for (const [i, [p, q, into]] of (
        [
          [a0, a1, joint.a.room],
          [b0, b1, joint.b.room],
        ] as const
      ).entries())
        deck.openings.push({
          id: `joint:${joint.id}:${i ? "b" : "a"}`,
          deck: joint.deck,
          kind: "joint",
          a: p,
          b: q,
          rooms: [into, room.id],
          passable: true,
        });
    } else
      deck.openings.push({
        id: `joint:${joint.id}`,
        deck: joint.deck,
        kind: "joint",
        a: a0,
        b: a1,
        rooms: [joint.a.room, joint.b.room],
        passable: true,
      });
  }

  for (const link of plan.links)
    for (const stop of link.stops)
      decks.get(stop.deck)!.links.push({
        id: link.id,
        kind: link.kind,
        deck: stop.deck,
        room: stop.room,
        polygon: stationRectCorners(link.rect).map((p) =>
          wingToStation(wings.get(link.wing)!, p),
        ),
      });

  const roomAt = (deck: number, x: number, y: number) => {
    for (const wing of plan.wings) {
      const grid = grids.get(gridKey(wing.id, deck));
      if (!grid) continue;
      const [lx, ly] = stationToWing(wing, [x, y]),
        index = grid[cell(wing, lx, ly)];
      if (index) return list[index - 1];
    }
    if (plan.joints.length)
      return decks
        .get(deck)
        ?.rooms.find(
          (room) =>
            room.id.startsWith("joint:") && insideConvex([x, y], room.polygon),
        );
  };

  return { station: { plan, furnish, decks, rooms, roomAt }, wings, decks };
}

/** Synchronous pure shell compilation for the exterior worker (no shop/NPC/work blockers). */
export function compileStationShell(
  plan: StationPlan,
  furnish?: StationFurnish,
  validate = true,
): CompiledStation {
  const work = compileStationShellSteps(plan, furnish, validate);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value.station;
  }
}
