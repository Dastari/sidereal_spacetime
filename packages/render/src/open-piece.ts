/**
 * One way for everything that holds goods to open while somebody is at it: doors swing, a drawer comes
 * out, a lid goes up, the cap of a tank tips back. What moves is cut out of the drawn piece itself, so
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
  /** It stands on something else, and its drawing begins at its own foot. */
  loose?: true;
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
  | { opens: "cap" }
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
const DRAWER_M = 0.23,
  /** The cap of a tank and the neck below it. */
  CAP_M = 0.3,
  NECK_M = 0.09;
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
/** One triangle: what is in the region, and what is around it. */
export function cutOut(
  block: Block,
  triangle: readonly number[],
  [u0, v0, u1, v1]: Region,
  [u, v]: readonly [number, number],
) {
  let inside = triangle;
  const around: number[] = [],
    fan = (polygon: readonly number[], to: number[]) => {
      for (let k = 2; k < polygon.length; k++)
        to.push(polygon[0]!, polygon[k - 1]!, polygon[k]!);
    };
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
  if (it.loose) again(Matrix.Translation(0, foot, 0));
  // Drawn smaller where its place is narrow.
  let size = 1;
  if (it.opens === "doors" || (it.opens === "drawer" && it.region)) {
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

  // The side it opens to.
  let cap: { x: number; z: number; low: number; top: number } | undefined;
  if (it.opens === "lid") {
    // The far edge stays down.
    if (body().z < 0) turned(2);
  } else if (it.opens === "drawer" && !it.region) {
    // Its front is the side with the handle.
    let sense = 0;
    const list = parts().flat(),
      { lo: a, hi: b } = list.reduce(larger);
    for (const { lo, hi } of list)
      if (hi[1] < b[1])
        sense += lo[2] > b[2] - IN_FRONT ? 1 : hi[2] < a[2] + IN_FRONT ? -1 : 0;
    if (sense < 0) turned(2);
  } else if (it.opens === "cap") {
    // The highest thing that is no wider than a hand's grip, and of several the nearest.
    const near = hands();
    let least = Infinity;
    for (const list of parts())
      for (const { lo, hi } of list) {
        if (hi[1] < high - 0.012 || hi[0] - lo[0] > CAP_M) continue;
        if (hi[2] - lo[2] > CAP_M) continue;
        const x = (lo[0] + hi[0]) / 2,
          z = (lo[2] + hi[2]) / 2,
          away = Math.hypot(near.x - x, near.z - z);
        if (away < least)
          [least, cap] = [away, { x, z, low: lo[1], top: hi[1] }];
      }
    if (!cap) return undefined;
    again(Matrix.Translation(cap.x, 0, cap.z));
    const b = body();
    turned(Math.abs(b.x) > Math.abs(b.z) ? (b.x > 0 ? 1 : 3) : b.z > 0 ? 0 : 2);
    cap = { ...cap, x: 0, z: 0 };
  }

  // What moves: whole parts before the plane that opens, or a piece of the plane itself.
  const listed = parts(),
    flat = it.opens === "lid" ? 1 : 2,
    /** Without measures of its own the largest part is the block that opens. */
    block =
      it.opens === "lid" || (it.opens === "drawer" && !it.region)
        ? listed.flat().reduce(larger)
        : undefined,
    plane = block ? block.hi[flat] : it.front,
    axes = (it.opens === "lid" ? [0, 2] : [0, 1]) as [number, number],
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
  blocks.forEach((drawn, b) => {
    const stays: Cut = { block: drawn, indices: [] },
      goes = regions.map((): Cut => ({ block: drawn, indices: [] }));
    for (const part of listed[b]!) {
      const { triangles, lo, hi } = part;
      const isCap =
        cap &&
        lo[1] >= cap.low - NECK_M &&
        Math.max(-lo[0], hi[0], -lo[2], hi[2]) <= CAP_M / 2 + 0.02;
      const mid = (lo[0] + hi[0]) / 2,
        to = regions.findIndex(([u0, v0, u1, v1]) =>
          it.opens === "cap"
            ? isCap
            : lo[flat] >= plane - IN_FRONT &&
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
          hi[2] - lo[2] > 0.05 &&
          Math.abs(hi[2] - plane) < 0.03 &&
          (cutsPlane
            ? regions.some(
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
            (c) => Math.abs(drawn.positions[c * 3 + flat]! - hi[flat]) > 0.002,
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
      back = it.back + CASE,
      z = it.front - 0.006,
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
      for (const at of [back + 0.12, z - 0.1]) {
        inside.box([a, y0, at - 0.012, a + 0.008, y1, at + 0.012], RIB, shade);
        inside.box([b - 0.008, y0, at - 0.012, b, y1, at + 0.012], RIB, shade);
      }
      for (const at of it.shelves) {
        inside.box([a, at - 0.018, back, b, at, z - 0.07], RIB, shade);
        inside.box(
          [a, at - 0.024, z - 0.07, b, at + 0.006, z - 0.058],
          [0.26, 0.3, 0.38],
          shade,
        );
      }
      const lamp = (b - a) * 0.15;
      lit.box([a + lamp, y1 - 0.012, z - 0.05, b - lamp, y1, z - 0.025], LAMP);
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
        door.box([c, low, -0.013, d, high, -0.004], RIB, () => 1.5);
        for (const y of [low + 0.04, high - 0.08])
          door.box([c + 0.03, y, -0.021, d - 0.03, y + 0.04, -0.013], DARK);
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
  } else if (it.opens === "lid") {
    const [x0, z0] = mouth.lo as [number, number],
      [x1, z1] = mouth.hi as [number, number],
      y0 = 0.03 + plane * 0.08,
      y1 = plane - 0.004,
      deep = (y: number) => 0.35 + 0.9 * ((y - y0) / (y1 - y0)),
      steps = 4,
      wall = ([a, , c, d, , f]: Box) => {
        for (let i = 0; i < steps; i++)
          inside.box(
            [
              a,
              y0 + ((y1 - y0) * i) / steps,
              c,
              d,
              y0 + ((y1 - y0) * (i + 1)) / steps,
              f,
            ],
            DARK,
            deep,
          );
      },
      t = 0.012;
    wall([x0 - t, 0, z0 - t, x1 + t, 0, z0]);
    wall([x0 - t, 0, z1, x1 + t, 0, z1 + t]);
    wall([x0 - t, 0, z0, x0, 0, z1]);
    wall([x1, 0, z0, x1 + t, 0, z1]);
    inside.box([x0 - t, y0 - t, z0 - t, x1 + t, y0, z1 + t], RIB, () => 0.7);
    // A lighter seal around the edge.
    const rim = [0.2, 0.235, 0.3];
    for (const box of [
      [x0, y1 - 0.022, z0, x1, y1 - 0.008, z0 + 0.008],
      [x0, y1 - 0.022, z1 - 0.008, x1, y1 - 0.008, z1],
      [x0, y1 - 0.022, z0, x0 + 0.008, y1 - 0.008, z1],
      [x1 - 0.008, y1 - 0.022, z0, x1, y1 - 0.008, z1],
    ] satisfies Box[])
      inside.box(box, rim);
    const node = leafAt(0, [0, plane, z0]),
      under = new Solid(),
      long = z1 - z0;
    under.box([x0, -0.016, 0.002, x1, -0.002, long], DARK, () => 1.6);
    under.box(
      [x0 + 0.03, -0.024, 0.03, x1 - 0.03, -0.016, long - 0.03],
      RIB,
      () => 1.4,
    );
    built(under, node);
    leaves.push({ mesh: node, axis: "x", opens: -1.75 });
    hollow = {
      min: [x0 + 0.02, y0 + 0.01, z0 + 0.02],
      max: [x1 - 0.02, y1, z1 - 0.02],
    };
  } else {
    // The neck of the tank: a bright ring around a dark hole.
    const { low } = cap!,
      r = 0.052,
      ring = [0.42, 0.45, 0.5];
    inside.box([-r, low - 0.03, -r, r, low + 0.004, r], BLACK);
    for (const box of [
      [-r - 0.014, low - 0.03, -r - 0.014, r + 0.014, low + 0.012, -r],
      [-r - 0.014, low - 0.03, r, r + 0.014, low + 0.012, r + 0.014],
      [-r - 0.014, low - 0.03, -r, -r, low + 0.012, r],
      [r, low - 0.03, -r, r + 0.014, low + 0.012, r],
    ] satisfies Box[])
      inside.box(box, ring);
    leaves.push({
      mesh: leafAt(0, [0, low + 0.006, -r - 0.012]),
      axis: "x",
      opens: -1.9,
    });
    // What goes in keeps its size: a can is held over the neck and poured, not pushed through it.
    hollow = { min: [-0.16, low - 0.4, -0.16], max: [0.16, low + 0.012, 0.16] };
  }
  built(inside, root);
  built(lit, root, true);
  for (const source of sources) hide(source, root, true);
  const swing = swinging(
    () => root.computeWorldMatrix(true),
    { way: it.opens === "doors" ? "front" : "lid", hollow },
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
