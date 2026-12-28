/**
 * A gate far away (#766). Its triangles are thinned out once, on the spot, and the shorter lists lie behind the
 * whole one in the same buffer. A gate shows one of them by its size on the screen, so a step needs no points,
 * no material and no draw of its own.
 */
import type { Geometry } from "@babylonjs/core/Meshes/geometry";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { pointsOf } from "../compact-geometry";
import { shaderBudget } from "../shader-budget";
import {
  gateLists,
  GATE_STEPS,
  type GatePoints,
  type GateLists,
  type Range,
} from "./far-lists";
import { loadSimplifier } from "../screen-detail";
import {
  STATION_PALETTE_COLUMNS,
  STATION_TABLE_ROWS,
} from "../station/geometry";

export { GATE_STEPS };
/** What is near stays near a little longer, so nothing flickers at the edge. */
const KEEP = 1.15;
const rangesOf = new WeakMap<Geometry, Range[]>();

/** A single simplifier call on the ring can take a whole picture. The
 * worker owns only the copies, never the buffers in use by a live gate. */
function offThread(mesh: Mesh, points: GatePoints) {
  return new Promise<GateLists>((resolve) => {
    let worker: Worker | undefined;
    const dispose = mesh.onDisposeObservable.addOnce(() => finish());
    function finish(result?: GateLists) {
      worker?.terminate();
      mesh.onDisposeObservable.remove(dispose);
      resolve(result);
    }
    try {
      worker = new Worker(new URL("./far-worker.ts", import.meta.url), {
        type: "module",
      });
      worker.onerror = worker.onmessageerror = () => finish();
      worker.onmessage = ({ data }: MessageEvent<GateLists | null>) =>
        finish(data ?? undefined);
      worker.postMessage(points);
    } catch {
      finish();
    }
  });
}

export async function addFarSteps(mesh: Mesh, pause: () => Promise<void>) {
  const geometry = mesh.geometry;
  if (!geometry || mesh.isDisposed()) return;
  const budget = shaderBudget(mesh.getScene());
  const current = () => !mesh.isDisposed() && mesh.geometry === geometry;
  // Both reading the points and installing the result wait through view changes.
  async function resume() {
    do {
      await pause();
    } while (current() && budget.due("background"));
    return current();
  }
  if (!(await resume())) return;
  const { positions, normals, colors, uvs2, indices } = pointsOf(mesh);
  if (!positions || !normals || !colors || !uvs2 || !indices) return;
  const points = {
    positions,
    normals,
    colors,
    uvs2,
    indices,
    columns: STATION_PALETTE_COLUMNS,
    rows: STATION_TABLE_ROWS,
  };
  let result =
    typeof Worker === "undefined" ? undefined : await offThread(mesh, points);
  if (!result && current()) {
    const tool = await loadSimplifier();
    if (tool && (await resume()))
      result = await gateLists(tool, points, resume);
  }
  if (!result || !current() || !(await resume())) return;
  const { all, ranges } = result;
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
