/**
 * Shared attribute-preserving mesh simplification (#3074).
 *
 * Pure numeric + `meshoptimizer/simplifier` only (no Babylon Scene/Mesh imports)
 * so both the main thread (`screen-detail.ts`, worker fallback) and
 * `people-worker.ts` execute one single implementation.
 */

export type SimplifierTool =
  (typeof import("meshoptimizer/simplifier"))["MeshoptSimplifier"];

export interface SimplifiedMeshBuffers {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  readonly indices: Uint16Array | Uint32Array;
}

let simplifier: Promise<SimplifierTool | undefined> | undefined;

/** Loads `MeshoptSimplifier` once per realm (main thread or worker). */
export const loadSimplifier = () =>
  (simplifier ??= import("meshoptimizer/simplifier")
    .then(async ({ MeshoptSimplifier }) => {
      await MeshoptSimplifier.ready;
      return MeshoptSimplifier.supported ? MeshoptSimplifier : undefined;
    })
    .catch(() => undefined));

/**
 * Thins out triangles while protecting normals and vertex colours.
 * Returns `undefined` when the mesh is already at or below `targetIndices`.
 */
export function simplifyAttributeMesh(
  tool: SimplifierTool,
  indices: ArrayLike<number>,
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  colors: ArrayLike<number>,
  targetIndices: number,
): SimplifiedMeshBuffers | undefined {
  if (indices.length <= targetIndices) return undefined;
  const count = positions.length / 3;
  // Side and colour count as much as shape: a stripe must not run into its neighbour.
  const looks = new Float32Array(count * 6);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      looks[i * 6 + k] = normals[i * 3 + k]!;
      looks[i * 6 + 3 + k] = colors[i * 4 + k]!;
    }
  }
  const indexInput =
    indices instanceof Uint32Array ? indices : Uint32Array.from(indices);
  const posInput =
    positions instanceof Float32Array
      ? positions
      : Float32Array.from(positions);
  const [kept] = tool.simplifyWithAttributes(
    indexInput,
    posInput,
    3,
    looks,
    6,
    [0.15, 0.15, 0.15, 0.6, 0.6, 0.6],
    null,
    targetIndices,
    0.05,
    ["Permissive", "Prune"],
  );
  // Keep only vertices referenced by the simplified index buffer.
  const to = new Int32Array(count).fill(-1);
  const order: number[] = [];
  const mapped = new Uint32Array(kept.length);
  for (let i = 0; i < kept.length; i++) {
    const v = kept[i]!;
    if (to[v]! < 0) to[v] = order.push(v) - 1;
    mapped[i] = to[v]!;
  }
  const outPositions = new Float32Array(order.length * 3);
  const outNormals = new Float32Array(order.length * 3);
  const outColors = new Float32Array(order.length * 4);
  for (let i = 0; i < order.length; i++) {
    const src = order[i]!;
    outPositions[i * 3] = positions[src * 3]!;
    outPositions[i * 3 + 1] = positions[src * 3 + 1]!;
    outPositions[i * 3 + 2] = positions[src * 3 + 2]!;
    outNormals[i * 3] = normals[src * 3]!;
    outNormals[i * 3 + 1] = normals[src * 3 + 1]!;
    outNormals[i * 3 + 2] = normals[src * 3 + 2]!;
    outColors[i * 4] = colors[src * 4]!;
    outColors[i * 4 + 1] = colors[src * 4 + 1]!;
    outColors[i * 4 + 2] = colors[src * 4 + 2]!;
    outColors[i * 4 + 3] = colors[src * 4 + 3]!;
  }
  const outIndices =
    order.length > 65535
      ? mapped
      : (() => {
          const small = new Uint16Array(mapped.length);
          for (let i = 0; i < mapped.length; i++) small[i] = mapped[i]!;
          return small;
        })();
  return {
    positions: outPositions,
    normals: outNormals,
    colors: outColors,
    indices: outIndices,
  };
}
