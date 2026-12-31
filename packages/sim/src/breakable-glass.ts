/**
 * (#3338) Glass that breaks: one list for the rules, the picture and the sounds. A hit goes by the id
 * of a pane, so all three have to divide the glass in the same way. Glass to space, floors and roofs
 * of glass, cockpits and whatever would open a locked way are not here: they only take marks.
 */
import {
  FURNITURE_GLASS,
  placeFurnitureGlass,
  type FurniturePane,
  type GlassFace,
} from "@sidereal/content/furniture-glass";
import { G } from "@sidereal/content/construction-grammar";
import {
  deriveInterior,
  fixtureSize,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { stationDrawRows } from "@sidereal/content/station-furnish";
import {
  stationLinkOpening,
  type StationPoint,
  type StationRect,
  type StationSide,
} from "@sidereal/content/station-plan";
import {
  isShipPageScreen,
  shipPageScreens,
  stationPageScreens,
  type PageScreenPlace,
} from "./page-screens";
import { prefabToShipMetres } from "./prefab-construction";
import {
  wingToStation,
  type CompiledStation,
  type CompiledStationDeck,
} from "./station-structure";
import { bareAlong, STEP, stairCount } from "./station-ways";
import { stationWaysOf } from "./station-ways-passages";
import {
  SHIP_WINDOW_SILL_M,
  WINDOW_SILL_M,
  WINDOW_TOP_M,
} from "./surface-damage";

export type GlassUse =
  | "window" // between two rooms (#3025): its id is that of the opening, or `wall-N` in a ship
  | "rail" // balcony rail between two posts
  | "stair" // side of a stair between two balusters
  | "lift" // closed side of a lift shaft, one storey
  | "door" // pane of a glass leaf, goes along with it
  | "divider" // partition or shower screen among the furniture
  | "case" // front of a display case, cabinet, vending machine or booth
  | "screen"; // whatever shows a page or a camera

export interface BreakableGlass {
  /** What the server calls it: `use:` and what is stable in the plan. Windows keep their old id. */
  id: string;
  use: GlassUse;
  deck: number;
  /** The room whose row keeps it, and which has to be in sight. */
  room: string;
  /** Lower corners on the deck, metres of the station or ship. The front looks to the right of a to b. */
  a: readonly [x: number, y: number];
  b: readonly [x: number, y: number];
  /** Metres over the floor of the deck. */
  low: number;
  high: number;
  /** So much higher at `b`: beside a stair. */
  riseM?: number;
  /** Tipped back, degrees. */
  leanDeg?: number;
  /** How far pieces fall past the floor of the deck, on the front and on the back: beside a void. */
  dropM?: readonly [front: number, back: number];
  /** `screen:` only: the ids of the pages and camera screens that go dark with it. */
  shows?: readonly string[];
  /** Bent furniture glass made of several faces that break together (e.g. `bar.case.1`). */
  faces?: readonly GlassFace[];
}

export {
  FURNITURE_GLASS,
  placeFurnitureGlass,
  type FurniturePane,
  type GlassFace,
};

/** 1 starred, 2 cracked, 3 broken. This is what `SurfaceImpact.hits` says of a pane. */
export type GlassStage = 1 | 2 | 3;
export const GLASS_BROKEN: GlassStage = 3;
/** Stages for one hit. The second hit ends a screen or a case, the third any other pane. */
export const GLASS_STEP: Readonly<Record<GlassUse, 1 | 2>> = {
  ...{ window: 1, rail: 1, stair: 1, lift: 1, door: 1, divider: 1 },
  ...{ case: 2, screen: 2 },
};
export const nextGlassStage = (use: GlassUse, stage: number): GlassStage =>
  Math.min(GLASS_BROKEN, stage + GLASS_STEP[use]) as GlassStage;

/** Which kind of breakable glass an id names. Windows keep their unprefixed id. */
export function glassUseOf(id: string): GlassUse {
  if (id.startsWith("rail:")) return "rail";
  if (id.startsWith("stair:")) return "stair";
  if (id.startsWith("lift:")) return "lift";
  if (id.startsWith("door:")) return "door";
  if (id.startsWith("divider:")) return "divider";
  if (id.startsWith("case:")) return "case";
  if (id.startsWith("screen:")) return "screen";
  return "window";
}

/** Heights of the glass in a balcony rail (scripts/art_library/station_kit/walls.py, `rail.N`). */
export const RAIL_GLASS = { low: 0.17, high: 0.98 } as const;
const RAIL_POST_HALF_M = 0.05;
/** The rail pieces of the kit and the posts of each, as `plainRun("rail", length)` lays them. */
const RAIL_POSTS: readonly (readonly [
  size: number,
  posts: readonly number[],
])[] = [
  [4, [0.5, 2, 3.5]],
  [2, [0.5, 1.5]],
  [1, [0.5]],
];
/** The panes of a rail this long, from one post to the next, metres from its start. */
export function railPanes(lengthM: number): [from: number, to: number][] {
  const posts: number[] = [];
  let whole = Math.max(1, Math.round(lengthM)),
    at = 0;
  for (const [size, own] of RAIL_POSTS)
    for (; whole >= size; whole -= size, at += size)
      posts.push(...own.map((x) => at + x));
  const stretch = lengthM / at,
    ends = posts.map((x) => x * stretch),
    edges: number[] = [0];
  for (const x of ends) edges.push(x - RAIL_POST_HALF_M, x + RAIL_POST_HALF_M);
  edges.push(lengthM);
  const panes: [number, number][] = [];
  for (let i = 0; i < edges.length; i += 2)
    // A sliver beside the last post is too small to break by itself.
    if (edges[i + 1]! - edges[i]! > 0.1) panes.push([edges[i]!, edges[i + 1]!]);
  return panes;
}

/** Heights of glass door leaves (`scripts/art_library/station_kit/openings.py`, `leaf.glass`). */
export const GLASS_DOOR_PANE = {
  low: 0.16,
  high: 2.96,
  stileM: 0.06,
} as const;
/** Heights of lift shaft glass (`scripts/art_library/station_kit/ways.py`, `lift.pane`). */
const LIFT_PANE = {
  low: 0.26,
  high: 3.3,
  postM: 0.13,
  topScale: 4 / 5,
} as const;
/** Heights of stair side glass (`scripts/art_library/station_kit/ways.py`, `stair.side`). */
const STAIR_GLASS = {
  low: 0.1,
  high: 0.98,
  newelHalfM: 0.11,
  headInM: 0.104,
  postHalfM: 0.05,
} as const;
const SHIP_WINDOW_TOP_M = (G.deck.interiorCutTexels - 1) / 16;

function round4(n: number) {
  return Math.round(n * 1e4) / 1e4 + 0;
}

function lerpPoint(
  a: readonly [number, number],
  b: readonly [number, number],
  t: number,
): [number, number] {
  return [round4(a[0] + (b[0] - a[0]) * t), round4(a[1] + (b[1] - a[1]) * t)];
}

/** Convert any page or camera screen (including live machine hatch displays) into a BreakableGlass.
 * `low` and `high` are vertical heights over the floor (`at[2] ± heightM / 2 * cos(leanDeg)`),
 * and `a`, `b` are the lower corners shifted forward by `heightM / 2 * sin(leanDeg)`. */
export function glassOfScreen(
  screen: Pick<
    PageScreenPlace,
    | "id"
    | "deck"
    | "room"
    | "at"
    | "facingDeg"
    | "leanDeg"
    | "widthM"
    | "heightM"
  >,
  shows: readonly string[] = [screen.id],
): BreakableGlass {
  const rad = (screen.facingDeg * Math.PI) / 180;
  // Front normal is [sin(rad), cos(rad)]; for front to lie to the right of a->b, along = [-cos(rad), sin(rad)].
  const fx = Math.sin(rad),
    fy = Math.cos(rad);
  const halfW = screen.widthM / 2;
  const dx = -fy * halfW,
    dy = fx * halfW;
  const lean = screen.leanDeg ? (screen.leanDeg * Math.PI) / 180 : 0;
  const halfH = (screen.heightM / 2) * Math.cos(lean);
  const forward = (screen.heightM / 2) * Math.sin(lean);
  const cx = screen.at[0] + fx * forward,
    cy = screen.at[1] + fy * forward,
    cz = screen.at[2];
  return {
    id: `screen:${screen.id}`,
    use: "screen",
    deck: screen.deck,
    room: screen.room,
    a: [round4(cx - dx), round4(cy - dy)],
    b: [round4(cx + dx), round4(cy + dy)],
    low: round4(cz - halfH),
    high: round4(cz + halfH),
    ...(screen.leanDeg ? { leanDeg: screen.leanDeg } : {}),
    shows,
  };
}

function voidDropM(
  station: CompiledStation,
  deck: number,
  roomId: string | undefined,
  at: readonly [number, number],
): number {
  if (!roomId || station.rooms.get(roomId)?.kind !== "void") return 0;
  let levels = 1;
  for (let d = deck - 1; d >= -10; d--) {
    const under = station.roomAt(d, at[0], at[1]);
    if (under?.kind === "void") levels++;
    else break;
  }
  return levels * station.plan.deckPitchM;
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  const t =
    lenSq > 1e-12
      ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / lenSq))
      : 0;
  const cx = a[0] + t * dx - px,
    cy = a[1] + t * dy - py;
  return cx * cx + cy * cy;
}

function paneTouchesPolygon(
  pane: Pick<BreakableGlass, "a" | "b">,
  poly: readonly (readonly [number, number])[],
  padM: number,
): boolean {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [x, y] of poly) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const px0 = Math.min(pane.a[0], pane.b[0]),
    py0 = Math.min(pane.a[1], pane.b[1]),
    px1 = Math.max(pane.a[0], pane.b[0]),
    py1 = Math.max(pane.a[1], pane.b[1]);
  return (
    px1 >= minX - padM &&
    px0 <= maxX + padM &&
    py1 >= minY - padM &&
    py0 <= maxY + padM
  );
}

function pushToMap<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function rectSides([x0, y0, x1, y1]: StationRect): readonly (readonly [
  side: StationSide,
  axis: 0 | 1,
  line: number,
  from: number,
  to: number,
])[] {
  return [
    ["s", 0, y0, x0, x1],
    ["n", 0, y1, x0, x1],
    ["w", 1, x0, y0, y1],
    ["e", 1, x1, y0, y1],
  ];
}

/** Outward-facing segment endpoints in wing coords for a side of a rectangle.
 * Right-hand normal of a->b points outward from the rectangle. */
function outwardSegment(
  side: StationSide,
  line: number,
  from: number,
  to: number,
): [StationPoint, StationPoint] {
  switch (side) {
    case "s":
      return [
        [from, line],
        [to, line],
      ];
    case "n":
      return [
        [to, line],
        [from, line],
      ];
    case "w":
      return [
        [line, to],
        [line, from],
      ];
    case "e":
      return [
        [line, from],
        [line, to],
      ];
  }
}

export interface StationGlassLookup {
  readonly all: readonly BreakableGlass[];
  readonly byId: ReadonlyMap<string, BreakableGlass>;
  readonly byDeck: ReadonlyMap<number, readonly BreakableGlass[]>;
  readonly byRoom: ReadonlyMap<string, readonly BreakableGlass[]>;
  /** Rail wall segment id -> its balcony rail panes. */
  readonly byWall: ReadonlyMap<string, readonly BreakableGlass[]>;
  /** Opening id -> its window or glass door leaf panes. */
  readonly byOpening: ReadonlyMap<string, readonly BreakableGlass[]>;
  /** Blocker id -> furniture case/divider/screen panes standing on or forming that blocker. */
  readonly byBlocker: ReadonlyMap<string, readonly BreakableGlass[]>;
  /** Page or camera screen id (from `shows`) -> its `screen:` pane. */
  readonly byScreen: ReadonlyMap<string, BreakableGlass>;
  /** Wall or hull segment id -> screens mounted on that wall (for fast O(1) wall-hit screen checks). */
  readonly wallScreensByWall: ReadonlyMap<string, readonly BreakableGlass[]>;
  /** Blocker ids whose solid beam height should be capped below breakable glass (e.g. divider.2, booth.guard). */
  readonly blockerBeamCapM: ReadonlyMap<string, number>;
}

const stationCache = new WeakMap<CompiledStation, StationGlassLookup>();

/** Cached per-station catalog and fast O(1) lookup tables for every breakable pane. */
export function stationGlassLookup(
  station: CompiledStation,
): StationGlassLookup {
  let cached = stationCache.get(station);
  if (cached) return cached;

  const all: BreakableGlass[] = [];
  const byId = new Map<string, BreakableGlass>();
  const byDeck = new Map<number, BreakableGlass[]>();
  const byRoom = new Map<string, BreakableGlass[]>();
  const byWall = new Map<string, BreakableGlass[]>();
  const byOpening = new Map<string, BreakableGlass[]>();
  const byBlocker = new Map<string, BreakableGlass[]>();
  const byScreen = new Map<string, BreakableGlass>();
  const wallScreensByWall = new Map<string, BreakableGlass[]>();
  const blockerBeamCapM = new Map<string, number>();

  const register = (pane: BreakableGlass) => {
    all.push(pane);
    byId.set(pane.id, pane);
    pushToMap(byDeck, pane.deck, pane);
    if (pane.room) pushToMap(byRoom, pane.room, pane);
    if (pane.shows) {
      for (const s of pane.shows) byScreen.set(s, pane);
    }
  };

  const wings = new Map(station.plan.wings.map((w) => [w.id, w]));

  const openingRoom = (
    deck: number,
    a: readonly [number, number],
    b: readonly [number, number],
    rooms: readonly [string, string],
  ) => {
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      len = Math.hypot(dx, dy) || 1;
    const rx = (a[0] + b[0]) / 2 + (0.2 * dy) / len;
    const ry = (a[1] + b[1]) / 2 - (0.2 * dx) / len;
    return station.roomAt(deck, rx, ry)?.id ?? rooms[0];
  };

  // 1. Windows, glass door leaves, and balcony rails per deck
  for (const [deckNum, deck] of station.decks) {
    for (const o of deck.openings) {
      if (o.kind === "window") {
        const pane: BreakableGlass = {
          id: o.id,
          use: "window",
          deck: deckNum,
          room: openingRoom(deckNum, o.a, o.b, o.rooms),
          a: [round4(o.a[0]), round4(o.a[1])],
          b: [round4(o.b[0]), round4(o.b[1])],
          low: WINDOW_SILL_M,
          high: WINDOW_TOP_M,
        };
        register(pane);
        pushToMap(byOpening, o.id, pane);
      } else if (o.kind === "glass") {
        const len = Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]);
        if (len < 0.3) continue;
        const half = len / 2;
        const stile = Math.min(GLASS_DOOR_PANE.stileM, half * 0.2);
        const spans: readonly [number, number][] = [
          [stile, half - stile],
          [half + stile, len - stile],
        ];
        const room = openingRoom(deckNum, o.a, o.b, o.rooms);
        spans.forEach(([s0, s1], leaf) => {
          if (s1 - s0 <= 0.05) return;
          const pane: BreakableGlass = {
            id: `door:${o.id}:${leaf}`,
            use: "door",
            deck: deckNum,
            room,
            a: lerpPoint(o.a, o.b, s0 / len),
            b: lerpPoint(o.a, o.b, s1 / len),
            low: GLASS_DOOR_PANE.low,
            high: GLASS_DOOR_PANE.high,
          };
          register(pane);
          pushToMap(byOpening, o.id, pane);
        });
      }
    }

    for (const w of deck.walls) {
      if (w.kind !== "rail") continue;
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      if (len < 0.1) continue;
      const [leftId, rightId] = w.rooms;
      const leftRoom = leftId ? station.rooms.get(leftId) : undefined;
      const rightRoom = rightId ? station.rooms.get(rightId) : undefined;
      // Match station/layout.ts: rail pieces run from wall.a when rooms[0] is the gallery,
      // and from wall.b when rooms[1] is the gallery, so front (right of a->b) always faces the void.
      const leftIsGallery = !!leftRoom && leftRoom.kind !== "void";
      const room = leftIsGallery
        ? leftRoom.id
        : ((rightRoom && rightRoom.kind !== "void"
            ? rightRoom.id
            : undefined) ??
          leftId ??
          rightId ??
          "");
      const [start, end] = leftIsGallery ? [w.a, w.b] : [w.b, w.a];
      const voidId = leftIsGallery ? rightId : leftId;
      const mid: [number, number] = [
        (w.a[0] + w.b[0]) / 2,
        (w.a[1] + w.b[1]) / 2,
      ];
      const drop = voidDropM(station, deckNum, voidId, mid);
      const dropM = drop > 0 ? ([drop, 0] as const) : undefined;
      const spans = railPanes(len);
      spans.forEach(([from, to], n) => {
        const pane: BreakableGlass = {
          id: `rail:${w.id}:${n}`,
          use: "rail",
          deck: deckNum,
          room,
          a: lerpPoint(start, end, from / len),
          b: lerpPoint(start, end, to / len),
          low: RAIL_GLASS.low,
          high: RAIL_GLASS.high,
          ...(dropM && { dropM }),
        };
        register(pane);
        pushToMap(byWall, w.id, pane);
      });
    }
  }

  // 2. Sides of stairs, stair-well rails, and closed glass sides of lift shafts
  const ways = stationWaysOf(station);
  for (const stair of ways.stairs.values()) {
    const wing = wings.get(stair.link.wing);
    if (!wing || !stair.link.up) continue;
    const [x0, y0, x1, y1] = stair.link.rect;
    const up = stair.link.up;
    const frame = {
      n: { ox: x0, oy: y0, cos: 1, sin: 0, sides: ["w", "e"] as const },
      e: { ox: x0, oy: y1, cos: 0, sin: -1, sides: ["n", "s"] as const },
      s: { ox: x1, oy: y1, cos: -1, sin: 0, sides: ["e", "w"] as const },
      w: { ox: x1, oy: y0, cos: 0, sin: 1, sides: ["s", "n"] as const },
    }[up];
    const upright = up === "n" || up === "s";
    const full = upright ? x1 - x0 : y1 - y0;
    const [lowMargin, highMargin] = stair.margins;
    const near = up === "n" || up === "w" ? lowMargin : highMargin;
    const broad = full - lowMargin - highMargin;
    const count = stairCount(stair.rise);
    const tread = stair.run / count;
    const riser = stair.rise / count;
    const zScale = riser / STEP.riser;
    const lowerStop = stair.link.stops.find((s) => s.deck === stair.lower);
    const upperStop = stair.link.stops.find((s) => s.deck === stair.upper);
    const lowerRoom = lowerStop?.room ?? "";

    // Baluster posts are stamped at i % 4 === 2, newels at 0 and run - headInM.
    const edges: number[] = [STAIR_GLASS.newelHalfM];
    for (let i = 2; i < count; i += 4) {
      const y = i * tread;
      if (y - STAIR_GLASS.postHalfM > edges[edges.length - 1]!) {
        edges.push(y - STAIR_GLASS.postHalfM, y + STAIR_GLASS.postHalfM);
      }
    }
    edges.push(stair.run - STAIR_GLASS.headInM - STAIR_GLASS.newelHalfM);
    const spans: [number, number][] = [];
    for (let i = 0; i + 1 < edges.length; i += 2) {
      if (edges[i + 1]! - edges[i]! > 0.1)
        spans.push([edges[i]!, edges[i + 1]!]);
    }

    const toStation = (lx: number, ly: number): [number, number] => {
      const tx = near + lx;
      const [sx, sy] = wingToStation(wing, [
        frame.ox + tx * frame.cos - ly * frame.sin,
        frame.oy + tx * frame.sin + ly * frame.cos,
      ]);
      return [round4(sx), round4(sy)];
    };

    const sideSpecs: readonly [StationSide, number][] = [
      [frame.sides[0], 0.1],
      [frame.sides[1], broad - 0.1],
    ];
    for (const [side, atX] of sideSpecs) {
      spans.forEach(([s0, s1], n) => {
        const z0 = (s0 / stair.run) * stair.rise;
        const z1 = (s1 / stair.run) * stair.rise;
        register({
          id: `stair:${stair.link.id}:${side}:${n}`,
          use: "stair",
          deck: stair.lower,
          room: lowerRoom,
          a: toStation(atX, s0),
          b: toStation(atX, s1),
          low: round4(z0 + STAIR_GLASS.low * zScale),
          high: round4(z0 + STAIR_GLASS.high * zScale),
          riseM: round4(z1 - z0),
        });
      });
    }

    // Upper-deck stair-well rails (where no wall, hull or deck rail already stands).
    const upperOpen = stationLinkOpening(stair.link, stair.upper);
    const upperRoom = upperStop?.room ?? "";
    for (const [side, axis, line, from, to] of rectSides(stair.link.rect)) {
      const pieces: readonly [number, number][] =
        side !== upperOpen?.side
          ? [[from, to]]
          : [
              [from, upperOpen.a[axis]],
              [upperOpen.b[axis], to],
            ];
      let n = 0;
      for (const [p0, p1] of pieces) {
        if (p1 - p0 < 0.05) continue;
        for (const [b0, b1] of bareAlong(
          station,
          stair.link,
          stair.upper,
          [axis, line, p0, p1],
          ["wall", "hull", "rail"],
        )) {
          const [wa, wb] = outwardSegment(side, line, b0, b1);
          const sa = wingToStation(wing, wa);
          const sb = wingToStation(wing, wb);
          const len = b1 - b0;
          for (const [r0, r1] of railPanes(len)) {
            const pane: BreakableGlass = {
              id: `rail:well:${stair.link.id}:${side}:${n++}`,
              use: "rail",
              deck: stair.upper,
              room: upperRoom,
              a: lerpPoint(sa, sb, r0 / len),
              b: lerpPoint(sa, sb, r1 / len),
              low: RAIL_GLASS.low,
              high: RAIL_GLASS.high,
              dropM: [0, stair.rise],
            };
            register(pane);
          }
        }
      }
    }
  }

  for (const shaft of ways.shafts.values()) {
    if (shaft.link.kind === "hoist") continue;
    const wing = wings.get(shaft.link.wing);
    if (!wing) continue;
    const lowestDeck = shaft.spec.decks[0]!;
    const highestDeck = shaft.spec.decks[shaft.spec.decks.length - 1]!;
    for (const stop of shaft.link.stops) {
      const deckNum = stop.deck;
      const door = shaft.doors.get(deckNum);
      const tall = deckNum === highestDeck ? LIFT_PANE.topScale : 1;
      const low = round4(LIFT_PANE.low * tall);
      const high = round4(LIFT_PANE.high * tall);
      const shaftDrop =
        deckNum > lowestDeck
          ? (deckNum - lowestDeck) * station.plan.deckPitchM
          : 0;
      for (const [side, axis, line, from, to] of rectSides(shaft.link.rect)) {
        if (door?.side === side) continue;
        const bare = bareAlong(
          station,
          shaft.link,
          deckNum,
          [axis, line, from, to],
          ["wall", "hull"],
        );
        if (!bare.length) continue;
        bare.forEach(([b0, b1], idx) => {
          const inset0 = Math.abs(b0 - from) < 0.05 ? b0 + LIFT_PANE.postM : b0;
          const inset1 = Math.abs(b1 - to) < 0.05 ? b1 - LIFT_PANE.postM : b1;
          if (inset1 - inset0 <= 0.1) return;
          const [wa, wb] = outwardSegment(side, line, inset0, inset1);
          const sa = wingToStation(wing, wa);
          const sb = wingToStation(wing, wb);
          register({
            id:
              idx === 0
                ? `lift:${shaft.link.id}:${deckNum}:${side}`
                : `lift:${shaft.link.id}:${deckNum}:${side}:${idx}`,
            use: "lift",
            deck: deckNum,
            room: stop.room,
            a: [round4(sa[0]), round4(sa[1])],
            b: [round4(sb[0]), round4(sb[1])],
            low,
            high,
            ...(shaftDrop > 0 && { dropM: [0, shaftDrop] as const }),
          });
        });
      }
    }
  }

  // 3. Furniture dividers and display cases
  if (station.furnish) {
    const deckBlockersByRoom = new Map<
      string,
      CompiledStationDeck["blockers"]
    >();
    for (const deck of station.decks.values()) {
      for (const blocker of deck.blockers) {
        if (blocker.kind === "furnish")
          pushToMap(deckBlockersByRoom, blocker.room, blocker);
      }
    }
    for (const room of station.plan.rooms) {
      const wing = wings.get(room.wing);
      if (!wing) continue;
      const rows = stationDrawRows(station.furnish, room.id);
      if (!rows.length) continue;
      const roomBlockers = deckBlockersByRoom.get(room.id) ?? [];
      rows.forEach(([piece, x, y, z, turnDeg], index) => {
        if (piece.startsWith("cover.glass")) return;
        const placed = placeFurnitureGlass(piece, [x, y, z], turnDeg);
        if (!placed.length) return;
        const toStation = (pt: readonly [number, number]): [number, number] => {
          const [sx, sy] = wingToStation(wing, [pt[0], pt[1]]);
          return [round4(sx), round4(sy)];
        };
        const created: BreakableGlass[] = [];
        placed.forEach((p, n) => {
          const pane: BreakableGlass = {
            id: `${p.use}:${room.id}:${index}:${n}`,
            use: p.use,
            deck: room.deck,
            room: room.id,
            a: toStation(p.a),
            b: toStation(p.b),
            low: round4(p.low),
            high: round4(p.high),
            ...(p.leanDeg ? { leanDeg: p.leanDeg } : {}),
            ...(p.faces && {
              faces: p.faces.map((f) => ({
                ...f,
                a: toStation(f.a),
                b: toStation(f.b),
              })),
            }),
          };
          register(pane);
          created.push(pane);
        });
        // Link matching furniture blockers and record solid beam height caps for open-top glass pieces.
        const capM =
          piece === "divider.2"
            ? z + 0.81
            : piece === "booth.guard"
              ? z + 0.89
              : piece === "shower.1"
                ? z + 0.12
                : undefined;
        for (const blocker of roomBlockers) {
          let linked = false;
          for (const pane of created) {
            if (paneTouchesPolygon(pane, blocker.polygon, 0.15)) {
              pushToMap(byBlocker, blocker.id, pane);
              linked = true;
            }
          }
          if (linked && capM !== undefined) {
            const prev = blockerBeamCapM.get(blocker.id);
            blockerBeamCapM.set(
              blocker.id,
              prev === undefined ? capM : Math.min(prev, capM),
            );
          }
        }
      });
    }
  }

  // 4. Station screens (page screens + camera panels)
  const deckWallsByRoom = new Map<string, CompiledStationDeck["walls"]>();
  for (const deck of station.decks.values()) {
    for (const w of deck.walls) {
      if (w.kind === "rail") continue;
      if (w.rooms[0]) pushToMap(deckWallsByRoom, w.rooms[0], w);
      if (w.rooms[1]) pushToMap(deckWallsByRoom, w.rooms[1], w);
    }
  }
  const deckAllBlockersByRoom = new Map<
    string,
    CompiledStationDeck["blockers"]
  >();
  for (const deck of station.decks.values()) {
    for (const b of deck.blockers) {
      if (b.heightM > 0) pushToMap(deckAllBlockersByRoom, b.room, b);
    }
  }

  for (const s of stationPageScreens(station)) {
    const pane = glassOfScreen(s);
    register(pane);
    const midX = (pane.a[0] + pane.b[0]) / 2;
    const midY = (pane.a[1] + pane.b[1]) / 2;
    if (s.mount === "wall" || s.mount === "panel") {
      // Link wall-mounted screens to the wall segment(s) behind them.
      const rad = (s.facingDeg * Math.PI) / 180;
      const fx = Math.sin(rad),
        fy = Math.cos(rad);
      const roomWalls = deckWallsByRoom.get(s.room) ?? [];
      for (const w of roomWalls) {
        if (pointToSegmentDistSq(midX, midY, w.a, w.b) > 0.45 * 0.45) continue;
        const wx = w.b[0] - w.a[0],
          wy = w.b[1] - w.a[1],
          wlen = Math.hypot(wx, wy) || 1;
        // Wall normal should be nearly parallel to screen facing direction (|dot| > 0.85).
        const dot = Math.abs((-wy * fx + wx * fy) / wlen);
        if (dot > 0.85) pushToMap(wallScreensByWall, w.id, pane);
      }
    }
    for (const blocker of deckAllBlockersByRoom.get(s.room) ?? []) {
      if (paneTouchesPolygon(pane, blocker.polygon, 0.25)) {
        pushToMap(byBlocker, blocker.id, pane);
      }
    }
  }

  // 5. Arena damage-board displays (rendered by createArenaBoard, outside stationPageScreens).
  for (const f of station.plan.fixtures) {
    if (f.kind !== "damage-board") continue;
    const wing = wings.get(f.wing);
    if (!wing) continue;
    const [x, y] = wingToStation(wing, f.at);
    const facingDeg = -(wing.angleDeg + f.rotationDeg);
    const rad = (facingDeg * Math.PI) / 180;
    const leanRad = 0.6;
    const widthM = 4,
      heightM = 1.8;
    const pane = glassOfScreen({
      id: f.id,
      deck: f.deck,
      room: f.room,
      at: [
        x + Math.sin(rad) * 0.1,
        y + Math.cos(rad) * 0.1,
        2.2 + (heightM / 2) * Math.cos(leanRad),
      ],
      facingDeg,
      leanDeg: round4((leanRad * 180) / Math.PI),
      widthM,
      heightM,
    });
    register(pane);
    const midX = (pane.a[0] + pane.b[0]) / 2;
    const midY = (pane.a[1] + pane.b[1]) / 2;
    const fx = Math.sin(rad),
      fy = Math.cos(rad);
    for (const w of deckWallsByRoom.get(f.room) ?? []) {
      if (pointToSegmentDistSq(midX, midY, w.a, w.b) > 0.8 * 0.8) continue;
      const wx = w.b[0] - w.a[0],
        wy = w.b[1] - w.a[1],
        wlen = Math.hypot(wx, wy) || 1;
      if (Math.abs((-wy * fx + wx * fy) / wlen) > 0.85)
        pushToMap(wallScreensByWall, w.id, pane);
    }
  }

  cached = {
    all,
    byId,
    byDeck,
    byRoom,
    byWall,
    byOpening,
    byBlocker,
    byScreen,
    wallScreensByWall,
    blockerBeamCapM,
  };
  stationCache.set(station, cached);
  return cached;
}

/** Every breakable glass pane of a compiled station, computed once per station and cached. */
export function stationGlassPanes(
  station: CompiledStation,
): readonly BreakableGlass[] {
  return stationGlassLookup(station).all;
}

export interface UpperVoidRails {
  readonly deck: number;
  readonly room: string;
  readonly railIds: ReadonlySet<string>;
}

const upperVoidRailsCache = new WeakMap<
  CompiledStation,
  ReadonlyMap<string, readonly UpperVoidRails[]>
>();

/**
 * For each lower-floor room under a multi-storey void (or stair well), lists the upper-floor
 * gallery rooms and the exact rail pane ids overlooking that void. Used by `visibleSurfaceDamage`
 * so a player standing on the lower floor sees broken rails above without leaking anything else.
 */
export function upperVoidRailsOf(
  station: CompiledStation,
): ReadonlyMap<string, readonly UpperVoidRails[]> {
  let cached = upperVoidRailsCache.get(station);
  if (cached) return cached;

  const lookup = stationGlassLookup(station);
  const byLower = new Map<
    string,
    Map<string, { deck: number; room: string; railIds: Set<string> }>
  >();

  const add = (lowRoom: string, pane: BreakableGlass) => {
    if (!lowRoom || !pane.room) return;
    let map = byLower.get(lowRoom);
    if (!map) {
      map = new Map();
      byLower.set(lowRoom, map);
    }
    const key = `${pane.deck}\0${pane.room}`;
    let entry = map.get(key);
    if (!entry) {
      entry = { deck: pane.deck, room: pane.room, railIds: new Set() };
      map.set(key, entry);
    }
    entry.railIds.add(pane.id);
  };

  // 1. Balcony rails overlooking a void room (including stacked multi-storey voids).
  for (const room of station.rooms.values()) {
    if (room.kind !== "void" || !room.below.length) continue;
    const lowerRooms = new Set<string>();
    const queue = [...room.below];
    while (queue.length) {
      const id = queue.pop()!;
      if (lowerRooms.has(id)) continue;
      lowerRooms.add(id);
      const under = station.rooms.get(id);
      if (under?.kind === "void") {
        for (const next of under.below) queue.push(next);
      }
    }
    const deck = station.decks.get(room.deck);
    if (!deck) continue;
    for (const wall of deck.walls) {
      if (wall.kind !== "rail") continue;
      if (wall.rooms[0] !== room.id && wall.rooms[1] !== room.id) continue;
      const panes = lookup.byWall.get(wall.id);
      if (!panes?.length) continue;
      for (const lowId of lowerRooms) {
        if (station.rooms.get(lowId)?.kind === "void") continue;
        for (const pane of panes) add(lowId, pane);
      }
    }
  }

  // 2. Bare stair-well rails on the upper deck overlooking a stair rising from a lower room.
  const ways = stationWaysOf(station);
  for (const stair of ways.stairs.values()) {
    const prefix = `rail:well:${stair.link.id}:`;
    const upperPanes = (lookup.byDeck.get(stair.upper) ?? []).filter((p) =>
      p.id.startsWith(prefix),
    );
    if (!upperPanes.length) continue;
    const wing = station.plan.wings.find((w) => w.id === stair.link.wing);
    if (!wing) continue;
    const [x0, y0, x1, y1] = stair.link.rect;
    const samples: StationPoint[] = [
      wingToStation(wing, [(x0 + x1) / 2, (y0 + y1) / 2]),
      wingToStation(wing, [x0 + 0.2, y0 + 0.2]),
      wingToStation(wing, [x1 - 0.2, y1 - 0.2]),
    ];
    const lowerRooms = new Set<string>();
    for (const pt of samples) {
      const r = station.roomAt(stair.lower, pt[0], pt[1]);
      if (r && r.kind !== "void") lowerRooms.add(r.id);
    }
    for (const lowId of lowerRooms) {
      for (const pane of upperPanes) add(lowId, pane);
    }
  }

  const out = new Map<string, readonly UpperVoidRails[]>();
  for (const [lowId, map] of byLower) {
    out.set(lowId, [...map.values()]);
  }
  upperVoidRailsCache.set(station, out);
  return out;
}

/** Nearest point on a breakable glass pane to a 3D point (e.g. a blast), with normal facing the point. */
export function nearestPointOnPane(
  pane: Pick<
    BreakableGlass,
    "a" | "b" | "low" | "high" | "riseM" | "leanDeg" | "faces"
  >,
  x: number,
  y: number,
  z: number,
): {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  distSq: number;
} {
  const sampleFace = (
    a: readonly [number, number],
    b: readonly [number, number],
    low: number,
    high: number,
    riseM = 0,
    leanDeg = 0,
  ) => {
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      lenSq = dx * dx + dy * dy,
      len = Math.sqrt(lenSq) || 1;
    const fx = dy / len,
      fy = -dx / len;
    const t =
      lenSq > 1e-12
        ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / lenSq))
        : 0.5;
    let px = a[0] + t * dx,
      py = a[1] + t * dy;
    const rise = riseM * t;
    const zLo = low + rise,
      zHi = high + rise;
    const pz = Math.max(zLo, Math.min(zHi, z));
    let nx: number, ny: number, nz: number;
    if (Math.abs(leanDeg) >= 89.5) {
      nx = 0;
      ny = 0;
      nz = z >= pz ? 1 : -1;
    } else {
      if (leanDeg) {
        const back = (pz - zLo) * Math.tan((leanDeg * Math.PI) / 180);
        px -= fx * back;
        py -= fy * back;
      }
      const dot = (x - px) * fx + (y - py) * fy;
      nx = dot >= 0 ? fx : -fx;
      ny = dot >= 0 ? fy : -fy;
      nz = 0;
    }
    const distSq = (x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2;
    return { x: px, y: py, z: pz, nx, ny, nz, distSq };
  };

  if (pane.faces?.length) {
    let best = sampleFace(
      pane.faces[0]!.a,
      pane.faces[0]!.b,
      pane.faces[0]!.low,
      pane.faces[0]!.high,
    );
    for (let i = 1; i < pane.faces.length; i++) {
      const f = pane.faces[i]!;
      const cand = sampleFace(f.a, f.b, f.low, f.high);
      if (cand.distSq < best.distSq) best = cand;
    }
    return best;
  }
  return sampleFace(
    pane.a,
    pane.b,
    pane.low,
    pane.high,
    pane.riseM ?? 0,
    pane.leanDeg ?? 0,
  );
}

export interface ShipGlassLookup {
  readonly all: readonly BreakableGlass[];
  readonly byId: ReadonlyMap<string, BreakableGlass>;
  readonly byRoom: ReadonlyMap<string, readonly BreakableGlass[]>;
  /** Partition id (`wall-N`) -> window pane and/or wall-mounted screens on that wall. */
  readonly byWall: ReadonlyMap<string, readonly BreakableGlass[]>;
  /** Page or camera screen id (from `shows`) -> its `screen:` pane. */
  readonly byScreen: ReadonlyMap<string, BreakableGlass>;
}

const shipCache = new WeakMap<
  ShipPrefabDocumentV1,
  WeakMap<PrefabComponentCatalog, ShipGlassLookup>
>();

/** Cached per-ship catalog and lookup tables for every breakable pane (windows and screens). */
export function shipGlassLookup(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog = defaultPrefabComponentCatalog(),
): ShipGlassLookup {
  let byCat = shipCache.get(doc);
  let cached = byCat?.get(catalog);
  if (cached) return cached;

  const all: BreakableGlass[] = [];
  const byId = new Map<string, BreakableGlass>();
  const byRoom = new Map<string, BreakableGlass[]>();
  const byWall = new Map<string, BreakableGlass[]>();
  const byScreen = new Map<string, BreakableGlass>();

  const register = (pane: BreakableGlass) => {
    all.push(pane);
    byId.set(pane.id, pane);
    if (pane.room) pushToMap(byRoom, pane.room, pane);
    if (pane.shows) {
      for (const s of pane.shows) byScreen.set(s, pane);
    }
  };

  const interior = deriveInterior(doc, 0, catalog);
  const toShip = prefabToShipMetres(doc);

  // 1. Interior windows / glazed partitions
  interior.partitions.forEach((p, i) => {
    if (p.type !== "window" && p.type !== "wall.glazed") return;
    const [roomA, roomB] = p.rooms;
    if (!roomA || !roomB || roomA === roomB) return;
    const a = toShip(p.a);
    const b = toShip(p.b);
    const pane: BreakableGlass = {
      id: `wall-${i}`,
      use: "window",
      deck: 0,
      room: roomA,
      a: [round4(a[0]), round4(a[1])],
      b: [round4(b[0]), round4(b[1])],
      low: SHIP_WINDOW_SILL_M,
      high: SHIP_WINDOW_TOP_M,
    };
    register(pane);
    pushToMap(byWall, pane.id, pane);
  });

  // 2. Ship page and camera screens (desks, command display panes, wall camera screens)
  const wallSegments = interior.partitions.map((p, i) => ({
    id: `wall-${i}`,
    a: toShip(p.a),
    b: toShip(p.b),
    rooms: p.rooms,
  }));
  for (const s of shipPageScreens(doc)) {
    const shows =
      s.id.startsWith("page:") && isShipPageScreen(s.id)
        ? [s.id, s.id.slice(5)]
        : [s.id];
    const pane = glassOfScreen(s, shows);
    register(pane);
    if (s.mount === "panel") {
      const midX = (pane.a[0] + pane.b[0]) / 2;
      const midY = (pane.a[1] + pane.b[1]) / 2;
      const rad = (s.facingDeg * Math.PI) / 180;
      const fx = Math.sin(rad),
        fy = Math.cos(rad);
      for (const w of wallSegments) {
        if (!w.rooms.includes(s.room)) continue;
        if (pointToSegmentDistSq(midX, midY, w.a, w.b) > 0.45 * 0.45) continue;
        const wx = w.b[0] - w.a[0],
          wy = w.b[1] - w.a[1],
          wlen = Math.hypot(wx, wy) || 1;
        if (Math.abs((-wy * fx + wx * fy) / wlen) > 0.85) {
          pushToMap(byWall, w.id, pane);
        }
      }
    }
  }

  // 3. Ship cabin furniture glass (cabin.basin, cabin.locker.gun, cabin.shower)
  const facingTurn = { fore: 0, starboard: -90, aft: 180, port: 90 } as const;
  for (const fixture of doc.fixtures ?? []) {
    if (!(fixture.design in FURNITURE_GLASS)) continue;
    const [w, d] = fixtureSize(fixture);
    const midPlan: [number, number] = [
      fixture.at[0] + w / 2,
      fixture.at[1] + d / 2,
    ];
    const room = doc.rooms.find(
      ({ deck, rect: [x0, y0, x1, y1] }) =>
        deck === 0 &&
        midPlan[0] >= x0 &&
        midPlan[0] < x1 &&
        midPlan[1] >= y0 &&
        midPlan[1] < y1,
    );
    if (!room) continue;
    const [mx, my] = toShip(midPlan);
    const placed = placeFurnitureGlass(
      fixture.design,
      [mx, my, 0],
      facingTurn[fixture.facing],
    );
    placed.forEach((p, n) => {
      register({
        id: `${p.use}:${room.id}:${fixture.id}:${n}`,
        use: p.use,
        deck: 0,
        room: room.id,
        a: [round4(p.a[0]), round4(p.a[1])],
        b: [round4(p.b[0]), round4(p.b[1])],
        low: round4(p.low),
        high: round4(p.high),
        ...(p.leanDeg ? { leanDeg: p.leanDeg } : {}),
        ...(p.faces && { faces: p.faces }),
      });
    });
  }

  cached = { all, byId, byRoom, byWall, byScreen };
  if (!byCat) {
    byCat = new WeakMap();
    shipCache.set(doc, byCat);
  }
  byCat.set(catalog, cached);
  return cached;
}

/** Every breakable glass pane of a ship plan, computed once per plan and cached. */
export function shipGlassPanes(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog = defaultPrefabComponentCatalog(),
): readonly BreakableGlass[] {
  return shipGlassLookup(doc, catalog).all;
}

/** Shared empty set returned without allocation when no screens are broken. */
export const EMPTY_BROKEN_SCREENS: ReadonlySet<string> = new Set();

/**
 * Ids of all shattered panes (`hits >= GLASS_BROKEN`) in the given surface-damage rows.
 * Returns `undefined` with zero allocations when nothing is broken.
 */
export function brokenGlassIds(
  rows: Iterable<{
    readonly panes: readonly {
      readonly targetId: string;
      readonly hits: number;
    }[];
  }>,
): ReadonlySet<string> | undefined {
  let broken: Set<string> | undefined;
  for (const row of rows) {
    const panes = row.panes;
    for (let i = 0; i < panes.length; i++) {
      const p = panes[i]!;
      if (p.hits < GLASS_BROKEN) continue;
      if (!broken) broken = new Set();
      broken.add(p.targetId);
    }
  }
  return broken;
}

/**
 * Which screen ids (page or camera screen ids) are broken right now in the given
 * surface-damage rows. Does no work and allocates nothing when there are no broken screens.
 */
export function brokenScreenIds(
  rows: Iterable<{
    readonly panes: readonly {
      readonly targetId: string;
      readonly hits: number;
    }[];
  }>,
  byId?: ReadonlyMap<string, BreakableGlass>,
): ReadonlySet<string> {
  let broken: Set<string> | undefined;
  for (const row of rows) {
    const panes = row.panes;
    for (let i = 0; i < panes.length; i++) {
      const p = panes[i]!;
      if (p.hits < GLASS_BROKEN || !p.targetId.startsWith("screen:")) continue;
      if (!broken) broken = new Set();
      const spec = byId?.get(p.targetId);
      if (spec?.shows) {
        for (const id of spec.shows) broken.add(id);
      } else {
        const raw = p.targetId.slice(7);
        broken.add(raw);
        // Ship side power screens share one physical glass with their camera screen id.
        if (raw.startsWith("page:") && isShipPageScreen(raw)) {
          broken.add(raw.slice(5));
        }
      }
    }
  }
  return broken ?? EMPTY_BROKEN_SCREENS;
}
