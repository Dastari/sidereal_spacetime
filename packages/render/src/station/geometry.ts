/**
 * Merged station geometry. A piece draws itself in its own metres with Z up and
 * its origin where the caller put it; the sink turns that into one mesh for a
 * whole room. Nothing here knows what a piece is.
 */
import type { Scene } from "@babylonjs/core/scene";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { inLampShadow, type LampShadow } from "../lamp-walls";
import { createCompactMesh } from "../compact-geometry";
import { packLightAt } from "../packed-light";
import { finishSteps } from "../steps";
import { sortTiltIndices } from "./tilt";

/** Compact typed-array mesh ready for zero-copy transfer from a worker and direct GPU upload. */
export interface PackedStationMesh {
  positions: Float32Array;
  normals: Int16Array;
  uvs2: Uint16Array;
  packedLight: Uint8Array;
  indices: Uint16Array | Uint32Array;
  tiltEnds?: Uint32Array;
  min: [number, number, number];
  max: [number, number, number];
}

/** Uploads a pre-packed station mesh directly to Babylon without re-packing or re-sorting. */
export function createPrepackedStationMesh(
  name: string,
  scene: Scene,
  packed: PackedStationMesh,
  held = false,
): Mesh {
  const mesh = new Mesh(name, scene);
  const engine = scene.getEngine();
  const geometry = new Geometry(Geometry.RandomId(), scene);
  const put = (
    kind: string,
    size: number,
    data: Float32Array | Int16Array | Uint16Array | Uint8Array,
    type: number,
    stride: number,
    normalized: boolean,
  ) => {
    geometry.setVerticesBuffer(
      new VertexBuffer(
        engine,
        data,
        kind,
        false,
        true,
        stride,
        false,
        0,
        size,
        type,
        normalized,
        true,
      ),
    );
  };
  put(
    VertexBuffer.PositionKind,
    3,
    packed.positions,
    VertexBuffer.FLOAT,
    12,
    false,
  );
  put(VertexBuffer.NormalKind, 3, packed.normals, VertexBuffer.SHORT, 8, true);
  put(
    VertexBuffer.UV2Kind,
    2,
    packed.uvs2,
    VertexBuffer.UNSIGNED_SHORT,
    4,
    true,
  );
  put(
    VertexBuffer.ColorKind,
    4,
    packed.packedLight,
    VertexBuffer.UNSIGNED_BYTE,
    4,
    true,
  );
  geometry.setIndices(packed.indices, packed.positions.length / 3, false);
  if (!held) {
    geometry.applyToMesh(mesh);
  } else {
    geometry.delayLoadState = Constants.DELAYLOADSTATE_NOTLOADED;
    geometry.applyToMesh(mesh);
    geometry.delayLoadState = Constants.DELAYLOADSTATE_NONE;
    geometry._rebuild = () => {};
    mesh.setBoundingInfo(
      new BoundingInfo(
        new Vector3(packed.min[0], packed.min[1], packed.min[2]),
        new Vector3(packed.max[0], packed.max[1], packed.max[2]),
      ),
    );
    mesh.subMeshes = [];
    new SubMesh(
      0,
      0,
      packed.positions.length / 3,
      0,
      packed.indices.length,
      mesh,
    );
  }
  mesh.isPickable = false;
  mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_STANDARD;
  return mesh;
}

/** The nine paint slots of the station kit, in palette order, then the
 * two lamp colours dimmed: vertex colour does not dim a glowing surface. Last
 * the light of plasma, the same for every faction. A place in this list is a
 * column of the paint table that model files name, so add only at its end. */
export const STATION_SLOTS = [
  "primary",
  "secondary",
  "accent",
  "trim",
  "metal",
  "dark",
  "emit_a",
  "emit_b",
  "glass",
  "emit_a_mid",
  "emit_a_low",
  "emit_b_mid",
  "emit_b_low",
  "emit_c",
] as const;
export type StationSlot = (typeof STATION_SLOTS)[number];
export type Point3 = [number, number, number];

export interface StationSink {
  /** A box between two corners. `skip` leaves out faces nobody can see. */
  box(
    slot: StationSlot,
    from: Point3,
    to: Point3,
    options?: { shade?: number; skip?: string },
  ): void;
  /** A flat polygon at one height, counter-clockwise, facing up. */
  plate(
    slot: StationSlot,
    points: readonly [number, number][],
    z: number,
    shade?: number,
  ): void;
  /** An upright column with `sides` faces. */
  drum(
    slot: StationSlot,
    center: Point3,
    radius: number,
    height: number,
    options?: { sides?: number; shade?: number; topRadius?: number },
  ): void;
  /** Ready-made triangles, for kit meshes: positions and normals in metres. */
  mesh(
    part: {
      slot: StationSlot;
      positions: ArrayLike<number>;
      normals: ArrayLike<number>;
      /** Place in a picture, for ships; nothing on a station has one. */
      uvs?: ArrayLike<number>;
      shades?: ArrayLike<number>;
      /** Colour the paint is multiplied by, three numbers each, for `shades`. */
      tints?: ArrayLike<number>;
      /** Row of the paint table, when it is not the one of the room. */
      palette?: number;
      indices: ArrayLike<number>;
    },
    steps?: Generator<void, void>[],
  ): void;
  /** A lamp that `light` may use. Draws nothing. */
  lamp?(at: Point3, watts: number, slot: StationSlot, palette?: number): void;
  /** A shining surface, for the soft light round it. Draws nothing here. */
  glow?(surface: Omit<StationGlow, "row">, palette?: number): void;
  /** The same sink with its origin moved and turned (radians, about Z). */
  at(x: number, y: number, z?: number, turn?: number): StationSink;
}

/** A shining surface: its middle and half its sides, as arrows. It shines to
 * the side that `u` x `v` points to. */
export interface StationGlow {
  at: Point3;
  u: Point3;
  v: Point3;
  /** Shines to all sides, so its card turns to the camera. */
  round: boolean;
  slot: StationSlot;
  row: number;
}
/** A lamp in the frame of the finished mesh. */
export interface StationLamp {
  at: Point3;
  watts: number;
  slot: StationSlot;
  row: number;
}
export type StationLight = Omit<StationLamp, "slot" | "row"> & {
  shadow?: LampShadow;
  /** Linear, the strongest part 1. */
  color: readonly [number, number, number];
};
const PLATE_SLOT = STATION_SLOTS.indexOf("primary");
/**
 * Pale plates beside a lamp would burn out to white, and signs and people
 * before them would be lost. Above `from` the light on them rises ever slower
 * and never passes `to`; the colour of the lamp stays.
 */
const PLATE_LIGHT = { from: 0.7, to: 1.1 };
const softened = (light: number) => {
  const { from, to } = PLATE_LIGHT;
  if (light <= from) return 1;
  const room = to - from;
  return (from + room * (1 - Math.exp((from - light) / room))) / light;
};
/** Long walls, floors and roofs are cut into meshes of about this length. */
export const STATION_PART_M = 24;
/** From outside one sees most of a station or little of it, so its parts are larger: each is a draw (#766). */
export const OUTSIDE_PART_M = 72;
const SHINES = new Set(
  STATION_SLOTS.flatMap((slot, i) => (slot.startsWith("emit") ? [i] : [])),
);
/** What dirt takes of red, green and blue: it leaves a brown. */
const DIRT = [0.42, 0.56, 0.66] as const;
/** A number from 0 to 1 for each corner of a grid. */
const speck = (x: number, y: number, z: number) => {
  let n =
    Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 974711);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};
/** How dirty it is here, 0 to 1: clouds of a good metre, more of it at the floor. */
function dirtAt(x: number, y: number, z: number) {
  const [u, v, w] = [x / 1.3, y / 1.7, z / 1.3],
    [i, j, k] = [Math.floor(u), Math.floor(v), Math.floor(w)],
    smooth = (t: number) => t * t * (3 - 2 * t),
    [a, b, c] = [smooth(u - i), smooth(v - j), smooth(w - k)];
  let sum = 0;
  for (let n = 0; n < 8; n++)
    sum +=
      speck(i + (n & 1), j + ((n >> 1) & 1), k + (n >> 2)) *
      (n & 1 ? a : 1 - a) *
      ((n >> 1) & 1 ? b : 1 - b) *
      (n >> 2 ? c : 1 - c);
  return Math.min(1, Math.max(0, sum * 1.6 - 0.35) + (y < 0.4 ? 0.12 : 0));
}
/** A lamp lights nothing beyond this distance, metres. */
export const LAMP_REACH_M = 8;
const LAMP_GAIN = 0.34;

export interface StationGeometry extends StationSink {
  readonly triangles: number;
  readonly lamps: readonly StationLamp[];
  readonly glows: readonly StationGlow[];
  /**
   * Bakes light into the vertex colours, once, before `build`: `ambient` of the
   * scene's own light, and the lamps around. It costs no light and no draw.
   * `inside` a room, pale plates never burn out to white.
   */
  light(
    lights: readonly StationLight[],
    ambient: number,
    inside?: boolean,
    /** Dirt of years: patches of rust and soot over all that is painted. */
    dirty?: boolean,
  ): void;
  /** Same bake and partition, with checkpoints for large shells. */
  lightSteps(
    ...args: Parameters<StationGeometry["light"]>
  ): Generator<void, void>;
  partSteps(
    ...args: Parameters<StationGeometry["parts"]>
  ): Generator<void, (() => Mesh)[]>;
  /** The bare triangles, for picking and outlines: positions and corners, and
   * the paint slot and row of each vertex. */
  raw(): {
    positions: readonly number[];
    indices: readonly number[];
    paints: readonly number[];
  };
  /** Vertex colours as they stand, four numbers each. */
  shades(): readonly number[];
  /** `held` meshes wait for `uploadGeometry`: for the sources of a batch. */
  build(name: string, scene: Scene, held?: boolean): Mesh | undefined;
  /** Prepare CPU buffers only. An abandoned generator owns no Babylon resources. */
  packSteps(): Generator<
    void,
    (name: string, scene: Scene, held?: boolean) => Mesh | undefined
  >;
  /** Pack directly into compact typed arrays (no Babylon Mesh/VertexData), optionally tilt-sorted. */
  packCompact(tilt?: boolean): PackedStationMesh | undefined;
  /** Partition and pack directly into compact typed arrays (no Babylon Mesh/VertexData), optionally tilt-sorted. */
  packPartsCompact(
    turn?: number,
    partM?: number,
    tilt?: boolean,
  ): PackedStationMesh[];
  /**
   * The same picture in meshes of about `STATION_PART_M` each way, so the
   * camera leaves out what is far from the view. `turn` is the direction of the
   * cuts, radians. The first mesh has the plain name, the others `name#1`...
   * What was added after `aside()` joins the part beside it.
   */
  buildParts(name: string, scene: Scene, turn?: number, held?: boolean): Mesh[];
  /** The same, one mesh with each call, to spread them over frames. */
  parts(
    name: string,
    scene: Scene,
    turn?: number,
    held?: boolean,
    /** How large a part is about, metres. */
    partM?: number,
  ): (() => Mesh)[];
  /** From here on, small things that stand off: they get no parts of their own. */
  aside(): void;
}

/** A solid wall segment whose inward surface hides flush fixture backs. */
export interface StationWallCullPlane {
  /** Wall start in station XY, metres. */
  ax: number;
  ay: number;
  /** Unit tangent along wall length, station XY. */
  tx: number;
  ty: number;
  /** Unit outward normal pointing INTO the wall (away from the room), station XY. */
  nx: number;
  ny: number;
  length: number;
  /** Only cull faces at or below this height (metres), so cut walls never expose holes. */
  maxZ: number;
}
export interface StationGeometryOptions {
  /** Opaque interior floors can hide their recessed backing with the deck surface. */
  floorBackingLast?: boolean;
  /** Fixed lenses, in renderer axes relative to the deck. For opaque camera-only geometry. */
  lenses?: readonly Point3[];
  /** Skip flat downward-facing triangles (ny < -0.99) on single-sided interior solid geometry. */
  cullDownward?: boolean;
  /** Skip fixture back faces flush against solid room walls below circle-of-dots cutout height. */
  wallBackCull?: readonly StationWallCullPlane[];
}

/** `palette` is the row of the paint table: one row for each district. Other
 * paints are taken from the same block, so they go dark with the same power. */
export function createStationGeometry(
  palette: number,
  options: StationGeometryOptions = {},
): StationGeometry {
  const { cullDownward = false, wallBackCull, lenses } = options;
  const block = palette - (palette % STATION_PALETTE_ROWS),
    inBlock = (row: number) => (row < STATION_PALETTE_ROWS ? block + row : row);
  const indices: number[] = [],
    lamps: StationLamp[] = [],
    glows: StationGlow[] = [];
  // Six doubles for normal and RGB and three for position. The paint table
  // has 16 columns and 1024 rows. Keep its two indices in smaller pages.
  // Keep full precision through lighting and culling. Only packing rounds.
  const pages: Float64Array[] = [],
    swatches: Int16Array[] = [];
  const pageSize = 128,
    stride = 9;
  let vertices = 0;
  const offset = (corner: number) => (corner % pageSize) * stride;
  const pageOf = (corner: number) => pages[Math.floor(corner / pageSize)]!;
  const paintOf = (corner: number, axis: number) =>
    swatches[Math.floor(corner / pageSize)]![(corner % pageSize) * 2 + axis]!;
  const normal = (corner: number, axis: number) =>
    pageOf(corner)[offset(corner) + axis]!;
  const position = (corner: number, axis: number) =>
    pageOf(corner)[offset(corner) + 6 + axis]!;
  // A few callers need flat arrays. Furniture reads positions before drawing
  // and follows their growth. Keep each requested view live from then on.
  let positions: number[] | undefined, paints: number[] | undefined;
  function flatten(
    width: number,
    read: (corner: number, axis: number) => number,
  ) {
    const values = new Array<number>(vertices * width);
    for (let i = 0; i < vertices; i++) {
      for (let k = 0; k < width; k++) values[i * width + k] = read(i, k);
    }
    return values;
  }
  /** Corners that decide where the parts are cut. */
  let body = Infinity;

  /** Yield while packing a busy part without adding draws to the finished station. */
  function* packed(part: readonly number[]) {
    const at = new Uint32Array(vertices),
      corners: number[] = [],
      index = new Uint32Array(part.length);
    for (let i = 0; i < part.length; i++) {
      if (i && i % 3072 === 0) yield;
      const corner = part[i]!;
      index[i] = (at[corner] ||= corners.push(corner)) - 1;
    }
    const data = new VertexData();
    const points = new Float32Array(corners.length * 3),
      directions = new Float32Array(corners.length * 3),
      paint = new Float32Array(corners.length * 2),
      packedLight = new Uint8Array(corners.length * 4);
    for (let own = 0; own < corners.length; own++) {
      const corner = corners[own]!,
        page = pageOf(corner),
        start = offset(corner);
      if (own && own % 1024 === 0) yield;
      for (let k = 0; k < 3; k++) {
        points[own * 3 + k] = page[start + 6 + k]!;
        directions[own * 3 + k] = page[start + k]!;
      }
      // The second UV set picks the paint slot and district.
      paint[own * 2] = (paintOf(corner, 0) + 0.5) / STATION_PALETTE_COLUMNS;
      paint[own * 2 + 1] = (paintOf(corner, 1) + 0.5) / STATION_TABLE_ROWS;
      // Preserve the old float32 rounding while spreading the conversion
      // across the same checkpoints as the corner copy.
      const atColor = start + 3;
      packLightAt(
        packedLight,
        own * 4,
        Math.fround(page[atColor]!),
        Math.fround(page[atColor + 1]!),
        Math.fround(page[atColor + 2]!),
      );
    }
    // The solid sheet under a grate still shows through its holes. Keep every
    // triangle and let the depth test reject the covered parts of the sheet.
    // Keep recessed edges with their backing. Moving a sheet past the sides
    // of its grooves can change the colour of samples along the shared edge.
    if (options.floorBackingLast) {
      // Reuse the remap buffer for the recessed triangles as we read it.
      const Indices = corners.length < 65_536 ? Uint16Array : Uint32Array;
      const ordered = new Indices(index.length);
      let next = 0,
        behind = 0;
      for (let i = 0; i < index.length; i += 3) {
        if (i && i % 3072 === 0) yield;
        const a = index[i]!,
          b = index[i + 1]!,
          c = index[i + 2]!;
        if (
          Math.min(points[a * 3 + 1]!, points[b * 3 + 1]!, points[c * 3 + 1]!) <
          0
        ) {
          index[behind++] = a;
          index[behind++] = b;
          index[behind++] = c;
        } else {
          ordered[next++] = a;
          ordered[next++] = b;
          ordered[next++] = c;
        }
      }
      ordered.set(index.subarray(0, behind), next);
      data.indices = ordered;
    } else {
      data.indices = corners.length < 65_536 ? new Uint16Array(index) : index;
    }
    data.positions = points;
    data.normals = directions;
    data.uvs2 = paint;
    return { data, packedLight };
  }
  function packPartCompact(
    part: readonly number[],
    tilt: boolean,
  ): PackedStationMesh {
    const at = new Uint32Array(vertices),
      corners: number[] = [],
      index = new Uint32Array(part.length);
    for (let i = 0; i < part.length; i++) {
      const corner = part[i]!;
      index[i] = (at[corner] ||= corners.push(corner)) - 1;
    }
    const count = corners.length;
    const points = new Float32Array(count * 3),
      normals = new Int16Array(count * 4),
      uvs2 = new Uint16Array(count * 2),
      packedLight = new Uint8Array(count * 4);
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity,
      maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;
    for (let own = 0; own < count; own++) {
      const corner = corners[own]!,
        page = pageOf(corner),
        start = offset(corner);
      const px = Math.fround(page[start + 6]!),
        py = Math.fround(page[start + 7]!),
        pz = Math.fround(page[start + 8]!);
      points[own * 3] = px;
      points[own * 3 + 1] = py;
      points[own * 3 + 2] = pz;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (pz < minZ) minZ = pz;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
      if (pz > maxZ) maxZ = pz;
      for (let k = 0; k < 3; k++) {
        const n = Math.fround(page[start + k]!);
        normals[own * 4 + k] = Math.round(Math.max(-1, Math.min(1, n)) * 32767);
      }
      const u = Math.fround(
          (paintOf(corner, 0) + 0.5) / STATION_PALETTE_COLUMNS,
        ),
        v = Math.fround((paintOf(corner, 1) + 0.5) / STATION_TABLE_ROWS);
      uvs2[own * 2] = Math.round(u * 65535);
      uvs2[own * 2 + 1] = Math.round(v * 65535);
      const atColor = start + 3;
      packLightAt(
        packedLight,
        own * 4,
        Math.fround(page[atColor]!),
        Math.fround(page[atColor + 1]!),
        Math.fround(page[atColor + 2]!),
      );
    }
    let outIndices: Uint16Array | Uint32Array;
    if (options.floorBackingLast) {
      const Indices = count < 65_536 ? Uint16Array : Uint32Array;
      const ordered = new Indices(index.length);
      let next = 0,
        behind = 0;
      for (let i = 0; i < index.length; i += 3) {
        const a = index[i]!,
          b = index[i + 1]!,
          c = index[i + 2]!;
        if (
          Math.min(points[a * 3 + 1]!, points[b * 3 + 1]!, points[c * 3 + 1]!) <
          0
        ) {
          index[behind++] = a;
          index[behind++] = b;
          index[behind++] = c;
        } else {
          ordered[next++] = a;
          ordered[next++] = b;
          ordered[next++] = c;
        }
      }
      ordered.set(index.subarray(0, behind), next);
      outIndices = ordered;
    } else {
      outIndices = count < 65_536 ? new Uint16Array(index) : index;
    }
    let tiltEnds: Uint32Array | undefined;
    if (tilt) {
      const sorted = sortTiltIndices(points, outIndices);
      if (sorted) {
        outIndices = sorted.indices;
        tiltEnds = sorted.ends;
      }
    }
    return {
      positions: points,
      normals,
      uvs2,
      packedLight,
      indices: outIndices,
      ...(tiltEnds && { tiltEnds }),
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    };
  }
  function meshOf(
    name: string,
    scene: Scene,
    { data, packedLight }: { data: VertexData; packedLight: Uint8Array },
    held: boolean,
  ) {
    const mesh = createCompactMesh(name, scene, data, { packedLight, held });
    mesh.isPickable = false;
    // By its box, not only by its sphere: the sphere round a long low wall
    // reaches far into views that show none of it.
    mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_STANDARD;
    return mesh;
  }
  /** The triangles by where their middle is, in a frame turned by `turn`. */
  function* partsOf(turn: number, partM: number) {
    const c = Math.cos(turn),
      s = Math.sin(turn),
      // Two doubles per triangle keep boundary decisions exact without
      // allocating a coordinate pair and iterators for each face.
      middles = new Float64Array((indices.length / 3) * 2);
    let minU = Infinity,
      minV = Infinity,
      maxU = -Infinity,
      maxV = -Infinity;
    for (let i = 0, at = 0; i < indices.length; i += 3, at += 2) {
      if (i && i % 3072 === 0) yield;
      let x = 0,
        y = 0;
      for (let k = i; k < i + 3; k++) {
        x += position(indices[k]!, 0) / 3;
        y -= position(indices[k]!, 2) / 3;
      }
      const u = x * c + y * s,
        v = y * c - x * s;
      middles[at] = u;
      middles[at + 1] = v;
      if (i >= body) continue;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const width = Math.max(1, Math.round((maxU - minU) / partM)),
      height = Math.max(1, Math.round((maxV - minV) / partM)),
      parts = new Map<number, number[]>();
    const cell = (value: number, min: number, max: number, steps: number) =>
      Math.max(
        0,
        Math.min(
          steps - 1,
          Math.floor(((value - min) / (max - min || 1)) * steps),
        ),
      );
    for (let i = 0, at = 0; i < indices.length; i += 3, at += 2) {
      if (i && i % 3072 === 0) yield;
      const u = cell(middles[at]!, minU, maxU, width),
        v = cell(middles[at + 1]!, minV, maxV, height),
        key = v * width + u;
      let part = parts.get(key);
      if (!part) parts.set(key, (part = []));
      part.push(indices[i]!, indices[i + 1]!, indices[i + 2]!);
    }
    return [...parts].sort(([a], [b]) => a - b).map(([, part]) => part);
  }

  function sink(ox: number, oy: number, oz: number, turn: number): StationSink {
    const c = Math.cos(turn),
      s = Math.sin(turn);
    const vertex = (
      slot: StationSlot,
      x: number,
      y: number,
      z: number,
      nx: number,
      ny: number,
      nz: number,
      shade: number,
      row = palette,
    ) => {
      // Station (x, y, up z) is (x, z, -y) in the renderer.
      const corner = vertices++,
        start = offset(corner);
      if (!start) {
        pages.push(new Float64Array(pageSize * stride));
        swatches.push(new Int16Array(pageSize * 2));
      }
      const page = pageOf(corner);
      page[start + 6] = ox + x * c - y * s;
      page[start + 7] = oz + z;
      page[start + 8] = -(oy + x * s + y * c);
      const paint = swatches[swatches.length - 1]!,
        at = (corner % pageSize) * 2;
      paint[at] = STATION_SLOTS.indexOf(slot);
      paint[at + 1] = inBlock(row);
      positions?.push(page[start + 6]!, page[start + 7]!, page[start + 8]!);
      paints?.push(paint[at]!, paint[at + 1]!);
      page[start] = nx * c - ny * s;
      page[start + 1] = nz;
      page[start + 2] = -(nx * s + ny * c);
      page[start + 3] = page[start + 4] = page[start + 5] = shade;
      return corner;
    };
    const keepTri = (v0: number, v1: number, v2: number) => {
      if (cullDownward) {
        const ny = (normal(v0, 1) + normal(v1, 1) + normal(v2, 1)) / 3;
        if (ny < -0.99) return false;
      }
      if (lenses) {
        // The heads pan and zoom, but never translate. Babylon winds the
        // triangles opposite their outward normal. Use the actual plane, not
        // smoothed vertex normals, and keep grazing faces for float rounding.
        const x = position(v0, 0),
          y = position(v0, 1),
          z = position(v0, 2),
          u = position(v1, 0) - x,
          v = position(v1, 1) - y,
          w = position(v1, 2) - z,
          i = position(v2, 0) - x,
          j = position(v2, 1) - y,
          k = position(v2, 2) - z,
          nx = v * k - w * j,
          ny = w * i - u * k,
          nz = u * j - v * i,
          margin = 0.001 * (Math.abs(nx) + Math.abs(ny) + Math.abs(nz));
        let seen = false;
        for (const eye of lenses)
          if (
            nx * (eye[0] - x) + ny * (eye[1] - y) + nz * (eye[2] - z) <=
            margin
          ) {
            seen = true;
            break;
          }
        if (!seen) return false;
      }
      if (wallBackCull?.length) {
        const z0 = position(v0, 1),
          z1 = position(v1, 1),
          z2 = position(v2, 1);
        const snx = (normal(v0, 0) + normal(v1, 0) + normal(v2, 0)) / 3,
          sny = -(normal(v0, 2) + normal(v1, 2) + normal(v2, 2)) / 3;
        for (const w of wallBackCull) {
          if (z0 > w.maxZ || z1 > w.maxZ || z2 > w.maxZ) continue;
          if (snx * w.nx + sny * w.ny <= 0.95) continue;
          let flush = true;
          for (let k = 0; k < 3; k++) {
            const v = k === 0 ? v0 : k === 1 ? v1 : v2;
            const dx = position(v, 0) - w.ax,
              dy = -position(v, 2) - w.ay;
            const along = dx * w.tx + dy * w.ty;
            const dist = dx * w.nx + dy * w.ny;
            if (
              along < -0.05 ||
              along > w.length + 0.05 ||
              dist < -0.24 ||
              dist > 0.24
            ) {
              flush = false;
              break;
            }
          }
          if (flush) return false;
        }
      }
      return true;
    };
    /** Counter-clockwise from outside; the scene is right-handed. */
    const fan = (corners: number[]) => {
      for (let i = 2; i < corners.length; i++) {
        const a = corners[0]!,
          b = corners[i]!,
          cIdx = corners[i - 1]!;
        if (keepTri(a, b, cIdx)) indices.push(a, b, cIdx);
      }
    };
    const face = (
      slot: StationSlot,
      points: Point3[],
      n: Point3,
      shade: number,
    ) => {
      const [nx, ny, nz] = n;
      fan(points.map(([x, y, z]) => vertex(slot, x, y, z, nx, ny, nz, shade)));
    };
    // A single facade stamp can be much larger than one frame's budget.
    // Keep one vertex base across pauses, including for shared corners.
    function* meshSteps(part: Parameters<StationSink["mesh"]>[0]) {
      const first = vertices;
      const count = part.positions.length / 3;
      for (let start = 0; start < count; start += 256) {
        if (start) yield;
        appendVertices(part, start, Math.min(count, start + 256));
      }
      for (let start = 0; start < part.indices.length; start += 1536) {
        yield;
        appendTriangles(
          part.indices,
          first,
          start,
          Math.min(part.indices.length, start + 1536),
        );
      }
    }
    function appendVertices(
      part: Parameters<StationSink["mesh"]>[0],
      start: number,
      end: number,
    ) {
      for (let i = start; i < end; i++) {
        const at = vertex(
          part.slot,
          part.positions[i * 3]!,
          part.positions[i * 3 + 1]!,
          part.positions[i * 3 + 2]!,
          part.normals[i * 3]!,
          part.normals[i * 3 + 1]!,
          part.normals[i * 3 + 2]!,
          part.shades?.[i] ?? 1,
          part.palette,
        );
        if (part.tints) {
          const page = pageOf(at),
            tint = offset(at) + 3;
          for (let k = 0; k < 3; k++) page[tint + k] = part.tints[i * 3 + k]!;
        }
      }
    }
    function appendTriangles(
      source: ArrayLike<number>,
      first: number,
      start: number,
      end: number,
    ) {
      for (let i = start; i < end; i += 3) {
        const a = first + source[i]!,
          b = first + source[i + 2]!,
          cIdx = first + source[i + 1]!;
        if (keepTri(a, b, cIdx)) indices.push(a, b, cIdx);
      }
    }
    return {
      box(slot, [x0, y0, z0], [x1, y1, z1], { shade = 1, skip = "" } = {}) {
        // u(p) d(own) f(ront, -y) b(ack, +y) l(eft, -x) r(ight, +x)
        const faces: [string, Point3[], Point3][] = [
          [
            "u",
            [
              [x0, y0, z1],
              [x1, y0, z1],
              [x1, y1, z1],
              [x0, y1, z1],
            ],
            [0, 0, 1],
          ],
          [
            "d",
            [
              [x0, y1, z0],
              [x1, y1, z0],
              [x1, y0, z0],
              [x0, y0, z0],
            ],
            [0, 0, -1],
          ],
          [
            "f",
            [
              [x0, y0, z0],
              [x1, y0, z0],
              [x1, y0, z1],
              [x0, y0, z1],
            ],
            [0, -1, 0],
          ],
          [
            "b",
            [
              [x1, y1, z0],
              [x0, y1, z0],
              [x0, y1, z1],
              [x1, y1, z1],
            ],
            [0, 1, 0],
          ],
          [
            "l",
            [
              [x0, y1, z0],
              [x0, y0, z0],
              [x0, y0, z1],
              [x0, y1, z1],
            ],
            [-1, 0, 0],
          ],
          [
            "r",
            [
              [x1, y0, z0],
              [x1, y1, z0],
              [x1, y1, z1],
              [x1, y0, z1],
            ],
            [1, 0, 0],
          ],
        ];
        for (const [key, points, n] of faces)
          if (!skip.includes(key)) face(slot, points, n, shade);
      },
      plate(slot, points, z, shade = 1) {
        face(
          slot,
          points.map(([x, y]) => [x, y, z]),
          [0, 0, 1],
          shade,
        );
      },
      drum(slot, [x, y, z], radius, height, options = {}) {
        const { sides = 12, shade = 1, topRadius = radius } = options;
        const ring = (r: number, i: number, h: number): Point3 => [
          x + r * Math.cos((i * 2 * Math.PI) / sides),
          y + r * Math.sin((i * 2 * Math.PI) / sides),
          h,
        ];
        for (let i = 0; i < sides; i++) {
          const middle = ((i + 0.5) * 2 * Math.PI) / sides;
          face(
            slot,
            [
              ring(radius, i, z),
              ring(radius, i + 1, z),
              ring(topRadius, i + 1, z + height),
              ring(topRadius, i, z + height),
            ],
            [Math.cos(middle), Math.sin(middle), 0],
            shade,
          );
        }
        if (topRadius > 0)
          face(
            slot,
            Array.from({ length: sides }, (_, i) =>
              ring(topRadius, i, z + height),
            ),
            [0, 0, 1],
            shade,
          );
      },
      mesh(part, steps) {
        if (steps) steps.push(meshSteps(part));
        else {
          // Synchronous stamps need neither a generator nor its yield records.
          const first = vertices;
          appendVertices(part, 0, part.positions.length / 3);
          appendTriangles(part.indices, first, 0, part.indices.length);
        }
      },
      lamp([x, y, z], watts, slot, row = palette) {
        lamps.push({
          at: [ox + x * c - y * s, oz + z, -(oy + x * s + y * c)],
          watts,
          slot,
          row: inBlock(row),
        });
      },
      glow({ at: [x, y, z], u, v, ...rest }, row = palette) {
        const arrow = ([a, b, up]: Point3): Point3 => [
          a * c - b * s,
          up,
          -(a * s + b * c),
        ];
        glows.push({
          ...rest,
          at: [ox + x * c - y * s, oz + z, -(oy + x * s + y * c)],
          u: arrow(u),
          v: arrow(v),
          row: inBlock(row),
        });
      },
      at: (x, y, z = 0, by = 0) =>
        sink(ox + x * c - y * s, oy + x * s + y * c, oz + z, turn + by),
    };
  }
  return {
    ...sink(0, 0, 0, 0),
    get triangles() {
      return indices.length / 3;
    },
    lamps,
    glows,
    raw: () => ({
      get positions() {
        return (positions ??= flatten(3, position));
      },
      indices,
      get paints() {
        return (paints ??= flatten(2, paintOf));
      },
    }),
    shades() {
      const colors: number[] = [];
      for (let i = 0; i < vertices; i++) {
        const page = pageOf(i),
          tint = offset(i) + 3;
        colors.push(page[tint]!, page[tint + 1]!, page[tint + 2]!, 1);
      }
      return colors;
    },
    light(...args) {
      finishSteps(this.lightSteps(...args));
    },
    *lightSteps(lights, ambient, inside = false, dirty = false) {
      // Lamps by the squares of a grid, so a vertex asks only those near it.
      const grid = new Map<string, StationLight[]>(),
        cell = (v: number) => Math.floor(v / LAMP_REACH_M);
      for (const light of lights)
        for (let i = -1; i <= 1; i++)
          for (let j = -1; j <= 1; j++) {
            const key = `${cell(light.at[0]) + i},${cell(light.at[2]) + j}`,
              list = grid.get(key);
            if (list) list.push(light);
            else grid.set(key, [light]);
          }
      const sum = [ambient, ambient, ambient];
      let key = "",
        near: StationLight[] = [],
        cx = NaN,
        cz = NaN;
      for (let v = 0; v < vertices; v++) {
        if (v && v % 256 === 0) yield;
        const page = pageOf(v),
          start = offset(v);
        const x = page[start + 6]!,
          y = page[start + 7]!,
          z = page[start + 8]!;
        sum[0] = sum[1] = sum[2] = ambient;
        if (cell(x) !== cx || cell(z) !== cz) {
          key = `${(cx = cell(x))},${(cz = cell(z))}`;
          near = grid.get(key) ?? [];
        }
        for (let i = 0; i < near.length; i++) {
          const { at, watts, color, shadow } = near[i]!;
          const dx = at[0] - x,
            dy = at[1] - y,
            dz = at[2] - z,
            square = dx * dx + dy * dy + dz * dz,
            edge = 1 - square / (LAMP_REACH_M * LAMP_REACH_M);
          if (edge <= 0) continue;
          const facing =
            (dx * page[start]! +
              dy * page[start + 1]! +
              dz * page[start + 2]!) /
            Math.sqrt(square + 1e-6);
          // A lamp is a bar, not a point: faces along it still catch some.
          const lit = facing * 0.75 + 0.25;
          if (lit <= 0 || (shadow && inLampShadow(shadow, x, z))) continue;
          const share = (LAMP_GAIN * watts * lit * edge * edge) / (square + 1);
          for (let k = 0; k < 3; k++) sum[k]! += share * color[k]!;
        }
        const slot = paintOf(v, 0);
        const soft =
          inside && slot === PLATE_SLOT
            ? softened(Math.max(sum[0]!, sum[1]!, sum[2]!))
            : 1;
        const dirt = dirty && !SHINES.has(slot) ? dirtAt(x, y, z) : undefined;
        for (let k = 0; k < 3; k++)
          page[start + 3 + k]! *=
            sum[k]! * soft * (dirt ? 1 - dirt * DIRT[k]! : 1);
      }
    },
    *packSteps() {
      const data = indices.length ? yield* packed(indices) : undefined;
      return (name, scene, held = false) =>
        data && meshOf(name, scene, data, held);
    },
    packCompact(tilt = false) {
      return indices.length ? packPartCompact(indices, tilt) : undefined;
    },
    packPartsCompact(turn = 0, partM = STATION_PART_M, tilt = false) {
      if (!indices.length) return [];
      return finishSteps(partsOf(turn, partM)).map((part) =>
        packPartCompact(part, tilt),
      );
    },
    build: (name, scene, held = false) =>
      indices.length
        ? meshOf(name, scene, finishSteps(packed(indices)), held)
        : undefined,
    aside() {
      body = indices.length;
    },
    parts(...args) {
      return finishSteps(this.partSteps(...args));
    },
    *partSteps(name, scene, turn = 0, held = false, partM = STATION_PART_M) {
      const builds: (() => Mesh)[] = [];
      for (const [i, part] of (yield* partsOf(turn, partM)).entries()) {
        const data = yield* packed(part);
        builds.push(() => meshOf(i ? `${name}#${i}` : name, scene, data, held));
        yield;
      }
      return builds;
    },
    buildParts(...args) {
      return this.parts(...args).map((make) => make());
    },
  };
}
export const STATION_PALETTE_COLUMNS = 16;
/** Rows of one block: every paint there is. */
export const STATION_PALETTE_ROWS = 64;
/** The paint table has the same block again for each power section, so all that
 * stands in a section can be lit by itself. The first block is always lit. */
export const STATION_TABLE_BLOCKS = 16;
export const STATION_TABLE_ROWS = STATION_PALETTE_ROWS * STATION_TABLE_BLOCKS;
/** The first row after the districts: paint sets of the kit and furniture. */
export const STATION_PAINT_SET_ROW = 16;

export { finishSteps };
