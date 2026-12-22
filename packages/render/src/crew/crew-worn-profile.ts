import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

const VOX = 1 / 32;
/** Front of the bare face, rest-pose rig metres ahead of the head joint. */
const FACE = 7.75 * VOX;
/** Where a stock passes the head: left edge and right edge, then below and around the eyes. */
const LANE = [-3 * VOX, 5 * VOX] as const;
const CHIN = [38 * VOX, 42.5 * VOX] as const;
const BROW = [42.5 * VOX, 47 * VOX] as const;

/** How far worn headgear stands out in front of the bare face, rig metres. */
export type HeadProfile = { chin: number; brow: number };
const measured = new WeakMap<
  object,
  { indices: number; profile: HeadProfile }
>();

function measure(mesh: AbstractMesh): HeadProfile | undefined {
  const geometry = (mesh as { geometry?: object | null }).geometry;
  const bones = mesh.skeleton?.bones;
  if (!geometry || !bones) return;
  const indices = mesh.getTotalIndices();
  const known = measured.get(geometry);
  if (known?.indices === indices) return known.profile;
  const profile = { chin: 0, brow: 0 };
  const at = mesh.getVerticesData(VertexBuffer.PositionKind),
    index = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind),
    weight = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind),
    corners = mesh.getIndices();
  const head = bones.findIndex((b) => b.name === "head");
  if (at && index && weight && corners && head >= 0) {
    const on = (v: number) =>
      [0, 1, 2, 3].some(
        (k) => index[v * 4 + k] === head && weight[v * 4 + k] > 0.5,
      );
    for (let i = 0; i < corners.length; i += 3) {
      const tri = [corners[i], corners[i + 1], corners[i + 2]];
      if (!on(tri[0])) continue;
      const span = (axis: number) => tri.map((v) => at[v * 3 + axis]);
      const proud = -Math.min(...span(2)) - FACE;
      if (proud <= 0) continue;
      const meets = (values: number[], [lo, hi]: readonly [number, number]) =>
        Math.min(...values) < hi - 1e-4 && Math.max(...values) > lo + 1e-4;
      if (!meets(span(0), LANE)) continue;
      const y = span(1);
      if (meets(y, CHIN)) profile.chin = Math.max(profile.chin, proud);
      if (meets(y, BROW)) profile.brow = Math.max(profile.brow, proud);
    }
  }
  measured.set(geometry, { indices, profile });
  return profile;
}

/** The room a weapon needs in front of whatever this crew member wears on the head now. */
export function headProfile(meshes: readonly AbstractMesh[]): HeadProfile {
  const all = { chin: 0, brow: 0 };
  for (const mesh of meshes) {
    if (!mesh.isEnabled()) continue;
    const one = measure(mesh);
    if (!one) continue;
    all.chin = Math.max(all.chin, one.chin);
    all.brow = Math.max(all.brow, one.brow);
  }
  return all;
}

const TRUNK = /^(pelvis|spine|chest|neck)$/;
/** Heights a slung weapon can touch, rest-pose rig metres. */
const SLUNG = [13 * VOX, 45 * VOX] as const;
const backs = new WeakMap<object, { indices: number; depth: number }>();

/** How far the body, or the pack on it, reaches behind the spine: rest-pose rig metres. */
export function backDepth(meshes: readonly AbstractMesh[]) {
  let depth = 0;
  for (const mesh of meshes) {
    const geometry = (mesh as { geometry?: object | null }).geometry;
    const bones = mesh.skeleton?.bones;
    if (!mesh.isEnabled() || !geometry || !bones) continue;
    const indices = mesh.getTotalIndices();
    let known = backs.get(geometry);
    if (known?.indices !== indices) {
      known = { indices, depth: 0 };
      const at = mesh.getVerticesData(VertexBuffer.PositionKind),
        index = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind),
        weight = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind),
        corners = mesh.getIndices();
      if (at && index && weight && corners) {
        const trunk = bones.map((b) => TRUNK.test(b.name));
        const on = (v: number) =>
          [0, 1, 2, 3].some(
            (k) => trunk[index[v * 4 + k]] && weight[v * 4 + k] > 0.5,
          );
        for (let i = 0; i < corners.length; i += 3) {
          const tri = [corners[i], corners[i + 1], corners[i + 2]];
          const y = tri.map((v) => at[v * 3 + 1]);
          if (Math.max(...y) <= SLUNG[0] || Math.min(...y) >= SLUNG[1])
            continue;
          if (!on(tri[0])) continue;
          for (const v of tri)
            known.depth = Math.max(known.depth, at[v * 3 + 2]);
        }
      }
      backs.set(geometry, known);
    }
    depth = Math.max(depth, known.depth);
  }
  return depth;
}
