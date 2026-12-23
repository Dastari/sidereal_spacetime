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
import { stationSignShadows, tallShadows } from "./station-sign-shadow";
import { wallPrintsOf } from "./station-wall-signs";
import type { StationFurnish } from "@sidereal/content/station-furnish";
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

export type FloorPrintKind =
  "room" | "berth" | "way" | "door" | "deck" | "lane";
export interface FloorPrint {
  id: string;
  kind: FloorPrintKind;
  wing: string;
  deck: number;
  room: string;
  /** Middle of the print, and the way the reader is walking. */
  at: StationPoint;
  facing: StationFacing;
  /** Its words run along x (0) or along y (1). */
  laid: 0 | 1;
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
  if (print.kind !== "deck" && print.kind !== "lane") line(1.8, 0.34);
  return [width, depth];
}

/** What does not depend on how the words lie, once for each plan. */
const sharedParts = new WeakMap<
  StationPlan,
  ReturnType<typeof partsOf> | undefined
>();
const partsOf = (plan: StationPlan) => ({
  ...stationFloorLines(plan),
  signs: stationSigns(plan),
  shadows: stationSignShadows(plan),
  ways: stationWays(plan),
  doors: stationDoorSigns(plan),
});

/**
 * Lines, words and bands. Words also keep off the furniture, if it is given.
 * @param lay the way all words run: 0 for a camera that looks north or south, 1
 * for east or west. Left out, each print lies across the way of its reader.
 */
export function stationFloor(
  plan: StationPlan,
  furnish?: StationFurnish,
  lay?: 0 | 1,
): StationFloor {
  let parts = sharedParts.get(plan);
  if (!parts) sharedParts.set(plan, (parts = partsOf(plan)));
  const { lines, rings, signs, shadows, ways, doors } = parts;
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
        const [x0, y0, x1, y1] = r.rect;
        for (const [axis, value] of [
          [0, x0 + WALL_GAP_M],
          [0, x1 - WALL_GAP_M],
          [1, y0 + WALL_GAP_M],
          [1, y1 - WALL_GAP_M],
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
            inside(mid, r.rect, WALL_GAP_M - 1e-6),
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
    if (door.kind === "window" || door.kind === "arch" || door.kind === "glass")
      continue;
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
      // At a serving counter only the side of the people being served.
      if (door.kind === "counter" && !["promw", "row"].includes(id)) {
        const other = roomById.get(door.a === id ? door.b : door.a)!;
        if (area(other.rect) >= area(room.rect)) continue;
      }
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
      if (open && room && link.kind !== "hoist")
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
    const room = roomById.get(berth.room)!;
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
  // Worked out for a camera that looks north.
  const tall = lay === 1 ? [] : tallShadows(plan, furnish);
  for (const room of rooms)
    behindTall.set(
      room.id,
      tall.filter((s) => inRoom(room, s)),
    );
  type Wish = Omit<
    FloorPrint,
    "at" | "width" | "depth" | "scale" | "wing" | "deck" | "field" | "laid"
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
    const laid = lay ?? ((wish.facing % 2) as 0 | 1);
    for (const scale of scales) {
      const width = w * scale,
        depth = d * scale;
      const x = (laid ? depth : width) / 2 + field,
        y = (laid ? width : depth) / 2 + field;
      for (const spot of spots(
        laid === wish.facing % 2 ? [width, depth] : [depth, width],
      )) {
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
          ...{ wing, deck, at, scale, width, depth, field, laid },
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

  // Berth numbers, read on the way to the ship.
  for (const berth of plan.berths) {
    const room = roomById.get(berth.room)!;
    const facing = ([0, 1, 2, 3] as const).find(
      (f) =>
        FACING_DIR[f][0] === berth.normal[0] &&
        FACING_DIR[f][1] === berth.normal[1],
    )!;
    if (berth.kind === "bay") {
      const [x0, y0, x1, y1] = room.rect,
        c = middle(room.rect);
      // From the hall door towards the ship, and lane numbers beside it.
      place(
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
        ([, d]) =>
          [0, 5, -5, 4, -4, 8, -8].map((s) =>
            facing % 2
              ? [facing === 3 ? x1 - 7.5 - d / 2 : x0 + 7.5 + d / 2, c[1] + s]
              : [c[0] + s, facing === 2 ? y1 - 7.5 - d / 2 : y0 + 7.5 + d / 2],
          ),
        [1.7, 1.4, 1, 0.8],
      );
      for (const [i, s] of [-1, 0, 1].entries())
        place(
          {
            id: `lane/${berth.id}/${i + 1}`,
            kind: "lane",
            room: room.id,
            facing,
            tile: tileOf(room),
            code: String(i + 1),
          },
          () => {
            const span = (facing % 2 ? y1 - y0 : x1 - x0) / 2 - 5.5;
            return [0, 2, 4].map((e) =>
              facing % 2
                ? [facing === 3 ? x0 + 7 + e : x1 - 7 - e, c[1] + s * span]
                : [c[0] + s * span, facing === 2 ? y0 + 7 + e : y1 - 7 - e],
            );
          },
          [1, 0.8],
        );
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

  // Names and arrows beside the lines: before and after every turn, and on.
  const wayName = (line: StationFloorLine) =>
    districts.get(line.tile.district)!.name;
  type Stop = {
    line: StationFloorLine;
    s: number;
    arrow: SignArrow;
    must: boolean;
  };
  const stops: Stop[] = [];
  for (const line of lines) {
    const length = pathLength(line.corners);
    const marks: Stop[] = [];
    let s = 0;
    for (let i = 1; i + 1 < line.corners.length; i++) {
      const [a, p, b] = [
        line.corners[i - 1],
        line.corners[i],
        line.corners[i + 1],
      ];
      s += Math.hypot(p[0] - a[0], p[1] - a[1]);
      const turn = turnOf(a, p, b);
      if (turn === 0) continue;
      const last = marks.at(-1);
      if (s > 4 && (!last || s - last.s > 5))
        marks.push({ line, s: s - 3.2, arrow: turn, must: true });
      if (length - s > 7)
        marks.push({ line, s: s + 3.6, arrow: 0, must: true });
    }
    // Where another line ends on this one, people have to find the next name.
    for (const other of lines) {
      if (
        other === line ||
        other.wing !== line.wing ||
        other.deck !== line.deck ||
        other.tile.district !== line.tile.district
      )
        continue;
      const { s, d } = nearestOn(line.corners, other.corners.at(-1)!);
      if (d < 1.5 && s > 4 && length - s > 7)
        marks.push({ line, s: s + 3.6, arrow: 0, must: true });
    }
    marks.unshift({ line, s: Math.min(1.6, length / 2), arrow: 0, must: true });
    marks.sort((a, b) => a.s - b.s);
    // On a long straight, again every so often.
    const full: Stop[] = [];
    for (const [i, mark] of marks.entries()) {
      full.push(mark);
      const next = marks[i + 1]?.s ?? length;
      const gap = next - mark.s,
        n = Math.floor(gap / 20);
      for (let k = 1; k <= n; k++)
        full.push({
          line,
          s: mark.s + (gap * k) / (n + 1),
          arrow: 0,
          must: false,
        });
    }
    stops.push(...full);
  }
  const wayPrint = ({ line, s, arrow, must }: Stop) => {
    const roomId = roomAt(line.wing, line.deck, pathAt(line.points, s).p)?.id;
    const others = runs.filter(
      (run) => run.room === roomId && run.line !== line.id,
    );
    /** How far to one side of a point each other line lies, nearest first. */
    const crossed = new Map<string, number[]>();
    const crossings = (p: StationPoint, [sx, sy]: Dir) => {
      const key = [...p, sx, sy].join();
      let found = crossed.get(key);
      if (found) return found;
      const end: StationPoint = [p[0] + sx * 20, p[1] + sy * 20];
      const strip: StationRect = [
        Math.min(p[0], end[0]),
        Math.min(p[1], end[1]),
        Math.max(p[0], end[0]),
        Math.max(p[1], end[1]),
      ];
      found = others
        .map(({ points }) => {
          let near = Infinity;
          for (let i = 1; i < points.length; i++) {
            const [a, b] = [points[i - 1], points[i]];
            if (!segmentHits(a, b, strip, 0.01)) continue;
            // Along the way to the side, and across it.
            const along = (q: StationPoint) =>
              (q[0] - p[0]) * sx + (q[1] - p[1]) * sy;
            const across = (q: StationPoint) =>
              (q[0] - p[0]) * sy - (q[1] - p[1]) * sx;
            const [ca, cb] = [across(a), across(b)];
            near = Math.min(
              near,
              Math.abs(ca - cb) < 0.02
                ? Math.max(0, Math.min(along(a), along(b)))
                : along(a) + ((along(b) - along(a)) * ca) / (ca - cb),
            );
          }
          return near;
        })
        .filter((d) => d < Infinity)
        .sort((a, b) => a - b);
      crossed.set(key, found);
      return found;
    };
    const spots = (size: [number, number]) => {
      const out: { p: StationPoint; cost: number }[] = [];
      for (const slide of [
        0, -0.8, 0.8, -1.6, 1.6, -2.6, 2.6, -3.8, 3.8, 5, 6.5, 8, 9.5,
      ]) {
        const { p, dir } = pathAt(line.points, s + slide);
        const facing = facingOf(dir);
        const [fx, fy] = FACING_DIR[facing];
        for (const side of [1, -1]) {
          const lines = crossings(p, [fy * side, -fx * side]);
          for (let k = 0; k < 18; k++) {
            const off = side * (size[0] / 2 + 0.36 + k * 0.35);
            const at: StationPoint = [p[0] + fy * off, p[1] - fx * off];
            // Best with no other line between the name and its own line.
            const between = lines.filter((d) => d < Math.abs(off)).length;
            out.push({
              p: at,
              cost: Math.abs(slide) * 0.5 + k * 0.35 + between * 1.2,
            });
          }
        }
      }
      return out.sort((a, b) => a.cost - b.cost).map(({ p }) => p);
    };
    const { p, dir } = pathAt(line.points, s);
    const room = roomAt(line.wing, line.deck, p);
    if (!room) return;
    const facing = facingOf(dir);
    // Where all words run one way, prints for two ways of walking may say the same.
    const same = (q: FloorPrint) =>
      q.facing === facing
        ? arrow === 0 || q.arrow === arrow
        : lay !== undefined &&
          ((q.facing - facing) * 2 + q.arrow! - arrow) % 8 === 0;
    const near = (d: number) =>
      prints.some(
        (q) =>
          q.kind === "way" &&
          q.deck === line.deck &&
          q.tile.district === line.tile.district &&
          same(q) &&
          Math.hypot(q.at[0] - p[0], q.at[1] - p[1]) < d,
      );
    if (near(must ? 5 : 12)) return;
    const before = missing.length;
    place(
      {
        id: `way/${line.id}/${Math.round(s)}`,
        kind: "way",
        room: room.id,
        facing,
        tile: line.tile,
        name: wayName(line),
        arrow,
        line: line.id,
      },
      spots,
      [1, 0.85, 0.77],
      // In a tight corner a shorter word. A letter alone says too little.
      { name: wayName(line).split(" ")[0], scales: [1, 0.85, 0.77] },
    );
    // A repeat is welcome but nobody needs it.
    if (!must) missing.length = before;
  };
  for (const stop of stops) if (stop.must) wayPrint(stop);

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
    place(
      {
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
      },
      ahead(front, out as StationFacing, [0.85, 4], 5),
      [0.9, 0.78],
      { drop: ["name"], scales: [0.78] },
      { drop: ["stops"], scales: [0.78] },
      { drop: ["stops", "name"], scales: [0.78, 0.6] },
    );
  }

  // The same code outside each door, for people going past.
  /** A board on the low wall in front of the player hides the floor behind it. */
  const front = (d: StationDoorSign) => Number(d.facing === 2);
  const nameDoor = (door: StationDoorSign) => {
    const from = roomById.get(door.from)!;
    const staff = door.access === "staff";
    if (from.access === "staff" && !staff) return;
    const back = ((door.facing + 2) % 4) as StationFacing;
    const before = missing.length;
    const to = roomById.get(door.to)!;
    const wish: Wish = {
      id: `door/${door.door}`,
      kind: "door",
      room: door.from,
      facing: door.facing,
      tile: door.tile,
      code: staff ? undefined : shortCode(to),
      name: staff ? "Staff" : to.name,
      icon: staff ? "no-entry" : undefined,
    };
    const beside = Math.max(4, door.width / 2 + 3);
    // The code stands over the door as well, so the name is worth more here.
    const less: Shorter[] = staff
      ? []
      : [
          { drop: ["code"], scales: [1, 0.85, 0.77] },
          { drop: ["code"], name: shortRoom(to.name), scales: [0.85, 0.77] },
        ];
    // From the edge of the floor that the low wall hides, in small steps: two
    // names may have to share a corner.
    const near = lay !== 1 && front(door) ? NEAR_WALL_M : 1;
    const spots = ahead(door.at, back, [near, 6], beside, 0.25);
    const { code: _, ...name } = wish;
    const print = staff
      ? place(wish, spots, [0.77])
      : (placeOpen(wish, spots, [0.77], ...less) ??
        // Across the way from the door, with an arrow to it.
        placeOpen(
          { ...name, arrow: 0 },
          ahead(door.at, back, [1, 10], door.width / 2 + 1),
          [1, 0.85, 0.77],
          { name: shortRoom(to.name), scales: [0.85, 0.77] },
        ) ??
        placeAt([2], wish, spots, [0.77], ...less) ??
        // Else the code alone.
        place(wish, spots, [], { drop: ["name"], scales: [0.77, 0.6] }));
    // Staff doors carry their own sign; the floor one is a bonus.
    if (print || staff || !ways.rooms.has(door.from)) missing.length = before;
  };
  // Those with the fewest places first: shops stand close together, and a door in
  // a side wall has little floor before it that is as wide as its name.
  const named = doors.filter((d) => d.kind !== "arch" && d.entrance);
  const shop = ({ kind }: StationDoorSign) =>
    kind === "glass" || kind === "counter";
  for (const door of named.filter(shop).sort((a, b) => front(b) - front(a)))
    nameDoor(door);

  const walls = new Set(
    (lay === 0 ? wallPrintsOf(plan, furnish) : [])
      .filter((p) => p.kind === "room" && p.facing === 0)
      .map((p) => p.room),
  );
  // Code and name in every room, turned to whoever walks in.
  for (const room of rooms) {
    const into = doors.filter((d) => d.to === room.id);
    const walked = into.filter((d) => d.kind !== "counter");
    const entries: Entry[] = walked.length ? walked : into;
    // No door of its own: people come from another wing or off a ship.
    if (!entries.length) entries.push(...openEntries(plan, room));
    const publicWay = entries.filter((d) => d.access === "public");
    const main = (publicWay.length ? publicWay : entries).sort(
      (a, b) => Number(b.entrance) - Number(a.entrance) || b.width - a.width,
    );
    // One for each side people come from; small rooms need only one.
    const sides = new Map<StationFacing, Entry>();
    for (const door of main)
      if (!sides.has(door.facing)) sides.set(door.facing, door);
    const wanted =
      area(room.rect) > 500
        ? [...sides.values()]
        : [...sides.values()].slice(0, 1);
    if (room.kind === "bay") continue;
    const security = /security/i.test(room.name);
    let done = 0;
    // Its wall says it too, where nothing but the back of a lift is left.
    const nameRoom = walls.has(room.id) ? placeOpen : place;
    for (const door of wanted) {
      const [x0, y0, x1, y1] = room.rect;
      // Where all words run one way, one print serves people from every side.
      if (
        lay !== undefined &&
        prints.some(
          (p) =>
            p.kind === "room" &&
            p.room === room.id &&
            Math.hypot(p.at[0] - door.at[0], p.at[1] - door.at[1]) < 24,
        )
      )
        continue;
      const deep = door.axis === "x" ? y1 - y0 : x1 - x0,
        wide = door.axis === "x" ? x1 - x0 : y1 - y0;
      const before = missing.length;
      const print = nameRoom(
        {
          id: `room/${room.id}/${door.facing}`,
          kind: "room",
          room: room.id,
          facing: door.facing,
          tile: tileOf(room),
          code: shortCode(room),
          name: room.name,
          icon: security
            ? "shield"
            : isMedicalLetter(tileOf(room).letter)
              ? "medical"
              : undefined,
        },
        ahead(
          door.at,
          door.facing,
          [1.1, Math.max(1.1, Math.min(16, deep - 3))],
          wide,
        ),
        [1, 0.85, 0.77],
        { drop: ["code"], scales: [1, 0.77] },
        { drop: ["name"], scales: [0.77, 0.6] },
      );
      if (print) done++;
      else if (done) missing.length = before;
    }
  }

  const side = (d: StationDoorSign) => Number(d.facing % 2 !== lay);
  for (const door of named
    .filter((d) => !shop(d))
    // First those in the low wall: the floor just behind it is hidden.
    .sort(
      (a, b) =>
        (lay === 0 ? front(b) - front(a) : 0) ||
        (lay === undefined ? 0 : side(b) - side(a)),
    ))
    nameDoor(door);
  // Repeats of the names go where there is still room.
  for (const stop of stops) if (!stop.must) wayPrint(stop);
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

/** "Armour & suits" is "Armour" where the floor is short. */
const shortRoom = (name: string) => name.replace(/^The /, "").split(" & ")[0];

/** Room and berth codes are painted on a darker field of their own. */
export const hasField = (print: Pick<FloorPrint, "kind">) =>
  print.kind === "room" || print.kind === "berth";

const area = ([x0, y0, x1, y1]: StationRect) => (x1 - x0) * (y1 - y0);
const pathLength = (points: readonly StationPoint[]) =>
  points
    .slice(1)
    .reduce(
      (sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]),
      0,
    );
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
/** The point of a path closest to p: how far off, and how far along. */
export function nearestOn(
  points: readonly StationPoint[],
  [x, y]: StationPoint,
) {
  let best = { d: Infinity, s: 0 },
    run = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]],
      l = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (!l) continue;
    const t = Math.max(
      0,
      Math.min(
        1,
        ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / (l * l),
      ),
    );
    const d = Math.hypot(
      a[0] + (b[0] - a[0]) * t - x,
      a[1] + (b[1] - a[1]) * t - y,
    );
    if (d < best.d) best = { d, s: run + t * l };
    run += l;
  }
  return best;
}
const facingOf = ([x, y]: Dir): StationFacing =>
  Math.abs(y) >= Math.abs(x) ? (y > 0 ? 0 : 2) : x > 0 ? 1 : 3;
/** Which way a walker turns at p, in eighths clockwise; 0 for straight on. */
function turnOf(a: StationPoint, p: StationPoint, b: StationPoint): SignArrow {
  const before = Math.atan2(p[0] - a[0], p[1] - a[1]),
    after = Math.atan2(b[0] - p[0], b[1] - p[1]);
  const eighths = Math.round(((after - before) / Math.PI) * 4);
  const turn = ((eighths % 8) + 8) % 8;
  return (turn === 4 ? 0 : turn) as SignArrow;
}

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
