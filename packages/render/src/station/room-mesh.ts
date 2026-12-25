/** Builds the meshes of one room from the pieces. */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import {
  stationFurnishWalls,
  type StationFurnishWall,
} from "@sidereal/content/station-furnish";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import { ARMOURY_ROOM, armourySpare } from "@sidereal/sim/station-armoury";
import { STATION_CHANNEL, stationChannel } from "@sidereal/sim/station-channel";
import { berthFrame } from "@sidereal/sim/station-docking";
import {
  stationDeckElevation,
  stationFixtureSize,
  wingToStation,
  type CompiledStation,
  type StationOpening,
} from "@sidereal/sim/station-structure";
import { wallPrintsOf } from "@sidereal/sim/station-wall-signs";
import {
  createStationFurniture,
  type StationFurniture,
  type StationFurnitureItem,
} from "./furniture";
import { createInsetNativeBatches } from "../inset-native-batches";
import { setMeshRole, type MeshRole } from "../mesh-roles";
import {
  createStationGeometry,
  type StationGeometry,
  type StationLight,
} from "./geometry";
import { stationGlowCards } from "./glow-cards";
import {
  stationRoomLayout,
  stationRoomStyle,
  stationSeed,
  type StationRoomStyle,
  type StationSide,
} from "./layout";
import { stationCargoBay } from "./cargo-bay-place";
import { stationRoomRow, type StationMaterials } from "./materials";
import {
  STATION_CUT_M,
  STATION_OPENING_HEIGHT_M,
  type StationPieceSet,
  type StationFloorSpec,
} from "./pieces";

/** Same bit as cabin-lighting: lit by the deck's own light, not by the sun. */
const COVERED = 0x10000000;

/** Openings with leaves that slide. */
export const STATION_LEAF_KINDS = new Set<StationOpening["kind"]>([
  "sliding",
  "glass",
  "staff",
  "cargo",
  "blast",
  "airlock",
  "berth",
]);

/** How much of the deck's even light a room keeps beside its own lamps. */
const AMBIENT: Record<StationRoomStyle, number> = {
  public: 0.52,
  medical: 0.62,
  garden: 0.55,
  bay: 0.42,
  works: 0.42,
};
/**
 * The ceiling is not drawn, but its lamps are felt: pools of light in rows, this
 * far apart and this strong. `tint` is the share of the room's own lamp colour.
 */
const CEILING: Record<
  StationRoomStyle,
  { step: number; watts: number; tint: number }
> = {
  public: { step: 8, watts: 26, tint: 0.35 },
  medical: { step: 6, watts: 12, tint: 0.2 },
  garden: { step: 8, watts: 16, tint: 0.3 },
  bay: { step: 12, watts: 34, tint: 0.4 },
  works: { step: 8, watts: 34, tint: 0.45 },
};

/** A hall behind glass, seen from space: less sun and warm lamps, so that it
 * matches the stage set that stands there from afar. A bay is lit by the sun. */
const BEHIND_GLASS = {
  ambient: 0.45,
  step: 5,
  watts: 58,
  color: [1, 0.74, 0.44] as [number, number, number],
} as const;

/** Height of the lamps that are not drawn. */
const CEILING_M = 3.5;
/** Walls stand this much further along their line than the plan says, and those
 * that run north and south also higher where they are cut low: where two walls
 * meet in a corner, the ends of one would lie in the planes of the other. Not 1 to 3 mm: there are the
 * jambs of the doors. */
const CORNER_M = { along: 0.0035, up: 0.0015 };

export interface StationRoomView {
  id: string;
  /** Station frame, at the floor of the room. Other parts hang on this. */
  node: TransformNode;
  furniture: StationFurniture;
  sides: {
    side: StationSide;
    full: Mesh[];
    low: Mesh[];
    /** Cards for the lamps of each state of the wall, station frame. */
    fullGlow: Float32Array;
    lowGlow: Float32Array;
  }[];
  /** The same for everything that does not change with the camera. */
  glow: Float32Array;
  triangles: number;
  /** Repacks per-room static batches after visibility, wall-cut, or furniture LOD changes. */
  syncBatches(): void;
}

const wingOf = (plan: StationPlan, id: string) =>
  plan.wings.find((wing) => wing.id === id)!;

/** Walls and doors on the edges of one floor, in the floor's own metres. */
function wallsOfFloor(
  sides: readonly StationSide[],
  a: StationPoint,
  b: StationPoint,
  d: StationPoint,
) {
  const w = Math.hypot(b[0] - a[0], b[1] - a[1]),
    h = Math.hypot(d[0] - a[0], d[1] - a[1]),
    ux = [(b[0] - a[0]) / w, (b[1] - a[1]) / w] as const,
    uy = [(d[0] - a[0]) / h, (d[1] - a[1]) / h] as const,
    out: NonNullable<StationFloorSpec["walls"]>[number][] = [];
  for (const { turn, walls, openings } of sides)
    for (const { from, length, door } of [
      ...walls
        .filter(({ wall }) => /^(wall|hull|glass)$/.test(wall.kind))
        .map(({ from, length }) => ({ from, length, door: false })),
      ...openings.map(({ at, width }) => ({
        from: [
          at[0] - (Math.cos(turn) * width) / 2,
          at[1] - (Math.sin(turn) * width) / 2,
        ],
        length: width,
        door: true,
      })),
    ]) {
      const local = (at: number): [number, number] => {
          const x = from[0]! + Math.cos(turn) * at - a[0],
            y = from[1]! + Math.sin(turn) * at - a[1];
          return [x * ux[0] + y * ux[1], x * uy[0] + y * uy[1]];
        },
        [p, q] = [local(0), local(length)],
        on = (v: number, line: number) => Math.abs(v - line) < 0.02,
        add = (side: 0 | 1 | 2 | 3, s: number, t: number, most: number) => {
          const [lo, hi] = [
            Math.max(0, Math.min(s, t)),
            Math.min(most, Math.max(s, t)),
          ];
          if (hi - lo > 0.5) out.push({ side, from: lo, to: hi, door });
        };
      if (on(p[1], 0) && on(q[1], 0)) add(0, p[0], q[0], w);
      if (on(p[0], w) && on(q[0], w)) add(1, p[1], q[1], h);
      if (on(p[1], h) && on(q[1], h)) add(2, w - p[0], w - q[0], w);
      if (on(p[0], 0) && on(q[0], 0)) add(3, h - p[1], h - q[1], h);
    }
  return out;
}

/** The channel of the berth in this bay, in the floor's own metres. */
function channelOfFloor(
  plan: CompiledStation["plan"],
  roomId: string,
  a: StationPoint,
  b: StationPoint,
  d: StationPoint,
): StationFloorSpec["channel"] {
  const berth = plan.berths.find(({ room }) => room === roomId),
    channel = berth && stationChannel(plan, berth);
  if (!channel) return undefined;
  const { at, along, out } = berthFrame(plan, berth),
    on = (end: StationPoint, x: number, y: number) =>
      ((x - a[0]) * (end[0] - a[0]) + (y - a[1]) * (end[1] - a[1])) /
      Math.hypot(end[0] - a[0], end[1] - a[1]),
    [p, q] = (
      [
        [channel.sides[0], 0],
        [channel.sides[1], channel.rows * STATION_CHANNEL.rowM],
      ] as const
    ).map(([u, v]) => {
      const x = at[0] + along[0] * u - out[0] * v,
        y = at[1] + along[1] * u - out[1] * v;
      return [on(b, x, y), on(d, x, y)] as const;
    }) as [readonly [number, number], readonly [number, number]];
  return [
    Math.min(p[0], q[0]),
    Math.min(p[1], q[1]),
    Math.max(p[0], q[0]),
    Math.max(p[1], q[1]),
  ];
}

const WALL_ANGLE = { s: 0, e: 90, n: 180, w: 270 } as const;
/** The side of a room that a piece on one of its walls hangs on. */
export function stationSideOfWall(
  sides: readonly StationSide[],
  wall: StationFurnishWall,
  wingTurn: number,
  at: StationPoint,
) {
  // Seen from inside, the south wall runs east.
  const turn = wingTurn + (WALL_ANGLE[wall] * Math.PI) / 180;
  const off = (side: StationSide) =>
    Math.abs(
      (at[0] - side.at[0]) * side.normal[0] +
        (at[1] - side.at[1]) * side.normal[1],
    );
  const [nearest] = sides
    .filter(
      (side) =>
        Math.cos(side.turn - turn) > 0.99 &&
        side.walls.some(({ wall: { kind } }) => /^(wall|hull)$/.test(kind)),
    )
    .sort((a, b) => off(a) - off(b));
  return nearest && off(nearest) < 1 ? nearest : undefined;
}

/** Where the code of the room is printed on a wall, in metres along it: there it
 * stays flat, or a pilaster or a vent would hide the letters. */
function printsOnWall(
  { plan, furnish }: CompiledStation,
  roomId: string,
  { normal, turn }: StationSide,
  from: StationPoint,
  length: number,
): [number, number][] {
  const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
  return wallPrintsOf(plan, furnish).flatMap((print): [number, number][] => {
    if (print.room !== roomId) return [];
    const [x, y] = wingToStation(wingOf(plan, print.wing), print.at),
      off = (x - from[0]) * normal[0] + (y - from[1]) * normal[1],
      along = (x - from[0]) * dx + (y - from[1]) * dy,
      half = print.width / 2 + 0.1;
    return Math.abs(off) < 0.05 && along + half > 0 && along - half < length
      ? [[along - half, along + half]]
      : [];
  });
}

type RoomParts = [
  scene: Scene,
  parent: TransformNode,
  station: CompiledStation,
  roomId: string,
  pieces: StationPieceSet,
  materials: StationMaterials,
  /** Seen from space through glass: lit from outside, its doors shut, whole
   * walls only. */
  fromSpace?: boolean,
];
export function createStationRoom(...parts: RoomParts) {
  const steps = stationRoomSteps(...parts);
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}
/** The same in small steps, for a room that nobody sees yet. Its node is there
 * from the first step; the caller hides it, and disposes it to give up. */
export function* stationRoomSteps(
  scene: Scene,
  parent: TransformNode,
  station: CompiledStation,
  roomId: string,
  pieces: StationPieceSet,
  materials: StationMaterials,
  fromSpace = false,
): Generator<TransformNode, StationRoomView | undefined> {
  const layout = stationRoomLayout(station, roomId);
  if (!layout) return undefined;
  const { room } = layout,
    { plan } = station,
    deck = station.decks.get(room.deck)!,
    row = stationRoomRow(plan, room),
    height = plan.clearHeightM,
    behindGlass = fromSpace && room.kind !== "bay",
    look = (at: StationPoint) => ({
      seed: stationSeed(roomId, Math.round(at[0]), Math.round(at[1])),
      style: stationRoomStyle(room),
      factionId: room.factionId,
    });
  const node = new TransformNode(`station-room:${roomId}`, scene);
  node.parent = parent;
  node.position.y = layout.elevationM;
  let triangles = 0;
  const lights: StationLight[] = [],
    lampsOf = (geometry: StationGeometry) => {
      for (const { at, watts, slot, row } of geometry.lamps)
        lights.push({ at, watts, color: materials.lampColor(slot, row) });
    };
  const finish = (
    geometry: ReturnType<typeof createStationGeometry>,
    name: string,
    role: MeshRole,
    material = materials.solid,
  ) => {
    // From space the sun lights a room as well.
    geometry.light(
      lights,
      fromSpace
        ? behindGlass
          ? BEHIND_GLASS.ambient
          : 1
        : AMBIENT[stationRoomStyle(room)],
      !fromSpace,
    );
    const meshes = geometry.buildParts(
      `station:${roomId}:${name}`,
      scene,
      turnOf(room.wing),
    );
    triangles += geometry.triangles;
    for (const mesh of meshes) {
      mesh.parent = node;
      mesh.material = material;
      if (!fromSpace) mesh.layerMask |= COVERED;
      mesh.receiveShadows = false;
      setMeshRole(mesh, role);
    }
    return meshes;
  };

  const glowOf = (geometry: StationGeometry) =>
    stationGlowCards(geometry.glows, materials.lampColor, layout.elevationM);
  const base = createStationGeometry(row);
  const turnOf = (wing: string) =>
    ((plan.wings.find(({ id }) => id === wing)?.angleDeg ?? 0) * Math.PI) / 180;
  for (const floor of layout.room.drawnFloors) {
    // Floors are rectangles of the wing grid, or a joint's own small shape.
    const a = floor[0]!,
      b = floor[1]!,
      d = floor[floor.length - 1]!;
    if (floor.length !== 4 || roomId.startsWith("joint:")) {
      base.plate("metal", floor, 0, 0.7);
      continue;
    }
    const sink = base.at(a[0], a[1], 0, Math.atan2(b[1] - a[1], b[0] - a[0])),
      size = {
        w: Math.hypot(b[0] - a[0], b[1] - a[1]),
        d: Math.hypot(d[0] - a[0], d[1] - a[1]),
      };
    pieces.floor(sink, {
      ...size,
      bay: room.kind === "bay",
      walls: wallsOfFloor(layout.sides, a, b, d),
      channel: channelOfFloor(plan, roomId, a, b, d),
      // Many doors: people pass through here on their way.
      street:
        deck.openings.filter(({ rooms }) => rooms.includes(roomId)).length > 3,
      ...look(a),
    });
    if (fromSpace && !behindGlass) continue;
    const { tint } = CEILING[stationRoomStyle(room)],
      { step, watts } = behindGlass
        ? BEHIND_GLASS
        : CEILING[stationRoomStyle(room)],
      own = materials.lampColor("emit_b", row),
      color = behindGlass
        ? BEHIND_GLASS.color
        : (own.map((v) => 1 + (v - 1) * tint) as [number, number, number]),
      [nx, ny] = [size.w, size.d].map((n) =>
        Math.max(1, Math.round(n / step)),
      ) as [number, number];
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++) {
        const [u, v] = [(i + 0.5) / nx, (j + 0.5) / ny];
        lights.push({
          at: [
            a[0] + (b[0] - a[0]) * u + (d[0] - a[0]) * v,
            CEILING_M,
            -(a[1] + (b[1] - a[1]) * u + (d[1] - a[1]) * v),
          ],
          watts,
          color,
        });
      }
  }
  yield node;
  const curtains = createStationGeometry(row);
  for (const side of layout.sides)
    for (const { from, length, wall } of side.walls) {
      const sink = base.at(from[0], from[1], 0, side.turn);
      if (wall.kind === "rail" && room.kind !== "void") {
        // The lip lies over the edge of the floor, never in the floor's plane,
        // and where two of them cross at a corner one is on top.
        const edge = sink.at(
          0,
          0,
          Math.abs(Math.cos(side.turn)) > 0.7 ? 0.004 : 0.007,
        );
        pieces.railing(edge, { length });
        pieces.voidEdge(edge, { length });
      }
      const cargo =
        wall.kind === "curtain" && stationCargoBay(station, roomId, side, from);
      if (cargo) pieces.cargoBay(sink, { ...cargo, length, part: "floor" });
      else if (wall.kind === "curtain") {
        // Covers of a channel lie there and move.
        if (
          !plan.berths.some((b) => b.room === roomId && stationChannel(plan, b))
        )
          pieces.bayMouth(sink, { length });
        // Its ends stay clear of the ends of the walls.
        pieces.curtain(
          curtains.at(from[0], from[1], 0, side.turn).at(0.005, 0),
          { length: length - 0.01, height },
        );
      }
    }
  for (const area of deck.links) {
    if (area.room !== roomId) continue;
    const spec = plan.links.find(({ id }) => id === area.id)!,
      floors = spec.stops.map((stop) => stationDeckElevation(plan, stop.deck)),
      origin = area.polygon[0]!;
    pieces.link[spec.kind](
      base.at(origin[0], origin[1], 0, turnOf(spec.wing)),
      {
        w: spec.rect[2] - spec.rect[0],
        d: spec.rect[3] - spec.rect[1],
        from: Math.min(...floors),
        to: Math.max(...floors),
        at: layout.elevationM,
        of: { plan, id: area.id, deck: deck.deck, station },
      },
    );
  }
  const items: StationFurnitureItem[] = [];
  for (const fixture of plan.fixtures) {
    if (fixture.room !== roomId) continue;
    const at = wingToStation(wingOf(plan, fixture.wing), fixture.at),
      turn = turnOf(fixture.wing) + (fixture.rotationDeg * Math.PI) / 180,
      { id, kind, group, material, raisedM = 0 } = fixture,
      size = stationFixtureSize(fixture) ?? [1, 1, 1],
      piece = pieces.fixture[kind] ?? pieces.box;
    items.push({
      at,
      draw: (solid, _clear, far) =>
        piece(solid.at(at[0], at[1], raisedM, turn), {
          id,
          kind,
          size,
          group,
          material,
          far,
        }),
    });
  }
  /** What hangs on a wall is drawn with it, so it goes when the wall is cut. */
  const hung = new Map<StationSide, StationFurnitureItem[]>();
  const { dress } = pieces;
  if (dress) {
    const wing = wingOf(plan, room.wing),
      [x, y] = wingToStation(wing, [0, 0]),
      turn = turnOf(room.wing),
      free = new Set(
        roomId === ARMOURY_ROOM
          ? armourySpare(station).map(({ at }) => at.join())
          : [],
      ),
      wallOf = stationFurnishWalls(station.furnish, roomId);
    for (const [index, row] of (
      station.furnish?.rooms[roomId] ?? []
    ).entries()) {
      const item: StationFurnitureItem = {
          at: wingToStation(wing, [row[1], row[2]]),
          draw: (solid, clear, far) =>
            dress(solid.at(x, y, 0, turn), clear.at(x, y, 0, turn), {
              row,
              // A hundred stands in one room: the simple one does.
              far:
                far || (roomId === ARMOURY_ROOM && row[0] === "stand.armour"),
              free: free.has(`${row[1]},${row[2]}`),
            }),
        },
        wall = wallOf.get(index),
        side =
          wall &&
          !fromSpace &&
          stationSideOfWall(layout.sides, wall, turn, item.at);
      if (side) hung.set(side, [...(hung.get(side) ?? []), item]);
      else items.push(item);
    }
  }
  // From space everything is far, and one mesh with the floor.
  const glass = createStationGeometry(row);
  if (fromSpace) for (const { draw } of items) draw(base, glass, true);
  yield node;
  const furniture = yield* createStationFurniture(
    node,
    fromSpace ? [] : items,
    row,
    lampsOf,
    (geometry, name, clear) =>
      clear
        ? finish(geometry, name, "effect", materials.clear)
        : finish(geometry, name, "floor"),
    glowOf,
  );
  const drawSide = (side: StationSide, low: boolean) => {
    const solid = createStationGeometry(row),
      clear = createStationGeometry(row),
      across = Math.abs(Math.sin(side.turn)) > 0.5,
      dx = across ? 0 : CORNER_M.along,
      dy = across ? CORNER_M.along : 0,
      up = across && low ? CORNER_M.up : 0;
    for (const { from, length, wall } of side.walls)
      if (wall.glass) {
        pieces.windowWall(solid.at(from[0] + dx, from[1] + dy, up, side.turn), {
          length,
          height,
          low,
          outer: true,
          ...look(from),
        });
        if (!low && !fromSpace)
          pieces.pane(
            clear.at(from[0], from[1], 0, side.turn).at(length / 2, 0),
            { width: length, from: 0.95, to: height - 0.5 },
          );
      } else if (wall.kind === "wall" || wall.kind === "hull")
        pieces.wall(solid.at(from[0] + dx, from[1] + dy, up, side.turn), {
          length,
          height,
          low,
          outer: wall.kind === "hull",
          plain: printsOnWall(station, roomId, side, from, length),
          ...look(from),
        });
    for (const { from, length, wall } of side.walls) {
      const cargo =
        !low &&
        wall.kind === "curtain" &&
        stationCargoBay(station, roomId, side, from);
      if (!cargo) continue;
      const spec = { ...cargo, length, part: "frame" } as const;
      pieces.cargoBay(solid.at(from[0], from[1], 0, side.turn), spec);
      pieces.cargoBay(clear.at(from[0], from[1], 0, side.turn), {
        ...spec,
        clear: true,
      });
    }
    for (const { at, width, opening } of side.openings) {
      const sink = solid.at(at[0] + dx, at[1] + dy, 0, side.turn),
        top = STATION_OPENING_HEIGHT_M[opening.kind];
      pieces.opening(sink, {
        width,
        height: top,
        wallHeight: height,
        kind: opening.kind,
        low,
      });
      // Both rooms draw the whole counter, as each may be seen without the
      // other; that of the second lies a little inside the first.
      if (opening.kind === "counter")
        pieces.counter(sink, { width, inner: opening.rooms[0] !== roomId });
      if (fromSpace && STATION_LEAF_KINDS.has(opening.kind))
        for (const leaf of [
          sink.at(-width / 2, 0),
          sink.at(width / 2, 0, 0, Math.PI),
        ])
          pieces.doorLeaf(leaf, {
            width: width / 2,
            height: top,
            kind: opening.kind as "sliding",
          });
      if (!low && opening.kind === "window")
        pieces.pane(clear.at(at[0], at[1], 0, side.turn), {
          width,
          from: STATION_CUT_M,
          to: top,
        });
    }
    for (const corner of side.posts)
      pieces.wallPost(solid.at(corner[0], corner[1], 0, side.turn), {
        height,
        low,
      });
    if (!low) {
      for (const { draw } of hung.get(side) ?? []) draw(solid, clear, false);
      lampsOf(solid);
    }
    const name = `${low ? "low" : "full"}:${Math.round((side.turn * 180) / Math.PI)}:${side.at.map((v) => v.toFixed(1)).join()}`;
    return () => ({
      meshes: [
        ...finish(solid, name, "wall"),
        ...finish(clear, `${name}:glass`, "effect", materials.clear),
      ],
      glow: glowOf(solid),
    });
  };
  // First everything is laid out, so that each mesh knows all lamps around it.
  const drawn: {
    side: StationSide;
    full: ReturnType<typeof drawSide>;
    low?: ReturnType<typeof drawSide>;
  }[] = [];
  for (const side of layout.sides) {
    if (
      !side.openings.length &&
      !side.walls.some(
        ({ wall, from }) =>
          wall.kind === "wall" ||
          wall.kind === "hull" ||
          (wall.kind === "curtain" &&
            stationCargoBay(station, roomId, side, from)),
      )
    )
      continue;
    drawn.push({
      side,
      full: drawSide(side, false),
      low: fromSpace ? undefined : drawSide(side, true),
    });
    yield node;
  }
  lampsOf(base);
  const floorMeshes = finish(base, "floor", "floor");
  yield node;
  finish(curtains, "curtain", "effect", materials.clear);
  finish(glass, "furniture:glass", "effect", materials.clear);
  const furnished = yield* furniture(),
    sides: StationRoomView["sides"] = [];
  for (const { side, full, low } of drawn) {
    yield node;
    const whole = full(),
      cut = low?.();
    for (const mesh of cut?.meshes ?? []) mesh.setEnabled(false);
    sides.push({
      side,
      full: whole.meshes,
      low: cut?.meshes ?? [],
      fullGlow: whole.glow,
      lowGlow: cut?.glow ?? new Float32Array(),
    });
  }
  const batchOpts = {
    allowUnidentified: true,
    namePrefix: `station-room-batch:${roomId}`,
    manualUpdate: true,
    tileSizeM: 16,
  } as const;
  const wallBatch = fromSpace
    ? undefined
    : createInsetNativeBatches(
        scene,
        node,
        sides.flatMap(({ full, low }) => [...full, ...low]),
        batchOpts,
      );
  let floorGen = furnished.generation();
  let floorBatch = fromSpace
    ? undefined
    : createInsetNativeBatches(
        scene,
        node,
        [...floorMeshes, ...furnished.meshes()],
        batchOpts,
      );
  node.onDisposeObservable.addOnce(() => {
    wallBatch?.dispose();
    floorBatch?.dispose();
  });
  return {
    id: roomId,
    node,
    furniture: furnished,
    sides,
    glow: glowOf(base),
    triangles,
    syncBatches() {
      if (fromSpace) return;
      const gen = furnished.generation();
      if (gen !== floorGen) {
        floorGen = gen;
        floorBatch?.dispose();
        floorBatch = createInsetNativeBatches(
          scene,
          node,
          [...floorMeshes, ...furnished.meshes()],
          batchOpts,
        );
      } else {
        floorBatch?.update();
      }
      wallBatch?.update();
    },
  };
}
/** The middle of a room, station frame. */
export function stationRoomCenter(
  station: CompiledStation,
  roomId: string,
): StationPoint | undefined {
  const room = station.rooms.get(roomId);
  if (!room) return undefined;
  const n = room.polygon.length;
  return room.polygon.reduce<StationPoint>(
    ([x, y], p) => [x + p[0] / n, y + p[1] / n],
    [0, 0],
  );
}
