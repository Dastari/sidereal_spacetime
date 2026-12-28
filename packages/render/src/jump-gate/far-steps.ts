/**
 * A gate far away (#766). Its triangles are thinned out once, on the spot, and the shorter lists lie behind the
 * whole one in the same buffer. A gate shows one of them by its size on the screen, so a step needs no points,
 * no material and no draw of its own.
 */
import type { Geometry } from "@babylonjs/core/Meshes/geometry";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { pointsOf } from "../compact-geometry";
import { loadSimplifier } from "../screen-detail";
import {
  STATION_PALETTE_COLUMNS,
  STATION_TABLE_ROWS,
} from "../station/geometry";

/**
 * Below so many dots of the screen for a metre each step is shown, and so many metres it may be off: about a tenth
 * of a dot. With more, the thin plates of the roofs sink into the ones below them and the ribs turn darker.
 */
export const GATE_STEPS = [
  { dots: 1.2, offM: 0.09 },
  { dots: 0.5, offM: 0.22 },
  { dots: 0.2, offM: 0.6 },
] as const;
/** What is near stays near a little longer, so nothing flickers at the edge. */
const KEEP = 1.15;
/** Differences as large as these count as much as the whole allowed error of the shape. */
const NORMAL_STEP = 0.1,
  LIGHT_STEP = 0.02;

type Range = readonly [start: number, count: number];
const rangesOf = new WeakMap<Geometry, Range[]>();

/** Thins out the triangles, a step after each `pause`, so that no picture waits for all of them. */
export async function addFarSteps(mesh: Mesh, pause: () => Promise<void>) {
  const tool = await loadSimplifier();
  if (!tool || mesh.isDisposed()) return;
  const { positions, normals, colors, uvs2, indices } = pointsOf(mesh);
  if (!positions || !normals || !colors || !uvs2 || !indices) return;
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
    looks[i * 8 + 6] = uvs2[i * 2]! * STATION_PALETTE_COLUMNS;
    looks[i * 8 + 7] = uvs2[i * 2 + 1]! * STATION_TABLE_ROWS;
  }
  const lists: Uint32Array[] = [near],
    ranges: Range[] = [[0, near.length]];
  for (const { offM: error } of GATE_STEPS) {
    await pause();
    if (mesh.isDisposed()) return;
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
  const { geometry } = mesh;
  if (!geometry) return;
  const copies = [...geometry.meshes];
  geometry.setIndices(all);
  rangesOf.set(geometry, ranges);
  // All of them show the whole gate until they are asked.
  for (const copy of copies) showStep(copy, 0);
}

/** Which step a gate shows, 0 for all of it, at so many dots of the screen for a metre. */
export function gateStep(dotsPerM: number, was: number) {
  let step = 0;
  while (
    step < GATE_STEPS.length &&
    dotsPerM < GATE_STEPS[step]!.dots * (was > step ? KEEP : 1)
  )
    step++;
  return step;
}

/** True when it shows another one now. */
export function showStep(mesh: Mesh, step: number) {
  const range = mesh.geometry && rangesOf.get(mesh.geometry)?.[step],
    part = mesh.subMeshes?.[0];
  if (!range || !part) return false;
  const [start, count] = range;
  if (part.indexStart === start && part.indexCount === count) return false;
  part.indexStart = start;
  part.indexCount = count;
  return true;
}
