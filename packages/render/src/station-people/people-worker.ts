/**
 * Dedicated module worker for station-people CPU geometry work (#3074):
 * - worn clothes (stains, subdivision, fading, patches, holes, bare arm)
 * - living-body skinned part painting, normal verification and merging
 * - still-body baking, face painting, merging and shared Meshopt far-LOD simplification
 *
 * Uses the exact same pure core functions and `mesh-simplify.ts` as the main
 * thread, with zero-copy Transferable ArrayBuffers.
 */
import { loadSimplifier, simplifyAttributeMesh } from "../mesh-simplify";
import {
  collectLivingOutputTransfers,
  collectStillOutputTransfers,
  mergeLivingPartsCore,
  mergeStillPartsCore,
  type RawPartInput,
  type SimplifyFn,
  type StillMergeJobInput,
} from "./body-merge-core";
import type {
  LivingBodyCacheEntry,
  StillBodyCacheEntry,
  WornSheetCache,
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
      const needsSimplify =
        data.input.farTriangles > 0 || (data.input.farShare ?? 0) > 0;
      const tool = needsSimplify ? await loadSimplifier() : undefined;
      const simplify: SimplifyFn | undefined = tool
        ? (indices, positions, normals, colors, wanted) =>
            simplifyAttributeMesh(
              tool,
              indices,
              positions,
              normals,
              colors,
              wanted,
            )
        : undefined;
      const result = mergeStillPartsCore(data.input, simplify);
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
