/** The versions of a planet for the distance (#766), made in the worker from the authored one. A version may differ
 * from it by half a point or less where it is largest in the picture (`planet-lod.ts`). Farthest away, materials with the same finish are one:
 * their colours go into the corners, and the few clear splinters of ice, which nobody sees any more, are left out:
 * they need a second picture of the whole scene. */
import type { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { PLANET_LOD_PX, planetLODError } from "../planet-lod";
import type { ReviewedMaterialHeader } from "./material-set";
import type { ReferenceMaterialRole } from "./planet_reference_materials";
import { geologyFinish, moonTint, surfaceGain } from "./surface-roles";

type Range = { firstTriangle: number; triangleCount: number; partId: string };
export type PlanetPart = {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array | Uint16Array;
  uvs?: Float32Array;
  colors?: Float32Array;
  ranges: Range[];
  /** Several materials in one, the first gives its finish. */
  joined?: { roles: number[]; roughness: number; metallic: number };
};
type Authored = {
  [K in "positions" | "normals"]: ArrayLike<number>;
} & { [K in "uvs" | "colors"]?: ArrayLike<number> } & {
  indices: ArrayLike<number>;
};
/** Rows of RGBA bytes, the first row at v = 0. */
export type Picture = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};
type Simplifier = typeof MeshoptSimplifier;

/** Differences as large as these count as much as the whole allowed error of the shape. */
const NORMAL_STEP = 0.1,
  /** Normals longer than one tell how shallow the water is (native-shoals.ts). */
  SHOAL_STEP = 0.04,
  COLOUR_STEP = 0.03,
  /** Corners farther apart, in points of the picture, are too few for the colours of a picture. */
  COLOUR_POINTS = 6,
  POINTS_PER_PICTURE = 4;

/** Materials with the same key look the same but for their colour, roughness and pictures. */
export function farFamily(layout: string, role: ReferenceMaterialRole) {
  const finish = geologyFinish(layout, role.name);
  // Without a finish the picture is all of the look, like the bands of a gas giant.
  if (
    role.emissiveTexture ||
    role.alphaMode === "BLEND" ||
    (role.baseColorTexture && !finish)
  )
    return undefined;
  return JSON.stringify([
    finish ?? null,
    surfaceGain(role.name),
    ...[role.alphaMode, role.doubleSided, role.ior],
    ...[role.clearcoatFactor, role.clearcoatRoughnessFactor, role.clearCoat],
    ...[role.emissiveColor, role.emissiveStrength],
  ]);
}

/** Fewer triangles for an outline, colours and light that differ by no more than `error`. */
export function coarser(simplifier: Simplifier, part: Authored, error: number) {
  const positions = floats(part.positions),
    normals = floats(part.normals),
    uvs = part.uvs && floats(part.uvs),
    colors = part.colors && floats(part.colors),
    count = positions.length / 3,
    scale = simplifier.getScale(positions, 3) || 1,
    unit = error / scale,
    step = normals.some(
      (x, i) =>
        i % 3 === 0 && Math.hypot(x, normals[i + 1]!, normals[i + 2]!) > 1.01,
    )
      ? SHOAL_STEP
      : NORMAL_STEP,
    weights = [1, 1, 1].map((n) => (n * unit) / step),
    streams: [ArrayLike<number>, number, number][] = [[normals, 3, 3]];
  if (uvs) {
    // A picture may slide by a few points on the ground it lies on.
    const slide =
      uvPerLength({ positions, uvs, indices: part.indices }) *
      error *
      POINTS_PER_PICTURE;
    weights.push(...[1, 1].map((n) => (n * unit) / Math.max(slide, 1e-6)));
    streams.push([uvs, 2, 2]);
  }
  if (colors) {
    weights.push(...[1, 1, 1].map((n) => (n * unit) / COLOUR_STEP));
    streams.push([colors, 3, 4]);
  }
  const width = weights.length,
    attributes = new Float32Array(count * width);
  let at = 0;
  for (const [from, taken, stride] of streams) {
    for (let i = 0; i < count; i++)
      for (let k = 0; k < taken; k++)
        attributes[i * width + at + k] = from[i * stride + k]!;
    at += taken;
  }
  const [indices] = simplifier.simplifyWithAttributes(
      ...([Uint32Array.from(part.indices), positions, 3] as const),
      ...([attributes, width, weights, null, 0, error] as const),
      ["ErrorAbsolute", "Permissive", "Prune"],
    ),
    [remap, unique] = simplifier.compactMesh(indices),
    keep = (from: Float32Array, stride: number) => {
      const to = new Float32Array(unique * stride);
      for (let i = 0; i < count; i++) {
        const next = remap[i]!;
        if (next === 0xffffffff) continue;
        for (let k = 0; k < stride; k++)
          to[next * stride + k] = from[i * stride + k]!;
      }
      return to;
    };
  return {
    indices: unique > 65535 ? indices : Uint16Array.from(indices),
    positions: keep(positions, 3),
    normals: keep(normals, 3),
    ...(uvs && { uvs: keep(uvs, 2) }),
    ...(colors && { colors: keep(colors, 4) }),
  };
}

/** How much of its picture a length on the ground shows. */
function uvPerLength({
  positions: p,
  uvs,
  indices,
}: Pick<PlanetPart, "positions" | "uvs"> & { indices: ArrayLike<number> }) {
  if (!uvs) return 0;
  let ground = 0,
    picture = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
    ground += area(p, a, b, c);
    picture += Math.abs(
      (uvs[b * 2]! - uvs[a * 2]!) * (uvs[c * 2 + 1]! - uvs[a * 2 + 1]!) -
        (uvs[c * 2]! - uvs[a * 2]!) * (uvs[b * 2 + 1]! - uvs[a * 2 + 1]!),
    );
  }
  return ground ? Math.sqrt(picture / ground) : 0;
}
function area(p: Float32Array, a: number, b: number, c: number) {
  const d = [0, 1, 2].map((k) => p[b * 3 + k]! - p[a * 3 + k]!),
    e = [0, 1, 2].map((k) => p[c * 3 + k]! - p[a * 3 + k]!);
  return Math.hypot(
    d[1]! * e[2]! - d[2]! * e[1]!,
    d[2]! * e[0]! - d[0]! * e[2]!,
    d[0]! * e[1]! - d[1]! * e[0]!,
  );
}
/** All of its ground, and how long a side of its triangles is where most of the ground is. */
function measure({ positions, indices }: PlanetPart) {
  let ground = 0,
    sides = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const one = area(
      ...([positions, indices[i]!, indices[i + 1]!, indices[i + 2]!] as const),
    );
    ground += one;
    sides += one * Math.sqrt(one);
  }
  return { ground, side: ground ? sides / ground : 0 };
}

/** The picture as it is seen from afar: `side` fields across. The bytes are added up and only then are light,
 * like in the smaller copies of it that the graphics card draws. */
function seenFromAfar(picture: Picture, side: number, srgb: boolean) {
  const { width, height, data } = picture,
    [w, h] = [Math.min(side, width), Math.min(side, height)],
    sum = new Float32Array(w * h * 3),
    seen = new Float32Array(w * h);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4,
        to = Math.floor((y * h) / height) * w + Math.floor((x * w) / width);
      seen[to]!++;
      for (let k = 0; k < 3; k++) sum[to * 3 + k]! += data[from + k]! / 255;
    }
  for (let i = 0; i < seen.length; i++)
    for (let k = 0; k < 3; k++) sum[i * 3 + k]! /= seen[i]!;
  const wrap = (v: number, n: number) => ((v % n) + n) % n;
  return (u: number, v: number) => {
    const [x, y] = [u * w - 0.5, v * h - 0.5],
      [x0, y0] = [Math.floor(x), Math.floor(y)],
      [fx, fy] = [x - x0, y - y0],
      at = (i: number, j: number, k: number) =>
        sum[(wrap(y0 + j, h) * w + wrap(x0 + i, w)) * 3 + k]!;
    return [0, 1, 2].map((k) => {
      const value =
        (at(0, 0, k) * (1 - fx) + at(1, 0, k) * fx) * (1 - fy) +
        (at(0, 1, k) * (1 - fx) + at(1, 1, k) * fx) * fy;
      return srgb ? value ** 2.2 : value;
    });
  };
}

/** Its colours in its corners instead of in a picture, and how rough and metallic it is altogether. */
async function painted(
  part: PlanetPart,
  role: ReferenceMaterialRole,
  read: (file: string) => Promise<Picture>,
) {
  const count = part.positions.length / 3,
    tint = moonTint(role.name) ?? [1, 1, 1],
    base = role.linearColor.map((c, k) => c * tint[k]!),
    colors = new Float32Array(count * 4),
    side = Math.max(
      1,
      Math.round(PLANET_LOD_PX.middle / (uvPerLength(part) || Infinity)),
    ),
    albedo =
      role.baseColorTexture &&
      seenFromAfar(
        await read(role.baseColorTexture),
        ...([side, role.textureColorSpace !== "linear"] as const),
      ),
    metal =
      role.metallicRoughnessTexture &&
      seenFromAfar(await read(role.metallicRoughnessTexture), 1, false)(0, 0),
    { uvs } = part;
  for (let i = 0; i < count; i++) {
    const v = uvs?.[i * 2 + 1] ?? 0,
      seen = albedo && albedo(uvs?.[i * 2] ?? 0, role.invertY ? 1 - v : v);
    for (let k = 0; k < 3; k++)
      colors[i * 4 + k] = base[k]! * (seen ? seen[k]! : 1);
    colors[i * 4 + 3] = 1;
  }
  return {
    colors,
    roughness: role.roughness * (metal ? metal[1]! : 1),
    metallic: (role.metallic ?? 0) * (metal ? metal[2]! : 1),
  };
}

/** Each part is made coarser before it is joined: one mesh would let their colours run into each other. */
async function joinFamilies(
  parts: (PlanetPart | undefined)[],
  make: (part: Authored) => ReturnType<typeof coarser>,
  header: ReviewedMaterialHeader,
  read: (file: string) => Promise<Picture>,
) {
  const families = new Map<string, number[]>();
  parts.forEach((part, role): void => {
    const material = header.materials[role];
    if (!part?.indices.length || !material) return;
    if (material.transmissionFactor) {
      parts[role] = undefined;
      return;
    }
    if (
      material.baseColorTexture &&
      measure(part).side * PLANET_LOD_PX.middle > COLOUR_POINTS
    )
      return;
    const key = farFamily(header.layout, material);
    if (key) families.set(key, [...(families.get(key) ?? []), role]);
  });
  for (const roles of families.values()) {
    if (roles.length === 1) continue;
    const members = await Promise.all(
        roles.map(async (role) => {
          const { positions, normals, indices } = parts[role]!,
            paint = await painted(parts[role]!, header.materials[role]!, read);
          return {
            ...paint,
            area: measure(parts[role]!).ground,
            part: make({ positions, normals, indices, colors: paint.colors }),
          };
        }),
      ),
      whole = members.reduce((sum, m) => sum + m.area, 0) || 1,
      average = (key: "roughness" | "metallic") =>
        members.reduce((sum, m) => sum + m[key] * m.area, 0) / whole,
      indices: number[] = [];
    let first = 0;
    for (const { part } of members) {
      for (const index of part.indices) indices.push(index + first);
      first += part.positions.length / 3;
    }
    const all = (stream: (m: (typeof members)[number]) => Float32Array) => {
      const out = new Float32Array(
        members.reduce((sum, m) => sum + stream(m).length, 0),
      );
      let at = 0;
      for (const member of members) {
        out.set(stream(member), at);
        at += stream(member).length;
      }
      return out;
    };
    parts[roles[0]!] = {
      positions: all((m) => m.part.positions),
      normals: all((m) => m.part.normals),
      colors: all((m) => m.part.colors!),
      indices: Uint32Array.from(indices),
      ranges: [],
      joined: {
        roles,
        roughness: average("roughness"),
        metallic: average("metallic"),
      },
    };
    for (const role of roles.slice(1)) parts[role] = undefined;
  }
}

const floats = (values: ArrayLike<number>) =>
  values instanceof Float32Array ? values : Float32Array.from(values);

/** The batches keep their places: one that went into another is empty. */
export async function coarserParts(
  simplifier: Simplifier,
  batches: readonly (Authored & { ranges: readonly Range[] })[],
  lod: 1 | 2,
  header: ReviewedMaterialHeader,
  read?: (file: string) => Promise<Picture>,
): Promise<PlanetPart[]> {
  const parts: (PlanetPart | undefined)[] = batches.map((batch) => ({
    positions: floats(batch.positions),
    normals: floats(batch.normals),
    ...(batch.uvs && { uvs: floats(batch.uvs) }),
    indices: Uint32Array.from(batch.indices),
    ranges: [...batch.ranges],
  }));
  const error = planetLODError(lod),
    make = (part: Authored) => coarser(simplifier, part, error);
  if (lod === 2 && read) await joinFamilies(parts, make, header, read);
  return parts.map((part) => {
    if (!part?.indices.length)
      return {
        ...{ positions: new Float32Array(), normals: new Float32Array() },
        ...{ indices: new Uint16Array(), ranges: [] },
      };
    const next = part.joined ? part : make(part);
    return {
      ...next,
      ...(part.joined && { joined: part.joined }),
      ranges: [
        {
          ...{ firstTriangle: 0, partId: `level-${lod}` },
          triangleCount: next.indices.length / 3,
        },
      ],
    };
  });
}

/** Named pieces of the authored planet, for the lights that stand at them. */
export function namedPieces(
  batches: Parameters<typeof coarserParts>[1],
  names: readonly string[],
) {
  return batches.flatMap(({ positions, indices, ranges }) =>
    ranges
      .filter(({ partId }) => names.includes(partId))
      .map(({ partId, firstTriangle, triangleCount }) => ({
        positions: Float32Array.from(
          { length: triangleCount * 9 },
          (_, i) =>
            positions[
              indices[firstTriangle * 3 + Math.floor(i / 3)]! * 3 + (i % 3)
            ]!,
        ),
        indices: Uint32Array.from({ length: triangleCount * 3 }, (_, i) => i),
        ranges: [{ firstTriangle: 0, triangleCount, partId }],
      })),
  );
}
