/**
 * The number work of a room: from drawings to the buffers that are drawn. The
 * same steps run in `room-worker.ts` and, where there is no worker or no time to
 * wait for it, on the main thread. No Babylon.
 */
import type { PointChannel } from "../compact-geometry";
import {
  joinedPoints,
  tilePoints,
  verticesOf,
  type Points,
} from "../batch-points";
import { lampShadow, type LampWall } from "../lamp-walls";
import type { StationFoot } from "./floor-feet";
import {
  LAMP_REACH_M,
  STATION_PART_M,
  stationLightGridSteps,
  type PackedStationMesh,
  type Point3,
  type StationLight,
  type StationLightGrid,
} from "./geometry-core";
import {
  drawOrders,
  type StationOrders,
  type StationShape,
} from "./room-drawing";

/** All lamps of a room and the walls that they do not shine through. */
export interface RoomLighting {
  /** Place, watts and colour of each: seven numbers. */
  lamps: Float64Array;
  walls: readonly LampWall[];
  /** The even light beside the lamps. */
  ambient: number;
  /** Dirt on everything. */
  dirty: boolean;
}
/** One drawing in a job. Its number stays the same for as long as it is used. */
export interface RoomPart {
  id: number;
  said: StationOrders;
  shapes: readonly StationShape[];
  /** No later job needs it again. */
  once?: boolean;
}
/** Drawings that share a material and so become one mesh, or some large tiles. */
export interface RoomGroup {
  parts: readonly {
    part: number;
    /** Whether it will be seen as soon as this is there. */
    shown: boolean;
  }[];
  /** Every part of every drawing is a mesh by itself. */
  apart?: boolean;
}
export interface RoomJob {
  lighting: RoomLighting & { id: number };
  /** The way the wing of the room is turned, radians. */
  turn: number;
  /** Tiles of large groups, metres. */
  tileM: number;
  parts: readonly RoomPart[];
  groups: readonly RoomGroup[];
}
export interface RoomMeshData {
  tag: string;
  channels: PointChannel[];
  vertices: number;
  indices: Uint16Array | Uint32Array;
  /** Which corners belong to which drawing of the job, in order. */
  members: { part: number; start: number; count: number }[];
  min: Point3;
  max: Point3;
}
export interface RoomResult {
  /** The meshes of each group. */
  groups: RoomMeshData[][];
  /** Where the things of each drawing stand; empty for one that was known. */
  feet: StationFoot[][];
  /** Of all drawings that were not known yet. */
  triangles: number;
}

const FLOAT = 5126,
  SHORT = 5122,
  UNSIGNED_SHORT = 5123,
  UNSIGNED_BYTE = 5121;
const formatOf = (
  size: number,
  type: number,
  normalized: boolean,
  stride: number,
) => [size, type, Number(normalized), stride].join();
const [POSITION, NORMAL, UV2, COLOR] = [
  formatOf(3, FLOAT, false, 3),
  formatOf(3, SHORT, true, 4),
  formatOf(2, UNSIGNED_SHORT, true, 2),
  formatOf(4, UNSIGNED_BYTE, true, 4),
];
const pointsOf = (mesh: PackedStationMesh): Points => ({
  channels: [
    { kind: "position", data: mesh.positions, stride: 3, format: POSITION },
    { kind: "normal", data: mesh.normals, stride: 4, format: NORMAL },
    { kind: "uv2", data: mesh.uvs2, stride: 2, format: UV2 },
    { kind: "color", data: mesh.packedLight, stride: 4, format: COLOR },
  ],
  positions: mesh.positions,
  indices: mesh.indices,
  vertices: mesh.positions.length / 3,
});

/** What is worked out already and used again, by the numbers of the drawings
 * and the lightings. */
export interface RoomStore {
  parts: Map<number, readonly PackedStationMesh[]>;
  grids: Map<number, StationLightGrid>;
}
export const createRoomStore = (): RoomStore => ({
  parts: new Map(),
  grids: new Map(),
});

export function* roomJobSteps(
  { lighting, turn, tileM, parts, groups }: RoomJob,
  store: RoomStore,
): Generator<void, RoomResult> {
  let grid = store.grids.get(lighting.id);
  if (!grid) {
    const lights: StationLight[] = [];
    const { lamps, walls } = lighting;
    for (let i = 0; i < lamps.length; i += 7) {
      const [x, y, z, watts, r, g, b] = lamps.subarray(i, i + 7) as unknown as [
        ...Point3,
        number,
        ...Point3,
      ];
      lights.push({
        at: [x, y, z],
        watts,
        color: [r, g, b],
        shadow: lampShadow(walls, x, z, LAMP_REACH_M),
      });
      if (lights.length % 4 === 0) yield;
    }
    grid = yield* stationLightGridSteps(lights, "room");
    store.grids.set(lighting.id, grid);
  }
  const feet: StationFoot[][] = [];
  let triangles = 0;
  for (const { id, said, shapes } of parts) {
    if (store.parts.has(id)) {
      feet.push([]);
      continue;
    }
    const drawn = yield* drawOrders(said, shapes);
    feet.push(drawn.feet);
    triangles += drawn.geometry.triangles;
    yield* drawn.geometry.lightSteps(
      grid,
      lighting.ambient,
      true,
      lighting.dirty,
    );
    const packed = yield* drawn.geometry._partsRaw(turn, STATION_PART_M);
    store.parts.set(
      id,
      packed.map(({ part }) => part),
    );
    yield;
  }
  const out: RoomMeshData[][] = [];
  for (const group of groups) {
    const items = group.parts.flatMap(({ part, shown }) =>
        store.parts
          .get(parts[part]!.id)!
          .map((mesh) => ({ part, shown, points: pointsOf(mesh) })),
      ),
      tiles = group.apart
        ? items.map((item, i) => ({ tag: i ? `#${i}` : "", items: [item] }))
        : // A mesh by itself has nothing to be joined with, and stays whole.
          items.length > 1
          ? yield* tilePoints(items, ({ shown }) => shown, tileM)
          : [{ tag: "", items }];
    const meshes: RoomMeshData[] = [];
    for (const { tag, items } of tiles) {
      if (!items.length) continue;
      let start = 0;
      const members = items.map(({ part, points }) => {
          const member = { part, start, count: points.indices.length };
          start += member.count;
          return member;
        }),
        { channels, indices } = joinedPoints(items.map(({ points }) => points)),
        [min, max] = extentOf(channels[0]!.data);
      meshes.push({
        ...{ tag, channels, indices, members, min, max },
        vertices: items.reduce((n, item) => n + verticesOf(item), 0),
      });
      yield;
    }
    out.push(meshes);
  }
  for (const { id, once } of parts) if (once) store.parts.delete(id);
  return { groups: out, feet, triangles };
}
function extentOf(positions: ArrayLike<number>): [Point3, Point3] {
  const min: Point3 = [Infinity, Infinity, Infinity],
    max: Point3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k]!;
      if (v < min[k]!) min[k] = v;
      if (v > max[k]!) max[k] = v;
    }
  return [min, max];
}
