import { markFloor } from "./floor-contact";
/** Builds the meshes of one room from the pieces. */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import {
  stationDrawRows,
  stationFurnishWalls,
  type StationFurnishWall,
} from "@sidereal/content/station-furnish";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import {
  isBehindGlass,
  stationScreens,
} from "@sidereal/content/station-screens";
import { SCREEN_GLASS } from "@sidereal/content/station-screen-glass";
import { ARMOURY_ROOM, armourySpare } from "@sidereal/sim/station-armoury";
import { berthFrame } from "@sidereal/sim/station-docking";
import {
  stationDeckElevation,
  stationFixtureSize,
  wingToStation,
  type CompiledStation,
  type StationOpening,
} from "@sidereal/sim/station-structure";
import { stationHolders } from "@sidereal/sim/station-holders";
import { padRect } from "@sidereal/sim/station-pad";
import {
  type WallPrint,
  wallPrintSteps,
} from "@sidereal/sim/station-wall-signs";
import {
  layStationFurniture,
  type StationFurniture,
  type StationFurnitureAdded,
  type StationFurnitureItem,
} from "./furniture";
import { drawPipeEnd, pipeEnds } from "../station-furnish/pipe-ends";
import { overheadRows } from "../gantry-rows";
import { finishSteps, pausing } from "../steps";
import { setMeshRole, type MeshRole } from "../mesh-roles";
import {
  LAMP_REACH_M,
  createStationGeometry,
  type StationGeometry,
} from "./geometry";
import {
  stationLightGridSteps,
  type StationGeometryOptions,
  type StationGlow,
  type StationLamp,
  type StationLight,
  type StationLightGrid,
  type StationSink,
  type StationWallCullPlane,
} from "./geometry-core";
import {
  COVERED,
  drawnPieces,
  nextRoomNumber,
  roomBatchSteps,
  type DrawnPiece,
  type RoomBatches,
  type RoomBatchGroup,
  type RoomPiece,
} from "./room-batches";
import { createStationDrawing, type StationDrawing } from "./room-drawing";
import { createRoomStore, type RoomJob } from "./room-job";
import { roomNumbers, type RoomPace } from "./room-worker-client";
import { beyondFrame } from "@sidereal/sim/station-walls";
import { lampShadow, type LampWall } from "../lamp-walls";
import { stationFloorShade, type StationFloorShade } from "./floor-shade";
import { stationGlowCards } from "./glow-cards";
import {
  STATION_LEAF_KINDS,
  stationRoomLayout,
  stationHallFloor,
  stationRoomStyle,
  stationSeed,
  LOW_FRAME_M,
  stationFrameM,
  stationSideParts,
  type StationCorner,
  type StationFrameCorner,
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
/** Half the foot of a rib. */
const RIB_HALF_M = 0.22;
/** Pieces of the furnishing that one walks below. */
const DECK_ON_LEGS = /^(gantry|walkway|crane)\./;

export interface StationRoomView {
  id: string;
  /** Station frame, at the floor of the room. Other parts hang on this. */
  node: TransformNode;
  furniture: StationFurniture;
  sides: {
    side: StationSide;
    full: RoomPiece[];
    low: RoomPiece[];
    /** Cards for the lamps of each state of the wall, station frame. */
    fullGlow: Float32Array;
    lowGlow: Float32Array;
  }[];
  /** Their posts: low only where both sides that meet there are low. */
  corners: {
    /** Places in the list of the sides. */
    sides: number[];
    full: RoomPiece[];
    low: RoomPiece[];
    fullGlow: Float32Array;
    lowGlow: Float32Array;
  }[];
  /** The same for everything that does not change with the camera. */
  glow: Float32Array;
  triangles: number;
  /** Laid over the floor; the rooms in view share one mesh. */
  shade?: StationFloorShade;
  /** Tells the room's batches what is shown now, after a change of walls or furniture. */
  syncBatches(): void;
  /** Whether walls and floor currently use near (LOD 0) detail. */
  structureNear: boolean;
  /**
   * Walls and floor near (LOD 0) or far (LOD 1), and full detail for the
   * furniture round the player, in small steps. The room stays as it is until
   * the last step, which puts all that is new in its place. Undefined: it has
   * all of that already.
   */
  detail(
    near: boolean,
    player: StationPoint,
    own: boolean,
    pace?: RoomPace,
  ): Generator<void, void> | undefined;
}

type Shell = Pick<StationRoomView, "sides" | "corners">;
const cornerIsLow = (
  { sides }: StationRoomView["corners"][number],
  low: (side: number) => boolean | undefined,
) => sides.every((side) => low(side));
/** Shows each wall of a room cut low or whole, and the posts between them. */
export function showStationWalls(
  { sides, corners }: Shell,
  low: (side: number) => boolean | undefined,
) {
  const show = (
    { full, low }: { full: RoomPiece[]; low: RoomPiece[] },
    cut: boolean,
  ) => {
    for (const piece of full) piece.setEnabled(!cut);
    for (const piece of low) piece.setEnabled(cut);
  };
  sides.forEach((side, i) => show(side, !!low(i)));
  for (const corner of corners) show(corner, cornerIsLow(corner, low));
}
/** The cards for the lamps of the walls and posts that `showStationWalls` shows. */
export const stationWallGlows = (
  { sides, corners }: Shell,
  low: (side: number) => boolean | undefined = () => false,
) => [
  ...sides.map(({ fullGlow, lowGlow }, i) => (low(i) ? lowGlow : fullGlow)),
  ...corners.map((corner) =>
    cornerIsLow(corner, low) ? corner.lowGlow : corner.fullGlow,
  ),
];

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

/** The landing pad of this room in the floor's own metres: the opening over it
 * in its bay, or the place where it comes down in its hangar. */
function padOfFloor(
  plan: CompiledStation["plan"],
  roomId: string,
  a: StationPoint,
  b: StationPoint,
  d: StationPoint,
): Pick<StationFloorSpec, "hole" | "landing"> {
  const berth = plan.berths.find(
      ({ room, hangar }) => room === roomId || hangar === roomId,
    ),
    pad = berth?.kind === "pad" && padRect(plan, berth);
  if (!pad) return {};
  const wing = wingOf(plan, berth.wing),
    ends = [
      wingToStation(wing, [pad[0], pad[1]]),
      wingToStation(wing, [pad[2], pad[3]]),
    ],
    on = (end: StationPoint, [x, y]: StationPoint) =>
      ((x - a[0]) * (end[0] - a[0]) + (y - a[1]) * (end[1] - a[1])) /
      Math.hypot(end[0] - a[0], end[1] - a[1]),
    [us, vs] = [b, d].map((end) => ends.map((p) => on(end, p))),
    rect = [
      Math.min(...us!),
      Math.min(...vs!),
      Math.max(...us!),
      Math.max(...vs!),
    ] as const;
  return berth.room === roomId
    ? { hole: rect }
    : { landing: { rect, name: berth.id, size: berth.maxClass } };
}

const WALL_ANGLE = { s: 0, e: 90, n: 180, w: 270 } as const;
/** The largest rectangle of a passage between two wings that lies along its walls. The first and the
 * third side of the passage are its mouths. */
export function plankedPart(floor: readonly StationPoint[]): {
  at: StationPoint;
  turn: number;
  w: number;
  d: number;
} {
  const [p0, p1, p2, p3] = floor as [
      StationPoint,
      StationPoint,
      StationPoint,
      StationPoint,
    ],
    along: StationPoint = [
      p3[0] - p0[0] + p2[0] - p1[0],
      p3[1] - p0[1] + p2[1] - p1[1],
    ],
    long = Math.hypot(...along),
    [vx, vy] = [along[0] / long, along[1] / long],
    // To the right of the way: from the first wall to the second.
    [ux, uy] = [vy, -vx],
    x = (p: StationPoint) => p[0] * ux + p[1] * uy,
    y = (p: StationPoint) => p[0] * vx + p[1] * vy,
    x0 = Math.max(x(p0), x(p3)),
    y0 = Math.max(y(p0), y(p1)),
    w = Math.min(x(p1), x(p2)) - x0,
    d = Math.min(y(p2), y(p3)) - y0;
  return {
    at: [x0 * ux + y0 * vx, x0 * uy + y0 * vy],
    turn: Math.atan2(uy, ux),
    ...{ w, d },
  };
}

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

/** Precomputed per-room lists for `flatOnWall` / `behindFurniture` so long rooms
 * with many wall segments do not rescan blockers, screens and holders per segment. */
interface WallObstacleCache {
  flatSpots: readonly (readonly [
    x: number,
    y: number,
    half: number,
    reach: number,
  ])[];
  solidCorners: readonly (readonly [
    readonly [number, number],
    readonly [number, number],
    readonly [number, number],
    readonly [number, number],
  ])[];
}
function buildWallObstacleCache(
  station: CompiledStation,
  room: { id: string; wing: string },
  prints: readonly WallPrint[],
): WallObstacleCache {
  const { plan, furnish } = station,
    wing = wingOf(plan, room.wing);
  const flatSpots: [number, number, number, number][] = [];
  for (const print of prints) {
    const [x, y] = wingToStation(wing, print.at);
    flatSpots.push([x, y, print.width / 2 + 0.1, 0.05]);
  }
  for (const [piece, sx, sy] of stationDrawRows(furnish, room.id)) {
    const wide = SCREEN_GLASS[piece]?.widthM ?? 0;
    if (wide > 1) {
      const [x, y] = wingToStation(wing, [sx, sy]);
      flatSpots.push([x, y, wide / 2 + 0.12, 0.35]);
    }
  }
  for (const h of stationHolders(station))
    if (h.roomId === room.id) flatSpots.push([h.x, h.y, 0.35, 0.3]);

  const rows = furnish?.rooms[room.id] ?? [];
  const solidCorners: [
    [number, number],
    [number, number],
    [number, number],
    [number, number],
  ][] = [];
  const pushSolid = (
    x: number,
    y: number,
    w: number,
    d: number,
    deg: number,
  ) => {
    const c = Math.cos((deg * Math.PI) / 180) / 2,
      s = Math.sin((deg * Math.PI) / 180) / 2;
    solidCorners.push([
      wingToStation(wing, [x + w * c - d * s, y + w * s + d * c]),
      wingToStation(wing, [x + w * c + d * s, y + w * s - d * c]),
      wingToStation(wing, [x - w * c - d * s, y - w * s + d * c]),
      wingToStation(wing, [x - w * c + d * s, y - w * s - d * c]),
    ]);
  };
  for (const [x, y, w, d, , deg = 0] of furnish?.blockers[room.id] ?? [])
    pushSolid(x, y, w, d, deg);
  for (const list of Object.values(furnish?.hung[room.id] ?? {}))
    for (const i of list) {
      const [piece, x, y, , deg] = rows[i]!;
      pushSolid(x, y, Number(/\.(\d)$/.exec(piece)?.[1] ?? 1), 0.1, deg);
    }
  return { flatSpots, solidCorners };
}

/** Where the code of the room is printed or a screen hangs on a wall, in
 * metres along it: there it stays flat, or a pilaster or a vent would hide the
 * letters, and a screen would hang over a hatch or an emergency station. So does
 * the wall behind an extinguisher. */
function flatOnWall(
  cache: WallObstacleCache,
  { normal, turn }: StationSide,
  from: StationPoint,
  length: number,
): [number, number][] {
  const dx = Math.cos(turn),
    dy = Math.sin(turn),
    nx = normal[0],
    ny = normal[1],
    fx = from[0],
    fy = from[1],
    out: [number, number][] = [];
  for (let i = 0; i < cache.flatSpots.length; i++) {
    const [x, y, half, reach] = cache.flatSpots[i]!;
    const rx = x - fx,
      ry = y - fy,
      off = rx * nx + ry * ny;
    if (Math.abs(off) >= reach) continue;
    const along = rx * dx + ry * dy;
    if (along + half > 0 && along - half < length)
      out.push([along - half, along + half]);
  }
  return out;
}

/** Where furniture stands or hangs right before a wall, in metres along it. A
 * pilaster is 15 cm deep and would stand in the back of a cupboard. */
function behindFurniture(
  cache: WallObstacleCache,
  { normal, turn }: StationSide,
  from: StationPoint,
  length: number,
): [number, number][] {
  const dx = Math.cos(turn),
    dy = Math.sin(turn),
    nx = normal[0],
    ny = normal[1],
    fx = from[0],
    fy = from[1],
    out: [number, number][] = [];
  for (let i = 0; i < cache.solidCorners.length; i++) {
    const corners = cache.solidCorners[i]!;
    let minOff = Infinity,
      minAlong = Infinity,
      maxAlong = -Infinity;
    for (let k = 0; k < 4; k++) {
      const rx = corners[k]![0] - fx,
        ry = corners[k]![1] - fy;
      const off = Math.abs(rx * nx + ry * ny);
      if (off < minOff) minOff = off;
      const along = rx * dx + ry * dy;
      if (along < minAlong) minAlong = along;
      if (along > maxAlong) maxAlong = along;
    }
    // Standing side by side is touching, not covering.
    const a = minAlong + 0.03,
      b = maxAlong - 0.03;
    if (minOff < PILASTER_M && b > 0 && a < length) out.push([a, b]);
  }
  return out;
}
/** Large batches of a room are cut into floor tiles of about this size. */
const TILE_M = 16;
/** So far a pilaster stands out from the middle of its wall. */
const PILASTER_M = 0.31;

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
  /** Build walls and floor at far LOD initially (rooms seen only from afar). */
  farStructure?: boolean,
];
/** Pieces are drawn on it: what makes meshes at once, or a list of orders. */
type Sheet = StationSink & {
  readonly lamps: readonly StationLamp[];
  readonly glows: readonly StationGlow[];
};
type Lamp = Omit<StationLight, "shadow">;
export function createStationRoom(...parts: RoomParts) {
  return finishSteps(stationRoomSteps(...parts));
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
  farStructure = false,
  lenses?: StationGeometryOptions["lenses"],
  /** Who does the number work. It may change while the room is being built. */
  pace: RoomPace = { rank: 0 },
): Generator<TransformNode, StationRoomView | undefined> {
  const layout = stationRoomLayout(station, roomId);
  if (!layout) return undefined;
  const { room } = layout,
    { plan } = station,
    deck = station.decks.get(room.deck)!,
    row = stationRoomRow(plan, room),
    height = plan.clearHeightM,
    behindGlass = fromSpace && room.kind !== "bay",
    /** Nobody looks after it: other walls and floors, dirt, and only its own lamps. */
    worn = !!room.mood && !!pieces.worn?.ready(),
    look = (at: StationPoint) => ({
      seed: stationSeed(roomId, Math.round(at[0]), Math.round(at[1])),
      style: stationRoomStyle(room),
      factionId: room.factionId,
    });
  const node = new TransformNode(`station-room:${roomId}`, scene);
  node.parent = parent;
  node.position.y = layout.elevationM;
  yield node;
  const prints = yield* pausing(
    node,
    wallPrintSteps(plan, station.furnish, roomId),
  );
  let wallObstacles: WallObstacleCache | undefined;
  const obstacleCache = () =>
    (wallObstacles ??= buildWallObstacleCache(station, room, prints));
  const walls: LampWall[] = [];
  for (const side of layout.sides)
    for (const { wall } of side.walls) {
      if (wall.glass || (wall.kind !== "wall" && wall.kind !== "hull"))
        continue;
      walls.push([wall.a[0], -wall.a[1], wall.b[0], -wall.b[1]]);
    }
  const lamps: Lamp[] = [],
    lampsOf = (sheet: Pick<Sheet, "lamps">) => {
      for (const { at, watts, slot, row } of sheet.lamps)
        lamps.push({ at, watts, color: materials.lampColor(slot, row) });
    };
  // From space the sun lights a room as well.
  const ambient = behindGlass
    ? BEHIND_GLASS.ambient
    : (room.mood?.ambient ?? AMBIENT[stationRoomStyle(room)]);
  /** From space a room is a few still meshes. Else its pieces are only noted
   * down here, and roomNumbers makes the meshes of them. */
  const sheet = (options?: StationGeometryOptions): Sheet =>
    fromSpace
      ? createStationGeometry(row, options)
      : createStationDrawing(row, options);

  // Painted screens under a real one shine no more.
  const glasses = stationScreens(plan.id).filter((s) => s.room === roomId),
    glowOf = ({ glows }: Pick<Sheet, "glows">) =>
      stationGlowCards(
        glasses.length
          ? glows.filter(
              ({ at: [x, up, y] }) =>
                !glasses.some((glass) => isBehindGlass(glass, [x, -y, up])),
            )
          : glows,
        materials.lampColor,
        layout.elevationM,
      );
  const interiorSolidOpts: StationGeometryOptions = fromSpace
    ? {}
    : {
        cullDownward: true,
        lenses: lenses?.map(([x, y, z]) => [x, y - layout.elevationM, z]),
      };
  /** Solid wall planes of this room for culling flush fixture back faces. */
  const solidWallPlanes = (maxZ: number): StationWallCullPlane[] => {
    if (fromSpace) return [];
    const planes: StationWallCullPlane[] = [];
    for (const side of layout.sides) {
      const tx = Math.cos(side.turn),
        ty = Math.sin(side.turn),
        nx = -side.normal[0],
        ny = -side.normal[1];
      for (const { from, length, wall } of side.walls) {
        if (wall.glass || (wall.kind !== "wall" && wall.kind !== "hull"))
          continue;
        planes.push({
          ax: from[0],
          ay: from[1],
          tx,
          ty,
          nx,
          ny,
          length,
          maxZ,
        });
      }
    }
    return planes;
  };
  /** Below `SeePlayer`'s 0.25 m circle-of-dots cutout floor and `STATION_CUT_M`, so neither cut walls nor the cutout circle can ever expose a culled back face. */
  const WALL_BACK_CULL_MAX_Z_M = 0.24;
  const furnitureSolidOpts: StationGeometryOptions = fromSpace
    ? {}
    : {
        ...interiorSolidOpts,
        wallBackCull: solidWallPlanes(WALL_BACK_CULL_MAX_Z_M),
      };
  const turnOf = (wing: string) =>
    ((plan.wings.find(({ id }) => id === wing)?.angleDeg ?? 0) * Math.PI) / 180;
  const layBase = function* (
    far: boolean,
    collectLights: boolean,
  ): Generator<void, { base: Sheet; curtains?: Sheet; railGlass?: Sheet }> {
    const base = sheet({
      ...interiorSolidOpts,
      floorBackingLast: !fromSpace,
    });
    const curtains = collectLights ? sheet() : undefined,
      // Through the windows of the hull nobody sees thin glass far inside.
      railGlass = fromSpace ? undefined : sheet();
    for (const floor of layout.room.drawnFloors) {
      yield;
      // Floors are rectangles of the wing grid, or a joint's own small shape.
      const a = floor[0]!,
        b = floor[1]!,
        d = floor[floor.length - 1]!;
      if (floor.length !== 4 || roomId.startsWith("joint:")) {
        if (!worn || floor.length !== 4) {
          base.plate("metal", floor, 0, 0.7);
          continue;
        }
        // Whole plates between its two walls, and what is under them where the wings meet at an angle.
        base.plate("metal", floor, -0.012, 0.16);
        const { at, turn, w, d: deep } = plankedPart(floor);
        pieces.worn!.floor(base.at(at[0], at[1], 0, turn), {
          ...{ w, d: deep, far },
          grate: room.mood!.floor === "grate",
          seed: look(a).seed,
        });
        continue;
      }
      const sink = base.at(a[0], a[1], 0, Math.atan2(b[1] - a[1], b[0] - a[0])),
        size = {
          w: Math.hypot(b[0] - a[0], b[1] - a[1]),
          d: Math.hypot(d[0] - a[0], d[1] - a[1]),
        };
      if (worn) {
        const { landing } = padOfFloor(plan, roomId, a, b, d);
        if (landing) {
          landing.mark = markFloor(floor);
          if (pieces.landing) yield* pieces.landing(sink, { landing, far });
          yield;
        }
        pieces.worn!.floor(sink, {
          ...size,
          grate: room.mood!.floor === "grate",
          landing,
          seed: look(a).seed,
          far,
        });
      } else {
        const spec: StationFloorSpec = {
          ...size,
          bay: room.kind === "bay",
          hall: stationHallFloor(roomId, room),
          walls: wallsOfFloor(layout.sides, a, b, d),
          ...padOfFloor(plan, roomId, a, b, d),
          // Many doors: people pass through here on their way.
          street:
            deck.openings.filter(({ rooms }) => rooms.includes(roomId)).length >
            3,
          far,
          ...look(a),
        };
        spec.mark = markFloor(floor);
        if (spec.landing) spec.landing.mark = spec.mark;
        if (pieces.floorSteps) yield* pieces.floorSteps(sink, spec);
        else pieces.floor(sink, spec);
      }
      if (!collectLights || (fromSpace && !behindGlass) || (worn && !fromSpace))
        continue;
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
          lamps.push({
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
    for (const side of layout.sides) {
      yield;
      for (const { from, length, wall } of side.walls) {
        const sink = base.at(from[0], from[1], 0, side.turn);
        if (wall.kind === "rail" && room.kind !== "void") {
          // The lip lies over the edge of the floor, never in the floor's plane,
          // and where two of them cross at a corner one is on top.
          const over = Math.abs(Math.cos(side.turn)) > 0.7 ? 0.004 : 0.007,
            edge = sink.at(0, 0, over);
          pieces.railing(edge, { length });
          if (railGlass)
            pieces.railing(railGlass.at(from[0], from[1], over, side.turn), {
              ...{ length, clear: true },
            });
          pieces.voidEdge(edge, { length });
        }
        // Walls are lower than a deck is high: below the wall over a hall one looked past the beam.
        if (worn && room.kind === "void" && /^(wall|hull)$/.test(wall.kind))
          sink.box(
            "secondary",
            [0.004, 0, height - plan.deckPitchM - 0.02],
            [length - 0.004, 0.2, 0.01],
            { shade: 0.8 },
          );
        const cargo =
          wall.kind === "curtain" &&
          stationCargoBay(station, roomId, side, from);
        if (cargo) pieces.cargoBay(sink, { ...cargo, length, part: "floor" });
        else if (wall.kind === "curtain") {
          pieces.bayMouth(sink, { length });
          // Its ends stay clear of the ends of the walls.
          if (curtains)
            pieces.curtain(
              curtains.at(from[0], from[1], 0, side.turn).at(0.005, 0),
              { length: length - 0.01, height },
            );
        }
      }
    }
    for (const area of deck.links) {
      if (area.room !== roomId) continue;
      yield;
      const spec = plan.links.find(({ id }) => id === area.id)!,
        floors = spec.stops.map((stop) =>
          stationDeckElevation(plan, stop.deck),
        ),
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
    return { base, curtains, railGlass };
  };
  const initialFar = !fromSpace && farStructure;
  const first = yield* pausing(node, layBase(initialFar, true));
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
      turn,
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
    const rows = stationDrawRows(station.furnish, roomId);
    for (const end of station.furnish?.pipeReturns?.includes(roomId)
      ? pipeEnds(rows, roomId, plan.id)
      : []) {
      items.push({
        at: wingToStation(wing, [end.at[0], end.at[1]]),
        turn,
        draw: (solid) => drawPipeEnd(solid.at(x, y, 0, turn), end),
      });
    }
    for (const [index, row] of [
      ...rows,
      ...overheadRows(plan, roomId),
    ].entries()) {
      const item: StationFurnitureItem = {
          at: wingToStation(wing, [row[1], row[2]]),
          turn,
          legs: DECK_ON_LEGS.test(row[0]),
          draw: (solid, clear, far) =>
            dress(solid.at(x, y, 0, turn), clear.at(x, y, 0, turn), {
              row,
              // A hundred stands in one room: the simple one does.
              far:
                far || (roomId === ARMOURY_ROOM && row[0] === "stand.armour"),
              underGuide:
                plan.id === "keystone" &&
                (roomId === "lounge" || roomId === "promw"),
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
  const glass = fromSpace && createStationGeometry(row);
  if (glass)
    for (const item of items) {
      item.draw(first.base, glass, true);
      yield node;
    }
  yield node;
  const furniture = yield* layStationFurniture(
    node,
    `station:${roomId}:`,
    fromSpace ? [] : items,
    row,
    lampsOf,
    glowOf,
    furnitureSolidOpts,
  );
  // Ribs of the plan on one stretch of wall, clear of its ends.
  const ribs = station.furnish?.ribs?.[roomId]?.map((at) =>
      wingToStation(wingOf(plan, room.wing), at),
    ),
    ribsOn = (side: StationSide, from: StationPoint, length: number) =>
      ribs?.flatMap(([x, y]) => {
        const [dx, dy] = [x - from[0], y - from[1]],
          [c, s] = [Math.cos(side.turn), Math.sin(side.turn)],
          along = dx * c + dy * s;
        return Math.abs(dy * c - dx * s) < 0.05 &&
          along > RIB_HALF_M &&
          along < length - RIB_HALF_M
          ? [along]
          : [];
      });
  /** One version of a wall or a post. */
  type Drawn = { name: string; low: boolean; solid: Sheet; clear?: Sheet };
  /** From space and for a camera on a wall nothing is cut low: the posts are part of the
   * walls, or each would be a draw of its own. */
  const wholeOnly = fromSpace || !!lenses;
  const drawPost = (
    sink: StationSink,
    { at, turn, angle }: StationCorner,
    low: boolean,
    far: boolean,
  ) =>
    pieces.wallPost(sink.at(at[0], at[1], 0, turn), {
      ...{ height, low, angle, far },
    });
  /** Closes the end of a wall behind the front of a door frame. Cut low the frame may be
   * thinner while the wall is as it was, so there the strip is wider. */
  const drawFrameEnd = (
    sink: StationSink,
    { at, angle, kind, starts }: StationFrameCorner,
    turn: number,
    low: boolean,
  ) => {
    const [near, far] = beyondFrame(angle, stationFrameM(kind)),
      span = [
        low ? beyondFrame(angle, LOW_FRAME_M)[0] - 0.03 : near - 0.03,
        far + 0.05,
      ] as const,
      [from, to] = starts ? span : ([-span[1], -span[0]] as const),
      top = (low ? STATION_CUT_M : height) + 0.017;
    const own = sink.at(at[0], at[1], 0, turn);
    own.box("secondary", [from, 0.004, 0], [to, 0.196, top], { skip: "d" });
    // Up to the corner only its back is left: the frame stands before it.
    const [a, b] = starts ? [0, from] : [to, 0];
    if (b - a > 0.01)
      own.box("secondary", [a, 0.004, 0], [b, 0.008, top], { skip: "tdblr" });
  };
  const sideParts = new Map<StationSide, ReturnType<typeof stationSideParts>>();
  const partsOfSide = (side: StationSide) => {
    let parts = sideParts.get(side);
    if (!parts) sideParts.set(side, (parts = stationSideParts(layout, side)));
    return parts;
  };
  const stretches = new Map<string, ReturnType<typeof stretchOf>>(),
    stretchOf = (side: StationSide, from: StationPoint, length: number) => ({
      length,
      plain: flatOnWall(obstacleCache(), side, from, length),
      behind: behindFurniture(obstacleCache(), side, from, length),
    });
  /** What a wall that starts here has before it, metres along it. Whole and cut,
   * near and far are alike in that. */
  const before = (side: StationSide, from: StationPoint, length: number) => {
    const key = [side.turn, ...from, length].join();
    let found = stretches.get(key);
    if (!found) stretches.set(key, (found = stretchOf(side, from, length)));
    return found;
  };
  const drawSide = function* (
    side: StationSide,
    low: boolean,
    far: boolean,
    collectLights: boolean,
  ): Generator<void, Drawn> {
    const solid = sheet(interiorSolidOpts),
      clear = sheet();
    for (const part of partsOfSide(side)) {
      const { from, length, metres } = part,
        { from: planned, wall, length: plannedM } = side.walls[part.wall]!;
      yield;
      if (wall.glass) {
        pieces.windowWall(solid.at(from[0], from[1], 0, side.turn), {
          length,
          metres,
          planned: { length: plannedM },
          height,
          low,
          outer: true,
          far,
          ...look(planned),
        });
        if (!low && !fromSpace)
          pieces.pane(
            clear.at(from[0], from[1], 0, side.turn).at(length / 2, 0),
            { width: length, from: 0.95, to: height - 0.5, metres },
          );
      } else if (worn && (wall.kind === "wall" || wall.kind === "hull"))
        pieces.worn!.wall(solid.at(from[0], from[1], 0, side.turn), {
          length,
          metres,
          low,
          rock: room.mood!.wall === "rock",
          ribs: ribsOn(side, from, length),
          seed: look(planned).seed,
          far,
        });
      else if (wall.kind === "wall" || wall.kind === "hull") {
        const wallSpec = {
          ...before(side, from, length),
          planned: before(side, planned, plannedM),
          metres,
          height,
          low,
          outer: wall.kind === "hull",
          far,
          ...look(planned),
        };
        const wallSink = solid.at(from[0], from[1], 0, side.turn);
        if (pieces.wallSteps) yield* pieces.wallSteps(wallSink, wallSpec);
        else pieces.wall(wallSink, wallSpec);
      }
    }
    if (wholeOnly)
      for (const corner of layout.corners)
        if (layout.sides[corner.sides.at(-1)!] === side)
          drawPost(solid, corner, low, far);
    for (const corner of layout.frameCorners)
      if (layout.sides[corner.side] === side)
        drawFrameEnd(solid, corner, side.turn, low);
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
      yield;
    }
    let opened = 0;
    for (const { at, width, opening, under } of side.openings) {
      const sink = solid.at(at[0], at[1], 0, side.turn),
        top = STATION_OPENING_HEIGHT_M[opening.kind];
      pieces.opening(sink, {
        width,
        height: top,
        wallHeight: height,
        kind: opening.kind,
        low,
        far,
        under,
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
      if (pieces.wallSteps && ++opened < side.openings.length) yield;
    }
    if (!low) {
      for (const { draw } of hung.get(side) ?? []) {
        draw(solid, clear, far);
        yield;
      }
      if (collectLights) lampsOf(solid);
    }
    const name = `${low ? "low" : "full"}:${Math.round((side.turn * 180) / Math.PI)}:${side.at.map((v) => v.toFixed(1)).join()}`;
    return { name, low, solid, clear };
  };
  /** The post in a corner. It is as high as the higher one of its two walls, so it is no part
   * of either. */
  const drawCorner = (
    corner: StationCorner,
    low: boolean,
    far: boolean,
    collectLights: boolean,
  ): Drawn => {
    const solid = sheet(interiorSolidOpts);
    drawPost(solid, corner, low, far);
    if (!low && collectLights) lampsOf(solid);
    return {
      name: `${low ? "low" : "full"}:post:${corner.at.map((v) => v.toFixed(1)).join()}`,
      ...{ low, solid },
    };
  };
  const activeSides = layout.sides.filter(
    (side) =>
      side.openings.length > 0 ||
      side.walls.some(
        ({ wall, from }) =>
          wall.kind === "wall" ||
          wall.kind === "hull" ||
          (wall.kind === "curtain" &&
            stationCargoBay(station, roomId, side, from)),
      ),
  );
  const activeCorners = (wholeOnly ? [] : layout.corners).flatMap((corner) => {
    const sides = corner.sides.flatMap((i) => {
      const place = activeSides.indexOf(layout.sides[i]!);
      return place < 0 ? [] : [place];
    });
    return sides.length ? [{ corner, sides }] : [];
  });
  type Versions = { full: Drawn; low?: Drawn };
  type Walls = {
    sides: ({ side: StationSide } & Versions)[];
    corners: ({ sides: number[] } & Versions)[];
  };
  /** Both versions of all walls and posts. */
  const drawWalls = function* (
    far: boolean,
    collectLights: boolean,
  ): Generator<void, Walls> {
    const sides: Walls["sides"] = [],
      corners: Walls["corners"] = [];
    for (const side of activeSides)
      sides.push({
        side,
        full: yield* drawSide(side, false, far, collectLights),
        low: wholeOnly
          ? undefined
          : yield* drawSide(side, true, far, collectLights),
      });
    // A post is a hundred triangles.
    for (const { corner, sides } of activeCorners) {
      const [full, low] = [false, true].map((low) =>
        drawCorner(corner, low, far, collectLights),
      ) as [Drawn, Drawn];
      corners.push({ sides, full, low });
      if (corners.length % 4 === 0) yield;
    }
    return { sides, corners };
  };
  type Shown<T, P> = T &
    Record<"full" | "low", P[]> &
    Record<"fullGlow" | "lowGlow", Float32Array>;
  type ShellOf<P> = {
    sides: Shown<{ side: StationSide }, P>[];
    corners: Shown<{ sides: number[] }, P>[];
  };
  /** Walls and posts with what is shown and hidden of each. */
  const shellOf = function* <P extends RoomPiece>(
    { sides, corners }: Walls,
    piecesOf: (drawn: Drawn) => Generator<void, P[]>,
  ): Generator<void, ShellOf<P>> {
    const versions = function* ({ full, low }: Versions) {
      return {
        full: yield* piecesOf(full),
        low: low ? yield* piecesOf(low) : [],
        fullGlow: glowOf(full.solid),
        lowGlow: low ? glowOf(low.solid) : new Float32Array(),
      };
    };
    const shell: ShellOf<P> = { sides: [], corners: [] };
    for (const { side, ...drawn } of sides)
      shell.sides.push({ side, ...(yield* versions(drawn)) });
    for (const { sides: at, ...drawn } of corners)
      shell.corners.push({ sides: at, ...(yield* versions(drawn)) });
    return shell;
  };
  const makeStructureNode = (far: boolean) => {
    const made = new TransformNode(
      `station-room-lod:${roomId}:${far ? "far" : "near"}`,
      scene,
    );
    made.parent = node;
    return made;
  };
  // First everything is laid out, so that each mesh knows all lamps around it.
  const firstWalls = yield* pausing(node, drawWalls(initialFar, true));
  lampsOf(first.base);
  const common = { id: roomId, node, furniture, glow: glowOf(first.base) };

  if (fromSpace) {
    const lights: StationLight[] = [];
    for (const lamp of lamps) {
      const { at } = lamp;
      lights.push({
        ...lamp,
        shadow: lampShadow(walls, at[0], at[2], LAMP_REACH_M),
      });
      if (lights.length % 4 === 0) yield node;
    }
    const grid: StationLightGrid = yield* pausing(
        node,
        stationLightGridSteps(lights, "room"),
      ),
      structure = makeStructureNode(false);
    let triangles = 0;
    const meshesOf = function* (
      drawn: Sheet,
      name: string,
      role: MeshRole,
      material: Material,
      target: TransformNode,
    ): Generator<void, Mesh[]> {
      // From space all sheets are of this sort.
      const geometry = drawn as StationGeometry;
      yield* geometry.lightSteps(grid, ambient, false, worn);
      const makes = yield* geometry.partSteps(
        `station:${roomId}:${name}`,
        scene,
        turnOf(room.wing),
      );
      triangles += geometry.triangles;
      const meshes: Mesh[] = [];
      for (const make of makes) {
        const mesh = make();
        meshes.push(mesh);
        mesh.parent = target;
        mesh.material = material;
        mesh.receiveShadows = false;
        setMeshRole(mesh, role);
        yield;
      }
      return meshes;
    };
    const { solid, clear } = materials;
    const loose: Parameters<typeof meshesOf>[] = [
      [first.base, "floor", "floor", solid, structure],
      [first.curtains!, "curtain", "effect", clear, node],
      [glass as StationGeometry, "furniture:glass", "effect", clear, node],
    ];
    for (const args of loose) yield* pausing(node, meshesOf(...args));
    const shell = yield* pausing(
      node,
      shellOf(firstWalls, function* (drawn) {
        return [
          ...(yield* meshesOf(
            drawn.solid,
            drawn.name,
            "wall",
            solid,
            structure,
          )),
          ...(yield* meshesOf(
            drawn.clear!,
            `${drawn.name}:glass`,
            "effect",
            clear,
            structure,
          )),
        ];
      }),
    );
    return {
      ...common,
      ...shell,
      ...{ triangles, structureNear: true },
      detail: () => undefined,
      syncBatches() {},
    };
  }

  const lighting: RoomJob["lighting"] = {
    id: nextRoomNumber(),
    lamps: Float64Array.from(
      lamps.flatMap(({ at, watts, color }) => [...at, watts, ...color]),
    ),
    ...{ walls, ambient, dirty: worn },
  };
  /** Drawings that a later job uses again. */
  const kept = new Set<number>(),
    store = createRoomStore();
  /** Walls and floor, near or far. */
  interface Structure extends ShellOf<DrawnPiece> {
    far: boolean;
    floor: DrawnPiece[];
    node?: TransformNode;
    walls?: RoomBatches;
  }
  const structureOf = function* (
    far: boolean,
    { base, railGlass }: { base: Sheet; railGlass?: Sheet },
    walls: Walls,
  ): Generator<void, Structure> {
    const shell = yield* shellOf(
      walls,

      function* ({ name, low, solid, clear }): Generator<void, DrawnPiece[]> {
        const known = { shown: !low, once: true };
        return [
          ...piecesOf(name, solid, known),
          ...(clear
            ? piecesOf(`${name}:glass`, clear, { ...known, clear: true })
            : []),
        ];
      },
    );
    return {
      ...{ ...shell, far },
      floor: [
        ...piecesOf("floor", base),
        ...(railGlass
          ? piecesOf("floor:glass", railGlass, { clear: true })
          : []),
      ],
    };
  };
  const piecesOf = (
    name: string,
    drawn: Sheet,
    options?: Parameters<typeof drawnPieces>[2],
  ) =>
    drawnPieces(
      `station:${roomId}:${name}`,
      // From inside all sheets are of this sort.
      drawn as StationDrawing,
      options,
    );
  let floorBatch: RoomBatches | undefined;
  /** Makes the meshes of the floor with all furniture, and those of the walls
   * when they are new. Nothing of it is seen before the caller goes on. */
  const build = function* (
    structure: Structure,
    pace: RoomPace,
    {
      extra,
      curtains = [],
      cut,
    }: {
      extra?: StationFurnitureAdded;
      curtains?: DrawnPiece[];
      /** Cuts the walls as they have to be when they are shown. */
      cut?: () => void;
    },
  ) {
    const shown = (piece: DrawnPiece) =>
        extra ? extra.shown(piece) : piece.isEnabled(),
      groupsOf = (pieces: readonly DrawnPiece[], role: MeshRole) => [
        {
          pieces: pieces.filter(({ clear }) => !clear),
          ...{ role, material: materials.solid, apart: false },
        },
        {
          pieces: pieces.filter(({ clear }) => clear),
          ...{ role: "effect" as const, material: materials.clear },
          apart: false,
        },
      ],
      groups = [
        {
          pieces: curtains,
          ...{ role: "effect" as const, material: materials.clear },
          apart: true,
        },
        ...groupsOf(
          structure.walls
            ? []
            : [...structure.sides, ...structure.corners].flatMap(
                ({ full, low }) => [...full, ...low],
              ),
          "wall",
        ),
        ...groupsOf(
          [...structure.floor, ...furniture.pieces(), ...(extra?.pieces ?? [])],
          "floor",
        ),
      ],
      pieces = groups.flatMap(({ pieces }) => pieces),
      places = new Map(pieces.map((piece, i) => [piece, i]));
    for (const { part } of pieces) if (!part.once) kept.add(part.id);
    const result = yield* roomNumbers(
      {
        lighting,
        turn: turnOf(room.wing),
        tileM: TILE_M,
        parts: pieces.map(({ part }) => part),
        groups: groups.map(({ pieces, apart }) => ({
          apart,
          parts: pieces.map((piece) => ({
            part: places.get(piece)!,
            shown: shown(piece),
          })),
        })),
      },
      pace,
      store,
    );
    // The worker keeps what is used again.
    if (pace.worker?.ready)
      for (const known of [store.parts, store.grids]) known.clear();
    cut?.();
    const batches = (
      parent: TransformNode,
      from: number,
      to: number,
    ): Generator<void, RoomBatches> =>
      roomBatchSteps(
        parent,
        `station-room-batch:${roomId}`,
        groups.slice(from, to).map(({ role, material }, i) => ({
          ...{ role, material },
          meshes: result.groups[from + i]!,
        })),
        pieces,
        shown,
      );
    yield* batches(node, 0, 1);
    if (!structure.walls)
      structure.walls = yield* batches(structure.node!, 1, 3);
    return { ...result, floor: yield* batches(node, 3, 5) };
  };
  let active = yield* pausing(
    node,
    structureOf(initialFar, first, firstWalls),
  );
  active.node = makeStructureNode(initialFar);
  node.onDisposeObservable.addOnce(() => {
    active.walls?.dispose();
    floorBatch?.dispose();
    pace.worker?.forget([...kept], [lighting.id]);
  });
  const { triangles, feet, floor } = yield* pausing(
    node,
    build(active, pace, {
      curtains: piecesOf("curtain", first.curtains!, { once: true }),
    }),
  );
  floorBatch = floor;
  const view: StationRoomView = {
    ...common,
    ...{ sides: active.sides, corners: active.corners, triangles },
    shade: {
      ...stationFloorShade(layout.sides, feet.flat()),
      upM: layout.elevationM,
    },
    get structureNear() {
      return !active.far;
    },
    detail(near, player, own, pace = { rank: 0 }) {
      if (near !== active.far && !furniture.lacks(player, own))
        return undefined;
      return (function* () {
        const before = active;
        let next = before;
        if (near === before.far) {
          const laid = yield* layBase(!near, false);
          next = yield* structureOf(
            !near,
            laid,
            yield* drawWalls(!near, false),
          );
        }
        const extra = yield* furniture.make(player, own),
          /** The new walls are cut as the ones that are seen now. */
          cut = () =>
            showStationWalls(next, (i) =>
              before.sides[i]?.low.some((piece) => piece.isEnabled()),
            );
        try {
          if (next !== before)
            (next.node = makeStructureNode(!near)).setEnabled(false);
          const { floor } = yield* build(next, pace, {
            extra,
            cut: next === before ? undefined : cut,
          });
          floorBatch?.dispose();
          floorBatch = floor;
          extra.add();
          if (next !== before) {
            cut();
            active = next;
            view.sides = next.sides;
            view.corners = next.corners;
            next.node!.setEnabled(true);
            before.walls?.dispose();
            before.node!.dispose();
            const old = before.floor.map(({ part }) => part.id);
            for (const id of old) {
              kept.delete(id);
              store.parts.delete(id);
            }
            pace.worker?.forget(old, []);
          }
          view.syncBatches();
        } finally {
          // Nobody wants it any more.
          if (active !== next) next.node?.dispose();
        }
      })();
    },
    syncBatches() {
      floorBatch?.update();
      active.walls?.update();
    },
  };
  return view;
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
