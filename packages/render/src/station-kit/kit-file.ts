/**
 * Reads a station kit file: a GLB with one node for each piece and level of
 * detail, plain arrays and no images (scripts/art_library/station_kit/glb.py).
 * No GPU here: a piece is stamped into the merged mesh of a room.
 */
import {
  STATION_PALETTE_COLUMNS,
  STATION_SLOTS,
  type StationSink,
  type StationSlot,
} from "../station/geometry";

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
  /** Where a body stands to use the piece, and where it looks (radians about Z). */
  use?: { name: string; at: [number, number]; turn: number }[];
}
interface Part {
  slot: StationSlot;
  /** A paint set of its own, the same in every faction: leaves, wood, warning marks. */
  paint?: string;
  positions: number[];
  normals: number[];
  uvs: number[];
  shades: number[];
  indices: number[];
}
export interface StationKitPiece extends StationKitFacts {
  id: string;
  /** Near and far version. */
  lods: Partial<Record<StationKitLayer, Part[]>>[];
  /** Parts that turn or slide, drawn around their own pivot. */
  moving: Record<string, StationKitMoving>;
}
export interface StationKitMoving {
  /** Metres in the piece's frame. */
  pivot: [number, number, number];
  lods: Partial<Record<StationKitLayer, Part[]>>[];
}
export interface StampOptions {
  lod?: number;
  layer?: StationKitLayer;
  /** Stretch along the piece's own axes, for sizes that are no whole metres. */
  stretch?: readonly [number, number, number];
  /** Row of the paint table for the whole piece; without it, the row of the room. */
  palette?: number;
  /** Draws this moving part in place of the still ones, around its pivot. */
  part?: string;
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

/** Paint columns of the file. The dimmed lamps fall back to the full ones. */
const COLUMNS: StationSlot[] = [
  ...STATION_SLOTS.slice(0, 9),
  "emit_a",
  "emit_a",
  "emit_b",
];
const DIMMED = ["emit_a_mid", "emit_a_low", "emit_b_mid"];
DIMMED.forEach((name, i) => {
  if ((STATION_SLOTS as readonly string[]).includes(name))
    COLUMNS[9 + i] = name as StationSlot;
});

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

export function readStationKitFile(file: ArrayBuffer): StationKitPiece[] {
  const view = new DataView(file);
  if (file.byteLength < 28 || view.getUint32(0, true) !== 0x46546c67)
    throw new Error("Station kit file is not a GLB");
  const length = view.getUint32(12, true),
    gltf = JSON.parse(
      new TextDecoder().decode(new Uint8Array(file, 20, length)),
    ) as GltfFile,
    binary = 20 + length + 8,
    { pinned = [], shadeScale = 1 } = gltf.scenes?.[0]?.extras ?? {};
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
  const pieces = new Map<string, StationKitPiece>();
  for (const node of gltf.nodes) {
    const match =
      /^(.*)\.lod(\d)(?:\.part-([^.]+))?(?:\.(clear|glow|signal))?$/.exec(
        node.name,
      );
    if (!match) continue;
    const [, id, lod, moves, layer = "solid"] = match as unknown as [
      string,
      string,
      string,
      string | undefined,
      StationKitLayer?,
    ];
    let piece = pieces.get(id);
    if (!piece)
      pieces.set(
        id,
        (piece = {
          id,
          cells: [0, 0, 0],
          collision: [],
          lods: [],
          moving: {},
        }),
      );
    if (node.extras && !moves) Object.assign(piece, node.extras);
    const { lods } = moves
      ? (piece.moving[moves] ??= {
          pivot: node.extras?.pivot ?? [0, 0, 0],
          lods: [],
        })
      : piece;
    const { attributes, indices } = gltf.meshes[node.mesh]!.primitives[0]!;
    (lods[Number(lod)] ??= {})[layer] = split(
      numbers(attributes.POSITION!),
      numbers(attributes.NORMAL!),
      numbers(attributes.TEXCOORD_0!),
      numbers(attributes.COLOR_0!),
      numbers(indices),
      pinned,
      shadeScale,
    );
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
  pinned: string[],
  shadeScale: number,
): Part[] {
  const parts = new Map<string, Part>(),
    placed = new Map<number, number>();
  for (const at of indices) {
    const slot =
      COLUMNS[Math.floor(columns[at * 2]! * STATION_PALETTE_COLUMNS)];
    if (!slot) throw new Error("Station kit file has an unknown paint");
    // Row 0 is the paint of the placement. Files without pinned sets leave it at the middle.
    const row = pinned.length ? Math.floor(columns[at * 2 + 1]! * 32) : 0,
      paint = pinned[row - 1];
    if (row && !paint) throw new Error("Station kit file has an unknown set");
    const key = `${slot}@${row}`;
    let part = parts.get(key);
    if (!part)
      parts.set(
        key,
        (part = {
          slot,
          paint,
          positions: [],
          normals: [],
          uvs: [],
          shades: [],
          indices: [],
        }),
      );
    let index = placed.get(at);
    if (index === undefined) {
      placed.set(at, (index = part.shades.length));
      const [x, y, z] = [
          positions[at * 3]!,
          -positions[at * 3 + 2]!,
          positions[at * 3 + 1]!,
        ],
        [nx, ny, nz] = [
          normals[at * 3]!,
          -normals[at * 3 + 2]!,
          normals[at * 3 + 1]!,
        ];
      part.positions.push(x, y, z);
      part.normals.push(nx, ny, nz);
      // Metres on the face, for the surface coating.
      part.uvs.push(Math.abs(nx) > 0.7 ? y : x, Math.abs(nz) > 0.7 ? y : z);
      part.shades.push(colors[at * 4]! * shadeScale);
    }
    part.indices.push(index);
  }
  return [...parts.values()];
}

export function createStationKit(
  pieces: Iterable<StationKitPiece>,
  /** Row of the paint table that holds a pinned set. */
  rowOf: (paint: string) => number | undefined = () => undefined,
): StationKit {
  const byId = new Map([...pieces].map((piece) => [piece.id, piece]));
  return {
    has: (id) => byId.has(id),
    piece: (id) => byId.get(id),
    ids: () => [...byId.keys()],
    stamp(sink, id, x = 0, y = 0, z = 0, turn = 0, options = {}) {
      const {
          lod = 0,
          layer = "solid",
          stretch,
          palette,
          part: moves,
        } = options,
        piece = byId.get(id);
      if (!piece) throw new Error(`Station kit has no piece ${id}`);
      const lods = moves ? piece.moving[moves]?.lods : piece.lods;
      if (!lods) throw new Error(`${id} has no part ${moves}`);
      const parts = (lods[lod] ?? lods[0])?.[layer];
      if (!parts) return;
      const target = sink.at(x, y, z, turn);
      for (const part of parts)
        target.mesh({
          ...part,
          palette: (part.paint ? rowOf(part.paint) : undefined) ?? palette,
          positions: stretch
            ? part.positions.map((v, i) => v * stretch[i % 3]!)
            : part.positions,
        });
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
  rowOf?: (paint: string) => number | undefined,
): Promise<StationKit> {
  const files = await Promise.all(urls.map(read));
  return createStationKit(files.flatMap(readStationKitFile), rowOf);
}
