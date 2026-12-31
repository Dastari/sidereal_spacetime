/**
 * Reads a station kit file: a GLB with one node for each piece and level of
 * detail, plain arrays and no images (scripts/art_library/station_kit/glb.py).
 * No GPU here: a piece is stamped into the merged mesh of a room.
 */
import {
  STATION_PALETTE_COLUMNS,
  STATION_SLOTS,
  type Point3,
  type StationSink,
  type StationSlot,
} from "../station/geometry-core";
import { keptFor } from "./kept";
import { stationKitGlows, type StationKitGlow } from "./kit-glows";

/**
 * `clear` is see-through glass, `glow` the lit pane that can stand in for it,
 * `signal` the lamps of a portal or gate that change colour with its state.
 */
export type StationKitLayer = "solid" | "clear" | "glow" | "signal";
export interface StationKitSocket {
  name: string;
  /** Metres in the piece's frame. Like the piece, it looks to -Y. */
  at: [number, number, number];
  /** Radians about Z. */
  turn?: number;
  /** Width and height, metres. */
  size?: [number, number];
  /** Radians it leans up; below 0 it looks down. */
  tilt?: number;
}
/** One moving panel of a door, closed. Open: `at.x` plus `travel` away from the middle. */
export interface StationKitLeaf {
  piece: string;
  at: [number, number];
  turned: boolean;
  travel: number;
}
export interface StationKitFacts {
  cells: [number, number, number];
  /** x0, y0, x1, y1 and height of what a body cannot enter. */
  collision: [number, number, number, number, number][];
  sockets?: StationKitSocket[];
  leaves?: StationKitLeaf[];
  /** x, y, z, watts and colour of each lamp that lights its surroundings. */
  lamps?: [
    number,
    number,
    number,
    number,
    (
      | "emit_a"
      | "emit_b"
      | "amber"
      | "beam"
      | "interior"
      /** A paint: the light of its own lamps. */
      | `den:${string}`
    ),
  ][];
}
interface Part {
  slot: StationSlot;
  /** A fixed paint by name (leaves, wood, safety yellow); none: the room's. */
  paint?: string;
  positions: number[];
  normals: number[];
  shades: number[];
  indices: number[];
}
export interface StationKitPiece extends StationKitFacts {
  id: string;
  /** Near and far version. */
  lods: Partial<Record<StationKitLayer, Part[]>>[];
  /** Parts that move by themselves, such as a lid, near version only. */
  moving: Record<
    string,
    { pivot: [number, number, number]; parts: Part[] } | undefined
  >;
}
export interface StampOptions {
  /** Only for ordered, incremental construction. Drain before the next stamp. */
  steps?: Generator<void, void>[];
  lod?: number;
  /** Lighter or darker than the piece was made. */
  shade?: number;
  layer?: StationKitLayer;
  /** One of the piece's moving parts instead of a layer. */
  moving?: string;
  /** Stretch along the piece's own axes, for sizes that are no whole metres. */
  stretch?: readonly [number, number, number];
  /** Another paint for the whole piece. */
  slot?: StationSlot;
}
export interface StationKit {
  has(id: string): boolean;
  piece(id: string): StationKitPiece | undefined;
  ids(): string[];
  /** Draws a piece into a room's mesh with its origin at x, y, z, turned about Z. */
  stamp(
    sink: StationSink,
    id: string,
    x?: number,
    y?: number,
    z?: number,
    turn?: number,
    options?: StampOptions,
  ): void;
}

const stretched = keptFor<Float64Array>(24),
  shaded = keptFor<Float64Array>(8);
/** `values` times `by`, one number of it after the other. */
function times(values: readonly number[], by: readonly number[]) {
  const out = new Float64Array(values.length);
  for (let i = 0, k = 0; i < out.length; i++) {
    out[i] = values[i]! * by[k]!;
    if (++k === by.length) k = 0;
  }
  return out;
}

/** Record lightweight placement instructions first. Apply one piece, including
 * its lamps, before starting the next. No extra submeshes in the result.
 * The callback must only place kit pieces, never mix in loose primitives. */
export function* stampSteps(kit: StationKit, draw: (kit: StationKit) => void) {
  const stamps: Parameters<StationKit["stamp"]>[] = [];
  draw({ ...kit, stamp: (...args) => stamps.push(args) });
  for (const [sink, id, x, y, z, turn, options] of stamps) {
    const steps: Generator<void, void>[] = [];
    kit.stamp(sink, id, x, y, z, turn, { ...options, steps });
    yield;
    for (const work of steps) yield* work;
  }
}

const ARRAYS = {
  5120: Int8Array,
  5121: Uint8Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
} as const;
const SCALE: Record<number, number> = { 5120: 127, 5121: 255, 5123: 65_535 };
const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
interface Accessor {
  bufferView: number;
  componentType: keyof typeof ARRAYS;
  count: number;
  type: string;
  normalized?: boolean;
}
interface GltfFile {
  scenes?: { extras?: { pinned?: string[]; shadeScale?: number } }[];
  nodes: {
    name: string;
    mesh: number;
    extras?: StationKitFacts & { pivot?: [number, number, number] };
  }[];
  meshes: {
    primitives: { attributes: Record<string, number>; indices: number }[];
  }[];
  accessors: Accessor[];
  bufferViews: {
    byteOffset?: number;
    byteLength: number;
    byteStride?: number;
  }[];
}

/** Works a value out when it is first read, and keeps it. */
function lazy<T extends object, K extends keyof T>(
  target: T,
  key: K,
  make: () => T[K],
) {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    get() {
      const value = make();
      Object.defineProperty(target, key, { value, enumerable: true });
      return value;
    },
  });
}

/** Rows a file can name; row 0 is the paint of the placement. */
const PAINT_ROWS = 32;

/** Only the list of pieces is read at once. The triangles of a piece are unpacked
 * when it is first drawn, so a file that comes in during play costs no time. */
export function readStationKitFile(file: ArrayBuffer): StationKitPiece[] {
  const view = new DataView(file);
  if (file.byteLength < 28 || view.getUint32(0, true) !== 0x46546c67)
    throw new Error("Station kit file is not a GLB");
  const length = view.getUint32(12, true),
    gltf = JSON.parse(
      new TextDecoder().decode(new Uint8Array(file, 20, length)),
    ) as GltfFile,
    binary = 20 + length + 8;
  const numbers = (index: number) => {
    const { bufferView, componentType, count, type, normalized } =
        gltf.accessors[index]!,
      { byteOffset = 0, byteStride } = gltf.bufferViews[bufferView]!,
      Type = ARRAYS[componentType],
      width = WIDTH[type]!,
      step =
        (byteStride ?? Type.BYTES_PER_ELEMENT * width) / Type.BYTES_PER_ELEMENT,
      raw = new Type(file, binary + byteOffset, step * (count - 1) + width),
      scale = normalized ? 1 / SCALE[componentType]! : 1,
      out = new Array<number>(count * width);
    for (let i = 0; i < count; i++)
      for (let k = 0; k < width; k++)
        out[i * width + k] = raw[i * step + k]! * scale;
    return out;
  };
  const { pinned = [], shadeScale = 1 } = gltf.scenes?.[0]?.extras ?? {},
    pieces = new Map<string, StationKitPiece>();
  for (const node of gltf.nodes) {
    const match = /^(.*)\.lod(\d)(?:\.(clear|glow|signal)|\.part-(.+))?$/.exec(
      node.name,
    );
    if (!match) continue;
    const [, id, lod, layer = "solid", moving] = match as unknown as [
      string,
      string,
      string,
      StationKitLayer?,
      string?,
    ];
    let piece = pieces.get(id);
    if (!piece)
      pieces.set(
        id,
        (piece = { id, cells: [0, 0, 0], collision: [], lods: [], moving: {} }),
      );
    // Screens and armoured glass are primitives of their own, with a name for who looks for panes.
    const parts = () =>
      gltf.meshes[node.mesh]!.primitives.flatMap(({ attributes, indices }) =>
        split(
          numbers(attributes.POSITION!),
          numbers(attributes.NORMAL!),
          numbers(attributes.TEXCOORD_0!),
          numbers(attributes.COLOR_0!),
          numbers(indices),
          pinned,
          shadeScale,
        ),
      );
    if (moving) {
      if (lod === "0") {
        const part = { pivot: node.extras?.pivot ?? [0, 0, 0], parts: [] };
        lazy(part as { parts: Part[] }, "parts", parts);
        piece.moving[moving] = part as (typeof piece.moving)[string];
      }
      continue;
    }
    if (node.extras) Object.assign(piece, node.extras);
    lazy((piece.lods[Number(lod)] ??= {}), layer, parts);
  }
  return [...pieces.values()];
}

/** One part for each paint, in the station's frame: Z up, metres. */
function split(
  positions: number[],
  normals: number[],
  columns: number[],
  colors: number[],
  indices: number[],
  pinned: readonly string[],
  shadeScale: number,
): Part[] {
  const parts = new Map<number, Part>(),
    /** Place of each point in its part, counted from 1. A point has one paint. */
    placed = new Uint32Array(positions.length / 3);
  let part: Part | undefined,
    partKey = -1;
  for (const at of indices) {
    const column = Math.floor(columns[at * 2]! * STATION_PALETTE_COLUMNS),
      row = Math.floor(columns[at * 2 + 1]! * PAINT_ROWS),
      key = column * PAINT_ROWS + row;
    if (!part || key !== partKey) {
      const slot = STATION_SLOTS[column],
        paint = row ? pinned[row - 1] : undefined;
      if (!slot || (row && !paint))
        throw new Error("Station kit file has an unknown paint");
      part = parts.get(key);
      if (!part) {
        const empty = { positions: [], normals: [], shades: [], indices: [] };
        parts.set(key, (part = { slot, paint, ...empty }));
      }
      partKey = key;
    }
    let index = placed[at]!;
    if (!index) {
      const p = at * 3;
      placed[at] = index = part.shades.length + 1;
      part.positions.push(positions[p]!, -positions[p + 2]!, positions[p + 1]!);
      part.normals.push(normals[p]!, -normals[p + 2]!, normals[p + 1]!);
      part.shades.push(colors[at * 4]! * shadeScale);
    }
    part.indices.push(index - 1);
  }
  return [...parts.values()];
}

export function createStationKit(
  pieces: Iterable<StationKitPiece>,
  /** Row of the paint table for a fixed paint. */
  paintRow: (paint: string) => number | undefined = () => undefined,
): StationKit & {
  /** More pieces, from a file that came in later. */
  add(pieces: Iterable<StationKitPiece>): void;
} {
  const byId = new Map([...pieces].map((piece) => [piece.id, piece]));
  const glows = new Map<string, StationKitGlow[]>();
  /** Lit panes show a room, not a lamp, so they have no soft edge; nor have words bent from
   * tubes, where each letter would hide the next one. */
  const glowsOf = (piece: StationKitPiece, layer: StationKitLayer) => {
    if (layer !== "solid" && layer !== "signal") return [];
    if (piece.id.startsWith("den.sign.")) return [];
    const key = `${piece.id}:${layer}`;
    let found = glows.get(key);
    if (!found)
      glows.set(key, (found = stationKitGlows(piece.lods[0]?.[layer] ?? [])));
    return found;
  };
  return {
    add(more) {
      for (const piece of more) byId.set(piece.id, piece);
    },
    has: (id) => byId.has(id),
    piece: (id) => byId.get(id),
    ids: () => [...byId.keys()],
    stamp(sink, id, x = 0, y = 0, z = 0, turn = 0, options = {}) {
      const { lod = 0, layer = "solid", moving, stretch, shade } = options,
        piece = byId.get(id);
      if (!piece) throw new Error(`Station kit has no piece ${id}`);
      const parts = moving
        ? piece.moving[moving]?.parts
        : (piece.lods[lod] ?? piece.lods[0])?.[layer];
      if (!parts) return;
      const target = sink.at(x, y, z, turn);
      // Lamps that code switches shine only while their part is drawn.
      // A stage set behind glass has nothing solid and lights itself.
      const near = piece.lods[0];
      if (
        !moving &&
        layer === (near?.signal ? "signal" : near?.solid ? "solid" : "glow")
      )
        for (const [lx, ly, lz, watts, color] of piece.lamps ?? []) {
          const [sx, sy, sz] = stretch ?? [1, 1, 1];
          const at: [number, number, number] = [lx * sx, ly * sy, lz * sz];
          if (color.startsWith("den:"))
            target.lamp?.(at, watts, "emit_a", paintRow(color));
          else if (color !== "emit_a" && color !== "emit_b")
            target.lamp?.(
              at,
              watts,
              "emit_b",
              paintRow(
                color === "amber"
                  ? "safety"
                  : color === "beam"
                    ? "tractor"
                    : "interior",
              ),
            );
          else target.lamp?.(at, watts, color);
        }
      if (!moving && target.glow)
        for (const { paint, at, u, v, ...rest } of glowsOf(piece, layer)) {
          const scale = (p: Point3) =>
            stretch ? (p.map((n, k) => n * stretch[k]!) as Point3) : p;
          target.glow(
            { ...rest, at: scale(at), u: scale(u), v: scale(v) },
            paint === undefined ? undefined : paintRow(paint),
          );
        }
      for (const part of parts)
        target.mesh(
          {
            ...part,
            shades:
              shade === undefined
                ? part.shades
                : shaded(part.shades, shade, () => times(part.shades, [shade])),
            palette:
              part.paint === undefined || options.slot
                ? undefined
                : paintRow(part.paint),
            ...(options.slot && { slot: options.slot }),
            positions: stretch
              ? stretched(part.positions, stretch.join(), () =>
                  times(part.positions, stretch),
                )
              : part.positions,
          },
          options.steps,
        );
    },
  };
}

export async function loadStationKit(
  urls: readonly string[],
  read: (url: string) => Promise<ArrayBuffer> = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.arrayBuffer();
  },
  paintRow?: (paint: string) => number | undefined,
): Promise<StationKit> {
  const files = await Promise.all(urls.map(read));
  return createStationKit(files.flatMap(readStationKitFile), paintRow);
}
