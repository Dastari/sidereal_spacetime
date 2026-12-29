/**
 * Clothes of station people that saw years of use: dirt, faded cloth, patches, holes, a sleeve that
 * is gone. It is painted into the points of the clothes once, before a body is joined, so it costs no
 * draw, no texture and nothing per frame. The points stay on their bones: a still body and one that
 * moves wear the same clothes.
 */
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { ClothesWear } from "@sidereal/content/station-wardrobe";
import type { CrewAppearance } from "../crew/appearance";
import type { createVoxelCrewVisual } from "../crew/voxel-crew";
import {
  hashFloats,
  outfitCacheFor,
  packFloat32,
  packIndices,
  wornOutfitKey,
  type WornSheetCache,
} from "./outfit-cache";
import {
  chargePeopleBudget,
  raceCancel,
  type PeopleCancelSignal,
} from "./people-budget";
import { peopleWorkerFor } from "./people-worker-client";
import {
  BARE_CLOTH_SLOTS,
  runWearClothesCore,
  type WornClothesJobInput,
  type WornSheetInput,
} from "./worn-clothes-core";

type Crew = Pick<
  Awaited<ReturnType<typeof createVoxelCrewVisual>>,
  "root" | "setStudyCoverage"
>;
type WearLook = Pick<
  CrewAppearance,
  | "outfit"
  | "bodyStyle"
  | "armor"
  | "helmet"
  | "visorOpen"
  | "bodyType"
  | "equippedComponents"
  | "dyes"
  | "skin"
  | "suit"
  | "trim"
  | "insignia"
  | "accent"
  | "light"
  | "visor"
  | "civilianBase"
>;

const ARMS = ["upperArms", "forearms"];
const isBody = (mesh: Mesh) => mesh.name.startsWith("GEO-crew-base");

interface EligibleMesh {
  mesh: Mesh;
  body: boolean;
  spans: [string, number][];
  bones: string[];
  sig: string;
}

function collectEligible(crew: Crew, bareArm?: "L" | "R"): EligibleMesh[] {
  const eligible: EligibleMesh[] = [];
  for (const mesh of crew.root.getChildMeshes(false)) {
    if (!(mesh instanceof Mesh) || !mesh.isEnabled() || !mesh.isVisible)
      continue;
    const body = isBody(mesh);
    if (body && !bareArm) continue;
    const spans: [string, number][] =
      mesh.material?.metadata?.gltf?.extras?.crewPaint ?? [];
    if (!body && !spans.some(([name]) => !BARE_CLOTH_SLOTS.has(name))) continue;
    const vCount = mesh.getTotalVertices();
    const iCount = mesh.getTotalIndices();
    if (
      !vCount ||
      !iCount ||
      !mesh.isVerticesDataPresent("matricesIndices") ||
      !mesh.isVerticesDataPresent("matricesWeights")
    )
      continue;
    const bones = (mesh.skeleton?.bones ?? []).map((b) => b.name);
    const bonesKey = bones.join(",");
    // Base-body meshes only drop arm indices under bareArm and never read or
    // edit vertex colours, so different skin tones share the same cache key.
    const sig = body
      ? `b|${mesh.name}|${vCount}|${iCount}|${bonesKey}`
      : `c|${mesh.name}|${vCount}|${iCount}|${JSON.stringify(spans)}|${bonesKey}|${hashFloats(mesh.getVerticesData("color"))}`;
    eligible.push({ mesh, body, spans, bones, sig });
  }
  // Garment GLBs finish loading asynchronously in arbitrary order; sort
  // deterministically so identical outfits share one cache entry and place
  // patches identically across still/living bodies and visits.
  eligible.sort((a, b) => (a.sig < b.sig ? -1 : a.sig > b.sig ? 1 : 0));
  return eligible;
}

function extractJobInput(
  eligible: readonly EligibleMesh[],
  covers: readonly string[],
  wear: ClothesWear,
  look: WearLook,
): WornClothesJobInput | undefined {
  const sheets: WornSheetInput[] = [];
  for (const { mesh, body, spans, bones } of eligible) {
    const data = VertexData.ExtractFromMesh(mesh);
    if (
      !data.positions ||
      !data.indices ||
      !data.matricesIndices ||
      !data.matricesWeights
    )
      return undefined;
    const vCount = data.positions.length / 3;
    sheets.push({
      name: mesh.name,
      body,
      positions: packFloat32(data.positions),
      normals: data.normals ? packFloat32(data.normals) : new Float32Array(0),
      colors: data.colors
        ? packFloat32(data.colors)
        : new Float32Array(vCount * 4),
      matricesIndices: packFloat32(data.matricesIndices),
      matricesWeights: packFloat32(data.matricesWeights),
      indices: packIndices(data.indices, vCount),
      spans,
      bones,
    });
  }
  return {
    sheets,
    covers: [...covers],
    wear,
    equippedComponentsJson: JSON.stringify(look.equippedComponents ?? {}),
    skinHex: look.skin ?? "#8F5B41",
  };
}

function applyCachedSheet(mesh: Mesh, entry: WornSheetCache) {
  if (mesh.isDisposed()) return;
  mesh.makeGeometryUnique();
  if (entry.body) {
    mesh.setIndices(entry.indices);
    return;
  }
  const data = new VertexData();
  data.positions = entry.positions;
  data.normals = entry.normals;
  data.colors = entry.colors;
  data.matricesIndices = entry.matricesIndices;
  data.matricesWeights = entry.matricesWeights;
  data.indices = entry.indices;
  data.applyToMesh(mesh);
}

/** Synchronous worn-clothes pass (tests and main-thread callers), backed by the shared outfit cache. */
export function wearClothes(
  crew: Crew,
  covers: readonly string[],
  wear: ClothesWear,
  look: WearLook,
) {
  if (wear.bareArm)
    crew.setStudyCoverage(covers.filter((region) => !ARMS.includes(region)));
  const eligible = collectEligible(crew, wear.bareArm);
  if (!eligible.length) return;

  const scene = eligible[0]!.mesh.getScene();
  const cache = outfitCacheFor(scene);
  const cacheKey = wornOutfitKey(
    look,
    wear,
    covers,
    eligible.map((e) => e.sig),
  );
  const cached = cache?.getWorn(cacheKey);
  if (cached && cached.length === eligible.length) {
    for (let i = 0; i < eligible.length; i++) {
      applyCachedSheet(eligible[i]!.mesh, cached[i]!);
    }
    return;
  }

  const job = extractJobInput(eligible, covers, wear, look);
  if (!job) return;
  const result = runWearClothesCore(job);
  for (let i = 0; i < eligible.length; i++) {
    applyCachedSheet(eligible[i]!.mesh, result[i]!);
  }
  if (result.length === eligible.length) cache?.setWorn(cacheKey, result);
}

/**
 * Asynchronous worn-clothes pass for station people:
 * 1. Returns immediately from the bounded per-scene outfit cache on a hit.
 * 2. On a miss, transfers raw typed arrays to `people-worker.ts` without copying
 *    so stains, subdivision, fading and patch/hole raycasting stay off the main thread.
 * Returns `true` if work ran off-thread (or on-thread miss) vs `false` on instant cache hit.
 */
export async function wearClothesAsync(
  crew: Crew,
  covers: readonly string[],
  wear: ClothesWear,
  look: WearLook,
  isCancelled: () => boolean = () => false,
  options?: {
    signal?: PeopleCancelSignal;
    onBeforeWorker?: () => void;
    onAfterWorker?: () => Promise<boolean>;
  },
): Promise<boolean> {
  if (wear.bareArm)
    crew.setStudyCoverage(covers.filter((region) => !ARMS.includes(region)));
  const eligible = collectEligible(crew, wear.bareArm);
  if (!eligible.length) return false;

  const scene = eligible[0]!.mesh.getScene();
  const cache = outfitCacheFor(scene);
  const cacheKey = wornOutfitKey(
    look,
    wear,
    covers,
    eligible.map((e) => e.sig),
  );
  const cached = cache?.getWorn(cacheKey);
  if (cached && cached.length === eligible.length) {
    const startApply = performance.now();
    for (let i = 0; i < eligible.length; i++) {
      applyCachedSheet(eligible[i]!.mesh, cached[i]!);
    }
    chargePeopleBudget(scene, startApply);
    return false;
  }

  const startExtract = performance.now();
  const job = extractJobInput(eligible, covers, wear, look);
  chargePeopleBudget(scene, startExtract);
  if (!job) return false;

  const worker = peopleWorkerFor(scene);
  let result: readonly WornSheetCache[] | undefined;
  if (worker?.usesWorker) {
    options?.onBeforeWorker?.();
    result = await raceCancel(
      worker.wear(job),
      () => isCancelled() || scene.isDisposed,
      options?.signal,
    );
    if (isCancelled() || scene.isDisposed) return true;
    if (options?.onAfterWorker && !(await options.onAfterWorker())) return true;
    if (isCancelled() || scene.isDisposed) return true;
    // If the worker failed mid-flight (its transferred input buffers are now
    // detached), re-extract cleanly from the still-live meshes and finish on
    // the main thread so no person ever stands undressed.
    if (!result) {
      const startFallback = performance.now();
      const retry = extractJobInput(eligible, covers, wear, look);
      if (retry) result = runWearClothesCore(retry);
      chargePeopleBudget(scene, startFallback);
    }
  } else {
    const startRun = performance.now();
    result = runWearClothesCore(job);
    chargePeopleBudget(scene, startRun);
  }
  if (
    !result ||
    result.length !== eligible.length ||
    isCancelled() ||
    scene.isDisposed
  )
    return true;
  cache?.setWorn(cacheKey, result);
  const startApply = performance.now();
  for (let i = 0; i < eligible.length; i++) {
    applyCachedSheet(eligible[i]!.mesh, result[i]!);
  }
  chargePeopleBudget(scene, startApply);
  return true;
}
