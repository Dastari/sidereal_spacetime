import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { extractMinAndMax } from "@babylonjs/core/Maths/math.functions";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { MOLDED_BASE_KEY, MOLDED_FINISH_KEY } from "./molded-plastic";

interface Geometry {
  positions: number[];
  normals: number[];
  indices: number[];
  uvs?: number[];
  uvs2?: number[];
  tangents?: number[];
}
interface Part {
  geometry: Geometry;
  colour: readonly number[];
}
export interface VertexPaint {
  parts: Part[];
  paint: { material: PBRMaterial; varied: boolean };
  indices: number;
  coating: boolean;
}

/** Only for fixed, untextured glTF paints with our molded finish. Keep the
 * original response too, for turning that finish off. Emission stays uniform
 * so glow, the dark lens and the main pass all use the same value. */
function paintKey(m: PBRMaterial, region: string, coating: boolean) {
  const base = m.metadata?.[MOLDED_BASE_KEY];
  if (
    !base ||
    base.reflection ||
    m.metadata.mutableMaterial ||
    m.metadata.authoredAssetEmission ||
    m.alpha !== 1 ||
    m.needAlphaTesting() ||
    m.needAlphaBlending() ||
    m.subSurface.isRefractionEnabled ||
    m.getActiveTextures().some((t) => t !== m.reflectionTexture)
  )
    return;
  return JSON.stringify([
    region,
    coating,
    m.metadata[MOLDED_FINISH_KEY],
    base,
    m.backFaceCulling,
    m.twoSidedLighting,
    m.transparencyMode,
    m.alphaMode,
    m.unlit,
    m.emissiveIntensity,
    m.emissiveColor.asArray(),
    // An unpowered lens must still expose its original paint to the lamp code.
    m.emissiveColor.r || m.emissiveColor.g || m.emissiveColor.b
      ? m.albedoColor.asArray()
      : null,
  ]);
}

/** Group before the first upload. Share a material within one lighting region
 * even if a different vertex layout or visibility rule needs another mesh. */
export function joinVertexPaints<
  T extends {
    geometry: Geometry;
    ranges: { indexStart: number }[];
    material: PBRMaterial;
    region: string;
    vertexPaint?: VertexPaint;
  },
>(
  groups: Map<string, T>,
  classify: (group: T) => { coating: boolean; equipment: boolean } | undefined,
) {
  const paints = new Map<string, VertexPaint["paint"]>();
  const batches = new Map<string, T>();
  const counts = new Map<PBRMaterial, number>();
  for (const { material } of groups.values())
    counts.set(material, (counts.get(material) ?? 0) + 1);
  const candidates = [];
  for (const [id, group] of groups) {
    // A joint or another nonparticipating mesh may own the same material.
    if (counts.get(group.material) !== 1) continue;
    const kind = classify(group);
    if (!kind) continue;
    const key = paintKey(group.material, group.region, kind.coating);
    if (!key) continue;
    const p = group.geometry.positions;
    const { minimum, maximum } = extractMinAndMax(p, 0, p.length / 3);
    candidates.push({
      id,
      group,
      kind,
      key,
      minimum,
      maximum,
      size: Vector3.DistanceSquared(minimum, maximum),
    });
  }
  // The star fits its shadow map to projected box corners. Joining distant
  // pieces can introduce new extrema and shift every shadow. Keep the union
  // inside an original fixed caster, preferring the largest available box.
  const boxes = candidates.slice().sort((a, b) => b.size - a.size);
  for (const { id, group, kind, key, minimum, maximum } of candidates) {
    const { material, geometry } = group;
    let paint = paints.get(key);
    if (!paint) {
      paint = { material, varied: false };
      paints.set(key, paint);
    }
    if (!material.albedoColor.equals(paint.material.albedoColor))
      paint.varied = true;
    const caster = boxes.findIndex(
      (b) =>
        b.minimum.x <= minimum.x &&
        b.minimum.y <= minimum.y &&
        b.minimum.z <= minimum.z &&
        b.maximum.x >= maximum.x &&
        b.maximum.y >= maximum.y &&
        b.maximum.z >= maximum.z,
    );
    const layout = JSON.stringify([
      caster,
      key,
      kind.equipment,
      !!geometry.uvs,
      !!geometry.uvs2,
      !!geometry.tangents,
    ]);
    const existing = batches.get(layout);
    const part = { geometry, colour: material.albedoColor.asArray() };
    if (!existing) {
      batches.set(layout, group);
      group.material = paint.material;
      group.vertexPaint = {
        paint,
        coating: kind.coating,
        parts: [part],
        indices: geometry.indices.length,
      };
    } else {
      const batch = existing.vertexPaint!;
      for (const range of group.ranges) {
        range.indexStart += batch.indices;
        existing.ranges.push(range);
      }
      batch.parts.push(part);
      batch.indices += geometry.indices.length;
      groups.delete(id);
    }
  }
  for (const { varied, material } of paints.values())
    if (varied) material.albedoColor.set(1, 1, 1);
}

/** Write disjoint primitive runs straight into the final arrays. No vertex
 * welding: picking and removal still address the original triangles. */
export function paintedGeometry(batch: VertexPaint) {
  const { parts, paint } = batch,
    layout = parts[0].geometry;
  const vertices = parts.reduce(
    (n, p) => n + p.geometry.positions.length / 3,
    0,
  );
  const data = new VertexData();
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const indices = new Uint32Array(batch.indices);
  data.positions = positions;
  data.normals = normals;
  data.indices = indices;
  const uv = layout.uvs ? (data.uvs = new Float32Array(vertices * 2)) : null;
  const uv2 = layout.uvs2 ? (data.uvs2 = new Float32Array(vertices * 2)) : null;
  const tangents = layout.tangents
    ? (data.tangents = new Float32Array(vertices * 4))
    : null;
  const colors = paint.varied
    ? (data.colors = new Float32Array(vertices * 4))
    : null;
  let base = 0,
    offset = 0;
  for (const { geometry: g, colour } of parts) {
    positions.set(g.positions, base * 3);
    normals.set(g.normals, base * 3);
    uv?.set(g.uvs!, base * 2);
    uv2?.set(g.uvs2!, base * 2);
    tangents?.set(g.tangents!, base * 4);
    for (let i = 0; i < g.indices.length; i++)
      indices[offset++] = base + g.indices[i];
    const end = base + g.positions.length / 3;
    if (colors)
      for (let i = 4 * base; i < 4 * end; i += 4) {
        colors[i] = colour[0];
        colors[i + 1] = colour[1];
        colors[i + 2] = colour[2];
        colors[i + 3] = 1;
      }
    base = end;
  }
  return data;
}
