import { shadeHairLocks } from "./hair-locks";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { Scene } from "@babylonjs/core/scene";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { FloatArray } from "@babylonjs/core/types";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { crewStudyUrl, flightlineUrl } from "@sidereal/content/crew-study";
import { linearColour } from "./crew-recolor";

export {
  FLIGHTLINE_REVISION,
  flightlineUrl,
} from "@sidereal/content/crew-study";

// The same uniform can supply two disjoint owned regions, and NPC outfits
// frequently become visible together. Share in-flight work and keep a bounded
// cache of unpacked GLB bytes so repeated station fittings do not re-fetch or
// re-decompress the same garment archive.
const loading = new Map<string, Promise<Uint8Array>>();
const unpackedCache = new Map<string, Uint8Array>();
let unpackedCacheBytes = 0;
const MAX_UNPACKED_CACHE_BYTES = 24 * 1024 * 1024;

function rememberUnpacked(url: string, bytes: Uint8Array) {
  const size = bytes.byteLength;
  if (size <= 0 || size > MAX_UNPACKED_CACHE_BYTES) return;
  const prev = unpackedCache.get(url);
  if (prev) {
    unpackedCache.delete(url);
    unpackedCacheBytes -= prev.byteLength;
  }
  while (
    unpackedCacheBytes + size > MAX_UNPACKED_CACHE_BYTES &&
    unpackedCache.size > 0
  ) {
    const oldest = unpackedCache.keys().next().value;
    if (oldest === undefined) break;
    const evicted = unpackedCache.get(oldest)!;
    unpackedCache.delete(oldest);
    unpackedCacheBytes -= evicted.byteLength;
  }
  unpackedCache.set(url, bytes);
  unpackedCacheBytes += size;
}

async function inflate(url: string) {
  const response = await fetch(url);
  if (!response.ok || !response.body)
    throw Error(`Crew asset unavailable: ${url}`);
  // A server may already have decoded the transport. Check payload
  // signatures so we never inflate twice or feed an HTML fallback to Babylon.
  const payload = await response.arrayBuffer();
  const header = new Uint8Array(payload);
  if (
    header[0] === 0x67 &&
    header[1] === 0x6c &&
    header[2] === 0x54 &&
    header[3] === 0x46
  )
    return header;
  if (header[0] !== 0x1f || header[1] !== 0x8b)
    throw Error("Invalid crew pack");
  const stream = new Response(payload).body!.pipeThrough(
    new DecompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The unpacked bytes. Parts asked for at the same time share one request. */
function unpacked(url: string) {
  const cached = unpackedCache.get(url);
  if (cached) {
    unpackedCache.delete(url);
    unpackedCache.set(url, cached);
    return Promise.resolve(cached);
  }
  let pending = loading.get(url);
  if (!pending) {
    pending = inflate(url)
      .then((bytes) => {
        rememberUnpacked(url, bytes);
        return bytes;
      })
      .finally(() => loading.delete(url));
    loading.set(url, pending);
  }
  return pending;
}

export async function loadFlightlinePart(scene: Scene, file: string) {
  const url = flightlineUrl(file);
  const source = url
    ? // The packed file is the only one that is published (#759).
      await unpacked(url).catch((error) => {
        console.warn("Crew fitting unavailable. Asking once more.", url, error);
        return unpacked(url);
      })
    : crewStudyUrl(file);
  return SceneLoader.LoadAssetContainerAsync(
    "",
    source,
    scene,
    undefined,
    ".glb",
  );
}

const fittings: Record<string, string> = {
  graphite: "#212038",
  steel: "#8887a5",
  ivory: "#edeaf9",
  brass: "#ffc359",
  signal: "#48cafa",
  reflection: "#709be9",
};

/** Back attachment dimensions on the same 32-unit grid as the scalp. */
export type PackFit = { depth: number; tall: boolean };

/** Measure a worn pack for the hair that hangs over it. The packs are modelled
 * with room behind the head, so they stay where the artist put them. */
export function fitStudyPack(meshes: readonly AbstractMesh[]): PackFit {
  const bounds = meshes.map(
    (mesh) => mesh.getBoundingInfo().boundingBox.maximum,
  );
  return {
    depth: Math.max(...bounds.map((point) => point.z)) * 32,
    tall: Math.max(...bounds.map((point) => point.y)) * 32 > 44,
  };
}
type HairBuffers = {
  positions: FloatArray;
  ids: FloatArray;
  weights: FloatArray;
  chest: number;
};

/** Move a hanging tail out past the pack as one piece, so its length and facets
 * stay intact. Blend some chest weight into the supported length so it follows
 * the pack through a stride. The hair above the pack stays put. */
function drapeTail(source: HairBuffers, pack: PackFit) {
  const points = Float32Array.from(source.positions);
  const ids = Float32Array.from(source.ids);
  const weights = Float32Array.from(source.weights);
  // Find the inner face of the tail beside the pack, behind the scalp.
  let inner = Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const y = points[i + 1] * 32,
      z = points[i + 2] * 32;
    if (y < 44 && z > 9.8) inner = Math.min(inner, z);
  }
  const out = Math.max(0, pack.depth + 2.4 - inner);
  for (let i = 0, j = 0; i < points.length; i += 3, j += 4) {
    const y = points[i + 1] * 32,
      z = points[i + 2] * 32;
    if (y >= 50 || z <= 8.4) continue;
    const t = Math.min(1, (50 - y) / 5);
    const blend = t * t * (3 - 2 * t) * Math.min(1, (z - 8.4) / 0.6);
    points[i + 2] += (out * blend) / 32;
    // Only head, hair.1 and hair.2 are used on the original skin.
    const w = blend * 0.9;
    for (let k = 0; k < 3; k++) weights[j + k] *= 1 - w;
    ids[j + 3] = source.chest;
    weights[j + 3] = w;
  }
  return { positions: points, ids, weights };
}

const TAILS = new Set([
  "groom.high_ponytail",
  "hair.long_ponytail",
  "hair.high_ponytail",
  "hair.braids",
]);

/** Let long hair hang over a worn pack. Always start from the original rest
 * buffers when the pack changes. */
export function fitStudyHair(meshes: readonly AbstractMesh[], hair: string) {
  const originals = new Map<Mesh, HairBuffers>();
  let draped: PackFit | undefined;
  const write = (
    mesh: Mesh,
    { positions, ids, weights }: Omit<HairBuffers, "chest">,
  ) => {
    mesh.setVerticesData(VertexBuffer.PositionKind, positions);
    mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, ids);
    mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, weights);
  };
  return (pack: PackFit | undefined) => {
    if (!TAILS.has(hair) || pack === draped) return;
    draped = pack;
    if (!pack) {
      for (const [mesh, source] of originals) write(mesh, source);
      originals.clear();
      return;
    }
    for (const mesh of meshes) {
      if (!(mesh instanceof Mesh)) continue;
      let source = originals.get(mesh);
      if (!source) {
        const chest = mesh.skeleton?.bones
          .find((b) => b.name === "chest")
          ?.getIndex();
        mesh.makeGeometryUnique();
        const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
        const ids = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind);
        const weights = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind);
        if (chest === undefined || !positions || !ids || !weights) continue;
        source = { positions, ids, weights, chest };
        originals.set(mesh, source);
      }
      write(mesh, drapeTail(source, pack));
    }
  };
}

/** Lift the crown highlights and darken the lower edge of a faceplate once
 * on attachment. Multiplying the baked greyscale keeps the wearer's colour
 * editable and leaves alpha, materials and the per-frame shader unchanged. */
function shadeCrewHighlights(mesh: Mesh) {
  const visor = mesh.material?.name === "crew.visor";
  if (!visor && mesh.material?.name !== "crew.hair") return;
  const points = mesh.getVerticesData(VertexBuffer.PositionKind);
  const colors = mesh.getVerticesData(VertexBuffer.ColorKind, true, true);
  if (!points || !colors) return;
  const { minimum, maximum } = mesh.getBoundingInfo().boundingBox;
  const height = maximum.y - minimum.y;
  if (height <= 0) return;
  const stride = colors.length / mesh.getTotalVertices();
  if (!visor) {
    shadeHairLocks(points, mesh.getIndices() ?? [], colors, stride);
    mesh.setVerticesData(VertexBuffer.ColorKind, colors, false, stride);
    return;
  }
  for (let i = 0; i < mesh.getTotalVertices(); i++) {
    const h = (points[i * 3 + 1] - minimum.y) / height;
    // Cool sky reflected across the upper bevel, broken by the centre
    // facet. Keep the centre dark and let the PBR environment move over it.
    const x = points[i * 3];
    const gain =
      0.28 +
      h * h * (4.2 + 1.25 * Math.sin(x * 12)) +
      8 * Math.max(0, 1 - Math.abs(h - (x < -0.07 ? 0.82 : 0.9)) * 8);
    for (let c = 0; c < 3; c++) colors[i * stride + c] *= gain;
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors, false, stride);
}

/** Opaque finish slots are contiguous in the Blender export. Store the
 * unpainted vertex bake once so edits never accumulate or recolour a neighbour.
 * Transparent lenses and lights keep their individual authored materials. */
export function flightlinePaint(mesh: Mesh) {
  const spans: [string, number][] | undefined =
    mesh.material?.metadata?.gltf?.extras?.crewPaint;
  if (!spans) {
    shadeCrewHighlights(mesh);
    return;
  }
  const colors = mesh.getVerticesData(VertexBuffer.ColorKind);
  const n = mesh.getTotalVertices();
  if (!colors || n !== spans.reduce((sum, [, count]) => sum + count, 0))
    throw Error("Invalid crew paint spans");
  const stride = colors.length / n;
  const bake = Float32Array.from({ length: n }, (_, i) => colors[i * stride]);
  const rgba = new Float32Array(n * 4);
  return (palette: Record<string, string>) => {
    let i = 0;
    for (const [name, count] of spans) {
      const c = linearColour(palette[name] ?? fittings[name] ?? "#ffffff");
      for (const end = i + count; i < end; i++) {
        const shade = bake[i];
        rgba[4 * i] = c.r * shade;
        rgba[4 * i + 1] = c.g * shade;
        rgba[4 * i + 2] = c.b * shade;
        rgba[4 * i + 3] = 1;
      }
    }
    mesh.setVerticesData(VertexBuffer.ColorKind, rgba, false, 4);
  };
}
