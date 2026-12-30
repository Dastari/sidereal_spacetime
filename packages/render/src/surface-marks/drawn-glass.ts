/**
 * (#3025) From where to where the glass of a pane is drawn. Ships are built from several kits: in some of them a window
 * stands on a low wall, in others the glass comes down to the floor. So the picture itself is asked.
 */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Pane } from "./panes";

/** Glass lies so close to the middle of its wall, and reaches at least so far along it. */
const ACROSS_M = 0.2,
  ALONG_M = 0.1;

export function drawnGlass(node: TransformNode, pane: Pane) {
  const back = node.computeWorldMatrix(true).clone().invert(),
    [mx, floor, mz] = pane.middle,
    [wx, wz] = pane.way;
  let low = Infinity,
    high = -Infinity;
  const look = (mesh: Mesh, world: Matrix) => {
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind),
      indices = mesh.getIndices();
    if (!positions || !indices) return;
    const m = world.multiply(back).m,
      /** Along the pane, up from its floor and across it. */
      at = (i: number) => {
        const [x, y, z] = [0, 1, 2].map((k) => positions[i * 3 + k]!) as [
            number,
            number,
            number,
          ],
          p = m[0]! * x + m[4]! * y + m[8]! * z + m[12]! - mx,
          up = m[1]! * x + m[5]! * y + m[9]! * z + m[13]! - floor,
          q = m[2]! * x + m[6]! * y + m[10]! * z + m[14]! - mz;
        return [p * wx + q * wz, up, q * wx - p * wz] as const;
      };
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const corners = [0, 1, 2].map((k) => at(indices[i + k]!)),
        range = (k: 0 | 1 | 2) => {
          const v = corners.map((c) => c[k]);
          return [Math.min(...v), Math.max(...v)] as const;
        },
        [from, to] = range(0),
        [near, far] = range(2);
      if (near < -ACROSS_M || far > ACROSS_M) continue;
      if (to < ALONG_M - pane.half || from > pane.half - ALONG_M) continue;
      // Not its narrow sides, nor what lies flat.
      if (to - from < ALONG_M || far - near > ACROSS_M / 2) continue;
      const [bottom, top] = range(1);
      if (top < 0 || top - bottom < ALONG_M) continue;
      low = Math.min(low, bottom);
      high = Math.max(high, top);
    }
  };
  for (const mesh of node.getChildMeshes(false)) {
    const source = mesh.isAnInstance
        ? (mesh as InstancedMesh).sourceMesh
        : (mesh as Mesh),
      { material } = source;
    if (
      !material?.needAlphaBlendingForMesh(source) ||
      material.getClassName() !== "PBRMaterial" ||
      mesh.metadata?.markPiece
    )
      continue;
    const world = mesh.computeWorldMatrix(true);
    if (source === mesh && source.hasThinInstances)
      for (const thin of source.thinInstanceGetWorldMatrices())
        look(source, thin.multiply(world));
    else look(source, world);
  }
  return high - low > 0.3 ? { low, high } : undefined;
}
