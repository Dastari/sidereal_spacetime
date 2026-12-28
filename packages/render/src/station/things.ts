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
import { roomAvailable } from "@sidereal/sim/station-blueprint";
import type { StationPoint } from "@sidereal/content/station-plan";
import {
  stationPieceRows,
  stationThingId,
} from "@sidereal/content/station-things";
import {
  stationDoorSigns,
  stationSigns,
} from "@sidereal/content/station-wayfinding";
import { FACING_DIR } from "@sidereal/sim/station-floor-signs";
import {
  NEON_BOARD,
  SIGN_BOTTOM_M,
  SIGN_THICK_M,
  STATION_CUT_WALL_M,
  neonSize,
  overheadBox,
  signHalfDepth,
  stationNeons,
} from "@sidereal/sim/station-sign-shadow";
import { neonBoardPlace } from "../station-signs/overhead";
import { ROUTE_MAP } from "../station-signs/route-map";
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
/** What is this small on every side has all that is drawn within its box, not
 * only its triangles: nobody aims at one leaf of a fern. */
const LOOSE_M = 1.3;
/** What is drawn there may stand this much out of the shape that is known here:
 * the face of a wall before its door, the glass of a lift, a lit sign. */
const SLACK_M = { piece: 0.05, fixture: 0.15, door: 0.6, link: 0.3, sign: 0.2 };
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
  sort: keyof typeof SLACK_M;
  /** Height of the floor of its deck in the station. */
  floorM: number;
  /** Rooms it can be seen from. */
  rooms: readonly string[];
  /** Station frame, height from the floor of its deck. */
  at: readonly [x: number, y: number, z: number];
  turn: number;
  row: number;
  /** `open`: of a door that stands open only its frame is there. */
  shape(low: boolean, open?: boolean): StationThingShape;
  /** The wall that takes it away when it is cut, or that it is a part of. */
  wall?: Pick<StationSide, "normal" | "at">;
  /** Gone with its wall, instead of cut with it. */
  hung?: boolean;
  /** Metres from its middle to the seats, for a planter with seats round it. */
  seatsFromM?: number;
  door?: StationOpening;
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
  /** Heights of a ray are measured from here: the floor of the player's deck.
   * One also looks down into the halls of the decks below. */
  floorM: number;
}

const ROUND_PLANTER_M = 0.92,
  /** The ring of seats round the big tree, as a share of its width. */
  TREE_RING = 2.37 / 7.2;
/** What gets the outline: all of a thing, but of a planter only its seats. The
 * leaves over the soil would cut its line into shreds. */
export function outlinedIndices(
  { seatsFromM }: StationThing,
  { positions, indices }: StationThingShape,
) {
  if (!seatsFromM) return indices;
  const inside = (corner: number) =>
    Math.hypot(positions[corner * 3]!, positions[corner * 3 + 2]!) < seatsFromM;
  return indices.filter((_, i) => {
    const first = i - (i % 3);
    return !(
      inside(indices[first]!) &&
      inside(indices[first + 1]!) &&
      inside(indices[first + 2]!)
    );
  });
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

/** A little more than the box: what is drawn may stand on its edge. */
const EDGE_M = 0.05;
const within = ({ min, max }: StationThingShape, at: StationRayPoint) =>
  at.every((v, k) => v > min[k]! - EDGE_M && v < max[k]! + EDGE_M);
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
  const floorOf = (deck: number) => station.decks.get(deck)!.elevationM;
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
    const floorM = floorOf(room.deck);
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
            sort: "piece",
            floorM,
            rooms: [roomId],
            at: [at[0], at[1], z],
            turn,
            row,
            ...(wall && { wall, hung: true }),
            ...(kind === "planter.round" && { seatsFromM: ROUND_PLANTER_M }),
            shape: () =>
              shared(`piece:${kind}:${paint ?? ""}`, () =>
                shapeOf((sink) => dress(sink, sink, { row: alone })),
              ),
          },
        ];
      },
    );
  }
  const allDoors = stationDoorSigns(plan),
    allNeons = stationNeons(plan, allDoors),
    allOverhead = stationSigns(plan);

  function fixtures(roomId: string, row: number): StationThing[] {
    return plan.fixtures.flatMap((fixture) => {
      // Neon boards hang in the room in front of their shop; handled in `signs`.
      if (fixture.room !== roomId || fixture.kind === "neon") return [];
      const { id, kind, group, material } = fixture,
        wing = wingOf(fixture.wing),
        at = wingToStation(wing, fixture.at),
        given =
          stationFixtureSize(fixture) ??
          (kind === "route-map"
            ? (fixture.size ?? [5.8, 0.3, 4.4])
            : undefined),
        size = given ?? [1, 1, 1],
        draw = pieces.fixture[kind] ?? pieces.box,
        shape = () =>
          shared(
            `fixture:${kind}:${size.join()}:${group ?? ""}:${material ?? ""}`,
            () => {
              if (kind === "route-map")
                return shapeOf((sink) =>
                  sink.box(
                    "metal",
                    [-size[0] / 2, -size[1] / 2, ROUTE_MAP.foot],
                    [size[0] / 2, size[1] / 2, size[2]],
                  ),
                );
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
          sort: "fixture",
          floorM: floorOf(station.rooms.get(roomId)!.deck),
          rooms: [roomId],
          at: [at[0], at[1], fixture.raisedM ?? 0],
          turn: angle(wing.angleDeg + fixture.rotationDeg),
          row,
          ...(kind === "tree" && { seatsFromM: TREE_RING * size[0] }),
          shape,
        },
      ];
    });
  }
  function signs(roomId: string, row: number): StationThing[] {
    const planRoom = plan.rooms.find((r) => r.id === roomId);
    if (!planRoom) return [];
    const floorM = floorOf(planRoom.deck);
    const out: StationThing[] = [];
    for (const sign of allOverhead) {
      if (sign.room !== roomId) continue;
      for (const one of sign.second ? [sign, sign.second] : [sign]) {
        const { at, width, height } = overheadBox(one, planRoom.rect),
          [fx, fy] = FACING_DIR[one.across[0]],
          halfW = width / 2,
          halfD = signHalfDepth(height);
        out.push({
          id: stationThingId("sign", one.id),
          sort: "sign",
          floorM,
          rooms: [roomId],
          at: [at[0], at[1], SIGN_BOTTOM_M],
          turn: Math.atan2(-fx, fy),
          row,
          shape: () =>
            shared(
              `sign:overhead:${width.toFixed(2)}:${height.toFixed(2)}`,
              () =>
                shapeOf((sink) =>
                  sink.box(
                    "metal",
                    [-halfW, -halfD, 0],
                    [halfW, halfD, height],
                  ),
                ),
            ),
        });
      }
    }
    for (const { fixture, door } of allNeons) {
      if (door.from !== roomId) continue;
      const { width: neonW } = neonSize(fixture, door.name),
        whole = neonBoardPlace(
          door,
          neonW,
          planRoom.rect,
          false,
          STATION_CUT_WALL_M,
        ),
        cut = neonBoardPlace(
          door,
          neonW,
          planRoom.rect,
          true,
          STATION_CUT_WALL_M,
        ),
        [fx, fy] = FACING_DIR[door.facing],
        halfW = whole.width / 2,
        halfD = SIGN_THICK_M / 2 + 0.04;
      // Anchor at the whole board XY; when cut low, offset relative to whole.
      const dx = cut.at[0] - whole.at[0],
        dy = cut.at[1] - whole.at[1],
        turn = Math.atan2(-fx, fy),
        c = Math.cos(turn),
        s = Math.sin(turn),
        cutLocalX = dx * c + dy * s,
        cutLocalY = -dx * s + dy * c;
      out.push({
        id: stationThingId("fixture", fixture.id),
        sort: "fixture",
        floorM,
        rooms: [roomId],
        at: [whole.at[0], whole.at[1], 0],
        turn,
        row,
        wall: { at: door.at, normal: [-fx, -fy] },
        shape: (low) =>
          shared(
            `fixture:neon:${whole.width.toFixed(2)}:${low ? `${cutLocalX.toFixed(2)},${cutLocalY.toFixed(2)}` : "whole"}`,
            () =>
              shapeOf((sink) => {
                const bottom = low ? cut.bottom : whole.bottom,
                  ox = low ? cutLocalX : 0,
                  oy = low ? cutLocalY : 0;
                sink.box(
                  "metal",
                  [ox - halfW, oy - halfD, bottom],
                  [ox + halfW, oy + halfD, bottom + NEON_BOARD.height],
                );
              }),
          ),
      });
    }
    return out;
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
          sort: "door",
          floorM: floorOf(deck),
          rooms: rooms.filter((r) => r),
          at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0],
          turn: Math.atan2(b[1] - a[1], b[0] - a[0]),
          row,
          door: opening,
          wall: {
            at: a,
            normal: [-(b[1] - a[1]) / width, (b[0] - a[0]) / width],
          },
          shape: (low, open = false) =>
            shared(`door:${kind}:${width.toFixed(2)}:${low}:${open}`, () =>
              shapeOf(
                (sink) => {
                  const height = low ? STATION_CUT_M : top;
                  if (kind === "counter") pieces.counter(sink, { width });
                  else if (!open)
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
          sort: "link",
          floorM: floorOf(deck),
          rooms: [roomId],
          at: [x, y, 0],
          turn: angle(wingOf(spec.wing).angleDeg),
          row,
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
    if (!roomAvailable(plan, roomId)) return [];
    let list = lists.get(roomId);
    if (!list) {
      const room = station.rooms.get(roomId);
      if (room) {
        const row = stationRoomRow(plan, room);
        list = [
          ...furniture(roomId, row),
          ...fixtures(roomId, row),
          ...signs(roomId, row),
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
    const shape = thing.shape(
      low,
      !!thing.door && look.open.has(thing.door.id),
    );
    // Some fixtures have no model here, for example hanging signs.
    return shape.indices.length ? shape : undefined;
  };
  /** How far a thing reaches from its place over the floor, at its largest. */
  const reaches = new Map<StationThing, number>();
  const reachOf = (thing: StationThing) => {
    let reach = reaches.get(thing);
    if (reach === undefined) {
      const { min, max } = thing.shape(false);
      reach = Math.hypot(
        Math.max(-min[0], max[0], 0),
        Math.max(-min[2], max[2], 0),
      );
      reaches.set(thing, reach);
    }
    return reach;
  };
  /** Calls `each` for what a ray comes near to over the floor, until it says
   * true. The distance is asked first: it is the cheap way out for nearly all. */
  function around(
    [x, y]: StationRayPoint,
    [dx, dy]: StationRayPoint,
    look: StationThingLook,
    each: (thing: StationThing, shape: StationThingShape) => boolean | void,
    nearM = Infinity,
  ) {
    const flat = Math.hypot(dx, dy) || 1,
      [px, py] = look.player;
    for (const room of look.rooms)
      for (const thing of of(room)) {
        const [tx, ty] = thing.at,
          reach = reachOf(thing);
        if (
          Math.abs((tx - x) * dy - (ty - y) * dx) > reach * flat ||
          (nearM < Infinity &&
            (thing.floorM !== look.floorM ||
              Math.hypot(tx - px, ty - py) > nearM + reach))
        )
          continue;
        const shape = shown(thing, look);
        if (shape && each(thing, shape)) return true;
      }
    return false;
  }
  /** A ray in the own frame of a thing. */
  function local(
    { at: [px, py, pz], turn, floorM }: StationThing,
    [x, y, z]: StationRayPoint,
    [dx, dy, dz]: StationRayPoint,
    look: StationThingLook,
  ) {
    const c = Math.cos(turn),
      s = Math.sin(turn),
      [ox, oy] = [x - px, y - py],
      up = z + look.floorM - floorM - pz;
    return {
      o: [ox * c + oy * s, up, ox * s - oy * c] as StationRayPoint,
      d: [dx * c + dy * s, dz, dx * s - dy * c] as StationRayPoint,
    };
  }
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
          if (thing.door)
            for (const open of [false, true])
              for (const low of [false, true]) thing.shape(low, open);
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
    /** Whether the ray comes by something that `asked` says yes to, no farther
     * than `nearM` from the player. Only boxes, so this costs next to nothing. */
    passes(
      from: StationRayPoint,
      along: StationRayPoint,
      look: StationThingLook,
      nearM: number,
      asked: (id: string) => boolean,
    ) {
      return around(
        from,
        along,
        look,
        (thing, shape) => {
          const { o, d } = local(thing, from, along, look);
          return enter(shape, o, d) < Infinity && asked(thing.id);
        },
        nearM,
      );
    },
    /**
     * The first thing on a ray in the station frame that is in the picture.
     * `seen`: the way to the first solid surface that is drawn there. What lies
     * behind that is hidden, and what has nothing drawn there is not meant.
     */
    pick(
      from: StationRayPoint,
      along: StationRayPoint,
      look: StationThingLook,
      seen = Infinity,
    ): StationThingHit | undefined {
      let best: StationThingHit | undefined,
        loose: StationThingHit | undefined,
        pane: StationThingHit | undefined;
      around(from, along, look, (thing, shape) => {
        const { o, d } = local(thing, from, along, look),
          near = enter(shape, o, d),
          drawn: StationRayPoint = [
            o[0] + d[0] * seen,
            o[1] + d[1] * seen,
            o[2] + d[2] * seen,
          ],
          most = Math.min(seen + SLACK_M[thing.sort], best?.at ?? Infinity);
        if (near >= most) return;
        const at = strike(shape, o, d);
        // One points through a window, and at it only where nothing is behind.
        if (at < most && thing.door?.kind === "window") pane = { thing, at };
        else if (at < most) best = { thing, at };
        else if (
          // What is drawn there is a little beside its own triangles: leaves
          // that move, the cabin of a lift. Only that has a floor of its own.
          seen < (loose?.at ?? Infinity) &&
          (thing.sort === "link" ||
            (drawn[1] > EDGE_M &&
              shape.max.every((v, k) => v - shape.min[k]! < LOOSE_M))) &&
          within(shape, drawn)
        )
          loose = { thing, at: seen };
      });
      return best ?? loose ?? pane;
    },
    /** For measuring: kinds that were drawn so far. */
    stats: () => ({ shapes: shapes.size, things: byId.size }),
  };
}
export type StationThings = ReturnType<typeof createStationThings>;
