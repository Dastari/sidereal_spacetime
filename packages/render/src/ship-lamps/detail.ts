import type { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { loadSimplifier } from "../screen-detail";

// A head is about a metre wide. Keep its original points, normals and paint.
// Both shorter index lists fit behind the full list in the same draw buffer.
const steps = [
  { pixels: 36, error: 0.012 },
  { pixels: 12, error: 0.04 },
];
type Range = { start: number; count: number };
export interface LampPart {
  data: VertexData;
  ranges: Range[];
}

export function lampDetail(pixelsPerMetre: number, previous: number) {
  let level = 0;
  for (const { pixels } of steps) {
    if (pixelsPerMetre >= pixels * (previous > level ? 1.1 : 1)) break;
    level++;
  }
  return level;
}

export async function lampPart(
  data: VertexData,
  glass: boolean,
): Promise<LampPart> {
  const { positions, normals, colors, indices } = data;
  const ranges = [{ start: 0, count: indices?.length ?? 0 }];
  if (!positions || !normals || !colors || !indices || indices.length < 90)
    return { data, ranges };
  const tool = await loadSimplifier();
  if (!tool) return { data, ranges };
  const points = Float32Array.from(positions),
    near = Uint32Array.from(indices);
  const attributes = new Float32Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    const v = Math.floor(i / 3),
      k = i % 3;
    attributes[v * 6 + k] = normals[i]!;
    attributes[v * 6 + 3 + k] = colors[v * 4 + k]!;
  }
  const all = Array.from(near);
  for (const { error } of steps) {
    const [short] = tool.simplifyWithAttributes(
      near,
      points,
      3,
      attributes,
      6,
      [0.035, 0.035, 0.035, 0.25, 0.25, 0.25],
      // Even one pixel lost from a small, bright lens is noticeable.
      null,
      0,
      glass ? error * 0.25 : error,
      ["ErrorAbsolute", "Permissive", "Prune"],
    );
    const last = ranges.at(-1)!;
    if (!short.length || short.length >= last.count) ranges.push(last);
    else {
      ranges.push({ start: all.length, count: short.length });
      all.push(...short);
    }
  }
  data.indices = all;
  return { data, ranges };
}
