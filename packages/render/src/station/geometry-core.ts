/**
 * Pure Babylon-free station geometry builder, compact typed-array packer,
 * and pre-packed mesh joiner. Shared by the off-thread exterior worker and
 * `geometry.ts` so the worker never bundles `@babylonjs/core`.
 */
import { inLampShadow, type LampShadow } from "../lamp-walls";
import { finishSteps } from "../steps";
import { packLightAt } from "./packed-light-math";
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
/** Where a sink stands: its origin with Z up, and how far it is turned about Z. */
export interface StationPlace {
  x: number;
  y: number;
  z: number;
  cos: number;
  sin: number;
}
export const placedLamp = (
  { x: ox, y: oy, z: oz, cos: c, sin: s }: StationPlace,
  [x, y, z]: Point3,
  watts: number,
  slot: StationSlot,
  row: number,
): StationLamp => ({
  at: [ox + x * c - y * s, oz + z, -(oy + x * s + y * c)],
  watts,
  slot,
  row,
});
export function placedGlow(
  { x: ox, y: oy, z: oz, cos: c, sin: s }: StationPlace,
  { at: [x, y, z], u, v, ...rest }: Omit<StationGlow, "row">,
  row: number,
): StationGlow {
  const arrow = ([a, b, up]: Point3): Point3 => [
    a * c - b * s,
    up,
    -(a * s + b * c),
  ];
  return {
    ...rest,
    at: [ox + x * c - y * s, oz + z, -(oy + x * s + y * c)],
    u: arrow(u),
    v: arrow(v),
    row,
  };
}
export type StationLight = Omit<StationLamp, "slot" | "row"> & {
  shadow?: LampShadow;
  /** Linear, the strongest part 1. */
  color: readonly [number, number, number];
};

const PLATE_SLOT = STATION_SLOTS.indexOf("primary");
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
export const STATION_PALETTE_COLUMNS = 16;
/** Rows of one block: every paint there is. */
export const STATION_PALETTE_ROWS = 64;
/** The paint table has the same block again for each power section, so all that
 * stands in a section can be lit by itself. The first block is always lit. */
export const STATION_TABLE_BLOCKS = 16;
export const STATION_TABLE_ROWS = STATION_PALETTE_ROWS * STATION_TABLE_BLOCKS;
/** The first row after the districts: paint sets of the kit and furniture. */
export const STATION_PAINT_SET_ROW = 16;

const SHINES = new Set(
  STATION_SLOTS.flatMap((slot, i) => (slot.startsWith("emit") ? [i] : [])),
);
const DIRT = [0.42, 0.56, 0.66] as const;
const speck = (x: number, y: number, z: number) => {
  let n =
    Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 974711);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};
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

interface IndexedLamp {
  x: number;
  y: number;
  z: number;
  gain: number;
  red: number;
  green: number;
  blue: number;
  shadow?: LampShadow;
}

export interface StationLightGrid {
  cellM: number;
  columns: Map<number, Map<number, IndexedLamp[]>>;
}

/** The first test in inLampShadow is linear. If even its maximum over
 * the cell fails for every wall, no vertex in the cell needs a shadow test.
 * Keep the same subtraction and multiplication order at wall boundaries. */
function mayCastShadow(
  shadow: LampShadow,
  i: number,
  j: number,
  cellM: number,
) {
  for (const { a, b, c, d, limit } of shadow.runs) {
    const dx = (d > b ? i + 1 : i) * cellM - shadow.x,
      dz = (a > c ? j + 1 : j) * cellM - shadow.z;
    if ((d - b) * dx + (a - c) * dz > limit) return true;
  }
  return false;
}

export function* stationLightGridSteps(
  lights: readonly StationLight[],
  scope: "room" | "piece",
): Generator<void, StationLightGrid> {
  // Rooms amortize smaller cells over many pieces. For a single bake
  // retain the nine-cell neighbourhood and original interruption interval.
  const room = scope === "room",
    radius = room ? 4 : 1,
    cellM = LAMP_REACH_M / radius,
    columns: StationLightGrid["columns"] = new Map();
  // Append in source order: changing the order changes floating-point sums.
  for (let li = 0; li < lights.length; li++) {
    if (li && li % (room ? 8 : 128) === 0) yield;
    const {
        at: [x, y, z],
        watts,
        color: [red, green, blue],
        shadow,
      } = lights[li]!,
      lamp = { x, y, z, gain: LAMP_GAIN * watts, red, green, blue, shadow },
      clear = room && shadow ? { ...lamp, shadow: undefined } : lamp,
      cx = Math.floor(x / cellM),
      cz = Math.floor(z / cellM);
    for (let u = -radius; u <= radius; u++) {
      const i = cx + u;
      let column = columns.get(i);
      if (!column) columns.set(i, (column = new Map()));
      const dx = Math.max(0, i * cellM - x, x - (i + 1) * cellM);
      for (let v = -radius; v <= radius; v++) {
        const j = cz + v;
        if (room) {
          // Even the closest point of the cell may be out of reach.
          const dz = Math.max(0, j * cellM - z, z - (j + 1) * cellM);
          if (dx * dx + dz * dz >= LAMP_REACH_M * LAMP_REACH_M) continue;
        }
        const light =
            room && shadow && !mayCastShadow(shadow, i, j, cellM)
              ? clear
              : lamp,
          list = column.get(j);
        if (list) list.push(light);
        else column.set(j, [light]);
      }
    }
  }
  return { cellM, columns };
}

/** A solid wall segment whose inward surface hides flush fixture backs. */
export interface StationWallCullPlane {
  ax: number;
  ay: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  length: number;
  maxZ: number;
}
export interface StationGeometryOptions {
  floorBackingLast?: boolean;
  lenses?: readonly Point3[];
  cullDownward?: boolean;
  wallBackCull?: readonly StationWallCullPlane[];
}

export interface StationGeometryBase extends StationSink {
  readonly triangles: number;
  readonly lamps: readonly StationLamp[];
  readonly glows: readonly StationGlow[];
  light(
    lights: readonly StationLight[] | StationLightGrid,
    ambient: number,
    inside?: boolean,
    dirty?: boolean,
  ): void;
  lightSteps(
    ...args: Parameters<StationGeometryBase["light"]>
  ): Generator<void, void>;
  raw(): {
    positions: readonly number[];
    indices: readonly number[];
    paints: readonly number[];
  };
  shades(): readonly number[];
  packCompact(tilt?: boolean): PackedStationMesh | undefined;
  packPartsCompact(
    turn?: number,
    partM?: number,
    tilt?: boolean,
  ): PackedStationMesh[];
  aside(): void;
}

export interface StationGeometryCore extends StationGeometryBase {
  /** Internal helpers used by `geometry.ts` to produce Babylon `Mesh` without duplicating logic. */
  _packAllRaw(): Generator<void, PackedStationMesh | undefined>;
  _partsRaw(
    turn: number,
    partM: number,
  ): Generator<void, { index: number; part: PackedStationMesh }[]>;
}

/** Other paints are taken from the block of `palette`, so they go dark with the same power. */
export function stationBlockRow(palette: number) {
  const block = palette - (palette % STATION_PALETTE_ROWS);
  return (row: number) => (row < STATION_PALETTE_ROWS ? block + row : row);
}

/** Pure Babylon-free station geometry accumulator and packer. */
export function createStationGeometryCore(
  palette: number,
  options: StationGeometryOptions = {},
): StationGeometryCore {
  const { cullDownward = false, wallBackCull, lenses } = options;
  const inBlock = stationBlockRow(palette);
  const indices: number[] = [],
    lamps: StationLamp[] = [],
    glows: StationGlow[] = [];
  const pages: Float64Array[] = [],
    swatches: Int16Array[] = [];
  const pageSize = 128,
    pageMask = 127,
    pageShift = 7,
    stride = 9;
  let vertices = 0;
  const offset = (corner: number) => (corner & pageMask) * stride;
  const pageOf = (corner: number) => pages[corner >> pageShift]!;
  const paintOf = (corner: number, axis: number) =>
    swatches[corner >> pageShift]![((corner & pageMask) << 1) + axis]!;
  const normal = (corner: number, axis: number) =>
    pages[corner >> pageShift]![(corner & pageMask) * stride + axis]!;
  const position = (corner: number, axis: number) =>
    pages[corner >> pageShift]![(corner & pageMask) * stride + 6 + axis]!;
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
  let body = Infinity;

  function* packedRaw(
    part: readonly number[],
  ): Generator<void, PackedStationMesh> {
    const at = new Uint32Array(vertices),
      corners = new Uint32Array(Math.min(vertices, part.length)),
      index = new Uint32Array(part.length);
    let count = 0;
    for (let i = 0; i < part.length; i++) {
      if (i && i % 3072 === 0) yield;
      const corner = part[i]!;
      let mapped = at[corner]!;
      if (!mapped) {
        corners[count] = corner;
        mapped = ++count;
        at[corner] = mapped;
      }
      index[i] = mapped - 1;
    }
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
      if (own && own % 1024 === 0) yield;
      const corner = corners[own]!,
        pageIdx = corner >> pageShift,
        local = corner & pageMask,
        page = pages[pageIdx]!,
        start = local * stride,
        swatch = swatches[pageIdx]!,
        pAt = local << 1;
      const px = Math.fround(page[start + 6]!),
        py = Math.fround(page[start + 7]!),
        pz = Math.fround(page[start + 8]!);
      const p3 = own * 3;
      points[p3] = px;
      points[p3 + 1] = py;
      points[p3 + 2] = pz;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (pz < minZ) minZ = pz;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
      if (pz > maxZ) maxZ = pz;
      const n4 = own << 2;
      const n0 = Math.fround(page[start]!);
      const n1 = Math.fround(page[start + 1]!);
      const n2 = Math.fround(page[start + 2]!);
      normals[n4] = Math.round(Math.max(-1, Math.min(1, n0)) * 32767);
      normals[n4 + 1] = Math.round(Math.max(-1, Math.min(1, n1)) * 32767);
      normals[n4 + 2] = Math.round(Math.max(-1, Math.min(1, n2)) * 32767);
      const u = Math.fround((swatch[pAt]! + 0.5) / STATION_PALETTE_COLUMNS),
        v = Math.fround((swatch[pAt + 1]! + 0.5) / STATION_TABLE_ROWS);
      const u2 = own << 1;
      uvs2[u2] = Math.round(u * 65535);
      uvs2[u2 + 1] = Math.round(v * 65535);
      packLightAt(
        packedLight,
        n4,
        Math.fround(page[start + 3]!),
        Math.fround(page[start + 4]!),
        Math.fround(page[start + 5]!),
      );
    }
    let outIndices: Uint16Array | Uint32Array;
    if (options.floorBackingLast) {
      const Indices = count < 65_536 ? Uint16Array : Uint32Array;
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
      outIndices = ordered;
    } else {
      outIndices = count < 65_536 ? new Uint16Array(index) : index;
    }
    return {
      positions: points,
      normals,
      uvs2,
      indices: outIndices,
      packedLight,
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    };
  }

  function packPartCompact(
    part: readonly number[],
    tilt: boolean,
  ): PackedStationMesh {
    const at = new Uint32Array(vertices),
      corners = new Uint32Array(Math.min(vertices, part.length)),
      index = new Uint32Array(part.length);
    let count = 0;
    for (let i = 0; i < part.length; i++) {
      const corner = part[i]!;
      let mapped = at[corner]!;
      if (!mapped) {
        corners[count] = corner;
        mapped = ++count;
        at[corner] = mapped;
      }
      index[i] = mapped - 1;
    }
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
        pageIdx = corner >> pageShift,
        local = corner & pageMask,
        page = pages[pageIdx]!,
        start = local * stride,
        swatch = swatches[pageIdx]!,
        pAt = local << 1;
      const px = Math.fround(page[start + 6]!),
        py = Math.fround(page[start + 7]!),
        pz = Math.fround(page[start + 8]!);
      const p3 = own * 3;
      points[p3] = px;
      points[p3 + 1] = py;
      points[p3 + 2] = pz;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (pz < minZ) minZ = pz;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
      if (pz > maxZ) maxZ = pz;
      const n4 = own << 2;
      const n0 = Math.fround(page[start]!);
      const n1 = Math.fround(page[start + 1]!);
      const n2 = Math.fround(page[start + 2]!);
      normals[n4] = Math.round(Math.max(-1, Math.min(1, n0)) * 32767);
      normals[n4 + 1] = Math.round(Math.max(-1, Math.min(1, n1)) * 32767);
      normals[n4 + 2] = Math.round(Math.max(-1, Math.min(1, n2)) * 32767);
      const u = Math.fround((swatch[pAt]! + 0.5) / STATION_PALETTE_COLUMNS),
        v = Math.fround((swatch[pAt + 1]! + 0.5) / STATION_TABLE_ROWS);
      const u2 = own << 1;
      uvs2[u2] = Math.round(u * 65535);
      uvs2[u2 + 1] = Math.round(v * 65535);
      packLightAt(
        packedLight,
        n4,
        Math.fround(page[start + 3]!),
        Math.fround(page[start + 4]!),
        Math.fround(page[start + 5]!),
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

  function* partsOf(turn: number, partM: number) {
    if (!indices.length) return [];
    const c = Math.cos(turn),
      s = Math.sin(turn),
      middles = new Float64Array((indices.length / 3) * 2);
    let minU = Infinity,
      minV = Infinity,
      maxU = -Infinity,
      maxV = -Infinity;
    for (let i = 0, at = 0; i < indices.length; i += 3, at += 2) {
      if (i && i % 3072 === 0) yield;
      const i0 = indices[i]!,
        i1 = indices[i + 1]!,
        i2 = indices[i + 2]!;
      const p0 = pages[i0 >> pageShift]!,
        s0 = (i0 & pageMask) * stride;
      const p1 = pages[i1 >> pageShift]!,
        s1 = (i1 & pageMask) * stride;
      const p2 = pages[i2 >> pageShift]!,
        s2 = (i2 & pageMask) * stride;
      const x = p0[s0 + 6]! / 3 + p1[s1 + 6]! / 3 + p2[s2 + 6]! / 3;
      const y = -p0[s0 + 8]! / 3 - p1[s1 + 8]! / 3 - p2[s2 + 8]! / 3;
      const u = x * c + y * s,
        v = y * c - x * s;
      middles[at] = u;
      middles[at + 1] = v;
      if (i >= body) continue;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const width = Math.max(1, Math.round((maxU - minU) / partM)),
      height = Math.max(1, Math.round((maxV - minV) / partM));
    if (width === 1 && height === 1) return [indices];
    const buckets: (number[] | undefined)[] = new Array(width * height);
    const spanU = maxU - minU || 1,
      spanV = maxV - minV || 1;
    for (let i = 0, at = 0; i < indices.length; i += 3, at += 2) {
      if (i && i % 3072 === 0) yield;
      const u = Math.max(
          0,
          Math.min(
            width - 1,
            Math.floor(((middles[at]! - minU) / spanU) * width),
          ),
        ),
        v = Math.max(
          0,
          Math.min(
            height - 1,
            Math.floor(((middles[at + 1]! - minV) / spanV) * height),
          ),
        ),
        key = v * width + u;
      let part = buckets[key];
      if (!part) buckets[key] = part = [];
      part.push(indices[i]!, indices[i + 1]!, indices[i + 2]!);
    }
    const out: number[][] = [];
    for (let k = 0; k < buckets.length; k++) {
      const part = buckets[k];
      if (part) out.push(part);
    }
    return out;
  }

  function sink(ox: number, oy: number, oz: number, turn: number): StationSink {
    const c = Math.cos(turn),
      s = Math.sin(turn),
      place: StationPlace = { x: ox, y: oy, z: oz, cos: c, sin: s };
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
      const slotIndex = STATION_SLOTS.indexOf(part.slot),
        paintRow = inBlock(part.palette ?? palette),
        pos = part.positions,
        norm = part.normals,
        shades = part.shades,
        tints = part.tints;
      for (let i = start; i < end; i++) {
        const corner = vertices++,
          local = corner & pageMask,
          base = local * stride;
        if (!local) {
          pages.push(new Float64Array(pageSize * stride));
          swatches.push(new Int16Array(pageSize * 2));
        }
        const pageIdx = corner >> pageShift,
          page = pages[pageIdx]!,
          paint = swatches[pageIdx]!,
          pAt = local << 1,
          i3 = i * 3;
        const x = pos[i3]!,
          y = pos[i3 + 1]!,
          z = pos[i3 + 2]!;
        const wx = ox + x * c - y * s,
          wy = oz + z,
          wz = -(oy + x * s + y * c);
        page[base + 6] = wx;
        page[base + 7] = wy;
        page[base + 8] = wz;
        paint[pAt] = slotIndex;
        paint[pAt + 1] = paintRow;
        if (positions) positions.push(wx, wy, wz);
        if (paints) paints.push(slotIndex, paintRow);
        const nx = norm[i3]!,
          ny = norm[i3 + 1]!,
          nz = norm[i3 + 2]!;
        page[base] = nx * c - ny * s;
        page[base + 1] = nz;
        page[base + 2] = -(nx * s + ny * c);
        if (tints) {
          page[base + 3] = tints[i3]!;
          page[base + 4] = tints[i3 + 1]!;
          page[base + 5] = tints[i3 + 2]!;
        } else {
          const shade = shades?.[i] ?? 1;
          page[base + 3] = page[base + 4] = page[base + 5] = shade;
        }
      }
    }
    const needsTriCull = !!(cullDownward || lenses || wallBackCull?.length);
    function appendTriangles(
      source: ArrayLike<number>,
      first: number,
      start: number,
      end: number,
    ) {
      if (!needsTriCull) {
        for (let i = start; i < end; i += 3)
          indices.push(
            first + source[i]!,
            first + source[i + 2]!,
            first + source[i + 1]!,
          );
        return;
      }
      for (let i = start; i < end; i += 3) {
        const a = first + source[i]!,
          b = first + source[i + 2]!,
          cIdx = first + source[i + 1]!;
        if (keepTri(a, b, cIdx)) indices.push(a, b, cIdx);
      }
    }
    return {
      box(slot, [x0, y0, z0], [x1, y1, z1], { shade = 1, skip = "" } = {}) {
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
          const first = vertices;
          appendVertices(part, 0, part.positions.length / 3);
          appendTriangles(part.indices, first, 0, part.indices.length);
        }
      },
      lamp(at, watts, slot, row = palette) {
        lamps.push(placedLamp(place, at, watts, slot, inBlock(row)));
      },
      glow(surface, row = palette) {
        glows.push(placedGlow(place, surface, inBlock(row)));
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
      const { cellM, columns } =
        "columns" in lights
          ? lights
          : yield* stationLightGridSteps(lights, "piece");
      const empty: IndexedLamp[] = [];
      let near = empty,
        cx = NaN,
        cz = NaN;
      for (let v = 0; v < vertices; v++) {
        if (v && v % 192 === 0) yield;
        const page = pageOf(v),
          start = offset(v);
        const x = page[start + 6]!,
          y = page[start + 7]!,
          z = page[start + 8]!;
        let red = ambient,
          green = ambient,
          blue = ambient;
        const ix = Math.floor(x / cellM),
          iz = Math.floor(z / cellM);
        if (ix !== cx || iz !== cz) {
          cx = ix;
          cz = iz;
          near = columns.get(cx)?.get(cz) ?? empty;
        }
        const nx = page[start]!,
          ny = page[start + 1]!,
          nz = page[start + 2]!;
        for (let i = 0; i < near.length; i++) {
          const lamp = near[i]!;
          const dx = lamp.x - x,
            dy = lamp.y - y,
            dz = lamp.z - z,
            square = dx * dx + dy * dy + dz * dz,
            edge = 1 - square / (LAMP_REACH_M * LAMP_REACH_M);
          if (edge <= 0) continue;
          const facing =
            (dx * nx + dy * ny + dz * nz) / Math.sqrt(square + 1e-6);
          const lit = facing * 0.75 + 0.25;
          if (lit <= 0 || (lamp.shadow && inLampShadow(lamp.shadow, x, z)))
            continue;
          const share = (lamp.gain * lit * edge * edge) / (square + 1);
          red += share * lamp.red;
          green += share * lamp.green;
          blue += share * lamp.blue;
        }
        const slot = paintOf(v, 0);
        const soft =
          inside && slot === PLATE_SLOT
            ? softened(Math.max(red, green, blue))
            : 1;
        const dirt = dirty && !SHINES.has(slot) ? dirtAt(x, y, z) : undefined;
        page[start + 3]! *= red * soft * (dirt ? 1 - dirt * DIRT[0] : 1);
        page[start + 4]! *= green * soft * (dirt ? 1 - dirt * DIRT[1] : 1);
        page[start + 5]! *= blue * soft * (dirt ? 1 - dirt * DIRT[2] : 1);
      }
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
    aside() {
      body = indices.length;
    },
    *_packAllRaw() {
      if (!indices.length) return undefined;
      return yield* packedRaw(indices);
    },
    *_partsRaw(turn: number, partM: number) {
      const out: { index: number; part: PackedStationMesh }[] = [];
      for (const [index, part] of (yield* partsOf(turn, partM)).entries()) {
        out.push({ index, part: yield* packedRaw(part) });
        yield;
      }
      return out;
    },
  };
}

/** Joins pre-packed station meshes that share the same parent frame (identity transform) in a worker. */
export function joinPackedMeshes(
  parts: readonly PackedStationMesh[],
  tilt = true,
): PackedStationMesh | undefined {
  let points = 0,
    corners = 0;
  for (const part of parts) {
    points += part.positions.length / 3;
    corners += part.indices.length;
  }
  if (!corners) return undefined;
  const positions = new Float32Array(points * 3),
    normals = new Int16Array(points * 4),
    uvs2 = new Uint16Array(points * 2),
    packedLight = new Uint8Array(points * 4),
    indices =
      points < 65_536 ? new Uint16Array(corners) : new Uint32Array(corners);
  let point = 0,
    corner = 0;
  const min: [number, number, number] = [Infinity, Infinity, Infinity],
    max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const part of parts) {
    const count = part.positions.length / 3;
    positions.set(part.positions, point * 3);
    normals.set(part.normals, point * 4);
    uvs2.set(part.uvs2, point * 2);
    packedLight.set(part.packedLight, point * 4);
    for (let k = 0; k < 3; k++) {
      if (part.min[k]! < min[k]!) min[k] = part.min[k]!;
      if (part.max[k]! > max[k]!) max[k] = part.max[k]!;
    }
    for (let i = 0; i < part.indices.length; i++)
      indices[corner++] = point + part.indices[i]!;
    point += count;
  }
  let outIndices: Uint16Array | Uint32Array = indices;
  let tiltEnds: Uint32Array | undefined;
  if (tilt) {
    const sorted = sortTiltIndices(positions, outIndices);
    if (sorted) {
      outIndices = sorted.indices;
      tiltEnds = sorted.ends;
    }
  }
  return {
    positions,
    normals,
    uvs2,
    packedLight,
    indices: outIndices,
    ...(tiltEnds && { tiltEnds }),
    min,
    max,
  };
}
