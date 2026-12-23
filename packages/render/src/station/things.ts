/**
 * What the cursor points at on a station when somebody wants to know what it is
 * (#727): furniture, fixtures, doors, stairs and lifts. A room is one mesh with
 * many pieces, so each piece is drawn once more by itself, in its own frame and
 * without a mesh, and tested by its own triangles. Pieces of a kind share that.
 */
import {
  stationFurnishWalls,
  type StationFurnishRow,
} from "@sidereal/content/station-furnish";
import type { StationPoint } from "@sidereal/content/station-plan";
import {
  stationPieceRows,
  stationThingId,
} from "@sidereal/content/station-things";
import {
  stationDeckElevation,
  stationFixtureSize,
  wingToStation,
  type CompiledStation,
  type StationOpening,
} from "@sidereal/sim/station-structure";
import { createStationGeometry, type StationSink } from "./geometry";
import {
  stationRoomLayout,
  stationWallIsLow,
  type StationSide,
} from "./layout";
import { stationRoomRow } from "./materials";
import {
  STATION_CUT_M,
  STATION_OPENING_HEIGHT_M,
  type StationPieceSet,
} from "./pieces";
import { stationSideOfWall } from "./room-mesh";
import type { StationRayPoint } from "./cursor";

/** Row of the paint table that stands for the room's own until it is known. */
const ROOM_ROW = -1;
/** Of stairs and lifts only what is on this deck can be pointed at. */
const DECK_M = { from: -0.1, to: 3 };
/** What is this small on every side is taken by its box, not only by its
 * triangles: nobody aims between the leaves of a fern. */
const LOOSE_M = 1.3;
/** What stands flush with a wall is before it all the same. */
const SLACK_M = 0.03,
  DOOR_SLACK_M = 0.6;
/** Leaves are drawn in the middle of a wall this thick. */
const DOOR_HALF_M = 0.15;

/** One thing in its own frame, as the renderer has it: x, up, -y. */
export interface StationThingShape {
  positions: Float32Array;
  indices: Uint32Array;
  /** Slot and row of the paint table of each vertex. */
  paints: readonly number[];
  min: [number, number, number];
  max: [number, number, number];
}
export interface StationThing {
  /** As the client gets it: `station:<sort>:<id>`. */
  id: string;
  /** Rooms it can be seen from. */
  rooms: readonly string[];
  /** Station frame, height from the floor of its deck. */
  at: readonly [x: number, y: number, z: number];
  turn: number;
  row: number;
  shape(low: boolean): StationThingShape;
  /** The wall that takes it away when it is cut, or that it is a part of. */
  wall?: Pick<StationSide, "normal" | "at">;
  /** Gone with its wall, instead of cut with it. */
  hung?: boolean;
  door?: StationOpening;
  /** Only when nothing else is there: a way that is mostly air. */
  airy?: boolean;
}
export interface StationThingHit {
  thing: StationThing;
  /** Way along the ray, in lengths of its direction. */
  at: number;
}
export interface StationThingLook {
  rooms: ReadonlySet<string>;
  player: StationPoint;
  toCamera: StationPoint;
  open: ReadonlySet<string>;
}

const shapeOf = (
  draw: (sink: StationSink) => void,
  height?: { from: number; to: number },
): StationThingShape => {
  const geometry = createStationGeometry(ROOM_ROW);
  draw(geometry);
  const raw = geometry.raw(),
    positions = Float32Array.from(raw.positions),
    y = (corner: number) => positions[corner * 3 + 1]!;
  let indices = Uint32Array.from(raw.indices);
  if (height) {
    const kept: number[] = [];
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
      if (
        Math.max(y(a), y(b), y(c)) > height.from &&
        Math.min(y(a), y(b), y(c)) < height.to
      )
        kept.push(a, b, c);
    }
    indices = Uint32Array.from(kept);
  }
  const min: [number, number, number] = [Infinity, Infinity, Infinity],
    max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const corner of indices)
    for (let k = 0; k < 3; k++) {
      const v = positions[corner * 3 + k]!;
      min[k] = Math.min(min[k]!, v);
      max[k] = Math.max(max[k]!, v);
    }
  return { positions, indices, paints: raw.paints, min, max };
};

/** Way along a ray to where it enters a box, or Infinity. */
function enter(
  { min, max }: StationThingShape,
  from: StationRayPoint,
  along: StationRayPoint,
) {
  let t0 = 0,
    t1 = Infinity;
  for (let k = 0; k < 3; k++) {
    const o = from[k]!,
      d = along[k]!;
    if (Math.abs(d) < 1e-9) {
      if (o < min[k]! || o > max[k]!) return Infinity;
      continue;
    }
    const a = (min[k]! - o) / d,
      b = (max[k]! - o) / d;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (t1 < t0) return Infinity;
  }
  return t0;
}
/** Way along a ray to the nearest triangle, from either side, or Infinity. */
function strike(
  { positions: p, indices }: StationThingShape,
  [ox, oy, oz]: StationRayPoint,
  [dx, dy, dz]: StationRayPoint,
) {
  let best = Infinity;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3,
      b = indices[i + 1]! * 3,
      c = indices[i + 2]! * 3,
      ax = p[a]!,
      ay = p[a + 1]!,
      az = p[a + 2]!,
      ex = p[b]! - ax,
      ey = p[b + 1]! - ay,
      ez = p[b + 2]! - az,
      fx = p[c]! - ax,
      fy = p[c + 1]! - ay,
      fz = p[c + 2]! - az,
      qx = dy * fz - dz * fy,
      qy = dz * fx - dx * fz,
      qz = dx * fy - dy * fx,
      det = ex * qx + ey * qy + ez * qz;
    if (Math.abs(det) < 1e-12) continue;
    const sx = ox - ax,
      sy = oy - ay,
      sz = oz - az,
      u = (sx * qx + sy * qy + sz * qz) / det;
    if (u < 0 || u > 1) continue;
    const rx = sy * ez - sz * ey,
      ry = sz * ex - sx * ez,
      rz = sx * ey - sy * ex,
      v = (dx * rx + dy * ry + dz * rz) / det;
    if (v < 0 || u + v > 1) continue;
    const t = (fx * rx + fy * ry + fz * rz) / det;
    if (t > 0 && t < best) best = t;
  }
  return best;
}

export function createStationThings(
  station: CompiledStation,
  /** Everything as it looks, also what other parts of the station draw. */
  pieces: StationPieceSet,
) {
  const { plan } = station;
  const shapes = new Map<string, StationThingShape>();
  const shared = (key: string, make: () => StationThingShape) => {
    let shape = shapes.get(key);
    if (!shape) shapes.set(key, (shape = make()));
    return shape;
  };
  const wingOf = (id: string) => plan.wings.find((wing) => wing.id === id)!,
    angle = (deg: number) => (deg * Math.PI) / 180;

  function furniture(roomId: string, row: number): StationThing[] {
    const room = station.rooms.get(roomId)!,
      { dress } = pieces;
    if (!dress) return [];
    const wing = wingOf(room.wing),
      walls = stationFurnishWalls(station.furnish, roomId),
      sides = walls.size ? stationRoomLayout(station, roomId)!.sides : [],
      rows = stationPieceRows(station.furnish, roomId);
    return rows.flatMap(
      ({ id, index, row: [kind, x, y, z, turnDeg, paint] }) => {
        // What fills a shelf belongs to it.
        if (kind.startsWith("fill.")) return [];
        const at = wingToStation(wing, [x, y]),
          turn = angle(wing.angleDeg + turnDeg),
          on = walls.get(index),
          wall = on && stationSideOfWall(sides, on, angle(wing.angleDeg), at);
        const alone: StationFurnishRow = [kind, 0, 0, 0, 0, paint];
        return [
          {
            id: stationThingId("piece", id),
            rooms: [roomId],
            at: [at[0], at[1], z],
            turn,
            row,
            ...(wall && { wall, hung: true }),
            shape: () =>
              shared(`piece:${kind}:${paint ?? ""}`, () =>
                shapeOf((sink) => dress(sink, sink, { row: alone })),
              ),
          },
        ];
      },
    );
  }
  function fixtures(roomId: string, row: number): StationThing[] {
    return plan.fixtures.flatMap((fixture) => {
      if (fixture.room !== roomId) return [];
      const { id, kind, group, material } = fixture,
        wing = wingOf(fixture.wing),
        at = wingToStation(wing, fixture.at),
        given = stationFixtureSize(fixture),
        size = given ?? [1, 1, 1],
        draw = pieces.fixture[kind] ?? pieces.box,
        shape = () =>
          shared(
            `fixture:${kind}:${size.join()}:${group ?? ""}:${material ?? ""}`,
            () => {
              const spec = { id, kind, size, group, material, far: false },
                own = shapeOf((sink) => draw(sink, spec));
              // Drawn by somebody else: its size is all that is known here.
              return own.indices.length || !given
                ? own
                : shapeOf((sink) => pieces.box(sink, spec));
            },
          );
      return [
        {
          id: stationThingId("fixture", id),
          rooms: [roomId],
          at: [at[0], at[1], 0],
          turn: angle(wing.angleDeg + fixture.rotationDeg),
          row,
          shape,
        },
      ];
    });
  }
  function doors(roomId: string, row: number): StationThing[] {
    const { deck } = station.rooms.get(roomId)!;
    return station.decks.get(deck)!.openings.flatMap((opening) => {
      const { id, kind, a, b, rooms } = opening;
      // Nothing stands in an archway.
      if (!rooms.includes(roomId) || kind === "arch" || kind === "joint")
        return [];
      const width = Math.hypot(b[0] - a[0], b[1] - a[1]),
        top = STATION_OPENING_HEIGHT_M[kind];
      return [
        {
          id: stationThingId("door", id),
          rooms: rooms.filter((r) => r),
          at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0],
          turn: Math.atan2(b[1] - a[1], b[0] - a[0]),
          row,
          door: opening,
          wall: {
            at: a,
            normal: [-(b[1] - a[1]) / width, (b[0] - a[0]) / width],
          },
          shape: (low) =>
            shared(`door:${kind}:${width.toFixed(2)}:${low}`, () =>
              shapeOf(
                (sink) => {
                  const height = low ? STATION_CUT_M : top;
                  if (kind === "counter") pieces.counter(sink, { width });
                  else
                    sink.box(
                      kind === "window" ? "glass" : "primary",
                      [-width / 2, -DOOR_HALF_M, 0],
                      [width / 2, DOOR_HALF_M, height],
                      { skip: "d" },
                    );
                  // Its frame, from both sides, up to the top of the door.
                  for (const turn of [0, Math.PI])
                    pieces.opening(sink.at(0, 0, 0, turn), {
                      width,
                      height: top,
                      wallHeight: top,
                      kind,
                      low,
                    });
                },
                { from: -1, to: top + 0.01 },
              ),
            ),
        },
      ];
    });
  }
  function ways(roomId: string, row: number): StationThing[] {
    const { deck } = station.rooms.get(roomId)!;
    return station.decks.get(deck)!.links.flatMap((area) => {
      if (area.room !== roomId) return [];
      const spec = plan.links.find(({ id }) => id === area.id)!,
        [x, y] = area.polygon[0]!,
        [w, d] = [spec.rect[2] - spec.rect[0], spec.rect[3] - spec.rect[1]],
        floors = spec.stops.map((stop) =>
          stationDeckElevation(plan, stop.deck),
        );
      return [
        {
          id: stationThingId("link", area.id),
          rooms: [roomId],
          at: [x, y, 0],
          turn: angle(wingOf(spec.wing).angleDeg),
          row,
          airy: true,
          shape: () =>
            shared(`link:${area.id}:${deck}`, () => {
              const own = shapeOf(
                (sink) =>
                  pieces.link[spec.kind](sink, {
                    w,
                    d,
                    from: Math.min(...floors),
                    to: Math.max(...floors),
                    at: stationDeckElevation(plan, deck),
                    of: { plan, id: area.id, deck },
                  }),
                DECK_M,
              );
              return own.indices.length
                ? own
                : shapeOf((sink) => sink.box("metal", [0, 0, 0], [w, d, 1]));
            }),
        },
      ];
    });
  }

  const lists = new Map<string, StationThing[]>(),
    byId = new Map<string, StationThing>();
  function of(roomId: string) {
    let list = lists.get(roomId);
    if (!list) {
      const room = station.rooms.get(roomId);
      if (room) {
        const row = stationRoomRow(plan, room);
        list = [
          ...furniture(roomId, row),
          ...fixtures(roomId, row),
          ...doors(roomId, row),
          ...ways(roomId, row),
        ];
      }
      lists.set(roomId, (list ??= []));
      // A door belongs to two rooms and stays one thing.
      for (const [i, thing] of list.entries()) {
        const known = byId.get(thing.id);
        if (known) list[i] = known;
        else byId.set(thing.id, thing);
      }
    }
    return list;
  }
  const isLow = ({ wall }: StationThing, look: StationThingLook) =>
    !!wall && stationWallIsLow(wall, look.player, look.toCamera);
  /** The thing as it stands now, or undefined while nobody can see it. */
  const shown = (thing: StationThing, look: StationThingLook) => {
    if (!thing.rooms.some((room) => look.rooms.has(room))) return undefined;
    const low = isLow(thing, look);
    if (thing.hung && low) return undefined;
    const shape = thing.shape(low);
    // Some fixtures have no model here, for example hanging signs.
    return shape.indices.length ? shape : undefined;
  };
  const ready = new Set<string>();
  return {
    of,
    shown,
    /** Draws what is not drawn yet for a short time. True once all of these
     * rooms can be pointed at without a wait. */
    prepare(rooms: Iterable<string>, budgetMs: number) {
      const end = performance.now() + budgetMs;
      for (const room of rooms) {
        if (ready.has(room)) continue;
        for (const thing of of(room)) {
          if (performance.now() > end) return false;
          thing.shape(false);
          if (thing.door) thing.shape(true);
        }
        ready.add(room);
      }
      return true;
    },
    find(id: string) {
      const known = byId.get(id);
      if (known) return known;
      for (const room of station.rooms.keys())
        if (!lists.has(room)) {
          of(room);
          if (byId.has(id)) return byId.get(id);
        }
      return undefined;
    },
    /**
     * The first thing on a ray in the station frame. `limit`: nothing is seen
     * behind it, walls and shut doors for example.
     */
    pick(
      from: StationRayPoint,
      along: StationRayPoint,
      look: StationThingLook,
      limit = Infinity,
    ): StationThingHit | undefined {
      const [x, y, z] = from,
        [dx, dy, dz] = along,
        flat = Math.hypot(dx, dy) || 1;
      let best: StationThingHit | undefined, loose: StationThingHit | undefined;
      for (const room of look.rooms)
        for (const thing of of(room)) {
          const shape = shown(thing, look);
          if (!shape) continue;
          const [px, py, pz] = thing.at,
            { min, max } = shape,
            // Far from the ray over the floor: the cheap way out for nearly all.
            reach = Math.hypot(
              Math.max(-min[0], max[0]),
              Math.max(-min[2], max[2]),
            );
          if (Math.abs((px - x) * dy - (py - y) * dx) > reach * flat) continue;
          const c = Math.cos(thing.turn),
            s = Math.sin(thing.turn),
            [ox, oy] = [x - px, y - py],
            o: StationRayPoint = [ox * c + oy * s, z - pz, ox * s - oy * c],
            d: StationRayPoint = [dx * c + dy * s, dz, dx * s - dy * c],
            near = enter(shape, o, d),
            most = Math.min(
              // The wall and its door are one and the same face.
              limit + (thing.door ? DOOR_SLACK_M : SLACK_M),
              best?.at ?? Infinity,
            );
          if (near >= most) continue;
          // An open door is a frame around nothing.
          const airy =
            thing.airy || (!!thing.door && look.open.has(thing.door.id));
          const at = airy ? Infinity : strike(shape, o, d);
          if (at < most) best = { thing, at };
          else if (
            at === Infinity &&
            near < (loose?.at ?? Infinity) &&
            (airy || max.every((v, k) => v - min[k]! < LOOSE_M))
          )
            loose = { thing, at: near };
        }
      return best ?? loose;
    },
    /** For measuring: kinds that were drawn so far. */
    stats: () => ({ shapes: shapes.size, things: byId.size }),
  };
}
export type StationThings = ReturnType<typeof createStationThings>;
