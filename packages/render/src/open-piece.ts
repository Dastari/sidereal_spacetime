/**
 * One way for everything that holds goods to open while somebody is at it: doors swing, a drawer comes
 * out, a lid goes up, a hatch of a tank swings aside. What moves is cut out of the drawn piece itself, so
 * it keeps its colours, wear and lamps in every size, theme and level. Presentation only.
 */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { DARK, partsOf, RIB, Solid, type Box, type Hollow } from "./crate-lid";
import { hideRanges, wholeIndices, type IndexRange } from "./hidden-ranges";
import { litLike } from "./lit-like";
import { setMeshRole } from "./mesh-roles";
import { leafSlides, swinging } from "./open-crate";
import { openings, type Opening } from "./openings";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "./pbr-light-budget";

/** On the plane that opens: across and up, or across and to the front for a lid. */
export type Region = readonly [u0: number, v0: number, u1: number, v1: number];
interface Door {
  /** It turns about its left or its right edge. */
  hinge: number;
  /** Cut out here. Without it: the half of the front on its side. */
  region?: Region;
}
/** Metres in the frame of the drawing: x to its right, y up, z to the front. */
export type Piece = {
  w: number;
  top: number;
  front: number;
  back: number;
  /** It stands as it was put down: on something else, turned a little, of its own size. */
  loose?: true;
  /** Always drawn at its one size; `w` is then no more than what opens. */
  exact?: true;
} & (
  | {
      opens: "doors";
      /** Its doors, over the floor. */
      from: number;
      to: number;
      doors: readonly Door[];
      shelves: readonly number[];
      /** Between these two heights a load goes in. */
      bay: readonly [number, number];
      /** `case`: the front of the block behind the doors goes. `face`: it is the door. `none`: there
       * is a room behind them already. */
      behind: "case" | "face" | "none";
      /** Only the door that the hands are at. */
      one?: true;
      /** Radians. */
      turns?: number;
    }
  /** One of its fronts. Without a region the whole front of the block is one. */
  | { opens: "drawer"; region?: Region }
  /** The top of its largest block, with all that is on it. */
  | { opens: "lid" }
  /** The highest small thing on it, and of several the nearest. */
  | { opens: "hatch" }
);

/** A door swings so far, radians. */
const OPENS = 1.78;
/** What moves begins at most so far behind the plane that opens, metres. */
const IN_FRONT = 0.03,
  EDGE = 0.006;
/** The work is at most so far from the outside of the thing, metres. */
const NEAR_M = 0.4;
/** The lining: its thickness, and from the outside of the case to it. */
const LINING = 0.022,
  CASE = 0.02;
/** A drawer comes out so far: the body stands right behind it. */
/** A lid without a seam of its own: its share of the height, and the most it is thick. */
const LID = 0.18,
  LID_M = 0.09,
  /** So far its hinge is before the back of the case, metres. */
  HINGE_M = 0.05,
  /** The rim round the mouth of a box, as a share of it, and at least. */
  RIM = 0.15,
  RIM_M = 0.045;
const DRAWER_M = 0.23,
  /** The hatch in the side of a tank: half its width, its height, and its middle over the foot. */
  HATCH_M = 0.13,
  HATCH_HIGH_M = 0.3,
  HATCH_AT_M = 0.86;
/** Warm light under the top, linear. */
const LAMP = [1, 0.86, 0.62],
  BLACK = [0.012, 0.014, 0.018];

/** A part of a drawn batch, or one of its copies. */
export interface PieceSource {
  mesh: Mesh;
  ranges: readonly IndexRange[];
  /** One copy of a batch of many. */
  world?: Matrix;
}
interface Block {
  mesh: Mesh;
  world: Matrix;
  /** Their places in the batch. */
  corners: number[];
  /** In the batch, and in the frame of the piece. */
  raw: number[];
  positions: number[];
  indices: number[];
}
interface Cut {
  block: Block;
  indices: number[];
}

/** The same corners, as they lie in the buffers of the batch; only a cut makes new places. */
function meshOf({ block, indices: used }: Cut) {
  const { mesh } = block,
    scene = mesh.getScene(),
    engine = scene.getEngine(),
    geometry = new Geometry(Geometry.RandomId(), scene),
    own = new Map<number, number>(),
    indices = used.map((n) => {
      let at = own.get(n);
      if (at === undefined) own.set(n, (at = own.size));
      return at;
    }),
    corners = [...own.keys()];
  geometry.setVerticesBuffer(
    new VertexBuffer(
      engine,
      Float32Array.from(
        corners.flatMap((n) => block.raw.slice(n * 3, n * 3 + 3)),
      ),
      VertexBuffer.PositionKind,
      false,
    ),
    corners.length,
  );
  for (const kind of mesh.getVerticesDataKinds()) {
    const from = mesh.getVertexBuffer(kind)!;
    if (kind === VertexBuffer.PositionKind || from.getIsInstanced()) continue;
    const data = from.getData();
    if (!data) continue;
    const view = Array.isArray(data) ? Float32Array.from(data) : data,
      bytes = ArrayBuffer.isView(view)
        ? new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
        : new Uint8Array(view),
      stride = from.byteStride,
      out = new Uint8Array(corners.length * stride);
    corners.forEach((corner, n) => {
      const at = from.byteOffset + block.corners[corner]! * stride;
      out.set(bytes.subarray(at, at + stride), n * stride);
    });
    geometry.setVerticesBuffer(
      new VertexBuffer(
        engine,
        out,
        kind,
        false,
        true,
        stride,
        false,
        0,
        from.getSize(),
        from.type,
        from.normalized,
        true,
      ),
      corners.length,
    );
  }
  geometry.setIndices(Uint32Array.from(indices), corners.length);
  const part = new Mesh("open-piece", scene);
  geometry.applyToMesh(part);
  part.material = mesh.material;
  part.sideOrientation = mesh.sideOrientation;
  return part;
}

const readOne = (buffer: VertexBuffer, data: ArrayLike<number>) => {
  const out = [0, 0, 0];
  return (corner: number) => {
    VertexBuffer.ForEach(
      data as number[],
      buffer.byteOffset + corner * buffer.byteStride,
      buffer.byteStride,
      3,
      buffer.type,
      3,
      buffer.normalized,
      (value, i) => (out[i] = value),
    );
    return out;
  };
};
/** The corners of the ranges, in the frame of the piece. */
function blockOf({ mesh, ranges, world }: PieceSource, home: Matrix): Block {
  const all = wholeIndices(mesh)!,
    own = world ?? mesh.computeWorldMatrix(true),
    block: Block = {
      mesh,
      world: own,
      ...{ corners: [], raw: [], positions: [], indices: [] },
    },
    { corners, raw, positions, indices } = block,
    known = new Map<number, number>(),
    buffer = mesh.getVertexBuffer(VertexBuffer.PositionKind)!,
    read = readOne(buffer, buffer.getData() as ArrayLike<number>),
    to = own.multiply(home),
    p = new Vector3();
  for (const { indexStart, indexCount } of ranges)
    for (let i = indexStart; i < indexStart + indexCount; i++) {
      const corner = all[i]!;
      let at = known.get(corner);
      if (at === undefined) {
        known.set(corner, (at = corners.length));
        corners.push(corner);
        const [x, y, z] = read(corner) as [number, number, number];
        raw.push(x, y, z);
        Vector3.TransformCoordinatesFromFloatsToRef(x, y, z, to, p);
        positions.push(p.x, p.y, p.z);
      }
      indices.push(at);
    }
  return block;
}

/** The triangles of a batch that lie in this box of the piece, for one that has no ranges of its own. */
export function rangesWithin(
  mesh: Mesh,
  home: Matrix,
  [x0, y0, z0, x1, y1, z1]: Box,
): IndexRange[] {
  const all = wholeIndices(mesh),
    buffer = mesh.getVertexBuffer(VertexBuffer.PositionKind),
    data = buffer?.getData();
  if (!all || !buffer || !data) return [];
  const read = readOne(buffer, data as ArrayLike<number>),
    m = mesh.computeWorldMatrix(true).multiply(home).asArray(),
    /** 0: not asked yet. */
    inside = new Int8Array(mesh.getTotalVertices()),
    isIn = (corner: number) => {
      if (inside[corner]) return inside[corner]! > 0;
      const [a, b, c] = read(corner) as [number, number, number],
        x = a * m[0]! + b * m[4]! + c * m[8]! + m[12]!,
        y = a * m[1]! + b * m[5]! + c * m[9]! + m[13]!,
        z = a * m[2]! + b * m[6]! + c * m[10]! + m[14]!,
        yes = x >= x0 && x <= x1 && y >= y0 && y <= y1 && z >= z0 && z <= z1;
      inside[corner] = yes ? 1 : -1;
      return yes;
    },
    out: { indexStart: number; indexCount: number }[] = [];
  for (let i = 0; i < all.length; i += 3) {
    if (!isIn(all[i]!) || !isIn(all[i + 1]!) || !isIn(all[i + 2]!)) continue;
    const last = out[out.length - 1];
    if (last && last.indexStart + last.indexCount === i) last.indexCount += 3;
    else out.push({ indexStart: i, indexCount: 3 });
  }
  return out;
}

/** Parts a flat polygon at a line of the plane: what lies beyond it, and the rest. */
function splitAt(
  block: Block,
  polygon: readonly number[],
  axis: number,
  at: number,
) {
  const { corners, raw, positions } = block,
    under: number[] = [],
    over: number[] = [];
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length]!,
      da = positions[a * 3 + axis]! - at,
      db = positions[b * 3 + axis]! - at;
    if (da <= 0) under.push(a);
    if (da >= 0) over.push(a);
    if (da * db < 0) {
      const k = da / (da - db),
        cut = corners.length;
      corners.push(corners[a]!);
      for (const list of [raw, positions])
        for (let n = 0; n < 3; n++)
          list.push(
            list[a * 3 + n]! + (list[b * 3 + n]! - list[a * 3 + n]!) * k,
          );
      under.push(cut);
      over.push(cut);
    }
  });
  return { under, over };
}
const fan = (polygon: readonly number[], to: number[]) => {
  for (let k = 2; k < polygon.length; k++)
    to.push(polygon[0]!, polygon[k - 1]!, polygon[k]!);
};
/** One triangle: what is in the region, and what is around it. */
export function cutOut(
  block: Block,
  triangle: readonly number[],
  [u0, v0, u1, v1]: Region,
  [u, v]: readonly [number, number],
) {
  let inside = triangle;
  const around: number[] = [];
  for (const [axis, at, keep] of [
    [u, u0, "over"],
    [u, u1, "under"],
    [v, v0, "over"],
    [v, v1, "under"],
  ] as const) {
    if (inside.length < 3) break;
    const parts = splitAt(block, inside, axis, at);
    fan(parts[keep === "over" ? "under" : "over"], around);
    inside = parts[keep];
  }
  const within: number[] = [];
  fan(inside, within);
  return { within, around };
}

type Sized = { lo: readonly number[]; hi: readonly number[] };
const volume = ({ lo, hi }: Sized) =>
    (hi[0]! - lo[0]!) * (hi[1]! - lo[1]!) * (hi[2]! - lo[2]!),
  larger = <T extends Sized>(a: T, b: T) => (volume(b) > volume(a) ? b : a);
const boxOf = (block: Block, triangles: readonly number[]) => {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (const t of triangles)
    for (let n = 0; n < 3; n++)
      for (let k = 0; k < 3; k++) {
        const at = block.positions[block.indices[t + n]! * 3 + k]!;
        lo[k] = Math.min(lo[k]!, at);
        hi[k] = Math.max(hi[k]!, at);
      }
  return { lo, hi } as {
    lo: [number, number, number];
    hi: [number, number, number];
  };
};

/** How far a block is turned, so that its sides lie along the axes. */
function turnOf(points: readonly (readonly [number, number])[]) {
  const area = (turn: number) => {
    const c = Math.cos(turn),
      s = Math.sin(turn);
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, z] of points) {
      const u = x * c - z * s,
        v = x * s + z * c;
      [u0, u1] = [Math.min(u0, u), Math.max(u1, u)];
      [v0, v1] = [Math.min(v0, v), Math.max(v1, v)];
    }
    return (u1 - u0) * (v1 - v0);
  };
  let best = 0;
  for (let step = 0.05; step > 0.0005; step /= 5)
    for (
      let turn = step === 0.05 ? -0.75 : best - step * 5, end = best + step * 5;
      turn <= (step === 0.05 ? 0.75 : end);
      turn += step
    )
      if (area(turn) < area(best) - 1e-7) best = turn;
  return Math.abs(best) < 0.004 ? 0 : best;
}

/** Where the drum nearest to a body gets its hatch: towards the body, and not behind a post. */
function hatchPlace(
  blocks: readonly Block[],
  parts: readonly (Sized & { triangles: readonly number[] })[][],
  who: Vector3,
) {
  const all = parts.flatMap((list, b) =>
      list.map((part) => ({ ...part, block: blocks[b]! })),
    ),
    drums = all.filter(({ lo, hi }) => {
      const [w, d] = [hi[0]! - lo[0]!, hi[2]! - lo[2]!];
      return (
        Math.min(w, d) > 0.3 &&
        Math.abs(w - d) < 0.1 * w &&
        hi[1]! - lo[1]! > 0.4
      );
    }),
    middle = ({ lo, hi }: Sized) => [
      (lo[0]! + hi[0]!) / 2,
      (lo[2]! + hi[2]!) / 2,
    ],
    away = (part: Sized) => {
      const [x, z] = middle(part) as [number, number];
      // Of two that lie in each other the outer one.
      return Math.hypot(who.x - x, who.z - z) - (part.hi[0]! - part.lo[0]!) / 2;
    };
  if (!drums.length) return undefined;
  const drum = drums.reduce((a, b) => (away(b) < away(a) - 0.001 ? b : a)),
    [x, z] = middle(drum) as [number, number],
    r = (drum.hi[0]! - drum.lo[0]!) / 2,
    half = Math.min(HATCH_M, r * 0.5),
    tall = Math.min(HATCH_HIGH_M, (drum.hi[1]! - drum.lo[1]!) * 0.45),
    at = Math.max(
      drum.lo[1]! + tall,
      Math.min(drum.hi[1]! - tall * 0.9, HATCH_AT_M),
    ),
    [low, high] = [at - tall / 2, at + tall / 2],
    towards = Math.atan2(who.x - x, who.z - z);
  for (const aside of [0, 0.2, -0.2, 0.4, -0.4, 0.6, -0.6, 0.8, -0.8]) {
    const turn = towards + aside,
      [s, c] = [Math.sin(turn), Math.cos(turn)];
    let front = 0;
    const blocked = all.some((part) => {
      let [u0, u1, v0, v1, w1] = [
        Infinity,
        -Infinity,
        Infinity,
        -Infinity,
        -Infinity,
      ];
      const { positions, indices } = part.block;
      for (const t of part.triangles)
        for (let n = 0; n < 3; n++) {
          const p = indices[t + n]! * 3,
            [dx, dz] = [positions[p]! - x, positions[p + 2]! - z],
            u = dx * c - dz * s;
          [u0, u1] = [Math.min(u0, u), Math.max(u1, u)];
          v0 = Math.min(v0, positions[p + 1]!);
          v1 = Math.max(v1, positions[p + 1]!);
          w1 = Math.max(w1, dx * s + dz * c);
        }
      if (part === drum) front = w1;
      return (
        part !== drum &&
        w1 > r * 0.9 &&
        u0 < half + 0.03 &&
        u1 > -half - 0.03 &&
        v0 < high + 0.03 &&
        v1 > low - 0.03
      );
    });
    if (!blocked)
      return {
        // It swings away from the other tanks.
        hinge: x * c - z * s > 0.05 ? half : -half,
        x,
        z,
        turn,
        half,
        low,
        high,
        front,
        bow: r - Math.sqrt(r * r - half * half),
      };
  }
  return undefined;
}

export interface PieceToOpen {
  piece: Piece;
  sources: readonly PieceSource[];
  /** Its frame in the parent. */
  place: Matrix;
  parent: TransformNode;
  /** The hands and the body in render space. */
  at: Vector3;
  from: Vector3;
}
export interface PieceHooks {
  loaded?: (meshes: Mesh[]) => void;
  changed?: () => void;
}
type Finish = { lining: PBRMaterial; lamp: PBRMaterial };
export type OpenedPiece = NonNullable<ReturnType<typeof openPiece>>;

export function openPiece(
  { piece: it, sources, place: stands, parent, at, from }: PieceToOpen,
  finish: () => Finish,
  hooks: PieceHooks = {},
  /** Without it the closed one is left out of its own batch. */
  hide = (source: PieceSource, who: object, on: boolean) =>
    hideRanges(source.mesh, who, on ? source.ranges : []),
) {
  if (!sources.length) return undefined;
  const scene = parent.getScene(),
    above = parent.computeWorldMatrix(true);
  let place = stands,
    home = Matrix.Invert(place.multiply(above)),
    blocks = sources.map((source) => blockOf(source, home));
  const again = (to: Matrix) => {
    place = to.multiply(place);
    home = Matrix.Invert(place.multiply(above));
    blocks = sources.map((source) => blockOf(source, home));
  };
  const turned = (quarters: number) => {
    if (quarters) again(Matrix.RotationY((quarters * Math.PI) / 2));
  };
  let wide = 0,
    foot = Infinity,
    high = -Infinity;
  for (const { positions } of blocks)
    for (let i = 0; i < positions.length; i += 3) {
      wide = Math.max(wide, Math.abs(positions[i]!));
      foot = Math.min(foot, positions[i + 1]!);
      high = Math.max(high, positions[i + 1]!);
    }
  // Drawn smaller where its place is narrow.
  let size = 1;
  if (
    !(it.loose || it.exact) &&
    (it.opens === "doors" || it.opens === "drawer")
  ) {
    size = (2 * wide) / it.w;
    if (!(size > 0.5 && size < 1.3)) return undefined;
    if (Math.abs(size - 1) > 0.03) again(Matrix.Scaling(size, size, size));
    else size = 1;
  }
  const body = () => Vector3.TransformCoordinates(from, home),
    hands = () => Vector3.TransformCoordinates(at, home);
  const parts = () =>
    blocks.map((block) =>
      partsOf(block.raw, block.indices).map(({ triangles }) => ({
        triangles,
        ...boxOf(block, triangles),
      })),
    );

  /** The largest part of a thing is its case. */
  const caseOf = () => parts().flat().reduce(larger);
  const casePoints = () => {
    const { block, triangles } = blocks
      .flatMap((block) =>
        partsOf(block.raw, block.indices).map(({ triangles }) => ({
          ...{ block, triangles },
          ...boxOf(block, triangles),
        })),
      )
      .reduce(larger);
    return triangles.flatMap((t) =>
      [0, 1, 2].map((n): [number, number] => {
        const at = block.indices[t + n]! * 3;
        return [block.positions[at]!, block.positions[at + 2]!];
      }),
    );
  };
  if (it.loose) {
    again(
      Matrix.RotationY(turnOf(casePoints())).multiply(
        Matrix.Translation(0, foot, 0),
      ),
    );
    const { lo, hi } = caseOf();
    again(Matrix.Translation((lo[0] + hi[0]) / 2, 0, (lo[2] + hi[2]) / 2));
    // A lid goes up before the body, and the rest has its front where most is mounted on it.
    if (it.opens === "lid") {
      const { x, z } = body(),
        aside = Math.abs(x) / (hi[0] - lo[0]) > Math.abs(z) / (hi[2] - lo[2]);
      turned(aside ? (x > 0 ? 1 : 3) : z < 0 ? 2 : 0);
    } else {
      const mounted = [0, 0, 0, 0],
        [w, d] = [(hi[0] - lo[0]) / 2, (hi[2] - lo[2]) / 2];
      for (const part of parts().flat()) {
        if (part.hi[1] > hi[1]) continue;
        [
          part.lo[2] - d,
          part.lo[0] - w,
          -d - part.hi[2],
          -w - part.hi[0],
        ].forEach((off, side) => {
          if (off > -IN_FRONT) mounted[side]!++;
        });
      }
      turned(mounted.indexOf(Math.max(...mounted)));
    }
    const own = caseOf();
    const w2 = own.hi[0] - own.lo[0],
      top = own.hi[1];
    it = {
      ...it,
      ...{ w: w2, top, front: own.hi[2], back: own.lo[2] },
      // Its doors as wide and high as the case.
      ...(it.opens === "doors" && {
        doors: it.doors.map(({ hinge }) => ({ hinge: (hinge * w2) / it.w })),
        ...{ from: (it.from * top) / it.top, to: (it.to * top) / it.top },
        shelves: it.shelves.map((y) => (y * top) / it.top),
        bay: it.bay.map((y) => (y * top) / it.top) as [number, number],
      }),
    };
  }

  /** How much further back a round wall is at the edges of its hatch. */
  let bow = 0;
  const hatch = it.opens === "hatch";
  if (it.opens === "hatch") {
    const place = hatchPlace(blocks, parts(), body());
    if (!place) return undefined;
    again(
      Matrix.RotationY(place.turn).multiply(
        Matrix.Translation(place.x, 0, place.z),
      ),
    );
    const { half: h, low, high: top, front } = place;
    bow = place.bow;
    it = {
      ...{ w: 2 * h, top, front, back: front - 0.24, opens: "doors" },
      ...{ behind: "face", from: low, to: top, shelves: [], bay: [low, top] },
      doors: [{ hinge: place.hinge, region: [-h, low, h, top] }],
    };
  }

  // What moves: whole parts before the plane that opens, or a piece of the plane itself.
  const listed = parts(),
    flat = 2,
    /** Without measures of its own the largest part is the block that opens. */
    block =
      it.opens === "drawer" && !it.region
        ? listed.flat().reduce(larger)
        : undefined,
    plane = block ? block.hi[flat] : it.front,
    axes = [0, 1] as const,
    whole: Region = [-9, -9, 9, 9];
  let doors = it.opens === "doors" ? it.doors : [];
  if (it.opens === "doors" && it.one) {
    const x = hands().x,
      off = ({ region }: Door) => Math.abs(x - (region![0] + region![2]) / 2);
    doors = [doors.reduce((a, b) => (off(b) < off(a) ? b : a))];
  }
  const regions: Region[] =
      it.opens === "doors"
        ? doors.map(
            ({ region, hinge }) =>
              region ??
              (doors.length > 1
                ? hinge < 0
                  ? [-9, it.from, 0, it.to]
                  : [0, it.from, 9, it.to]
                : [-9, it.from, 9, it.to]),
          )
        : [(it.opens === "drawer" && it.region) || whole],
    /** What becomes of the plane behind. */
    behind = it.opens === "doors" ? it.behind : block ? "face" : "none",
    cutsPlane = doors.some(({ region }) => region);
  const rest: Cut[] = [],
    moves: Cut[][] = regions.map(() => []),
    mouth = { lo: [Infinity, Infinity], hi: [-Infinity, -Infinity] };
  let cased = false;
  /** The height at which a lid lies on its box: under the slab that covers it, or a little below its top. */
  let seam = Infinity,
    rim = 0;
  if (it.opens === "lid") {
    const { w, top, front, back } = it;
    seam = top - Math.min(LID_M, top * LID);
    for (const { lo, hi } of listed.flat())
      if (
        hi[1] >= top - 0.002 &&
        lo[1] > top * 0.55 &&
        hi[0] - lo[0] > w * 0.8 &&
        hi[2] - lo[2] > (front - back) * 0.8
      )
        seam = Math.min(seam, lo[1]);
    rim = Math.max(RIM_M, Math.min(w, front - back) * RIM);
  }
  blocks.forEach((drawn, b) => {
    const stays: Cut = { block: drawn, indices: [] },
      goes = regions.map((): Cut => ({ block: drawn, indices: [] }));
    for (const part of listed[b]!) {
      const { triangles, lo, hi } = part;
      if (seam < Infinity) {
        // All of it is cut through there.
        for (const t of triangles) {
          const { under, over } = splitAt(
            drawn,
            [0, 1, 2].map((n) => drawn.indices[t + n]!),
            1,
            seam,
          );
          // Nothing else covers its mouth.
          const flatHere =
            Math.max(...under.map((n) => drawn.positions[n * 3 + 1]!)) -
              Math.min(...under.map((n) => drawn.positions[n * 3 + 1]!)) <
            0.004;
          if (flatHere && drawn.positions[under[0]! * 3 + 1]! > seam * 0.5) {
            const left: number[] = [];
            fan(under, left);
            for (let k = 0; k < left.length; k += 3)
              stays.indices.push(
                ...cutOut(
                  drawn,
                  left.slice(k, k + 3),
                  [
                    rim - it.w / 2,
                    it.back + rim,
                    it.w / 2 - rim,
                    it.front - rim,
                  ],
                  [0, 2],
                ).around,
              );
          } else fan(under, stays.indices);
          fan(over, goes[0]!.indices);
        }
        continue;
      }
      const mid = (lo[0] + hi[0]) / 2,
        to = regions.findIndex(
          ([u0, v0, u1, v1]) =>
            lo[flat] >= plane - IN_FRONT &&
            (cutsPlane || it.opens === "drawer"
              ? lo[0] >= u0 - EDGE && hi[0] <= u1 + EDGE
              : mid >= u0 && mid <= u1) &&
            lo[axes[1]] >= v0 - 0.01 &&
            hi[axes[1]] <= v1 + 0.02,
        );
      // Behind it is a block: its face opens, or goes.
      const isCase = block
        ? part === block
        : behind !== "none" &&
          Math.abs(hi[2] - plane) < 0.03 &&
          (cutsPlane
            ? hi[2] - lo[2] > 0.05 &&
              regions.some(
                ([u0, v0, u1, v1]) =>
                  lo[0] < u0 + 0.03 &&
                  hi[0] > u1 - 0.03 &&
                  lo[1] < v0 + 0.03 &&
                  hi[1] > v1 - 0.03,
              )
            : hi[0] - lo[0] > it.w * 0.85 &&
              hi[1] - lo[1] > it.top * 0.8 &&
              hi[2] - lo[2] > (it.front - it.back) * 0.8);
      cased ||= isCase;
      for (const t of triangles) {
        let left = [0, 1, 2].map((n) => drawn.indices[t + n]!);
        if (!isCase) {
          (to < 0 ? stays : goes[to]!).indices.push(...left);
          continue;
        }
        if (
          left.some(
            (c) =>
              Math.abs(drawn.positions[c * 3 + flat]! - hi[flat]) >
              (bow ? plane * 0.7 : 0.002),
          )
        ) {
          stays.indices.push(...left);
          continue;
        }
        (cutsPlane ? regions : [whole]).forEach((region, n) => {
          const next: number[] = [];
          for (let k = 0; k < left.length; k += 3) {
            const { within, around } = cutOut(
              drawn,
              left.slice(k, k + 3),
              region,
              axes,
            );
            next.push(...around);
            if (behind === "face") goes[n]!.indices.push(...within);
            for (const c of within)
              axes.forEach((axis, i) => {
                const p = drawn.positions[c * 3 + axis]!;
                mouth.lo[i] = Math.min(mouth.lo[i]!, p);
                mouth.hi[i] = Math.max(mouth.hi[i]!, p);
              });
          }
          left = next;
        });
        stays.indices.push(...left);
      }
    }
    if (stays.indices.length) rest.push(stays);
    goes.forEach((one, n) => {
      if (one.indices.length) moves[n]!.push(one);
    });
  });
  if ((behind !== "none" && !cased) || moves.some((list) => !list.length))
    return undefined;

  const root = new TransformNode("open-piece", scene),
    meshes: Mesh[] = [],
    undo: (() => void)[] = [],
    like = sources[0]!.mesh;
  root.parent = parent;
  root.rotationQuaternion = new Quaternion();
  place.decompose(root.scaling, root.rotationQuaternion, root.position);
  root.computeWorldMatrix(true);
  const dress = (part: Mesh, source: Mesh, glows: boolean) => {
    setMeshRole(part, "cargo");
    part.metadata = { ...part.metadata, partId: "open-piece" };
    undo.push(litLike(part, source, glows));
    meshes.push(part);
  };
  /** Keeps the place it has, under `node`. */
  const put = (cut: Cut, node: TransformNode) => {
    const part = meshOf(cut);
    part.parent = node;
    part.rotationQuaternion = new Quaternion();
    cut.block.world
      .multiply(Matrix.Invert(node.computeWorldMatrix(true)))
      .decompose(part.scaling, part.rotationQuaternion, part.position);
    dress(part, cut.block.mesh, true);
  };
  for (const cut of rest) put(cut, root);
  const built = (solid: Solid, node: TransformNode, lamp = false) => {
    if (solid.empty) return;
    const part = new Mesh("open-piece-inside", scene);
    solid.data().applyToMesh(part);
    part.material = finish()[lamp ? "lamp" : "lining"];
    part.parent = node;
    dress(part, like, false);
    part.sideOrientation = Material.CounterClockWiseSideOrientation;
  };
  /** What moves, about a point of the piece. */
  const leafAt = (n: number, hinge: readonly [number, number, number]) => {
    const node = new TransformNode("open-piece-leaf", scene);
    node.parent = root;
    node.position.fromArray(hinge);
    node.computeWorldMatrix(true);
    for (const cut of moves[n]!) put(cut, node);
    return node;
  };
  const inside = new Solid(),
    lit = new Solid();
  let hollow: Hollow;
  const leaves: Parameters<typeof swinging>[2][number][] = [];

  if (it.opens === "doors") {
    // Inside: a lined case, shelves with a lighter edge, and a lamp under the top.
    const cut = cutsPlane ? regions : undefined,
      left = cut
        ? Math.min(...cut.map(([u0]) => u0)) + 0.004
        : 0.014 + CASE - it.w / 2,
      right = cut ? Math.max(...cut.map(([, , u1]) => u1)) - 0.004 : -left,
      a = left + LINING,
      b = right - LINING,
      z = it.front - 0.006 - bow,
      back = Math.min(it.back + CASE, z - 0.022),
      shallow = z - back < 0.25,
      lip = shallow ? 0.004 : 0.07,
      y0 = it.from - 0.012,
      y1 = it.to + 0.005,
      // Darker to the foot, for the lamp is at the top.
      shade = (y: number) => 1 + (1.6 * (y - y0)) / (y1 - y0);
    if (it.behind !== "none") {
      const lined = ([x0, from, z0, x1, to, z1]: Box) => {
        const steps = 5;
        for (let i = 0; i < steps; i++)
          inside.box(
            [
              x0,
              from + ((to - from) * i) / steps,
              z0,
              x1,
              from + ((to - from) * (i + 1)) / steps,
              z1,
            ],
            DARK,
            shade,
          );
      };
      lined([left, y0, back, a, y1, z]);
      lined([b, y0, back, right, y1, z]);
      lined([a, y0, back, b, y1, back + LINING]);
      inside.box([left, y0 - 0.02, back, right, y0, z], RIB, shade);
      inside.box([left, y1, back, right, y1 + 0.02, z], RIB, shade);
      for (const at of shallow ? [] : [back + 0.12, z - 0.1]) {
        inside.box([a, y0, at - 0.012, a + 0.008, y1, at + 0.012], RIB, shade);
        inside.box([b - 0.008, y0, at - 0.012, b, y1, at + 0.012], RIB, shade);
      }
      for (const at of it.shelves) {
        inside.box([a, at - 0.018, back, b, at, z - lip], RIB, shade);
        inside.box(
          [a, at - 0.024, z - lip, b, at + 0.006, z - lip + 0.012],
          [0.26, 0.3, 0.38],
          shade,
        );
      }
      const lamp = (b - a) * 0.15;
      if (!shallow)
        lit.box(
          [a + lamp, y1 - 0.012, z - 0.05, b - lamp, y1, z - 0.025],
          LAMP,
        );
    }
    doors.forEach(({ hinge, region }, n) => {
      const far = region
          ? hinge < (region[0] + region[2]) / 2
            ? region[2]
            : region[0]
          : doors.length > 1
            ? 0
            : -hinge,
        s = far > hinge ? -1 : 1,
        node = leafAt(n, [hinge, 0, it.front + (region ? 0.002 : 0.012)]);
      if (it.behind !== "none") {
        // The back of the door, with a stiffener and a rail for small things.
        const ends = [hinge - s * 0.012, far + s * 0.014].map((x) => x - hinge),
          [c, d] = [Math.min(...ends), Math.max(...ends)] as const,
          door = new Solid(),
          low = it.from + 0.025,
          high = it.to - 0.025;
        door.box([c, low, -0.013 - bow, d, high, -0.004 - bow], RIB, () => 1.5);
        if (bow) {
          // As thick as the round wall leaves room for: its flat sides lie a little further in.
          const r = (it.w * it.w) / 8 / bow + bow / 2;
          for (let k = 0; k < 8; k++) {
            const [x0, x1] = [
                c + ((d - c) * k) / 8,
                c + ((d - c) * (k + 1)) / 8,
              ],
              x = Math.max(Math.abs(x0 + hinge), Math.abs(x1 + hinge)),
              out = Math.sqrt(Math.max(0, r * r - x * x)) - r - 0.018;
            if (out > -bow)
              door.box([x0, low, -0.005 - bow, x1, high, out], RIB, () => 1.5);
          }
        }
        for (const y of [low + 0.04, high - 0.08])
          door.box(
            [c + 0.03, y, -0.021 - bow, d - 0.03, y + 0.04, -0.013 - bow],
            DARK,
          );
        built(door, node);
      }
      leaves.push({
        mesh: node,
        axis: "y",
        opens: s * (it.turns ?? OPENS),
        slides: leafSlides(
          scene,
          root.computeWorldMatrix(true),
          [hinge, 0, it.front],
          s < 0 ? -1 : 1,
          Math.abs(far - hinge),
        ),
      });
    });
    if (bow && regions[0]) {
      // A frame round the hole in a round wall.
      const [u0, v0, u1, v1] = regions[0],
        t = 0.022,
        lo = it.front - bow - 0.02,
        hi = it.front + 0.01;
      for (const [x0, h0, x1, h1] of [
        [u0 - t, v0 - t, u1 + t, v0],
        [u0 - t, v1, u1 + t, v1 + t],
        [u0 - t, v0, u0, v1],
        [u1, v0, u1 + t, v1],
      ] as const)
        inside.box([x0, h0, lo, x1, h1, hi], [0.42, 0.45, 0.5]);
    }
    hollow = {
      min: [a + 0.02, it.bay[0], back + LINING],
      max: [b - 0.02, it.bay[1], it.front],
    };
  } else if (it.opens === "drawer") {
    // Behind its front hangs a tray; the case shows a dark slot where it was.
    const [u0, v0, u1, v1] = it.region ?? [
        ...(mouth.lo as [number, number]),
        ...(mouth.hi as [number, number]),
      ],
      z = plane,
      seal = block ? -0.004 : 0.001,
      tray = new Solid(),
      node = leafAt(0, [0, 0, 0]),
      [x0, x1, y0, y1] = [
        u0 + 0.025,
        u1 - 0.025,
        v0 + 0.02,
        v1 - (v1 - v0) * 0.24,
      ],
      back = z - DRAWER_M - 0.03,
      // Darker where it is still in the case.
      wall = [0.16, 0.185, 0.23];
    inside.box(
      [
        u0 + 0.006,
        v0 + 0.006,
        z + seal - 0.002,
        u1 - 0.006,
        v1 - 0.006,
        z + seal,
      ],
      BLACK,
    );
    tray.box([x0, y0, back, x1, y0 + 0.012, z - 0.002], DARK, () => 1.6);
    tray.box([x0, y0, back, x0 + 0.012, y1, z - 0.002], wall);
    tray.box([x1 - 0.012, y0, back, x1, y1, z - 0.002], wall);
    tray.box([x0, y0, back, x1, y1, back + 0.012], wall);
    tray.box(
      [u0 + 0.012, v0 + 0.012, z - 0.014, u1 - 0.012, v1 - 0.012, z - 0.002],
      RIB,
      () => 1.5,
    );
    built(tray, node);
    leaves.push({ mesh: node, axis: "y", opens: 0, out: DRAWER_M });
    hollow = {
      min: [x0 + 0.03, y0 + 0.02, z + 0.02],
      max: [x1 - 0.03, y1, z + DRAWER_M - 0.02],
    };
  } else {
    // The box keeps a rim round its mouth; the lid has a flat inside with a seal.
    const { w, top, front, back } = it,
      half = w / 2,
      long = front - back,
      [x0, z0, x1, z1] = [rim - half, back + rim, half - rim, front - rim],
      /** Over the feet at its corners. */
      y0 = 0.03 + top * 0.17,
      /** As much as is missing at the corners of the case. */
      corner = Math.max(
        0,
        half +
          long / 2 -
          Math.max(...casePoints().map(([x, z]) => Math.abs(x) + Math.abs(z))),
      ),
      edge = 0.004,
      outline = (
        y: number,
        z: number,
        less: number,
      ): [number, number, number][] => {
        const [a, b, c, d] = [
          less - half,
          back + less,
          half - less,
          front - less,
        ];
        return [
          [a + corner, y, b - z],
          [c - corner, y, b - z],
          [c, y, b + corner - z],
          [c, y, d - corner - z],
          [c - corner, y, d - z],
          [a + corner, y, d - z],
          [a, y, d - corner - z],
          [a, y, b + corner - z],
        ];
      },
      deep = (y: number) => 0.35 + 0.9 * ((y - y0) / (seam - y0)),
      steps = 4,
      ways: [number, number, number, number][] = [
        [x0, z0, x1, z0],
        [x1, z0, x1, z1],
        [x1, z1, x0, z1],
        [x0, z1, x0, z0],
      ];
    // Seen from inside only: nothing of it shows outside the case.
    for (const [a, b, c, d] of ways)
      for (let i = 0; i < steps; i++) {
        const lo = y0 + ((seam - y0) * i) / steps,
          hi = y0 + ((seam - y0) * (i + 1)) / steps;
        inside.sheet(
          [
            [a, lo, b],
            [c, lo, d],
            [c, hi, d],
            [a, hi, b],
          ],
          [Math.sign(b - d), 0, Math.sign(c - a)],
          DARK,
          deep,
        );
      }
    inside.sheet(
      [
        [x0, y0, z0],
        [x1, y0, z0],
        [x1, y0, z1],
        [x0, y0, z1],
      ],
      [0, 1, 0],
      RIB,
      () => 0.7,
    );
    // The rim, from the case to the mouth, and a lighter seal on it.
    const ring = outline(seam + 0.001, 0, edge),
      mouthAt: [number, number, number][] = [
        [x0, seam + 0.001, z0],
        [x1, seam + 0.001, z0],
        [x1, seam + 0.001, z0],
        [x1, seam + 0.001, z1],
        [x1, seam + 0.001, z1],
        [x0, seam + 0.001, z1],
        [x0, seam + 0.001, z1],
        [x0, seam + 0.001, z0],
      ];
    ring.forEach((p, i) => {
      const n = (i + 1) % 8;
      inside.sheet(
        [p, ring[n]!, mouthAt[n]!, mouthAt[i]!],
        [0, 1, 0],
        RIB,
        () => 1.5,
      );
    });
    const seal = [0.2, 0.235, 0.3],
      t = 0.012;
    for (const [a, b, c, d] of [
      [x0 - t, z0 - t, x1 + t, z0],
      [x0 - t, z1, x1 + t, z1 + t],
      [x0 - t, z0, x0, z1],
      [x1, z0, x1 + t, z1],
    ] as const)
      inside.box([a, seam, b, c, seam + 0.007, d], seal);
    // Far enough in that it does not swing through what stands behind.
    const node = leafAt(0, [0, seam, back + HINGE_M]),
      under = new Solid();
    under.sheet(
      outline(0.002, back + HINGE_M, edge),
      [0, -1, 0],
      DARK,
      () => 1.6,
    );
    under.box(
      [
        x0 + 0.01,
        -0.01,
        rim - HINGE_M + 0.01,
        x1 - 0.01,
        0.002,
        long - rim - HINGE_M - 0.01,
      ],
      RIB,
      () => 1.4,
    );
    built(under, node);
    leaves.push({ mesh: node, axis: "x", opens: -1.45 });
    hollow = {
      min: [x0 + 0.02, y0 + 0.01, z0 + 0.02],
      max: [x1 - 0.02, seam, z1 - 0.02],
    };
  }
  built(inside, root);
  built(lit, root, true);
  for (const source of sources) hide(source, root, true);
  const swing = swinging(
    () => root.computeWorldMatrix(true),
    {
      way: it.opens === "doors" ? "front" : "lid",
      hollow,
      ...(hatch && {
        hands: [0, (hollow.min[1] + hollow.max[1]) / 2, hollow.max[2]] as const,
      }),
    },
    leaves,
  );
  hooks.loaded?.(meshes);
  hooks.changed?.();
  return {
    ...swing,
    dispose() {
      for (const back of undo) back();
      for (const source of sources) hide(source, root, false);
      for (const mesh of meshes) mesh.dispose(false, false);
      root.dispose(false, false);
      hooks.changed?.();
    },
  };
}

/** Where something stands that opens. */
export interface PiecePlace {
  piece: Piece;
  parent: TransformNode;
  place: Matrix;
}
/** Offers all of these to the hands, and shuts each of them after they have left it. */
export function offerPieces<P extends PiecePlace>(
  scene: Scene,
  places: () => readonly P[],
  open: (
    place: P,
    at: Vector3,
    from: Vector3,
    finish: () => Finish,
  ) => (OpenedPiece & { opening: Opening }) | undefined,
) {
  let finish: Finish | undefined;
  const opened = new Map<P, OpenedPiece>();
  const materials = () => {
    if (finish) return finish;
    const lining = new PBRMaterial("open-piece-lining", scene),
      lamp = new PBRMaterial("open-piece-lamp", scene);
    lining.metallic = 0.1;
    lining.roughness = 0.6;
    setPbrLightBudget(lining, GAME_PBR_LIGHT_LIMIT);
    lamp.unlit = true;
    return (finish = { lining, lamp });
  };
  const stopOffering = openings(scene).offer((at, from) => {
    let best: P | undefined,
      least = NEAR_M;
    for (const one of places()) {
      const { w, front, back, top, loose } = one.piece,
        p = Vector3.TransformCoordinates(
          at,
          Matrix.Invert(
            one.place.multiply(one.parent.computeWorldMatrix(true)),
          ),
        );
      if (!loose && (p.y < -0.2 || p.y > top + 0.2)) continue;
      const away = Math.hypot(
        Math.max(0, Math.abs(p.x) - w / 2),
        Math.max(0, back - p.z, p.z - front),
      );
      if (away < least) [best, least] = [one, away];
    }
    if (!best) return undefined;
    let one = opened.get(best);
    if (!one) {
      one = open(best, at, from, materials);
      if (one) opened.set(best, one);
    }
    return one?.opening;
  });
  const watch = scene.onBeforeRenderObservable.add(() => {
    if (!opened.size) return;
    const dt = scene.getEngine().getDeltaTime() / 1000;
    for (const [place, one] of opened)
      if (!one.step(dt)) {
        opened.delete(place);
        one.dispose();
      }
  });
  const shut = () => {
    for (const one of opened.values()) one.dispose();
    opened.clear();
  };
  return {
    shut,
    dispose() {
      stopOffering();
      scene.onBeforeRenderObservable.remove(watch);
      shut();
      finish?.lining.dispose();
      finish?.lamp.dispose();
    },
  };
}
