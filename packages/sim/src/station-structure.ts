/**
 * A station plan compiled once per revision into what the server and the client
 * both need: walls and openings per deck, room lookup, blockers and the outside
 * edge. Pure; no live state. Every position is in the ONE station frame in
 * metres (+X east, +Y north), also inside a turned wing, so nobody changes
 * coordinates when they walk through a joint.
 */
import { HOME_PAD_PLAN } from "@sidereal/content/home-pad";
import { workSize } from "./station-work";
import { rockDistanceM } from "./station-rock";
import { overheadBlockers } from "./gantry";
import { hearPeople } from "@sidereal/content/npcs";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationPeople } from "@sidereal/content/station-posts";
import {
  prepareShopOffers,
  STATION_SHOPS,
} from "@sidereal/content/station-shops";
import {
  STATION_NAME,
  KEYSTONE_PLAN,
  TUMBE_PLAN,
  NELCYNDA_PLAN,
  NELCYNDA_V2,
  berthOpensToSpace,
  recordStationBaseRevision,
  stationDoorGlazed,
  stationDoorPassable,
  stationLinkOpening,
  stationPlanErrors,
  type StationDoorKind,
  type StationFixture,
  type StationLinkKind,
  type StationPlan,
  type StationPoint,
  type StationRect,
  type StationRoom,
  type StationSide,
  type StationWing,
} from "@sidereal/content/station-plan";
import {
  KEYSTONE_FURNISH,
  TUMBE_FURNISH,
  NELCYNDA_FURNISH,
  NELCYNDA_FURNISH_V2,
  HOME_PAD_FURNISH,
  type StationFurnish,
  STATION_FURNISH_NOT_OVER,
  STATION_FURNISH_RUNS,
} from "@sidereal/content/station-furnish";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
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
export const stationLinkKey = (linkId: string, deck: number) =>
  `${linkId}@${deck}`;
export const CLOSED_PASSAGES: StationPassages = { doors: new Set() };
/** The same passages with more things standing on the floor. */
export const withStationObstacles = (
  passages: StationPassages,
  standing: (deck: number) => DeckObstacle[],
): StationPassages => ({
  ...passages,
  extra: (deck, at) => {
    const more = passages.extra?.(deck, at);
    return {
      ...more,
      obstacles: [...(more?.obstacles ?? []), ...standing(deck)],
    };
  },
});
export const stationOpeningAlwaysOpen = (kind: StationOpening["kind"]) =>
  kind === "arch" || kind === "counter" || kind === "joint";

/** The deck string used in every shared row: crew, shots, ground items. In a hangar that each ship has
 * for itself it names the ship as well, so nothing there is ever on the same deck as somewhere else. */
export const stationDeckId = (stationId: string, deck: number, hangarId = "") =>
  `${stationId}/deck-${deck}${hangarId ? `/of-${hangarId}` : ""}`;
/** The deck of a visit, as every shared row names it. */
export const visitDeckId = (visit: {
  stationId: string;
  deck: number;
  hangarId?: string;
}) => stationDeckId(visit.stationId, visit.deck, visit.hangarId);
export function readStationDeckId(id: string) {
  const match = /^(.{1,120}?)\/deck-(-?[0-9]{1,2})(?:\/of-(.{1,120}))?$/.exec(
    id,
  );
  return match
    ? {
        stationId: match[1]!,
        deck: Number(match[2]),
        hangarId: match[3] ?? "",
      }
    : undefined;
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
const corners = ([x0, y0, x1, y1]: StationRect): StationPoint[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
/** Round things, as a polygon of twelve sides. */
const circle = (r: number): StationPoint[] =>
  Array.from({ length: 12 }, (_, i) => {
    const a = ((i + 0.5) * Math.PI) / 6;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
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

/** Footprint (w, d) and height of each fixture kind that has none in the plan. */
const FIXTURE_SIZE: Record<string, [number, number, number]> = {
  "armoury-crate": [1.4, 0.9, 1.1],
  "kiosk-shop": [3, 3, 2.8],
  "map-kiosk": [0.8, 0.8, 2],
  "drone-dock": [1.6, 1.6, 1.2],
};
/** Size of a fixture that people walk around. Undefined: nothing in the way. */
export const stationFixtureSize = (fixture: StationFixture) =>
  fixture.size ?? FIXTURE_SIZE[fixture.kind] ?? workSize(fixture);
/** Metres from somebody to the casing of a fixture on their deck. */
export function stationFixtureGapM(
  plan: StationPlan,
  fixture: StationFixture,
  spot: { deck: number; x: number; y: number },
) {
  const wing = plan.wings.find(({ id }) => id === fixture.wing);
  if (!wing || fixture.deck !== spot.deck) return Infinity;
  const here = stationToWing(wing, [spot.x, spot.y]),
    turn = ((fixture.rotationDeg ?? 0) * Math.PI) / 180,
    dx = here[0] - fixture.at[0],
    dy = here[1] - fixture.at[1],
    [w, d] = stationFixtureSize(fixture) ?? [0, 0];
  return Math.hypot(
    Math.max(0, Math.abs(dx * Math.cos(turn) + dy * Math.sin(turn)) - w / 2),
    Math.max(0, Math.abs(dy * Math.cos(turn) - dx * Math.sin(turn)) - d / 2),
  );
}

export function compileStation(
  plan: StationPlan,
  furnish?: StationFurnish,
): CompiledStation {
  const work = compileSteps(plan, furnish);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

/** The synchronous simulation and a travelling client's idle work use the same compiler. */
function* compileSteps(
  plan: StationPlan,
  furnish?: StationFurnish,
): Generator<void, CompiledStation> {
  const errors = stationPlanErrors(plan);
  if (errors.length) throw new Error(`Station plan: ${errors[0]}`);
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

  /** Room index per 1 m cell of a wing deck. A void wins over its room. */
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
        corners(rect).map((p) => wingToStation(wing, p));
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
        // The top of a stair and a lift door open the rail around a void.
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
      // Walk every grid line; join equal unit edges into one wall.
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
            // Left and right as seen going along the axis.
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
    // The piece between the two wings: a floor and two side walls. Where the
    // wings touch at an angle its sides are short or have no length at all.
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
          // Its room is on the left of it, as with every other wall: seen from in there it has a face.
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
        polygon: corners(link.rect).map((p) =>
          wingToStation(wings.get(link.wing)!, p),
        ),
      });
  for (const room of plan.rooms)
    if (room.kind === "void") {
      // A stair or lift that ends in the void has its own floor there.
      const landings = plan.links
        .filter(
          (link) =>
            link.wing === room.wing &&
            link.stops.some(({ deck }) => deck === room.deck),
        )
        .map(({ rect }) => rect);
      rectsWithout(room.rect, landings).forEach((rect, i) =>
        decks.get(room.deck)!.blockers.push({
          id: `${room.id}:${i}`,
          deck: room.deck,
          room: room.id,
          kind: "void",
          polygon: corners(rect).map((p) =>
            wingToStation(wings.get(room.wing)!, p),
          ),
          heightM: 0,
        }),
      );
    }
  for (const fixture of plan.fixtures) {
    yield;
    for (const [i, [x, y]] of (fixture.posts ?? []).entries())
      decks.get(fixture.deck)!.blockers.push({
        id: `${fixture.id}:post-${i + 1}`,
        deck: fixture.deck,
        room: fixture.room,
        kind: "sign-post",
        heightM: 2.6,
        polygon: corners([
          x - SIGN_POST_HALF_M,
          y - SIGN_POST_HALF_M,
          x + SIGN_POST_HALF_M,
          y + SIGN_POST_HALF_M,
        ]).map((p) => wingToStation(wings.get(fixture.wing)!, p)),
      });
    // The server installs a real line, with its own collision, at this mark.
    if (fixture.kind === "work-machine") continue;
    const size = stationFixtureSize(fixture);
    if (!size) continue;
    const wing = wings.get(fixture.wing)!,
      turn = (fixture.rotationDeg * Math.PI) / 180,
      c = Math.cos(turn),
      s = Math.sin(turn),
      [w, d, heightM] = size;
    decks.get(fixture.deck)!.blockers.push({
      id: fixture.id,
      deck: fixture.deck,
      room: fixture.room,
      kind: fixture.kind,
      heightM: heightM + (fixture.raisedM ?? 0),
      polygon: (fixture.kind === "tree"
        ? circle(w / 2)
        : corners([-w / 2, -d / 2, w / 2, d / 2])
      ).map(([x, y]) =>
        wingToStation(wing, [
          fixture.at[0] + c * x - s * y,
          fixture.at[1] + s * x + c * y,
        ]),
      ),
    });
  }
  // Legs, pillars and columns of what hangs overhead (#1823).
  for (const { id, wing, deck, room, boxes } of overheadBlockers(plan))
    boxes.forEach(({ rect, heightM }, i) =>
      decks.get(deck)!.blockers.push({
        id: `${id}:leg-${i}`,
        deck,
        room,
        kind: "overhead",
        heightM,
        polygon: corners(rect).map((p) => wingToStation(wings.get(wing)!, p)),
      }),
    );
  for (const [id, boxes] of Object.entries(furnish?.blockers ?? {})) {
    yield;
    const room = plan.rooms.find((spec) => spec.id === id);
    if (!room) continue;
    const wing = wings.get(room.wing)!,
      rows = furnish!.rooms[id] ?? [],
      kept = rows.filter(([piece]) => piece in STATION_FURNISH_NOT_OVER),
      belts = rows.filter(([piece]) => STATION_FURNISH_RUNS.has(piece));
    boxes.forEach(([x, y, w, d, heightM, turnDeg = 0], i) => {
      const c = Math.cos((turnDeg * Math.PI) / 180),
        s = Math.sin((turnDeg * Math.PI) / 180),
        here = (row: (typeof rows)[number]) =>
          Math.hypot(row[1] - x, row[2] - y) < 0.05;
      decks.get(room.deck)!.blockers.push({
        id: `${id}:furnish:${i}`,
        deck: room.deck,
        room: id,
        kind: "furnish",
        heightM,
        ...(kept.some(here) && { notOver: true }),
        ...(belts.some(here) && { runs: true }),
        polygon: corners([-w / 2, -d / 2, w / 2, d / 2]).map(([u, v]) =>
          wingToStation(wing, [x + c * u - s * v, y + s * u + c * v]),
        ),
      });
    });
  }
  // What a shop needs besides the furniture above: its person, and all of its
  // shelves on a station without a furniture list.
  for (const shop of STATION_SHOPS) {
    yield;
    if (shop.planId !== plan.id || !("room" in shop.place)) continue;
    yield* prepareShopOffers(shop);
    const layout = shopLayout({ plan, furnish }, shop);
    for (const piece of layout?.pieces ?? []) {
      if (piece.placed) continue;
      const turn = (piece.rotationDeg * Math.PI) / 180,
        c = Math.cos(turn),
        s = Math.sin(turn),
        [w, d, heightM] = piece.size;
      decks.get(layout!.deck)!.blockers.push({
        id: `shop:${piece.id}`,
        deck: layout!.deck,
        room: layout!.rooms[0]!,
        kind: `shop-${piece.kind}`,
        heightM,
        polygon: corners([-w / 2, -d / 2, w / 2, d / 2]).map(([x, y]) =>
          wingToStation(wings.get(layout!.wing)!, [
            piece.at[0] + c * x - s * y,
            piece.at[1] + s * x + c * y,
          ]),
        ),
      });
    }
  }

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
  // People at their posts (#877). Guards look like guards, but what a camera or
  // drone sees past them must not depend on who stands there.
  for (const { id, place, round } of stationPeople(plan).posts) {
    // Who has a round is not there all day.
    if (round || "seat" in place) continue;
    const [x, y] = place.at,
      room = roomAt(place.deck, x, y);
    if (!room) continue;
    decks.get(place.deck)!.blockers.push({
      id: `post:${id}`,
      deck: place.deck,
      room: room.id,
      kind: "post",
      heightM: 0,
      polygon: corners([-0.25, -0.25, 0.25, 0.25]).map(([u, v]) => [
        x + u,
        y + v,
      ]),
    });
  }
  return { plan, furnish, decks, rooms, roomAt };
}

/** Which plan a hosted station uses. Players will change the plan of their own
 * station, so the station is part of the question. */
export interface StationPlanRef {
  stationId: string;
  planId: string;
  planRevision: number;
}
/** Finds a plan document. Called once per station and revision while it is in
 * use, so it may read a table and parse text. */
export type StationPlanSource = (
  ref: StationPlanRef,
) => StationPlanDocument | undefined;
export interface StationPlanDocument {
  plan: StationPlan;
  furnish?: StationFurnish;
}

/** Plans that ship with the game. */
export const PINNED_STATION_PLANS: readonly StationPlanDocument[] = [
  { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
  { plan: NELCYNDA_PLAN, furnish: NELCYNDA_FURNISH },
  { plan: TUMBE_PLAN, furnish: TUMBE_FURNISH },
  ...Object.values(GATE_LOOKS).map(({ plan }) => ({ plan })),
];
const registeredPlans = new Map<string, StationPlanDocument>();

/** Discard a client-loaded plan and all of its room patches on a change of reader. */
export function forgetPublishedStationPlan(key: string) {
  if (!registeredPlans.delete(key)) return;
  for (const cached of byStation.keys())
    if (cached.endsWith("|" + key)) byStation.delete(cached);
}

/** Registers a runtime-published station plan document for client-side `hostedStation` lookups. */
export function registerStationPlanDocument(doc: StationPlanDocument): void {
  const baseRev = doc.plan.baseRevision;
  if (baseRev !== undefined) {
    recordStationBaseRevision(doc.plan.id, doc.plan.revision, baseRev);
  }
  const key = `${doc.plan.id}@${doc.plan.revision}`;
  registeredPlans.set(key, doc);
  for (const cached of [...byStation.keys()]) {
    if (cached.endsWith(`|${key}`)) byStation.delete(cached);
  }
}

/** Registers a published station plan, inheriting furnishing and revision-keyed fallbacks from its shipped base revision. */
export function registerPublishedStationPlan(
  plan: StationPlan,
  baseRevision?: number,
): void {
  const baseRev = baseRevision ?? plan.baseRevision ?? 1;
  const normalized: StationPlan =
    plan.baseRevision === baseRev ? plan : { ...plan, baseRevision: baseRev };
  hearPeople(normalized);
  registerStationPlanDocument({
    plan: normalized,
    furnish: furnishOf(normalized),
  });
}

/** True when this plan revision is already available locally (shipped or registered). */
export const hasStationPlan = (planId: string, revision: number): boolean =>
  !!pinnedStationPlan(planId, revision);

/** An older revision that no longer ships loads as the one that does: a station that was saved with it
 * still stands, and people on it still have a floor. */
export const pinnedStationPlan = (
  planId: string,
  revision: number,
): StationPlanDocument | undefined =>
  (planId === HOME_PAD_PLAN.id && revision === HOME_PAD_PLAN.revision
    ? { plan: HOME_PAD_PLAN, furnish: HOME_PAD_FURNISH }
    : undefined) ??
  registeredPlans.get(`${planId}@${revision}`) ??
  (planId === NELCYNDA_V2.id && revision === NELCYNDA_V2.revision
    ? { plan: NELCYNDA_V2, furnish: NELCYNDA_FURNISH_V2 }
    : undefined) ??
  PINNED_STATION_PLANS.find(
    ({ plan }) => plan.id === planId && plan.revision >= revision,
  );

const furnished = new WeakMap<StationPlan, StationFurnish>();
/** The furniture of a plan that was made in the game: what ships with the plan it
 * came from, and its own rooms in place of those (#876). */
export function furnishOf(plan: StationPlan): StationFurnish | undefined {
  const shipped = pinnedStationPlan(
      plan.id,
      plan.baseRevision ?? plan.revision,
    )?.furnish,
    { furnish: own } = plan;
  if (!own) return shipped;
  let all = furnished.get(plan);
  if (!all) {
    const { rooms, blockers, hung, high, goods } = shipped ?? {};
    all = {
      ...shipped,
      schema: "sidereal.station-furnish/1",
      plan: plan.id,
      revision: plan.revision,
      rooms: { ...rooms, ...own.rooms },
      blockers: { ...blockers, ...own.blockers },
      hung: { ...hung, ...own.hung },
      high: { ...high, ...own.high },
      goods: { ...goods, ...own.goods },
    };
    furnished.set(plan, all);
  }
  return all;
}

const byPlan = new WeakMap<StationPlan, CompiledStation | "broken">();
const byStation = new Map<string, CompiledStation | "broken">();
/** Warm only an existing public plan. Abandoning an iterator publishes nothing.
 * Immediate requests can still build at once, and then win the cache race. */
export function* prepareStationPlan(ref: StationPlanRef): Generator<void> {
  const document = pinnedStationPlan(ref.planId, ref.planRevision);
  if (!document || byPlan.has(document.plan)) return;
  const { plan, furnish } = document;
  const work = compileSteps(plan, furnish);
  try {
    while (!byPlan.has(plan)) {
      const step = work.next();
      if (step.done) {
        byPlan.set(plan, step.value);
        return;
      }
      yield;
    }
  } catch {
    // An invalid revision must not prevent a later corrected plan from loading.
    byPlan.set(plan, "broken");
  }
}
const homeNames = new Map<string, string>();
/** What the owner calls a station that they built. Its signs and its roof say it from the next look on;
 * walls, rooms and ways stay those that every station of the plan shares. */
export function nameHomeStations(
  rows: Iterable<{ stationId: string; planId: string; name: string }>,
) {
  for (const { stationId, planId, name: full } of rows) {
    if (planId !== HOME_PAD_PLAN.id) continue;
    // The list of stations tells the hangar from its core by this ending.
    const name = full.replace(/ · Hangar$/, "");
    if (homeNames.get(stationId) === name) continue;
    homeNames.set(stationId, name);
    for (const key of [...byStation.keys()])
      if (key.startsWith(`${stationId}|`)) byStation.delete(key);
  }
}
export const homeStationName = (stationId: string) => homeNames.get(stationId);
function named(station: CompiledStation, stationId: string): CompiledStation {
  const { plan } = station;
  if (!plan.home) return station;
  const name = homeNames.get(stationId) ?? plan.name;
  return {
    ...station,
    plan: {
      ...plan,
      name,
      fixtures: plan.fixtures.map((f) =>
        f.text === STATION_NAME ? { ...f, text: name } : f,
      ),
    },
  };
}
/** Enough for every station of a system; an old revision falls out. */
const STATIONS_KEPT = 64;
/**
 * The compiled layout of a hosted station, built once per plan revision.
 * Undefined when nobody has the plan or it cannot be built: one bad plan never
 * stops the world. On the server ask `stationStructureFor`, which also reads
 * plans from the database.
 */
export function hostedStation(
  ref: StationPlanRef,
  source?: StationPlanSource,
): CompiledStation | undefined {
  const key = `${ref.stationId}|${ref.planId}@${ref.planRevision}`;
  let station = byStation.get(key);
  if (!station) {
    const document =
      source?.(ref) ?? pinnedStationPlan(ref.planId, ref.planRevision);
    if (!document) return undefined;
    const { plan, furnish } = document;
    station = byPlan.get(plan);
    if (!station) {
      try {
        station = compileStation(plan, furnish);
      } catch {
        station = "broken";
      }
      byPlan.set(plan, station);
    }
    if (station !== "broken") station = named(station, ref.stationId);
    if (byStation.size >= STATIONS_KEPT)
      byStation.delete(byStation.keys().next().value!);
    byStation.set(key, station);
  }
  return station === "broken" ? undefined : station;
}
/** The compiled layout of a plan that ships with the game. */
export const stationStructure = (planId: string, revision: number) =>
  hostedStation({ stationId: "", planId, planRevision: revision });

/** The direction the wall under a joint runs along. */
function jointAxis(room: StationRoom, at: StationPoint): "x" | "y" {
  if (at[1] === room.rect[1] || at[1] === room.rect[3]) return "x";
  if (at[0] === room.rect[0] || at[0] === room.rect[2]) return "y";
  throw new Error(`Station plan: joint is not on a wall of ${room.id}`);
}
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
  // A room that surrounds a void has a rail at its edge; any other room beside
  // a void has a wall there, unless the plan puts a window in it.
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
/** Bays are open on the side of their berth. */
const isBayMouth = (
  room: CompiledStationRoom,
  axis: "x" | "y",
  line: number,
  mouths: ReadonlyMap<string, StationPoint>,
) =>
  room.kind === "bay" && mouths.get(room.id)?.[axis === "x" ? 1 : 0] === line;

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

/** How near a ship must be to send someone over, until docking replaces it. */
export const STATION_ENTRY_RANGE_M = 250;
/** Metres from a world point to a placed station, 0 when over its rooms or the rock round them. */
export function stationDistanceM(
  host: StationPlanRef & { x: number; y: number; heading: number },
  point: { x: number; y: number },
  station = hostedStation(host),
) {
  if (!station) return Infinity;
  const c = Math.cos(host.heading),
    s = Math.sin(host.heading),
    dx = point.x - host.x,
    dy = point.y - host.y,
    at: StationPoint = [dx * c + dy * s, dy * c - dx * s];
  return Math.min(
    rockDistanceM(station.plan, at),
    ...station.plan.wings.map((wing) => {
      const [x, y] = stationToWing(wing, at),
        [x0, y0, x1, y1] = wing.bounds;
      return Math.hypot(
        Math.max(x0 - x, 0, x - x1),
        Math.max(y0 - y, 0, y - y1),
      );
    }),
  );
}
