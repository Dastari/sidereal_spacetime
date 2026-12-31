/**
 * Single pure numeric implementation of body-part painting, normal/winding
 * verification, merging, face-plate painting and far-LOD pre-concatenation
 * (#3074).
 *
 * Free of Babylon Scene/Mesh imports so `bake.ts`, `painted-face.ts`,
 * `people-worker.ts`, and main-thread fallbacks all run the exact same code.
 */
import {
  packIndices,
  type IndexArray,
  type LivingBodyCacheEntry,
  type SkinnedPartCache,
  type StaticMeshDataCache,
  type StillBodyCacheEntry,
  type StillPartCache,
} from "./outfit-cache";

export interface RawPartInput {
  readonly kind: "lit" | "glow";
  readonly tint: readonly [number, number, number];
  readonly glows: boolean;
  readonly positions: ArrayLike<number>;
  readonly normals: ArrayLike<number> | null;
  readonly colors: ArrayLike<number> | null;
  readonly indices: ArrayLike<number>;
  readonly matricesIndices?: Float32Array;
  readonly matricesWeights?: Float32Array;
  /** 16-float column-major Babylon matrix, or undefined for identity. */
  readonly matrix?: ArrayLike<number>;
}

export interface RawFacePlateInput {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: IndexArray;
  readonly tint: readonly [number, number, number];
  readonly glows: boolean;
  readonly matrix: Float32Array;
}

export interface StillMergeJobInput {
  readonly parts: readonly RawPartInput[];
  readonly facePlates: readonly RawFacePlateInput[];
  readonly facePicture?: {
    readonly size: number;
    readonly rgba: Uint8Array;
    readonly lighter: number;
  };
  readonly farTriangles: number;
  /** Optional relative far-LOD target (`Math.max(farMinTriangles, tris * farShare)`). */
  readonly farShare?: number;
  readonly farMinTriangles?: number;
  /** Keep simplified far mesh separate (`farMesh`) instead of concatenating into `mesh`. */
  readonly separateFar?: boolean;
}

export type SimplifyFn = (
  indices: Uint32Array,
  positions: Float32Array,
  normals: Float32Array,
  colors: Float32Array,
  targetIndices: number,
) => StaticMeshDataCache | undefined;

export interface PaintedBuffer {
  kind: "lit" | "glow";
  positions: Float64Array;
  normals: Float64Array;
  colors: Float32Array;
  indices: Uint32Array;
  matricesIndices?: Float32Array;
  matricesWeights?: Float32Array;
}

/** Matches `VertexData.ComputeNormals` in Babylon.js. */
export function computeNormals(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
): Float64Array {
  const normals = new Float64Array(positions.length);
  const nbFaces = (indices.length / 3) | 0;
  for (let face = 0; face < nbFaces; face++) {
    const v1x = indices[face * 3]! * 3;
    const v2x = indices[face * 3 + 1]! * 3;
    const v3x = indices[face * 3 + 2]! * 3;
    const p1p2x = positions[v1x]! - positions[v2x]!;
    const p1p2y = positions[v1x + 1]! - positions[v2x + 1]!;
    const p1p2z = positions[v1x + 2]! - positions[v2x + 2]!;
    const p3p2x = positions[v3x]! - positions[v2x]!;
    const p3p2y = positions[v3x + 1]! - positions[v2x + 1]!;
    const p3p2z = positions[v3x + 2]! - positions[v2x + 2]!;
    let fnx = p1p2y * p3p2z - p1p2z * p3p2y;
    let fny = p1p2z * p3p2x - p1p2x * p3p2z;
    let fnz = p1p2x * p3p2y - p1p2y * p3p2x;
    const len = Math.sqrt(fnx * fnx + fny * fny + fnz * fnz) || 1.0;
    fnx /= len;
    fny /= len;
    fnz /= len;
    normals[v1x] = normals[v1x]! + fnx;
    normals[v1x + 1] = normals[v1x + 1]! + fny;
    normals[v1x + 2] = normals[v1x + 2]! + fnz;
    normals[v2x] = normals[v2x]! + fnx;
    normals[v2x + 1] = normals[v2x + 1]! + fny;
    normals[v2x + 2] = normals[v2x + 2]! + fnz;
    normals[v3x] = normals[v3x]! + fnx;
    normals[v3x + 1] = normals[v3x + 1]! + fny;
    normals[v3x + 2] = normals[v3x + 2]! + fnz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i]!,
      y = normals[i + 1]!,
      z = normals[i + 2]!;
    const len = Math.sqrt(x * x + y * y + z * z) || 1.0;
    normals[i] = x / len;
    normals[i + 1] = y / len;
    normals[i + 2] = z / len;
  }
  return normals;
}

/** Matches Babylon `VertexData.transform(matrix)` for positions, normals and winding flip. */
function transformPart(
  positions: Float64Array,
  normals: Float64Array | null,
  indices: Uint32Array,
  m: ArrayLike<number>,
) {
  const m0 = m[0]!,
    m1 = m[1]!,
    m2 = m[2]!,
    m3 = m[3]!;
  const m4 = m[4]!,
    m5 = m[5]!,
    m6 = m[6]!,
    m7 = m[7]!;
  const m8 = m[8]!,
    m9 = m[9]!,
    m10 = m[10]!,
    m11 = m[11]!;
  const m12 = m[12]!,
    m13 = m[13]!,
    m14 = m[14]!,
    m15 = m[15]!;
  const c00 = m5 * m10 - m6 * m9;
  const c01 = -(m4 * m10 - m6 * m8);
  const c02 = m4 * m9 - m5 * m8;
  const det = m0 * c00 + m1 * c01 + m2 * c02;

  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!,
      y = positions[i + 1]!,
      z = positions[i + 2]!;
    const rw = 1 / (x * m3 + y * m7 + z * m11 + m15);
    positions[i] = (x * m0 + y * m4 + z * m8 + m12) * rw;
    positions[i + 1] = (x * m1 + y * m5 + z * m9 + m13) * rw;
    positions[i + 2] = (x * m2 + y * m6 + z * m10 + m14) * rw;
  }
  if (normals) {
    for (let i = 0; i < normals.length; i += 3) {
      const x = normals[i]!,
        y = normals[i + 1]!,
        z = normals[i + 2]!;
      normals[i] = x * m0 + y * m4 + z * m8;
      normals[i + 1] = x * m1 + y * m5 + z * m9;
      normals[i + 2] = x * m2 + y * m6 + z * m10;
    }
  }
  if (det < 0) {
    for (let i = 0; i < indices.length; i += 3) {
      const tmp = indices[i + 1]!;
      indices[i + 1] = indices[i + 2]!;
      indices[i + 2] = tmp;
    }
  }
}

/** Single shared rule for painting vertex colours, transforming, and verifying outward winding. */
export function paintPart(input: RawPartInput): PaintedBuffer {
  const count = input.positions.length / 3;
  const own = input.glows ? null : input.colors;
  const colors = new Float32Array(count * 4);
  const [tr, tg, tb] = input.tint;
  for (let i = 0; i < count; i++) {
    colors[i * 4] = Math.min(1, tr * (own ? own[i * 4]! : 1));
    colors[i * 4 + 1] = Math.min(1, tg * (own ? own[i * 4 + 1]! : 1));
    colors[i * 4 + 2] = Math.min(1, tb * (own ? own[i * 4 + 2]! : 1));
    colors[i * 4 + 3] = 1;
  }
  const positions = new Float64Array(input.positions.length);
  for (let i = 0; i < input.positions.length; i++)
    positions[i] = input.positions[i]!;
  let normals: Float64Array | null = null;
  if (input.normals) {
    normals = new Float64Array(input.normals.length);
    for (let i = 0; i < input.normals.length; i++)
      normals[i] = input.normals[i]!;
  }
  const indices = new Uint32Array(input.indices.length);
  for (let i = 0; i < input.indices.length; i++) indices[i] = input.indices[i]!;

  if (input.matrix) transformPart(positions, normals, indices, input.matrix);

  const facing = computeNormals(positions, indices);
  if (normals) {
    let agree = 0;
    for (let i = 0; i < facing.length; i++) agree += facing[i]! * normals[i]!;
    if (agree < 0) {
      for (let i = 0; i < indices.length; i += 3) {
        const tmp = indices[i]!;
        indices[i] = indices[i + 1]!;
        indices[i + 1] = tmp;
      }
    }
  } else {
    normals = facing;
  }
  return {
    kind: input.kind,
    positions,
    normals,
    colors,
    indices,
    matricesIndices: input.matricesIndices,
    matricesWeights: input.matricesWeights,
  };
}

/** Single shared rule for subdividing a face plate into vertex-coloured blocks. */
export function paintFacePlateGeometry(
  from: ArrayLike<number>,
  normals: ArrayLike<number>,
  uvs: ArrayLike<number>,
  size: number,
  rgba: Uint8Array,
  lighter: number,
): StaticMeshDataCache {
  const at = (x: number, y: number) => (y * size + x) * 4;
  const differs = (a: number, b: number) =>
    rgba[a] !== rgba[b] ||
    rgba[a + 1] !== rgba[b + 1] ||
    rgba[a + 2] !== rgba[b + 2];
  const lines = (line: (i: number, along: number) => number) => {
    const out: number[] = [];
    for (let i = 1; i < size; i++) {
      for (let along = 0; along < size; along++) {
        if (differs(line(i, along), line(i - 1, along))) {
          out.push(i);
          break;
        }
      }
    }
    return out;
  };
  const across = lines((x, y) => at(x, y));
  const up = lines((y, x) => at(x, y));
  const outPositions: number[] = [];
  const outNormals: number[] = [];
  const outColors: number[] = [];
  const outIndices: number[] = [];

  for (let first = 0; first < from.length / 3; first += 4) {
    const point = (i: number) =>
      [
        from[(first + i) * 3]!,
        from[(first + i) * 3 + 1]!,
        from[(first + i) * 3 + 2]!,
      ] as const;
    const place = (i: number) =>
      [uvs[(first + i) * 2]! * size, uvs[(first + i) * 2 + 1]! * size] as const;
    const corner = place(0);
    const sides = [1, 3].map((i) => ({ point: point(i), place: place(i) }));
    const wide = sides.find((s) => Math.abs(s.place[0] - corner[0]) > 1e-4)!;
    const high = sides.find((s) => s !== wide)!;
    const cuts = (k: 0 | 1, end: number, all: readonly number[]) => {
      const low = Math.min(corner[k], end);
      const top = Math.max(corner[k], end);
      return [low, ...all.filter((c) => c > low && c < top), top];
    };
    const us = cuts(0, wide.place[0], across);
    const vs = cuts(1, high.place[1], up);
    const origin = point(0);
    let n = outPositions.length / 3;
    for (let y = 0; y + 1 < vs.length; y++) {
      for (let x = 0; x + 1 < us.length; x++) {
        const dot = at(
          Math.min(size - 1, Math.floor((us[x]! + us[x + 1]!) / 2)),
          Math.min(size - 1, Math.floor((vs[y]! + vs[y + 1]!) / 2)),
        );
        const l0 = Math.min(1, lighter * Math.pow(rgba[dot]! / 255, 2.2));
        const l1 = Math.min(1, lighter * Math.pow(rgba[dot + 1]! / 255, 2.2));
        const l2 = Math.min(1, lighter * Math.pow(rgba[dot + 2]! / 255, 2.2));
        for (const [u, v] of [
          [us[x]!, vs[y]!],
          [us[x + 1]!, vs[y]!],
          [us[x + 1]!, vs[y + 1]!],
          [us[x]!, vs[y + 1]!],
        ] as const) {
          const a = (u - corner[0]) / (wide.place[0] - corner[0]);
          const b = (v - corner[1]) / (high.place[1] - corner[1]);
          for (let k = 0; k < 3; k++) {
            outPositions.push(
              origin[k]! +
                a * (wide.point[k]! - origin[k]!) +
                b * (high.point[k]! - origin[k]!),
            );
          }
          outNormals.push(
            normals[first * 3]!,
            normals[first * 3 + 1]!,
            normals[first * 3 + 2]!,
          );
          outColors.push(l0, l1, l2, 1);
        }
        outIndices.push(n, n + 1, n + 2, n, n + 2, n + 3);
        n += 4;
      }
    }
  }
  return {
    positions: Float32Array.from(outPositions),
    normals: Float32Array.from(outNormals),
    colors: Float32Array.from(outColors),
    indices: packIndices(outIndices, outPositions.length / 3),
  };
}

function mergeSkinnedGroup(
  parts: readonly PaintedBuffer[],
): SkinnedPartCache | undefined {
  if (!parts.length) return undefined;
  let totalVerts = 0;
  let totalIndices = 0;
  for (const p of parts) {
    totalVerts += p.positions.length / 3;
    totalIndices += p.indices.length;
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 4);
  const matricesIndices = new Float32Array(totalVerts * 4);
  const matricesWeights = new Float32Array(totalVerts * 4);
  const indices =
    totalVerts > 65535
      ? new Uint32Array(totalIndices)
      : new Uint16Array(totalIndices);
  let vOff = 0;
  let iOff = 0;
  for (const p of parts) {
    const vCount = p.positions.length / 3;
    positions.set(p.positions, vOff * 3);
    normals.set(p.normals, vOff * 3);
    colors.set(p.colors, vOff * 4);
    if (p.matricesIndices) matricesIndices.set(p.matricesIndices, vOff * 4);
    if (p.matricesWeights) matricesWeights.set(p.matricesWeights, vOff * 4);
    for (let i = 0; i < p.indices.length; i++) {
      indices[iOff + i] = p.indices[i]! + vOff;
    }
    vOff += vCount;
    iOff += p.indices.length;
  }
  return {
    positions,
    normals,
    colors,
    matricesIndices,
    matricesWeights,
    indices,
  };
}

function mergeStaticBuffers(
  parts: readonly PaintedBuffer[],
): StaticMeshDataCache | undefined {
  if (!parts.length) return undefined;
  let totalVerts = 0;
  let totalIndices = 0;
  for (const p of parts) {
    totalVerts += p.positions.length / 3;
    totalIndices += p.indices.length;
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 4);
  const indices =
    totalVerts > 65535
      ? new Uint32Array(totalIndices)
      : new Uint16Array(totalIndices);
  let vOff = 0;
  let iOff = 0;
  for (const p of parts) {
    const vCount = p.positions.length / 3;
    positions.set(p.positions, vOff * 3);
    normals.set(p.normals, vOff * 3);
    colors.set(p.colors, vOff * 4);
    for (let i = 0; i < p.indices.length; i++) {
      indices[iOff + i] = p.indices[i]! + vOff;
    }
    vOff += vCount;
    iOff += p.indices.length;
  }
  return { positions, normals, colors, indices };
}

export function concatStatic(
  a: StaticMeshDataCache,
  b: StaticMeshDataCache,
): StaticMeshDataCache {
  const va = a.positions.length / 3;
  const vb = b.positions.length / 3;
  const totalV = va + vb;
  const positions = new Float32Array(totalV * 3);
  positions.set(a.positions, 0);
  positions.set(b.positions, va * 3);
  const normals = new Float32Array(totalV * 3);
  normals.set(a.normals, 0);
  normals.set(b.normals, va * 3);
  const colors = new Float32Array(totalV * 4);
  colors.set(a.colors, 0);
  colors.set(b.colors, va * 4);
  const indices =
    totalV > 65535
      ? new Uint32Array(a.indices.length + b.indices.length)
      : new Uint16Array(a.indices.length + b.indices.length);
  indices.set(a.indices, 0);
  for (let i = 0; i < b.indices.length; i++) {
    indices[a.indices.length + i] = b.indices[i]! + va;
  }
  return { positions, normals, colors, indices };
}

export function computeBounds(positions: ArrayLike<number>): {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
} {
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!,
      y = positions[i + 1]!,
      z = positions[i + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) {
    return { min: [0, 0, 0], max: [0, 0, 0] };
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

/** Builds a single `StillPartCache` with `[near..., far...]` pre-concatenated so GPU upload happens once. */
export function buildStillPartCache(
  kind: "lit" | "glow",
  finalNear: StaticMeshDataCache,
  finalFar?: StaticMeshDataCache,
  separateFar = false,
): StillPartCache {
  const { min, max } = computeBounds(finalNear.positions);
  const nearVertices = finalNear.positions.length / 3;
  const nearIndices = finalNear.indices.length;
  if (finalFar && separateFar) {
    const keepFar = finalFar.indices.length * 1.5 < nearIndices;
    return {
      kind,
      mesh: finalNear,
      hasFar: false,
      ...(keepFar ? { farMesh: finalFar } : {}),
      nearVertices,
      nearIndices,
      nearMin: min,
      nearMax: max,
    };
  }
  if (finalFar) {
    return {
      kind,
      mesh: concatStatic(finalNear, finalFar),
      hasFar: true,
      nearVertices,
      nearIndices,
      nearMin: min,
      nearMax: max,
    };
  }
  return {
    kind,
    mesh: finalNear,
    hasFar: false,
    nearVertices,
    nearIndices,
    nearMin: min,
    nearMax: max,
  };
}

/** Merges skinned body meshes into `lit` and `glow` buffers. */
export function mergeLivingPartsCore(
  parts: readonly RawPartInput[],
): LivingBodyCacheEntry {
  const lit: PaintedBuffer[] = [];
  const glow: PaintedBuffer[] = [];
  for (const part of parts) {
    const painted = paintPart(part);
    if (painted.kind === "glow") glow.push(painted);
    else lit.push(painted);
  }
  return {
    ...(lit.length ? { lit: mergeSkinnedGroup(lit) } : {}),
    ...(glow.length ? { glow: mergeSkinnedGroup(glow) } : {}),
  };
}

/** Paints, merges, simplifies (optional), attaches faces, and pre-concatenates near+far for a still body. */
export function mergeStillPartsCore(
  input: StillMergeJobInput,
  simplify?: SimplifyFn,
): StillBodyCacheEntry {
  const lit: PaintedBuffer[] = [];
  const glow: PaintedBuffer[] = [];
  for (const part of input.parts) {
    const painted = paintPart(part);
    if (painted.kind === "glow") glow.push(painted);
    else lit.push(painted);
  }

  let faceMerged: StaticMeshDataCache | undefined;
  if (input.facePlates.length) {
    const faceBuffers = input.facePlates.map((plate) => {
      const raw: RawPartInput = input.facePicture
        ? (() => {
            const built = paintFacePlateGeometry(
              plate.positions,
              plate.normals,
              plate.uvs,
              input.facePicture.size,
              input.facePicture.rgba,
              input.facePicture.lighter,
            );
            return {
              kind: "lit" as const,
              tint: plate.tint,
              glows: plate.glows,
              positions: built.positions,
              normals: built.normals,
              colors: built.colors,
              indices: built.indices,
              matrix: plate.matrix,
            };
          })()
        : {
            kind: "lit" as const,
            tint: plate.tint,
            glows: plate.glows,
            positions: plate.positions,
            normals: plate.normals,
            colors: null,
            indices: plate.indices,
            matrix: plate.matrix,
          };
      return paintPart(raw);
    });
    faceMerged = mergeStaticBuffers(faceBuffers);
  }

  const outParts: StillPartCache[] = [];
  for (const [kind, list] of [
    ["lit", lit],
    ["glow", glow],
  ] as const) {
    const merged = mergeStaticBuffers(list);
    if (!merged) continue;
    const targetTriangles =
      input.farShare !== undefined
        ? Math.max(
            input.farMinTriangles ?? 0,
            (merged.indices.length / 3) * input.farShare,
          )
        : input.farTriangles;
    const targetIndices = Math.round(targetTriangles) * 3;
    let far: StaticMeshDataCache | undefined;
    if (
      simplify &&
      targetIndices > 0 &&
      merged.indices.length > targetIndices
    ) {
      far = simplify(
        Uint32Array.from(merged.indices),
        merged.positions,
        merged.normals,
        merged.colors,
        targetIndices,
      );
    }
    const finalNear =
      kind === "lit" && faceMerged ? concatStatic(merged, faceMerged) : merged;
    const finalFar =
      kind === "lit" && faceMerged && far ? concatStatic(far, faceMerged) : far;
    outParts.push(
      buildStillPartCache(kind, finalNear, finalFar, !!input.separateFar),
    );
  }
  return { parts: outParts };
}

export function collectRawPartTransfers(
  parts: readonly RawPartInput[],
  facePlates: readonly RawFacePlateInput[] = [],
  faceRgba?: Uint8Array,
): Transferable[] {
  const seen = new Set<ArrayBufferLike>();
  const out: Transferable[] = [];
  const add = (buf: ArrayBufferLike | undefined) => {
    if (buf instanceof ArrayBuffer && !seen.has(buf)) {
      seen.add(buf);
      out.push(buf);
    }
  };
  for (const p of parts) {
    if ("buffer" in p.positions) add((p.positions as Float32Array).buffer);
    if (p.normals && "buffer" in p.normals)
      add((p.normals as Float32Array).buffer);
    if (p.colors && "buffer" in p.colors)
      add((p.colors as Float32Array).buffer);
    if ("buffer" in p.indices) add((p.indices as IndexArray).buffer);
    add(p.matricesIndices?.buffer);
    add(p.matricesWeights?.buffer);
    if (p.matrix && "buffer" in p.matrix)
      add((p.matrix as Float32Array).buffer);
  }
  for (const fp of facePlates) {
    add(fp.positions.buffer);
    add(fp.normals.buffer);
    add(fp.uvs.buffer);
    add(fp.indices.buffer);
    add(fp.matrix.buffer);
  }
  add(faceRgba?.buffer);
  return out;
}

export function collectLivingOutputTransfers(
  entry: LivingBodyCacheEntry,
): Transferable[] {
  const seen = new Set<ArrayBufferLike>();
  const out: Transferable[] = [];
  const add = (buf: ArrayBufferLike | undefined) => {
    if (buf instanceof ArrayBuffer && !seen.has(buf)) {
      seen.add(buf);
      out.push(buf);
    }
  };
  for (const part of [entry.lit, entry.glow]) {
    if (!part) continue;
    add(part.positions.buffer);
    add(part.normals.buffer);
    add(part.colors.buffer);
    add(part.matricesIndices.buffer);
    add(part.matricesWeights.buffer);
    add(part.indices.buffer);
  }
  return out;
}

export function collectStillOutputTransfers(
  entry: StillBodyCacheEntry,
): Transferable[] {
  const seen = new Set<ArrayBufferLike>();
  const out: Transferable[] = [];
  const add = (buf: ArrayBufferLike | undefined) => {
    if (buf instanceof ArrayBuffer && !seen.has(buf)) {
      seen.add(buf);
      out.push(buf);
    }
  };
  for (const part of entry.parts) {
    add(part.mesh.positions.buffer);
    add(part.mesh.normals.buffer);
    add(part.mesh.colors.buffer);
    add(part.mesh.indices.buffer);
    if (part.farMesh) {
      add(part.farMesh.positions.buffer);
      add(part.farMesh.normals.buffer);
      add(part.farMesh.colors.buffer);
      add(part.farMesh.indices.buffer);
    }
  }
  return out;
}

/** Clones a `StillMergeJobInput` so one copy can be transferred to the worker
 * while an intact fallback copy remains on the main thread after dropping the rig. */
export function cloneStillMergeJob(
  input: StillMergeJobInput,
): StillMergeJobInput {
  const cloneIndices = (arr: ArrayLike<number>): IndexArray =>
    arr instanceof Uint32Array
      ? arr.slice()
      : arr instanceof Uint16Array
        ? arr.slice()
        : Uint32Array.from(arr);
  const cloneF32 = (arr: ArrayLike<number>): Float32Array =>
    arr instanceof Float32Array ? arr.slice() : Float32Array.from(arr);
  return {
    parts: input.parts.map((p) => ({
      kind: p.kind,
      tint: p.tint,
      glows: p.glows,
      positions: cloneF32(p.positions),
      normals: p.normals ? cloneF32(p.normals) : null,
      colors: p.colors ? cloneF32(p.colors) : null,
      indices: cloneIndices(p.indices),
      ...(p.matricesIndices
        ? { matricesIndices: p.matricesIndices.slice() }
        : {}),
      ...(p.matricesWeights
        ? { matricesWeights: p.matricesWeights.slice() }
        : {}),
      ...(p.matrix ? { matrix: cloneF32(p.matrix) } : {}),
    })),
    facePlates: input.facePlates.map((fp) => ({
      positions: fp.positions.slice(),
      normals: fp.normals.slice(),
      uvs: fp.uvs.slice(),
      indices: cloneIndices(fp.indices),
      tint: fp.tint,
      glows: fp.glows,
      matrix: fp.matrix.slice(),
    })),
    ...(input.facePicture
      ? {
          facePicture: {
            size: input.facePicture.size,
            rgba: input.facePicture.rgba.slice(),
            lighter: input.facePicture.lighter,
          },
        }
      : {}),
    farTriangles: input.farTriangles,
    ...(input.farShare !== undefined ? { farShare: input.farShare } : {}),
    ...(input.farMinTriangles !== undefined
      ? { farMinTriangles: input.farMinTriangles }
      : {}),
    ...(input.separateFar ? { separateFar: true } : {}),
  };
}
