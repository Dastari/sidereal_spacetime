/** A station as a hologram: what somebody knows of it, as panels and lines of light in metres, in the frame
 * of the whole station. Pure: the same knowledge always gives the same picture. */
import type {
  StationPlan,
  StationPoint,
  StationRoom,
} from "@sidereal/content/station-plan";
import {
  berthRoom,
  middle,
  type StationGuide,
} from "@sidereal/content/station-wayfinding";
import {
  furnishOf,
  stationToWing,
  wingToStation,
} from "@sidereal/sim/station-structure";
import {
  HOLOGRAM_LAYERS,
  hologramBuilder,
  LINE_LOOK,
  lightOf,
  mixLight,
  NO_PLACE,
  PANEL_LOOK,
  type HologramModel,
  type Light,
} from "./hologram-model";
import { roomColor } from "./station-map-symbols";

/** How high the walls are drawn: lower than they are wide, so nobody looks into a pit. */
export const HOLOGRAM_WALL_M = 5.2;
const DOOR_M = 3.1,
  /** The way runs so high over the floor. */
  WAY_M = 0.6,
  /** Smaller things on the floor are left out, square metres. */
  LEAST_M2 = 0.5;
const HOLO: Light = [0.3, 0.68, 1],
  ICE: Light = [0.66, 0.88, 1],
  QUIET: Light = [0.42, 0.52, 0.66],
  GOLD: Light = [1, 0.84, 0.42],
  BASE: Light = [0.2, 0.55, 1];

export type Box = readonly [x0: number, y0: number, x1: number, y1: number];
export interface HologramRoom {
  readonly id: string;
  /** In the model. */
  readonly n: number;
  readonly layer: number;
  readonly corners: readonly StationPoint[];
  readonly middle: StationPoint;
  readonly room: StationRoom;
}
export interface HologramShip {
  readonly layer: number;
  readonly middle: StationPoint;
  /** The room in which one boards it. */
  readonly room: string;
}
export interface StationHologram {
  readonly model: HologramModel;
  /** The lowest first. Each is a layer. */
  readonly decks: readonly number[];
  /** How high they stand when all of them are shown, metres. */
  readonly heights: readonly number[];
  readonly boxes: readonly Box[];
  readonly rooms: ReadonlyMap<string, HologramRoom>;
  readonly ship?: HologramShip;
  /** The room at this place of a layer. */
  pick(layer: number, x: number, y: number): string | undefined;
}
/** A ship at a berth. Without its size, as large as the berth takes. */
export interface ShipAtBerth {
  readonly berth: string;
  /** Length and width, metres. */
  readonly size?: readonly [length: number, width: number];
}
const boxOf = (points: readonly StationPoint[]): Box => {
  const xs = points.map(([x]) => x),
    ys = points.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const LENGTH_M = { S: 18, M: 28, L: 44, XL: 70 } as const;
/** The shape that stands for it, with its bow away from the station. */
function hullAt(
  plan: StationPlan,
  own: ShipAtBerth,
): readonly StationPoint[] | undefined {
  const berth = plan.berths.find(({ id }) => id === own.berth),
    wing = plan.wings.find(({ id }) => id === berth?.wing);
  if (!berth || !wing) return undefined;
  const long = own.size?.[0] ?? LENGTH_M[berth.maxClass],
    half = (own.size?.[1] ?? long * 0.44) / 2,
    hangar = plan.rooms.find(({ id }) => id === berth.hangar),
    [nx, ny] = berth.normal,
    [bx, by] = hangar ? middle(hangar.rect) : berth.at,
    away = hangar ? -long / 2 : 3;
  return (
    [
      [0, -half * 0.7],
      [long * 0.2, -half],
      [long * 0.75, -half * 0.7],
      [long, 0],
      [long * 0.75, half * 0.7],
      [long * 0.2, half],
      [0, half * 0.7],
    ] as const
  ).map(([out, side]) =>
    wingToStation(wing, [
      bx + nx * (away + out) - ny * side,
      by + ny * (away + out) + nx * side,
    ]),
  );
}

/** Every room that is known, with its walls, doors and furniture. Nothing tells of the others but a yellow
 * line in a door that nobody has gone through. Undefined: it has more decks than can be shown. */
export function stationHologram(
  plan: StationPlan,
  seen: ReadonlySet<string> | undefined,
  own?: ShipAtBerth,
): StationHologram | undefined {
  const shows = (room: StationRoom | undefined) =>
      !!room &&
      room.kind !== "void" &&
      (seen ? seen.has(room.id) : !room.secret),
    shown = plan.rooms.filter(shows),
    byId = new Map(plan.rooms.map((room) => [room.id, room])),
    berth = own && plan.berths.find(({ id }) => id === own.berth),
    berthDeck = berth && byId.get(berthRoom(berth))?.deck,
    decks = [
      ...new Set([
        ...shown.map(({ deck }) => deck),
        ...(berthDeck === undefined ? [] : [berthDeck]),
      ]),
    ].sort((a, b) => a - b);
  if (!decks.length || decks.length > HOLOGRAM_LAYERS) return undefined;
  const b = hologramBuilder(),
    wings = new Map(plan.wings.map((wing) => [wing.id, wing])),
    at = (wing: string, [x, y]: readonly [number, number]) =>
      wingToStation(wings.get(wing)!, [x, y]),
    colors = new Map(plan.districts.map((d) => [d.id, d.color])),
    furnish = furnishOf(plan)?.blockers ?? {},
    rooms = new Map<string, HologramRoom>(),
    points: StationPoint[][] = decks.map(() => []),
    drawn = new Set<string>(),
    once = (key: string) => !drawn.has(key) && !!drawn.add(key);

  for (const [n, room] of shown.entries()) {
    const layer = decks.indexOf(room.deck),
      [x0, y0, x1, y1] = room.rect,
      color = roomColor(room, (id) => colors.get(id)),
      own = color ? lightOf(color) : QUIET,
      floor = mixLight(own, HOLO, 0.16),
      plate = mixLight(own, HOLO, 0.3),
      edge = mixLight(own, ICE, 0.18),
      top = HOLOGRAM_WALL_M * (room.storeys > 1 ? 1.55 : 1),
      here = (p: readonly [number, number]) => at(room.wing, p),
      corners = (
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ] as const
      ).map(here);
    rooms.set(room.id, {
      ...{ id: room.id, n, layer, corners, room },
      middle: here(middle(room.rect)),
    });
    points[layer]!.push(...corners);
    b.quad(
      [...corners[0]!, 0],
      [...corners[1]!, 0],
      [...corners[2]!, 0],
      [...corners[3]!, 0],
      x1 - x0,
      y1 - y0,
      layer,
      floor,
      !room.secret && room.area === "restricted"
        ? PANEL_LOOK.striped
        : PANEL_LOOK.floor,
      n,
    );
    for (const [axis, wall, from, to] of [
      ["x", y0, x0, x1],
      ["y", x1, y0, y1],
      ["x", y1, x0, x1],
      ["y", x0, y0, y1],
    ] as const) {
      const k = axis === "x" ? 0 : 1,
        put = (along: number, across = wall) =>
          here(k ? [across, along] : [along, across]),
        panel = (u: number, v: number, foot: number) =>
          v - u > 0.05 &&
          b.wall(put(u), put(v), foot, top, layer, plate, PANEL_LOOK.wall, n);
      let done = from;
      const gaps = plan.doors
        .filter(
          (d) =>
            d.kind !== "window" &&
            d.wing === room.wing &&
            d.deck === room.deck &&
            d.axis === axis &&
            (d.a === room.id || d.b === room.id) &&
            Math.abs(d.at[1 - k]! - wall) < 0.6 &&
            d.at[k] > from &&
            d.at[k] < to &&
            !hidden(d),
        )
        .map((d) => [d.at[k] - d.width / 2, d.at[k] + d.width / 2] as const)
        .sort((p, q) => p[0] - q[0]);
      for (const [u, v] of gaps) {
        panel(done, u, 0);
        panel(Math.max(done, u), v, DOOR_M);
        done = Math.max(done, v);
      }
      panel(done, to, 0);
      // The line on the floor stands a little inside, so that two rooms have two.
      const inner = wall + (wall === room.rect[1 - k] ? 0.3 : -0.3);
      b.line(
        [...put(from + 0.3, inner), 0.05],
        [...put(to - 0.3, inner), 0.05],
        [layer, layer],
        ...([edge, 0.5, 1.3, LINE_LOOK.plain, n, 1] as const),
      );
      const wingDeck = `${room.wing}/${layer}`;
      if (once(`${wingDeck}/${axis}${wall}/${from}/${to}`))
        b.line(
          [...put(from), top],
          [...put(to), top],
          [layer, layer],
          ...([edge, 0.3, 1, LINE_LOOK.plain, n] as const),
        );
      if (once(`${wingDeck}/${k ? [wall, from] : [from, wall]}`))
        b.line(
          [...put(from), 0],
          [...put(from), top],
          [layer, layer],
          ...([edge, 0.34, 1, LINE_LOOK.plain, n] as const),
        );
    }
    for (const [x, y, w, d, high, turnDeg = 0] of furnish[room.id] ?? []) {
      if (w * d < LEAST_M2) continue;
      const a = (turnDeg * Math.PI) / 180,
        foot = (
          [
            [-w / 2, -d / 2],
            [w / 2, -d / 2],
            [w / 2, d / 2],
            [-w / 2, d / 2],
          ] as const
        ).map(([u, v]) =>
          here([
            x + u * Math.cos(a) - v * Math.sin(a),
            y + u * Math.sin(a) + v * Math.cos(a),
          ]),
        ),
        lid = Math.min(high, top - 0.6),
        tone = mixLight(edge, HOLO, 0.4),
        [p, q, r, s] = foot as [
          StationPoint,
          StationPoint,
          StationPoint,
          StationPoint,
        ];
      b.quad(
        ...([
          [...p, lid],
          [...q, lid],
          [...r, lid],
          [...s, lid],
        ] as const),
        ...([w, d, layer, tone, PANEL_LOOK.box, n] as const),
      );
      foot.forEach((from, i) =>
        b.wall(
          from,
          foot[(i + 1) % 4]!,
          0,
          lid,
          layer,
          tone,
          PANEL_LOOK.box,
          n,
        ),
      );
    }
  }
  /** Nothing says that there is a room that nobody has found. */
  function hidden(d: StationPlan["doors"][number]) {
    return [d.a, d.b].some(
      (id) => byId.get(id)?.secret && !shows(byId.get(id)),
    );
  }
  for (const d of plan.doors) {
    if (d.kind === "window" || hidden(d)) continue;
    const known = [d.a, d.b].filter((id) => rooms.has(id));
    if (!known.length) continue;
    const k = d.axis === "x" ? 0 : 1,
      layer = decks.indexOf(d.deck),
      half = d.width / 2,
      [x, y] = d.at,
      [p, q] = (
        k
          ? [
              [x, y - half],
              [x, y + half],
            ]
          : [
              [x - half, y],
              [x + half, y],
            ]
      ).map((v) => at(d.wing, v as [number, number])) as [
        StationPoint,
        StationPoint,
      ],
      open = known.length > 1;
    b.line(
      [...p, 0.15],
      [...q, 0.15],
      [layer, layer],
      open ? (d.kind === "staff" ? GOLD : [0.95, 0.99, 1]) : [1, 0.82, 0.42],
      open ? 0.85 : 0.9,
      2,
      open ? LINE_LOOK.plain : LINE_LOOK.dashed,
    );
  }
  for (const link of plan.links) {
    const stops = link.stops
      .filter((s) => rooms.has(s.room))
      .sort((a, b) => a.deck - b.deck);
    if (link.kind === "hoist" || !stops.length) continue;
    const stair = link.kind === "stair",
      light: Light = stair ? [0.55, 0.72, 1] : [0.35, 0.8, 1],
      [x0, y0, x1, y1] = link.rect,
      corners = (
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ] as const
      ).map((p) => at(link.wing, p)),
      centre = at(link.wing, middle(link.rect)),
      long = x1 - x0 > y1 - y0,
      foot = at(link.wing, long ? [x0, (y0 + y1) / 2] : [(x0 + x1) / 2, y0]),
      head = at(link.wing, long ? [x1, (y0 + y1) / 2] : [(x0 + x1) / 2, y1]);
    for (const stop of stops) {
      const layer = decks.indexOf(stop.deck);
      corners.forEach((p, i) =>
        b.line(
          [...p, 0.1],
          [...corners[(i + 1) % 4]!, 0.1],
          [layer, layer],
          light,
          0.5,
          1.2,
        ),
      );
    }
    for (const [i, stop] of stops.entries()) {
      const below = stops[i - 1];
      if (!below) continue;
      const between = [
        decks.indexOf(below.deck),
        decks.indexOf(stop.deck),
      ] as const;
      for (const p of corners)
        b.line(
          [...p, 0],
          [...p, HOLOGRAM_WALL_M],
          between,
          light,
          stair ? 0.16 : 0.34,
          1,
        );
      if (stair) b.line([...foot, 0], [...head, 0], between, light, 0.55, 1.6);
      else
        b.line(
          [...centre, 0],
          [...centre, HOLOGRAM_WALL_M],
          between,
          light,
          0.2,
          5,
        );
    }
  }
  for (const { id, room, wing, at: place, normal, hangar } of plan.berths) {
    const layer = rooms.get(room)?.layer;
    if (layer === undefined || hangar || id === own?.berth) continue;
    b.line(
      [...at(wing, place), 1.5],
      [...at(wing, [place[0] + normal[0] * 6, place[1] + normal[1] * 6]), 1.5],
      [layer, layer],
      ICE,
      0.35,
      1.2,
      LINE_LOOK.dashed,
    );
  }
  let ship: HologramShip | undefined;
  const hull = own && hullAt(plan, own);
  if (hull && berth && berthDeck !== undefined) {
    const layer = decks.indexOf(berthDeck),
      box = boxOf(hull);
    hull.forEach((p, i) => {
      const q = hull[(i + 1) % hull.length]!;
      b.wall(p, q, 0, 2.8, layer, GOLD, PANEL_LOOK.wall, NO_PLACE);
      b.line([...p, 0], [...q, 0], [layer, layer], GOLD, 0.8, 1.5);
      b.line([...p, 2.8], [...q, 2.8], [layer, layer], GOLD, 0.45, 1.5);
    });
    points[layer]!.push([box[0], box[1]], [box[2], box[3]]);
    ship = {
      layer,
      middle: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2],
      room: berthRoom(berth),
    };
  }
  const boxes = points.map((all) => boxOf(all)),
    heights = deckHeights(boxes);
  projector(
    b,
    boxOf(
      boxes.flatMap(
        ([a, c, d, e]) =>
          [
            [a, c],
            [d, e],
          ] as const,
      ),
    ),
  );
  return {
    ...{ decks, heights, boxes, rooms, ship, model: b.model() },
    pick(layer, x, y) {
      if (ship?.layer === layer && hull && within(hull, x, y)) return OWN_SHIP;
      for (const { id, layer: on, room } of rooms.values()) {
        if (on !== layer) continue;
        const [u, v] = stationToWing(wings.get(room.wing)!, [x, y]),
          [x0, y0, x1, y1] = room.rect;
        if (u > x0 && u < x1 && v > y0 && v < y1) return id;
      }
    },
  };
}
/** What the own ship is called among the rooms of a map. No room has such a name. */
export const OWN_SHIP = "@own-ship";

function within(hull: readonly StationPoint[], x: number, y: number) {
  let inside = false;
  hull.forEach(([ax, ay], i) => {
    const [bx, by] = hull[(i + 1) % hull.length]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
      inside = !inside;
  });
  return inside;
}
/** So far apart that one can see between two decks: more where one covers much of the other. */
function deckHeights(boxes: readonly Box[]) {
  const heights = [0];
  for (let i = 1; i < boxes.length; i++) {
    const [, a0, , a1] = boxes[i - 1]!,
      [, b0, , b1] = boxes[i]!,
      shared = Math.max(0, Math.min(a1, b1) - Math.max(a0, b0)),
      deep = Math.max(a1 - a0, b1 - b0);
    heights.push(heights[i - 1]! + Math.max(10, shared * 0.36, deep * 0.13));
  }
  return heights;
}
/** The rings that the picture stands over. */
function projector(
  b: ReturnType<typeof hologramBuilder>,
  [x0, y0, x1, y1]: Box,
) {
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2],
    round = Math.hypot(x1 - x0, y1 - y0) * 0.5,
    z = -round * 0.1;
  const on = (r: number, a: number) =>
    [cx + Math.cos(a) * r, cy + Math.sin(a) * r, z] as const;
  const ring = (
    r: number,
    parts: number,
    alpha: number,
    width: number,
    gap = 0,
  ) => {
    for (let i = 0; i < parts; i++) {
      if (gap && i % gap === 0) continue;
      const step = (Math.PI * 2) / parts;
      b.line(
        on(r, i * step),
        on(r, (i + 1) * step),
        [0, 0],
        BASE,
        alpha,
        width,
        LINE_LOOK.base,
      );
    }
  };
  ring(round, 120, 0.3, 1.5);
  ring(round * 1.05, 24, 0.22, 4, 2);
  ring(round * 0.7, 90, 0.12, 1);
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    b.line(
      on(round * (i % 6 ? 0.975 : 0.94), a),
      on(round, a),
      [0, 0],
      BASE,
      0.28,
      1,
      LINE_LOOK.base,
    );
  }
}
/** The way through the decks, and the points of it for the view. */
export function hologramWay(
  plan: StationPlan,
  { decks }: Pick<StationHologram, "decks">,
  guide: StationGuide,
) {
  const b = hologramBuilder(),
    points: { layer: number; at: StationPoint }[] = [];
  let run = 0,
    last: (typeof points)[number] | undefined;
  for (const leg of guide.legs) {
    const layer = decks.indexOf(leg.deck),
      wing = plan.wings.find(({ id }) => id === leg.wing);
    if (layer < 0 || !wing) continue;
    for (const p of leg.points) {
      const next = { layer, at: wingToStation(wing, p) };
      const metres = last
        ? Math.hypot(next.at[0] - last.at[0], next.at[1] - last.at[1])
        : 0;
      if (last && (metres > 0.01 || last.layer !== layer)) {
        b.line(
          [...last.at, WAY_M],
          [...next.at, WAY_M],
          [last.layer, layer],
          ...([GOLD, 1, 3.4, LINE_LOOK.way, NO_PLACE, run] as const),
        );
        run += last.layer === layer ? metres : 30;
      }
      points.push((last = next));
    }
  }
  return { lines: b.model().lines, points };
}
