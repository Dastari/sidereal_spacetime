import type { MeshoptSimplifier } from "meshoptimizer/simplifier";

/**
 * Below so many dots of the screen for a metre each step is shown, and so many metres it may be off: a twentieth of
 * a dot. With more, or nearer, thin roof plates sink into the ones below them and bright stains show on them.
 */
export const GATE_STEPS = [
  { dots: 0.5, offM: 0.1 },
  { dots: 0.2, offM: 0.25 },
] as const;
/** Differences as large as these count as much as the whole allowed error of the shape. */
const NORMAL_STEP = 0.03,
  LIGHT_STEP = 0.02;

export type Range = readonly [start: number, count: number];

export interface GatePoints {
  positions: ArrayLike<number>;
  normals: ArrayLike<number>;
  colors: ArrayLike<number>;
  uvs2: ArrayLike<number>;
  indices: ArrayLike<number>;
  columns: number;
  rows: number;
}

/** The same triangle lists on a worker and where workers are unavailable.
 * Only the latter needs to hand back control between levels. */
export async function gateLists(
  tool: typeof MeshoptSimplifier,
  { positions, normals, colors, uvs2, indices, columns, rows }: GatePoints,
  resume?: () => Promise<boolean>,
) {
  const count = positions.length / 3,
    points = Float32Array.from(positions),
    near = Uint32Array.from(indices),
    scale = tool.getScale(points, 3) || 1,
    looks = new Float32Array(count * 8);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      looks[i * 8 + k] = normals[i * 3 + k]!;
      looks[i * 8 + 3 + k] = colors[i * 4 + k]!;
    }
    looks[i * 8 + 6] = uvs2[i * 2]! * columns;
    looks[i * 8 + 7] = uvs2[i * 2 + 1]! * rows;
  }
  const lists: Uint32Array[] = [near],
    ranges: Range[] = [[0, near.length]];
  for (const { offM: error } of GATE_STEPS) {
    if (resume && !(await resume())) return;
    const unit = error / scale,
      turned = unit / NORMAL_STEP,
      light = unit / LIGHT_STEP,
      // Never one paint for another.
      paint = unit * 1000,
      [list] = tool.simplifyWithAttributes(
        ...([near, points, 3, looks, 8] as const),
        [turned, turned, turned, light, light, light, paint, paint],
        ...([null, 0, error] as const),
        ["ErrorAbsolute", "Permissive", "Prune"],
      ),
      [start, length] = ranges.at(-1)!;
    ranges.push([start + length, list.length]);
    lists.push(list);
  }
  const all = new (count > 65_535 ? Uint32Array : Uint16Array)(
    lists.reduce((sum, list) => sum + list.length, 0),
  );
  lists.forEach((list, i) => all.set(list, ranges[i]![0]));
  return { all, ranges };
}

export type GateLists = Awaited<ReturnType<typeof gateLists>>;
