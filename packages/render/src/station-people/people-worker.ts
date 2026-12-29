/**
 * Dedicated module worker for station-people CPU geometry work (#3074):
 * - worn clothes (stains, subdivision, fading, patches, holes, bare arm)
 * - living-body skinned part painting, normal verification and merging
 * - still-body baking, face painting, merging and Meshopt far-LOD simplification
 *
 * Keeps all pure numeric loops and WASM simplification off the main thread
 * using zero-copy Transferable ArrayBuffers.
 */
import {
  collectLivingOutputTransfers,
  collectStillOutputTransfers,
  mergeLivingPartsCore,
  mergeStillPartsCore,
  type RawPartInput,
  type SimplifyFn,
  type StillMergeJobInput,
} from "./body-merge-core";
import {
  packIndices,
  type LivingBodyCacheEntry,
  type StaticMeshDataCache,
  type StillBodyCacheEntry,
  type WornSheetCache,
} from "./outfit-cache";
import {
  collectWornOutputTransfers,
  runWearClothesCore,
  type WornClothesJobInput,
} from "./worn-clothes-core";

export type PeopleWorkerRequest =
  | { id: number; kind: "wear"; input: WornClothesJobInput }
  | { id: number; kind: "mergeLiving"; parts: readonly RawPartInput[] }
  | { id: number; kind: "mergeStill"; input: StillMergeJobInput };

export type PeopleWorkerResponse =
  | { id: number; kind: "wear"; result: readonly WornSheetCache[] }
  | { id: number; kind: "mergeLiving"; result: LivingBodyCacheEntry }
  | { id: number; kind: "mergeStill"; result: StillBodyCacheEntry }
  | { id: number; kind: "error"; message: string };

let simplifierPromise:
  | Promise<
      | (typeof import("meshoptimizer/simplifier"))["MeshoptSimplifier"]
      | undefined
    >
  | undefined;

function getSimplifier() {
  return (simplifierPromise ??= import("meshoptimizer/simplifier")
    .then(async ({ MeshoptSimplifier }) => {
      await MeshoptSimplifier.ready;
      return MeshoptSimplifier.supported ? MeshoptSimplifier : undefined;
    })
    .catch(() => undefined));
}

function makeSimplify(
  tool:
    | (typeof import("meshoptimizer/simplifier"))["MeshoptSimplifier"]
    | undefined,
): SimplifyFn | undefined {
  if (!tool) return undefined;
  return (
    indices,
    positions,
    normals,
    colors,
    wanted,
  ): StaticMeshDataCache | undefined => {
    if (indices.length <= wanted) return undefined;
    const count = positions.length / 3;
    const looks = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 3; k++) {
        looks[i * 6 + k] = normals[i * 3 + k]!;
        looks[i * 6 + 3 + k] = colors[i * 4 + k]!;
      }
    }
    const [kept] = tool.simplifyWithAttributes(
      indices,
      positions,
      3,
      looks,
      6,
      [0.15, 0.15, 0.15, 0.6, 0.6, 0.6],
      null,
      wanted,
      0.05,
      ["Permissive", "Prune"],
    );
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
    return {
      positions: outPositions,
      normals: outNormals,
      colors: outColors,
      indices: packIndices(mapped, order.length),
    };
  };
}

function post(msg: PeopleWorkerResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, { transfer });
}

self.onmessage = async ({ data }: MessageEvent<PeopleWorkerRequest>) => {
  try {
    if (data.kind === "wear") {
      const result = runWearClothesCore(data.input);
      post(
        { id: data.id, kind: "wear", result },
        collectWornOutputTransfers(result),
      );
    } else if (data.kind === "mergeLiving") {
      const result = mergeLivingPartsCore(data.parts);
      post(
        { id: data.id, kind: "mergeLiving", result },
        collectLivingOutputTransfers(result),
      );
    } else if (data.kind === "mergeStill") {
      const tool =
        data.input.farTriangles > 0 ? await getSimplifier() : undefined;
      const result = mergeStillPartsCore(data.input, makeSimplify(tool));
      post(
        { id: data.id, kind: "mergeStill", result },
        collectStillOutputTransfers(result),
      );
    }
  } catch (error) {
    post({
      id: data.id,
      kind: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
