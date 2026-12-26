import { isMedicalLetter } from "@sidereal/content/station-medical-mark";
import {
  stationLinkOpening,
  type StationPlan,
  type StationPoint,
  type StationRect,
  type StationRoom,
} from "@sidereal/content/station-plan";
import {
  middle,
  signArrow,
  shortCode,
  stationDoorSigns,
  stationFloorLines,
  stationLinkSigns,
  stationSigns,
  stationWays,
  type SignArrow,
  type SignTile,
  type StationDoorSign,
  type StationFacing,
  type StationFloorLine,
} from "@sidereal/content/station-wayfinding";
import {
  signFontMetrics,
  signTextWidth,
} from "@sidereal/content/station-sign-text";
import {
  STATION_SIGN_RULES,
  stationSignGaps,
} from "@sidereal/content/station-sign-rules";
import {
  stationNeons,
  stationSignShadows,
  tallShadows,
} from "./station-sign-shadow";
import { wallPrintsOf } from "./station-wall-signs";
import type { StationFurnish } from "@sidereal/content/station-furnish";
import { stationChannel } from "./station-channel";
import { stationFixtureSize } from "./station-structure";

/**
 * Everything painted on the floor, worked out from the plan: route lines, the
 * names and arrows beside them, room codes, deck numbers and keep-clear bands.
 * Nothing overlaps a wall, a fixture, a stair or another print.
 */

/**
 * From the deck camera a floor letter looks a little over half as high as it
 * is long, so floor letters are drawn tall, like road markings.
 */
export const FLOOR_LETTER_WIDTH = 0.66;
/** Letter heights in metres at full size. */
export const FLOOR_CAPS = { code: 2.3, name: 0.68, way: 0.68 } as const;
/** Width of a shield, lift or stair picture. */
export const FLOOR_ICON_M = 1.35;
/** A name smaller than this cannot be read at normal play zoom. */
export const FLOOR_LEAST_CAP_M = 0.52;

/** "area" stands at the entrance of an area; "way" only at a junction where no
 * hanging sign or line shows the way; "room" only where no board or wall names
 * the room. */
export type FloorPrintKind = "area" | "berth" | "way" | "deck" | "room";
export interface FloorPrint {
  id: string;
  kind: FloorPrintKind;
  wing: string;
  deck: number;
  room: string;
  /** Middle of the print, and the way the reader is walking. */
  at: StationPoint;
  facing: StationFacing;
  /** 1 is full size. */
  scale: number;
  width: number;
  depth: number;
  tile: SignTile;
  /** Metres the dark field reaches past the print; 0 is no field. */
  field: number;
  code?: string;
  name?: string;
  icon?: "shield" | "medical" | "lift" | "stair" | "no-entry";
  arrow?: SignArrow;
  /** For deck prints: where the link goes. */
  stops?: { deck: number; up: boolean; tiles: SignTile[] }[];
  line?: string;
}
export interface FloorBand {
  id: string;
  wing: string;
  deck: number;
  room: string;
  /** Corner path of a striped band, laid to the left of its direction. */
  points: StationPoint[];
  width: number;
  closed: boolean;
}
export interface FloorRun {
  line: string;
  wing: string;
  deck: number;
  room: string;
  tile: SignTile;
  points: StationPoint[];
  /** Order in which crossing lines lie on each other. */
  layer: number;
}
export interface StationFloor {
  runs: FloorRun[];
  prints: FloorPrint[];
  bands: FloorBand[];
  lines: StationFloorLine[];
  rings: ReturnType<typeof stationFloorLines>["rings"];
  /** What each overhead sign is mounted on, by sign id. */
  frames: Map<string, SignFrame>;
  /** Prints with no room for them, in words. */
  missing: string[];
}

/** Holds one overhead sign: a beam between two ends, with posts or on walls. */
export interface SignFrame {
  a: StationPoint;
  b: StationPoint;
  posts: StationPoint[];
}
/** The dark field a room code is painted on reaches this far past it. */
export const FLOOR_FIELD_M = 0.42;

/** The area in the middle of the station. */
const HUB = "atrium";
/** Paint stops this far from the middle of a wall, so nothing runs under it. */
const WALL_GAP_M = 0.32;
const PRINT_WALL_M = 0.55;
/**
 * The camera looks north when a player arrives, so the low wall on the south
 * side of a room hides the floor just behind it. Prints stay clear of it where
 * there is room.
 */
const NEAR_WALL_M = 1.75;
export const BAND_WIDTH_M = 0.5;
/** Doors with a keep-clear band: goods pass, or the door can kill. The edge of a
 * lift shaft has one too. Bands at every door said nothing any more and crowded
 * the halls (#775). */
const CLEAR_DOORS: ReadonlySet<string> = new Set(["cargo", "blast", "airlock"]);

type Dir = readonly [number, number];
export const FACING_DIR: readonly Dir[] = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];
const sideFacing = { n: 0, e: 1, s: 2, w: 3 } as const;
const inside = ([x, y]: StationPoint, [x0, y0, x1, y1]: StationRect, by = 0) =>
  x >= x0 + by && x <= x1 - by && y >= y0 + by && y <= y1 - by;
const hit = (a: StationRect, b: StationRect, gap = 0) =>
  a[0] < b[2] + gap &&
  b[0] < a[2] + gap &&
  a[1] < b[3] + gap &&
  b[1] < a[3] + gap;
/** Does the segment come within `gap` of the rectangle? */
export function segmentHits(
  a: StationPoint,
  b: StationPoint,
  rect: StationRect,
  gap: number,
) {
  let lo = 0,
    hi = 1;
  for (const i of [0, 1] as const) {
    const d = b[i] - a[i],
      min = rect[i] - gap,
      max = rect[i + 2] + gap;
    if (Math.abs(d) < 1e-9) {
      if (a[i] <= min || a[i] >= max) return false;
      continue;
    }
    const [t0, t1] = [(min - a[i]) / d, (max - a[i]) / d];
    lo = Math.max(lo, Math.min(t0, t1));
    hi = Math.min(hi, Math.max(t0, t1));
  }
  return hi > lo;
}

/** Width across and depth along the reading direction, at full size. */
export function floorPrintSize(
  print: Pick<
    FloorPrint,
    "code" | "name" | "icon" | "arrow" | "stops" | "kind"
  >,
): [width: number, depth: number] {
  const c = FLOOR_CAPS,
    k = FLOOR_LETTER_WIDTH;
  const cap = print.kind === "way" ? c.way : c.name;
  let width = 0,
    depth = 0;
  const line = (w: number, d: number) => {
    width = Math.max(width, w);
    depth += (depth ? 0.24 : 0) + d;
  };
  if (print.arrow !== undefined) line(1.1, 1.1);
  // A shield stands beside the code, not above it.
  if (print.icon && !print.code) line(FLOOR_ICON_M, 1.7);
  if (print.code)
    line(
      signTextWidth(print.code, c.code * k, "label") +
        (print.icon ? FLOOR_ICON_M + 0.3 : 0),
      c.code,
    );
  if (print.name)
    line(
      signTextWidth(print.name.toUpperCase(), cap * k, "label") +
        (print.kind === "way" ? 0.95 : 0),
      cap,
    );
  else if (print.kind === "way") line(0.8, cap);
  for (const stop of print.stops ?? [])
    line(1.5 + stop.tiles.length * 0.72, 0.85);
  if (print.kind !== "deck") line(1.8, 0.34);
  return [width, depth];
}

/** What does not depend on the furniture, once for each plan. */
const sharedParts = new WeakMap<
  StationPlan,
  ReturnType<typeof partsOf> | undefined
>();
const partsOf = (plan: StationPlan) => ({
  ...stationFloorLines(plan),
  signs: stationSigns(plan),
  shadows: stationSignShadows(plan),
  doors: stationDoorSigns(plan),
});

/** The part of the floor that one normal view shows, and how much it may say. */
const { words: MOST_WORDS, view: VIEW } = STATION_SIGN_RULES;
/** What a print says: an area, a deck, or a place by its code. */
export const floorWords = ({
  kind,
  tile,
  code,
  name,
}: Pick<FloorPrint, "kind" | "tile" | "code" | "name">) =>
  kind === "way" || kind === "area"
    ? tile.district
    : kind === "deck"
      ? `deck ${code}`
      : (code ?? name);
/** Most points in one view that has `at` in it, `at` not counted. */
export function mostInView(points: readonly StationPoint[], at: StationPoint) {
  const near = points.filter(
    ([x, y]) => Math.abs(x - at[0]) < VIEW[0] && Math.abs(y - at[1]) < VIEW[1],
  );
  let most = 0;
  // Slide the view over the point: it matters only where a side meets a print.
  for (const [x0] of [at, ...near])
    for (const [, y0] of [at, ...near]) {
      if (x0 > at[0] || y0 > at[1]) continue;
      most = Math.max(
        most,
        near.filter(
          ([x, y]) =>
            x >= x0 && x < x0 + VIEW[0] && y >= y0 && y < y0 + VIEW[1],
        ).length,
      );
    }
  return most;
}

/**
 * Lines, words and bands. Each print lies across the way of the person it is
 * for and never turns. Words also keep off the furniture, if it is given.
 */
export function stationFloor(
  plan: StationPlan,
  furnish?: StationFurnish,
): StationFloor {
  let parts = sharedParts.get(plan);
  if (!parts) sharedParts.set(plan, (parts = partsOf(plan)));
  const { lines, rings, signs, shadows, doors } = parts;
  const rooms = plan.rooms.filter((r) => r.kind !== "void");
  const roomById = new Map(plan.rooms.map((r) => [r.id, r]));
  const districts = new Map(plan.districts.map((d) => [d.id, d]));
  const tileOf = (room: StationRoom): SignTile => {
    const d = districts.get(room.district)!;
    return { district: d.id, letter: d.letter, color: d.color };
  };
  const roomAt = (wing: string, deck: number, p: StationPoint) =>
    rooms.find((r) => r.wing === wing && r.deck === deck && inside(p, r.rect));

  /* What is in the way, by deck. */
  type Solid = { wing: string; deck: number; rect: StationRect };
  const solids: Solid[] = [];
  for (const f of plan.fixtures) {
    const size = stationFixtureSize(f);
    if (!size) continue;
    const [w, d] =
      Math.round(f.rotationDeg / 90) % 2 ? [size[1], size[0]] : size;
    solids.push({
      wing: f.wing,
      deck: f.deck,
      rect: [
        f.at[0] - w / 2,
        f.at[1] - d / 2,
        f.at[0] + w / 2,
        f.at[1] + d / 2,
      ],
    });
  }
  for (const link of plan.links)
    for (const { deck } of link.stops)
      solids.push({ wing: link.wing, deck, rect: link.rect });
  for (const v of plan.rooms)
    if (v.kind === "void")
      solids.push({ wing: v.wing, deck: v.deck, rect: v.rect });

  const channels = plan.berths.flatMap((berth) => {
    const channel = stationChannel(plan, berth);
    return channel ? [{ room: berth.room, rect: channel.rect }] : [];
  });
  /* 1. Lines, cut where they pass a wall. */
  const runs: FloorRun[] = [];
  lines.forEach((line, layer) => {
    let part: StationPoint[] = [],
      room: StationRoom | undefined;
    const close = () => {
      if (room && part.length > 1)
        runs.push({
          line: line.id,
          wing: line.wing,
          deck: line.deck,
          room: room.id,
          tile: line.tile,
          points: part,
          layer,
        });
      part = [];
    };
    for (let i = 0; i + 1 < line.points.length; i++) {
      const [a, b] = [line.points[i], line.points[i + 1]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 1e-6) continue;
      const cuts = new Set([0, 1]);
      for (const r of rooms) {
        if (r.wing !== line.wing || r.deck !== line.deck) continue;
        const [x0, y0, x1, y1] = r.rect,
          pit = channels.find((c) => c.room === r.id)?.rect ?? r.rect;
        for (const [axis, value] of [
          [0, x0 + WALL_GAP_M],
          [0, x1 - WALL_GAP_M],
          [1, y0 + WALL_GAP_M],
          [1, y1 - WALL_GAP_M],
          // Nothing is painted on the covers of a channel, which move.
          [0, pit[0]],
          [0, pit[2]],
          [1, pit[1]],
          [1, pit[3]],
        ] as const) {
          const t = (value - a[axis]) / (b[axis] - a[axis]);
          if (t > 1e-6 && t < 1 - 1e-6) cuts.add(t);
        }
      }
      const stops = [...cuts].sort((p, q) => p - q);
      const at = (t: number): StationPoint => [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
      ];
      for (let k = 0; k + 1 < stops.length; k++) {
        const mid = at((stops[k] + stops[k + 1]) / 2);
        const here = rooms.find(
          (r) =>
            r.wing === line.wing &&
            r.deck === line.deck &&
            inside(mid, r.rect, WALL_GAP_M - 1e-6) &&
            !channels.some((c) => c.room === r.id && inside(mid, c.rect, 0)),
        );
        if (!here || here !== room) {
          close();
          room = here;
        }
        if (here) {
          if (!part.length) part.push(at(stops[k]));
          part.push(at(stops[k + 1]));
        }
      }
    }
    close();
  });
  // An arch has no door and no threshold: the paint runs on through it.
  for (const run of runs)
    for (const [end, before] of [
      [0, 1],
      [run.points.length - 1, run.points.length - 2],
    ]) {
      const p = run.points[end],
        axis = Math.abs(p[0] - run.points[before][0]) < 1e-6 ? 1 : 0;
      const arch = plan.doors.find(
        (d) =>
          d.kind === "arch" &&
          d.wing === run.wing &&
          d.deck === run.deck &&
          (d.axis === "x") === (axis === 1) &&
          Math.abs(d.at[axis] - p[axis]) <= WALL_GAP_M + 1e-6 &&
          Math.abs(d.at[1 - axis] - p[1 - axis]) < d.width / 2,
      );
      if (arch)
        run.points[end] = axis === 1 ? [p[0], arch.at[1]] : [arch.at[0], p[1]];
    }

  /* 2. Keep-clear bands. */
  const bands: FloorBand[] = [];
  const band = (
    id: string,
    room: StationRoom,
    points: StationPoint[],
    closed = false,
  ) =>
    bands.push({
      id,
      wing: room.wing,
      deck: room.deck,
      room: room.id,
      points,
      width: BAND_WIDTH_M,
      closed,
    });
  /** A strip in front of an opening, on the side `facing` points to. */
  const strip = (
    id: string,
    room: StationRoom,
    a: StationPoint,
    b: StationPoint,
    facing: StationFacing,
    gap = WALL_GAP_M,
  ) => {
    const [nx, ny] = FACING_DIR[facing];
    const p: StationPoint = [a[0] + nx * gap, a[1] + ny * gap],
      q: StationPoint = [b[0] + nx * gap, b[1] + ny * gap];
    // The band lies to the left of its path: walk it so that left is `facing`.
    const left = -(q[1] - p[1]) * nx + (q[0] - p[0]) * ny;
    band(id, room, left > 0 ? [p, q] : [q, p]);
  };
  for (const door of plan.doors) {
    if (!CLEAR_DOORS.has(door.kind)) continue;
    for (const id of [door.a, door.b]) {
      const room = roomById.get(id)!,
        c = middle(room.rect);
      const facing: StationFacing =
        door.axis === "x"
          ? c[1] > door.at[1]
            ? 0
            : 2
          : c[0] > door.at[0]
            ? 1
            : 3;
      const h = door.width / 2;
      const [a, b]: StationPoint[] =
        door.axis === "x"
          ? [
              [door.at[0] - h, door.at[1]],
              [door.at[0] + h, door.at[1]],
            ]
          : [
              [door.at[0], door.at[1] - h],
              [door.at[0], door.at[1] + h],
            ];
      strip(`${door.id}/${id}`, room, a, b, facing);
    }
  }
  for (const link of plan.links)
    for (const stop of link.stops) {
      const open = stationLinkOpening(link, stop.deck),
        room = roomById.get(stop.room);
      if (open && room && link.kind.endsWith("lift"))
        strip(
          `${link.id}/${stop.deck}`,
          room,
          open.a,
          open.b,
          sideFacing[open.side],
          0.15,
        );
    }
  for (const berth of plan.berths) {
    // A landing pad has marks of its own.
    if (berth.kind === "pad") continue;
    const room = roomById.get(berth.room)!;
    // The rim of its channel is the mark of a hangar's landing field.
    if (stationChannel(plan, berth)) continue;
    if (berth.kind === "bay") {
      // The landing field of a hangar: keep out while a ship moves.
      const [x0, y0, x1, y1] = room.rect;
      band(
        `${berth.id}/pad`,
        room,
        [
          [x0 + 3, y0 + 3],
          [x1 - 6, y0 + 3],
          [x1 - 6, y1 - 3],
          [x0 + 3, y1 - 3],
        ],
        true,
      );
    } else {
      const facing = (
        berth.normal[1] < 0
          ? 0
          : berth.normal[0] < 0
            ? 1
            : berth.normal[1] > 0
              ? 2
              : 3
      ) as StationFacing;
      const along: Dir = [Math.abs(berth.normal[1]), Math.abs(berth.normal[0])];
      strip(
        `${berth.id}/lock`,
        room,
        [berth.at[0] - along[0] * 1.5, berth.at[1] - along[1] * 1.5],
        [berth.at[0] + along[0] * 1.5, berth.at[1] + along[1] * 1.5],
        facing,
      );
    }
  }
  for (const f of plan.fixtures) {
    const pad =
      f.kind === "drone-pad" ? 1.6 : f.kind === "drone-dock" ? 1.25 : 0;
    const room = roomById.get(f.room);
    if (!pad || !room) continue;
    const [x, y] = f.at;
    band(
      f.id,
      room,
      [
        [x - pad, y - pad],
        [x + pad, y - pad],
        [x + pad, y + pad],
        [x - pad, y + pad],
      ],
      true,
    );
  }

  /* 3. Prints: put each in the first free spot, the important ones first. */
  const prints: FloorPrint[] = [];
  const missing: string[] = [];
  const taken: Solid[] = solids.map((s) => ({ ...s }));
  for (const b of bands)
    for (const [i, a] of b.points.entries()) {
      const c = b.points[i + 1] ?? (b.closed ? b.points[0] : undefined);
      if (c)
        taken.push({
          wing: b.wing,
          deck: b.deck,
          rect: [
            Math.min(a[0], c[0]) - 0.5,
            Math.min(a[1], c[1]) - 0.5,
            Math.max(a[0], c[0]) + 0.5,
            Math.max(a[1], c[1]) + 0.5,
          ],
        });
    }
  const doorAt = (room: StationRoom, [x0, , x1]: StationRect) =>
    plan.doors.some(
      (d) =>
        (d.a === room.id || d.b === room.id) &&
        // The low leaf of a closed door hides as much as the wall.
        d.kind === "arch" &&
        d.axis === "x" &&
        d.at[1] === room.rect[1] &&
        x0 > d.at[0] - d.width / 2 &&
        x1 < d.at[0] + d.width / 2,
    );
  /** What lies in one room, so a spot is not checked against the whole deck. */
  type Near = { rects: StationRect[]; lines: [StationPoint, StationPoint][] };
  const nearby = new Map<string, Near>();
  const inRoom = (room: StationRoom, s: Solid) =>
    s.wing === room.wing && s.deck === room.deck && hit(room.rect, s.rect, 0.2);
  const near = (room: StationRoom) => {
    let list = nearby.get(room.id);
    if (!list) {
      list = {
        rects: taken.filter((s) => inRoom(room, s)).map((s) => s.rect),
        lines: runs
          .filter((run) => run.room === room.id)
          .flatMap((run) =>
            run.points
              .slice(1)
              .map((p, i): Near["lines"][number] => [run.points[i], p]),
          ),
      };
      nearby.set(room.id, list);
    }
    return list;
  };
  const take = (solid: Solid) => {
    taken.push(solid);
    for (const [id, list] of nearby)
      if (inRoom(roomById.get(id)!, solid)) list.rects.push(solid.rect);
  };
  const free = (room: StationRoom, box: StationRect, hidden = false) =>
    box[0] >= room.rect[0] + PRINT_WALL_M &&
    box[1] >= room.rect[1] + PRINT_WALL_M &&
    (hidden || box[1] >= room.rect[1] + NEAR_WALL_M || doorAt(room, box)) &&
    box[2] <= room.rect[2] - PRINT_WALL_M &&
    box[3] <= room.rect[3] - PRINT_WALL_M &&
    !near(room).rects.some((rect) => hit(box, rect, 0.15)) &&
    !near(room).lines.some(([a, b]) => segmentHits(a, b, box, 0.3));
  // Frames of the overhead signs: posts stand clear of lines, doors and stairs.
  const frames = new Map<string, SignFrame>();
  for (const sign of signs) {
    const room = roomById.get(sign.room)!;
    const axis = sign.across[0] % 2 ? 1 : 0;
    const half = (sign.columns * sign.cellWidth) / 2 + 0.4;
    const end = (side: 1 | -1): { p: StationPoint; post: boolean } => {
      const wall = axis === 0 ? room.rect : [0, room.rect[1], 0, room.rect[3]];
      const limit = side > 0 ? wall[axis + 2] : wall[axis];
      const at = (v: number): StationPoint =>
        axis === 0 ? [v, sign.at[1]] : [sign.at[0], v];
      for (let out = half; out < half + 5; out += 0.25) {
        const v = sign.at[axis] + side * out;
        // Close to a wall the beam simply ends on it.
        if ((limit - v) * side < 1.6) break;
        const p = at(v);
        if (
          free(room, [p[0] - 0.2, p[1] - 0.2, p[0] + 0.2, p[1] + 0.2], true) &&
          !plan.doors.some(
            (d) =>
              d.deck === room.deck &&
              d.wing === room.wing &&
              Math.hypot(d.at[0] - p[0], d.at[1] - p[1]) < d.width / 2 + 1,
          )
        )
          return { p, post: true };
      }
      return { p: at(limit), post: false };
    };
    const [a, b] = [end(-1), end(1)];
    const posts = [a, b].filter((e) => e.post).map((e) => e.p);
    frames.set(sign.id, { a: a.p, b: b.p, posts });
    for (const [x, y] of posts)
      take({
        wing: room.wing,
        deck: room.deck,
        rect: [x - 0.3, y - 0.3, x + 0.3, y + 0.3],
      });
  }
  // Only now: the plan holds the posts, and they do not follow the furniture.
  for (const [id, boxes] of Object.entries(furnish?.blockers ?? {})) {
    const room = roomById.get(id);
    if (room)
      for (const [x, y, w, d, , turnDeg = 0] of boxes) {
        const turn = (turnDeg * Math.PI) / 180,
          c = Math.abs(Math.cos(turn)),
          s = Math.abs(Math.sin(turn)),
          hw = (w * c + d * s) / 2,
          hd = (w * s + d * c) / 2;
        take({
          wing: room.wing,
          deck: room.deck,
          rect: [x - hw, y - hd, x + hw, y + hd],
        });
      }
  }
  // What a sign hides from the camera when a player arrives.
  const hiddenHere = new Map(
    rooms.map((room) => [
      room.id,
      shadows.filter((s) => inRoom(room, s)).map((s) => s.rect),
    ]),
  );
  const behindTall = new Map<string, ReturnType<typeof tallShadows>>();
  const tall = tallShadows(plan, furnish);
  for (const room of rooms)
    behindTall.set(
      room.id,
      tall.filter((s) => inRoom(room, s)),
    );
  type Wish = Omit<
    FloorPrint,
    "at" | "width" | "depth" | "scale" | "wing" | "deck" | "field"
  >;
  /** `bad`: not even the bare words fit here. */
  type Spot = { at: StationPoint; bad?: boolean };
  type Shorter = {
    drop?: readonly (keyof Wish)[];
    name?: string;
    scales: readonly number[];
  };
  /**
   * Tries the spots in order at full size, then all of them a size smaller,
   * then the same for each shorter version of the print. `spots` gets the size
   * of the print across and along the reader's way.
   */
  const place = (wish: Wish, ...rest: Rest) => {
    const print = placeOpen(wish, ...rest) ?? placeAt([2], wish, ...rest);
    if (!print) missing.push(wish.id);
    return print;
  };
  /** Not behind a lift, nor behind the low wall. */
  const placeOpen = (wish: Wish, ...rest: Rest) =>
    placeAt([0, 1], wish, ...rest);
  type Rest = [
    spots: (size: [number, number]) => StationPoint[],
    scales: readonly number[],
    ...shorter: Shorter[],
  ];
  type Tail = [scales: readonly number[], ...shorter: Shorter[]];
  const placeAt = (
    tries: readonly (0 | 1 | 2)[],
    wish: Wish,
    spots: (size: [number, number]) => StationPoint[],
    scales: readonly number[],
    ...shorter: Shorter[]
  ) => {
    // The same size is tried with several fields: work its spots out once.
    const known = new Map<string, Spot[]>();
    const once = (size: [number, number]) => {
      const key = size.join();
      let list = known.get(key);
      if (!list) known.set(key, (list = spots(size).map((at) => ({ at }))));
      return list;
    };
    for (const { drop = [], name = wish.name, scales: sizes } of [
      { scales },
      ...shorter,
    ] as Shorter[]) {
      const less = { ...wish, name };
      for (const key of drop) delete less[key];
      // Behind something tall before fewer words.
      for (const worse of tries)
        // A narrower field, or none, before a smaller or shorter print.
        for (const field of hasField(wish) ? [FLOOR_FIELD_M, 0.2, 0] : [0]) {
          const print = placeOne(less, once, sizes, worse, field);
          if (print) return print;
        }
    }
    return undefined;
  };
  const placeOne = (
    wish: Wish,
    spots: (size: [number, number]) => Spot[],
    scales: readonly number[],
    worse: 0 | 1 | 2,
    field: number,
  ) => {
    const room = roomById.get(wish.room)!;
    const [w, d] = floorPrintSize(wish);
    const laid = wish.facing % 2;
    for (const scale of scales) {
      const width = w * scale,
        depth = d * scale;
      const x = (laid ? depth : width) / 2 + field,
        y = (laid ? width : depth) / 2 + field;
      for (const spot of spots([width, depth])) {
        if (spot.bad) continue;
        const { at } = spot;
        const box: StationRect = [at[0] - x, at[1] - y, at[0] + x, at[1] + y];
        const words: StationRect = [
          box[0] + field,
          box[1] + field,
          box[2] - field,
          box[3] - field,
        ];
        if (!free(room, box, worse === 2)) {
          spot.bad = !free(room, words, true);
          continue;
        }
        if (hiddenHere.get(room.id)!.some((rect) => hit(words, rect))) {
          spot.bad = true;
          continue;
        }
        if (
          worse < 2 &&
          behindTall.get(room.id)!.some(
            ({ rect, link, low }) =>
              // The ways are laid for the walk: only what is high moves them.
              (link || (!worse && !(low && wish.kind === "way"))) &&
              hit(words, rect),
          )
        )
          continue;
        take({ wing: room.wing, deck: room.deck, rect: box });
        const { wing, deck } = room;
        const print = {
          ...wish,
          ...{ wing, deck, at, scale, width, depth, field },
        };
        prints.push(print);
        return print;
      }
    }
    return undefined;
  };
  /** Spots ahead of a point, near the middle first, then further to the sides. */
  const ahead =
    (
      from: StationPoint,
      facing: StationFacing,
      [near, far]: [number, number],
      side: number,
      sideStep = 0.5,
    ) =>
    ([, depth]: [number, number]) => {
      const [fx, fy] = FACING_DIR[facing],
        [rx, ry] = [fy, -fx];
      const out: { p: StationPoint; cost: number }[] = [];
      for (let a = near; a <= far + 1e-6; a += 0.5)
        for (let s = -side; s <= side + 1e-6; s += sideStep) {
          const along = a + depth / 2;
          out.push({
            p: [from[0] + fx * along + rx * s, from[1] + fy * along + ry * s],
            cost: a - near + Math.abs(s) * 0.8 + (s < 0 ? 0.01 : 0),
          });
        }
      return out.sort((p, q) => p.cost - q.cost).map(({ p }) => p);
    };

  const inView = (wing: string, deck: number) =>
    prints.filter((p) => p.wing === wing && p.deck === deck);
  /** The same words can be read in the same view already. */
  function said(wing: string, deck: number, at: StationPoint, wish: Wish) {
    const key = floorWords(wish);
    return inView(wing, deck).some(
      (p) =>
        floorWords(p) === key &&
        Math.abs(p.at[0] - at[0]) < VIEW[0] &&
        Math.abs(p.at[1] - at[1]) < VIEW[1],
    );
  }
  /** Places words where a view has room for them, and leaves them out where it
   * has not. True unless the floor itself has no room. */
  const placeCalm = (wish: Wish, spots: Rest[0], ...rest: Tail) => {
    const { wing, deck } = roomById.get(wish.room)!;
    const others = inView(wing, deck).map(({ at }) => at);
    let crowded = false;
    const before = missing.length;
    const print = place(
      wish,
      (size) =>
        spots(size).filter((at) => {
          const full =
            mostInView(others, at) >= MOST_WORDS || said(wing, deck, at, wish);
          crowded ||= full;
          return !full;
        }),
      ...rest,
    );
    if (!print && crowded) missing.length = before;
    return !!print || crowded;
  };

  // Berth numbers, read on the way to the ship.
  for (const berth of plan.berths) {
    if (berth.kind === "pad") continue;
    const room = roomById.get(berth.room)!;
    const facing = ([0, 1, 2, 3] as const).find(
      (f) =>
        FACING_DIR[f][0] === berth.normal[0] &&
        FACING_DIR[f][1] === berth.normal[1],
    )!;
    if (berth.kind === "bay") {
      const [x0, y0, x1, y1] = room.rect,
        c = middle(room.rect);
      // Covers of a channel move, so the number lies on the floor behind them, if it fits there.
      const channel = stationChannel(plan, berth),
        fixed = channel
          ? Math.max(
              channel.rect[0] - x0,
              x1 - channel.rect[2],
              channel.rect[1] - y0,
              y1 - channel.rect[3],
            )
          : 0,
        before = missing.length;
      // From the hall door towards the ship, and lane numbers beside it.
      const lies = place(
        {
          id: `berth/${berth.id}`,
          kind: "berth",
          room: room.id,
          facing,
          tile: tileOf(room),
          code:
            berth.id === "ORE" || berth.id === "REFIT"
              ? shortCode(room)
              : berth.id,
          name: room.name,
        },
        ([, d]) => {
          const back = channel ? fixed / 2 : 7.5 + d / 2;
          return (
            channel && d > fixed - 0.4 ? [] : [0, 5, -5, 4, -4, 8, -8]
          ).map((s) =>
            facing % 2
              ? [facing === 3 ? x1 - back : x0 + back, c[1] + s]
              : [c[0] + s, facing === 2 ? y1 - back : y0 + back],
          );
        },
        channel ? [0.9, 0.77] : [1.2, 1, 0.8],
      );
      // It is on the wall as well.
      if (!lies && channel) missing.length = before;
      continue;
    }
    place(
      {
        id: `berth/${berth.id}`,
        kind: "berth",
        room: room.id,
        facing,
        tile: tileOf(room),
        code: berth.kind === "eva" ? undefined : berth.id,
        name: berth.kind === "eva" ? "EVA lock" : "Berth",
      },
      ([w]) =>
        [1.1, 2, 3, 4].flatMap((back) =>
          [1, -1].map((side): StationPoint => {
            const [nx, ny] = berth.normal;
            const s = side * (w / 2 + 0.7),
              b = back + 1.9;
            return [
              berth.at[0] - nx * b + Math.abs(ny) * s,
              berth.at[1] - ny * b + Math.abs(nx) * s,
            ];
          }),
        ),
      [1, 0.85, 0.77],
    );
  }

  // A word with an arrow where ways part and nothing else shows the way on.
  for (const { at, room, district, onward, wing, deck } of stationSignGaps(
    plan,
    stationWays(plan),
    signs,
    lines,
  ).gaps) {
    const facing = facingOf([onward.at[0] - at[0], onward.at[1] - at[1]]);
    const d = districts.get(district)!;
    const words = {
      id: `way/${room}/${onward.id}/${district}`,
      kind: "way",
      room,
      facing,
      tile: { district, letter: d.letter, color: d.color },
      name: d.name,
      arrow: 0,
    } as const;
    if (said(wing, deck, at, words)) continue;
    const print = place(
      words,
      ahead(at, facing, [1.5, 9], 6),
      [1, 0.85, 0.77],
      { name: d.name.split(" ")[0], scales: [1, 0.85, 0.77] },
    );
    if (!print) continue;
    // A lift or stair is entered at its open side: never point through its wall (#1551).
    const link = plan.links.find(({ id }) => id === onward.link?.id),
      open = link && stationLinkOpening(link, deck),
      [x, y] = onward.at,
      [fx, fy] = open ? FACING_DIR[sideFacing[open.side]] : [0, 0];
    print.arrow = signArrow(
      print.at,
      (print.at[0] - x) * fx + (print.at[1] - y) * fy < 0
        ? [x + 2 * fx, y + 2 * fy]
        : onward.at,
      facing,
    );
  }

  // The letter and name of each area, once on each deck, inside its entrance.
  for (const deck of new Set(plan.rooms.map((room) => room.deck)))
    for (const d of plan.districts) {
      const inArea = (id: string) => {
        const room = roomById.get(id)!;
        return room.district === d.id && room.access === "public";
      };
      const entries: (Pick<Entry, "at" | "facing" | "width"> & {
        wing: string;
      })[] = doors
        .filter(
          (door) =>
            door.deck === deck &&
            inArea(door.to) &&
            !inArea(door.from) &&
            roomById.get(door.from)!.access === "public",
        )
        .sort(
          (a, b) =>
            Number(roomById.get(b.from)!.district === HUB) -
              Number(roomById.get(a.from)!.district === HUB) ||
            b.width - a.width,
        )
        .map((door) => ({ ...door, wing: roomById.get(door.to)!.wing }));
      // Then the stairs and lifts, for a deck that is all one area.
      for (const link of plan.links) {
        const stop = link.stops.find((s) => s.deck === deck);
        const open = stationLinkOpening(link, deck);
        if (link.kind === "hoist" || !stop?.room || !inArea(stop.room) || !open)
          continue;
        entries.push({
          wing: link.wing,
          at: middleOf(open.a, open.b),
          facing: sideFacing[open.side] as StationFacing,
          width: 6,
        });
      }
      const tile = { district: d.id, letter: d.letter, color: d.color };
      const medical = isMedicalLetter(d.letter);
      const before = missing.length;
      for (const { wing, at, facing, width } of entries) {
        const [fx, fy] = FACING_DIR[facing];
        const room = rooms.find(
          (r) =>
            r.wing === wing &&
            r.deck === deck &&
            inArea(r.id) &&
            inside([at[0] + fx, at[1] + fy], r.rect),
        );
        const spots = ahead(at, facing, [1.1, 9], Math.max(4, width));
        // Across the way in; in a narrow passage along it.
        const placed = [0, 1, 3].some(
          (turn) =>
            room &&
            placeCalm(
              {
                id: `area/${d.id}/${deck}`,
                kind: "area",
                room: room.id,
                facing: ((facing + turn) % 4) as StationFacing,
                tile,
                code: medical ? undefined : d.letter,
                icon: medical ? "medical" : undefined,
                name: d.name,
              },
              turn ? ([w, h]) => spots([h, w]) : spots,
              [1, 0.85, 0.77],
              ...(medical
                ? []
                : [{ drop: ["name"], scales: [1, 0.77, 0.6] } as Shorter]),
            ),
        );
        if (!placed) continue;
        missing.length = before;
        break;
      }
      missing.length = Math.min(missing.length, before + 1);
    }

  // Deck numbers in front of stairs and lifts.
  for (const sign of stationLinkSigns(plan)) {
    const link = plan.links.find((l) => l.id === sign.link)!;
    const open = stationLinkOpening(link, sign.deck);
    if (!open) continue;
    const out = sideFacing[open.side];
    const front: StationPoint = [
      (open.a[0] + open.b[0]) / 2,
      (open.a[1] + open.b[1]) / 2,
    ];
    const facing = ((out + 2) % 4) as StationFacing;
    const wish: Wish = {
      id: `deck/${sign.link}/${sign.deck}`,
      kind: "deck",
      room: sign.room,
      facing,
      tile: tileOf(roomById.get(sign.room)!),
      code: String(sign.deck),
      name: "Deck",
      icon: undefined,
      stops: sign.stops.map(({ deck, up, tiles }) => ({
        deck,
        up,
        tiles: tiles.slice(0, 3),
      })),
    };
    const spots = ahead(front, out as StationFacing, [0.85, 4], 5);
    const shorter: Shorter[] = [
      { drop: ["name"], scales: [0.78] },
      { drop: ["stops"], scales: [0.78] },
      { drop: ["stops", "name"], scales: [0.78, 0.6] },
    ];
    const before = missing.length;
    if (placeCalm(wish, spots, [0.78], ...shorter)) continue;
    // In a narrow passage it lies along the way past, not across the way in.
    for (const turn of [1, 3])
      if (
        placeCalm(
          { ...wish, facing: ((facing + turn) % 4) as StationFacing },
          ([w, d]) => spots([d, w]),
          [0.78],
          ...shorter,
        )
      ) {
        missing.length = before;
        break;
      }
    missing.length = Math.min(missing.length, before + 1);
  }

  // A room's own name only where no board over a door and no wall says it.
  const neons = new Set(stationNeons(plan, doors).map(({ door }) => door));
  const named = new Set([
    ...doors
      .filter((d) => d.kind !== "arch" || neons.has(d))
      .map(({ to }) => to),
    ...wallPrintsOf(plan, furnish)
      .filter((p) => p.kind === "room")
      .map(({ room }) => room),
    ...prints.filter((p) => p.kind === "berth").map(({ room }) => room),
  ]);
  for (const room of rooms) {
    if (named.has(room.id)) continue;
    const into = doors.filter((d) => d.to === room.id);
    const entries: Entry[] = into.length ? into : openEntries(plan, room);
    const [door] = entries.sort(
      (a, b) =>
        Number(b.access === "public") - Number(a.access === "public") ||
        b.width - a.width,
    );
    if (!door) continue;
    const [x0, y0, x1, y1] = room.rect;
    const deep = door.axis === "x" ? y1 - y0 : x1 - x0,
      wide = door.axis === "x" ? x1 - x0 : y1 - y0;
    placeCalm(
      {
        id: `room/${room.id}`,
        kind: "room",
        room: room.id,
        facing: door.facing,
        tile: tileOf(room),
        code: shortCode(room),
        name: room.name,
        icon: isMedicalLetter(tileOf(room).letter) ? "medical" : undefined,
      },
      ahead(
        door.at,
        door.facing,
        [1.1, Math.max(1.1, Math.min(16, deep - 3))],
        wide,
      ),
      [0.85, 0.77],
      { drop: ["code"], scales: [1, 0.77] },
      { drop: ["name"], scales: [0.77, 0.6] },
    );
  }
  return { runs, prints, bands, lines, rings, frames, missing };
}

type Entry = Pick<
  StationDoorSign,
  "facing" | "axis" | "at" | "width" | "entrance" | "access"
>;
/** Ways into a room that are not doors: wing joints and berths. */
function openEntries(plan: StationPlan, room: StationRoom): Entry[] {
  const ends = [
    ...plan.joints.flatMap((j) =>
      [j.a, j.b].map((end) => ({ ...end, width: j.width })),
    ),
    ...plan.berths.map((b) => ({ ...b, width: 3 })),
  ].filter((end) => end.room === room.id);
  return ends.map(({ at, width }) => {
    const [x0, y0, x1, y1] = room.rect;
    // Walked in from the nearest wall.
    const gaps = [at[1] - y0, at[0] - x0, y1 - at[1], x1 - at[0]];
    const facing = gaps.indexOf(Math.min(...gaps)) as StationFacing;
    return {
      at,
      width,
      facing,
      axis: facing % 2 ? "y" : "x",
      entrance: true,
      access: room.access,
    };
  });
}

/** Room and berth codes are painted on a darker field of their own. */
export const hasField = (print: Pick<FloorPrint, "kind">) =>
  print.kind === "room" || print.kind === "berth" || print.kind === "area";

const area = ([x0, y0, x1, y1]: StationRect) => (x1 - x0) * (y1 - y0);
const middleOf = (a: StationPoint, b: StationPoint): StationPoint => [
  (a[0] + b[0]) / 2,
  (a[1] + b[1]) / 2,
];
export function pathAt(points: readonly StationPoint[], s: number) {
  let left = Math.max(0, s);
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d < 1e-9) continue;
    if (left <= d || i + 2 === points.length) {
      const t = Math.min(1, left / d);
      const dir: Dir = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
      return {
        p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] as StationPoint,
        dir,
      };
    }
    left -= d;
  }
  return { p: points[0], dir: [0, 1] as Dir };
}
const facingOf = ([x, y]: Dir): StationFacing =>
  Math.abs(y) >= Math.abs(x) ? (y > 0 ? 0 : 2) : x > 0 ? 1 : 3;
/** Height on screen of a floor letter that points up the screen, in pixels. */
export function floorCapPixels(
  capM: number,
  screenHeight: number,
  halfExtentM = 12,
) {
  // The deck camera looks down at 35.26 degrees.
  return ((capM * screenHeight) / (2 * halfExtentM)) * Math.sin(0.61547970867);
}
export const floorFontCap = signFontMetrics.label.cap;
