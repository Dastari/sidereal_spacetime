import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { PlanetRecipe } from "@sidereal/content/environment";
import type { ReviewedNativePlanetDescriptor } from "../reviewed-native-planet-catalog";
import type {
  ReviewedBuildResult,
  ReviewedBuildInput,
} from "./build-reviewed-planet";
import type { createPlanetWorkerClient } from "../planet-worker-client";
import { createPlanetLODCache } from "../planet-lod-cache";
import { planetLOD } from "../planet-lod";
import type { PlanetPart } from "./coarser-planet";
import { appearFades, canAppear } from "../../appear-fade";
import { createReviewedUploadLifetime } from "./upload-lifetime";
import { createReviewedMaterialSet } from "./material-set";
import { referenceVolcanicSmokeRuntime } from "./volcanic-smoke-runtime";
import {
  createPlanetReferenceLocalLights,
  CRYSTAL_REFERENCE_HERO_IDS,
} from "./planet_reference_local_lights";
import {
  enqueueWebGPUPipelinePrewarm,
  getWebGPUPipelinePrewarm,
  type WebGPUPipelinePrewarmTag,
} from "../../webgpu-pipeline-prewarm";

type WorkerClient = Pick<
  ReturnType<typeof createPlanetWorkerClient>,
  "registerReviewed" | "buildReviewed" | "releaseReviewed" | "nextFrame"
>;
export interface ReviewedRuntimeOptions {
  bodyId: string;
  descriptor: ReviewedNativePlanetDescriptor;
  recipe: PlanetRecipe;
  worker: WorkerClient;
  signal?: AbortSignal;
  /** Escape hatch for complete-path comparison; only exact qualified banks can share. */
  shareTemperateInvariantBanks?: boolean;
  prepareMaterial?: (
    mesh: Mesh,
    nextFrame: () => Promise<void>,
    opaqueRefraction: RenderTargetTexture | undefined,
  ) => Promise<void>;
  prewarmTag?: WebGPUPipelinePrewarmTag;
}

/** Shared worker and scheduler are borrowed; this body owns its GPU resources. */
export async function createReviewedPlanetRuntime(
  scene: Scene,
  options: ReviewedRuntimeOptions,
) {
  const { worker, descriptor, recipe, bodyId, signal } = options;
  if (!bodyId) throw new Error("Reviewed planet requires a body identity");
  const registration = await worker.registerReviewed(descriptor, signal);
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      void worker.releaseReviewed(registration.assetKey).catch(() => {});
    }
  };
  if (signal?.aborted || scene.isDisposed) {
    release();
    throw new Error("Planet creation cancelled");
  }
  const lifetime = createReviewedUploadLifetime();
  const root = new TransformNode(`planet:${bodyId}`, scene);
  root.metadata = {
    role: "planet",
    bodyId,
    revision: descriptor.revision,
    seed: recipe.seed,
  };
  canAppear(root);
  const smoke = referenceVolcanicSmokeRuntime(scene, bodyId, recipe);
  let materialSet:
    Awaited<ReturnType<typeof createReviewedMaterialSet>> | undefined;
  let lights: ReturnType<typeof createPlanetReferenceLocalLights> | undefined;
  let cache:
    | ReturnType<typeof createPlanetLODCache<{ root: TransformNode }>>
    | undefined;
  let previous: 0 | 1 | 2 | undefined,
    buildMs = 0,
    disposed = false;
  const share =
    options.shareTemperateInvariantBanks !== false &&
    registration.invariantBanks === "temperate-r003-v1";
  let common: TransformNode | undefined,
    commonPromise: Promise<TransformNode> | undefined;
  let commonBuilds = 0;
  let sceneDispose:
    ReturnType<typeof scene.onDisposeObservable.add> | undefined;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener("abort", dispose);
    if (sceneDispose) scene.onDisposeObservable.remove(sceneDispose);
    lifetime.dispose();
    lights?.dispose();
    smoke.dispose();
    cache?.dispose();
    root.dispose(false, false);
    materialSet?.dispose();
    release();
  };
  signal?.addEventListener("abort", dispose, { once: true });
  sceneDispose = scene.onDisposeObservable.add(dispose);
  try {
    materialSet = await createReviewedMaterialSet(scene, {
      header: registration.header,
      textureBaseURL: descriptor.textureBaseURL,
      weatherHeader: registration.weatherHeader,
      weatherTextureBaseURL: descriptor.weather?.textureBaseURL,
      signal,
    });
    lifetime.check();
    const ownedMaterials = materialSet;
    const nextFrame = worker.nextFrame;
    const prewarmTag = options.prewarmTag ?? "planet-lod";
    const webgpuPrewarm = getWebGPUPipelinePrewarm(scene);
    const prepare = (mesh: Mesh) =>
      options.prepareMaterial
        ? options.prepareMaterial(
            mesh,
            nextFrame,
            (mesh.material as PBRMaterial).subSurface.isRefractionEnabled
              ? undefined
              : ownedMaterials.transmission.target,
          )
        : mesh.material!.forceCompilationAsync(mesh);
    const build = async (
      lod: 0 | 1 | 2,
      partition?: ReviewedBuildInput["partition"],
    ) => {
      lifetime.check();
      const result = await lifetime.wait(
        worker.buildReviewed(registration.assetKey, {
          bodyId,
          seed: recipe.seed,
          lod,
          recipe,
          ...(partition ? { partition } : {}),
        }),
      );
      lifetime.check();
      buildMs = result.buildMs;
      if (partition && result.partition !== partition)
        throw Error("Reviewed partition response mismatch");
      if (!lights && descriptor.localLight) {
        lights = createPlanetReferenceLocalLights({
          scene,
          bodyId,
          bodyRoot: root,
          meshes: [],
          batches: result.emitters ?? result.batches,
          emitters: CRYSTAL_REFERENCE_HERO_IDS.map((partId) => ({
            partId,
            color: [1, 0.035, 0.42],
            range: 0.65,
            intensity: 0.08,
            heightFraction: 0.12,
            radialOffset: 0.055,
          })),
        });
      }
      return result;
    };
    const syncLights = () => {
      if (disposed || !lights || lights.disposed) return;
      lights.replaceMeshes(
        root
          .getChildMeshes()
          .filter(
            (m) =>
              !m.isDisposed() &&
              m.material instanceof PBRMaterial &&
              !m.metadata?.planetWeather,
          ),
      );
    };
    const upload = async (
      node: TransformNode,
      result: ReviewedBuildResult,
      lod: 0 | 1 | 2,
    ) => {
      await lifetime.build(node, async () => {
        for (const [index, batch] of result.batches.entries()) {
          if (!batch.indices.length) continue;
          await lifetime.yieldFrame(nextFrame);
          const mesh = new Mesh(`planet-surface:${bodyId}:${index}`, scene),
            data = new VertexData();
          data.positions = batch.positions;
          data.normals = batch.normals;
          data.indices = batch.indices;
          if ("uvs" in batch) data.uvs = batch.uvs ?? null;
          const { colors, joined } = batch as Partial<PlanetPart>;
          if (colors) data.colors = colors;
          data.applyToMesh(mesh);
          mesh.sideOrientation = Material.CounterClockWiseSideOrientation;
          mesh.material = joined
            ? ownedMaterials.joined(joined)
            : ownedMaterials.materials[index];
          mesh.parent = node;
          mesh.isPickable = true;
          mesh.receiveShadows = true;
          mesh.metadata = {
            role: "planet",
            bodyId,
            style: recipe.style,
            revision: descriptor.revision,
            // Temperate geometry and its shoreline opacity maps are immutable.
            staticPlanetCaster: descriptor.id === "temperate-r003",
            planetShadowRadius: result.shadowRadii[index],
            trianglePlacementRanges: batch.ranges.map((range) => ({
              ...range,
              partId: `${bodyId}:${recipe.seed}:${range.partId}`,
            })),
          };
          syncLights();
          await lifetime.yieldFrame(nextFrame);
          await lifetime.wait(prepare(mesh));
          if (webgpuPrewarm?.supported) mesh.isReady(true);
          enqueueWebGPUPipelinePrewarm(scene, mesh, prewarmTag);
        }
        if (result.weather?.indices.length) {
          if (!ownedMaterials.weather)
            throw new Error("Native weather material missing");
          await lifetime.yieldFrame(nextFrame);
          const mesh = new Mesh(`planet-weather:${bodyId}`, scene),
            data = new VertexData();
          Object.assign(data, result.weather);
          data.applyToMesh(mesh);
          mesh.sideOrientation = Material.CounterClockWiseSideOrientation;
          mesh.material = ownedMaterials.weather;
          mesh.parent = node;
          mesh.isPickable = false;
          mesh.metadata = {
            role: "planet",
            bodyId,
            style: recipe.style,
            planetWeather: true,
            staticPlanetCaster: descriptor.id === "temperate-r003",
            planetShadowRadius: result.weatherShadowRadius,
            trianglePlacementRanges: (
              result.weather.ranges ?? [
                {
                  firstTriangle: 0,
                  triangleCount: result.weather.indices.length / 3,
                  partId: "weather",
                },
              ]
            ).map((range) => ({
              ...range,
              partId: `${bodyId}:${recipe.seed}:${range.partId}`,
            })),
          };
          await lifetime.yieldFrame(nextFrame);
          await lifetime.wait(prepare(mesh));
          if (webgpuPrewarm?.supported) mesh.isReady(true);
          enqueueWebGPUPipelinePrewarm(scene, mesh, prewarmTag);
        }
        if (result.smoke) {
          await lifetime.yieldFrame(nextFrame);
          const mesh = smoke.attach(node, lod, result.smoke);
          if (mesh) {
            mesh.metadata.bodyId = bodyId;
            await lifetime.yieldFrame(nextFrame);
            await lifetime.wait(prepare(mesh));
            if (webgpuPrewarm?.supported) mesh.isReady(true);
            enqueueWebGPUPipelinePrewarm(scene, mesh, prewarmTag);
          }
        }
      });
    };
    /** The nodes of the near versions, which are whole only with the shared parts. */
    const nearLevels = new Set<TransformNode>();
    /** The one that comes or goes just now. */
    let follows: TransformNode | undefined;
    const ensureCommon = () => {
      if (!commonPromise)
        commonPromise = (async () => {
          commonBuilds++;
          const result = await build(0, "temperate-common-banks");
          lifetime.check();
          const node = new TransformNode(`planet-common:${bodyId}`, scene);
          node.parent = root;
          node.metadata = {
            role: "planet",
            bodyId,
            revision: descriptor.revision,
            commonBanks: true,
          };
          node.setEnabled(false);
          node.onAfterWorldMatrixUpdateObservable.add(() => {
            if (!follows) return;
            const own = node.getWorldMatrix(),
              w = follows.computeWorldMatrix().m[15]!;
            if (own.m[15] !== w) own.addAtIndex(15, w - own.m[15]!);
          });
          await upload(node, result, 0);
          lifetime.check();
          common = node;
          return node;
        })();
      return commonPromise;
    };
    /** Those shared parts come and go with the near version that is shown. While one near version takes the
     * place of another they stay whole. */
    const followLevels = (node: TransformNode) => {
      const shown = [...nearLevels].filter((near) => near.isEnabled(false)),
        fades = appearFades(scene),
        next =
          shown.length === 1 && fades?.fades(shown[0]!) ? shown[0] : undefined;
      node.setEnabled(shown.length > 0);
      if (next || follows) node.markAsDirty();
      follows = next;
    };
    cache = createPlanetLODCache(
      async (lod) => {
        const useFar = share && lod === 2;
        if (share && !useFar) await lifetime.wait(ensureCommon());
        const result = await build(
          lod,
          useFar ? "temperate-far" : share ? "temperate-lod-banks" : undefined,
        );
        const node = new TransformNode(`planet-level:${bodyId}:${lod}`, scene);
        node.parent = root;
        node.metadata = {
          role: "planet",
          bodyId,
          lod,
          revision: descriptor.revision,
        };
        node.setEnabled(false);
        await upload(node, result, lod);
        if (share && !useFar) {
          nearLevels.add(node);
          node.onDisposeObservable.addOnce(() => nearLevels.delete(node));
        }
        return { root: node };
      },
      (value) => {
        value.root.dispose(false, false);
        syncLights();
      },
    );
    return {
      root,
      iceTarget: ownedMaterials.transmission.target,
      update(projected: number) {
        if (disposed) return;
        previous = planetLOD(projected, previous);
        cache!.update(previous, projected);
        if (common) followLevels(common);
        lights?.syncWorldScale();
      },
      stats: () => ({
        ...cache!.snapshot(),
        ...smoke.stats(),
        requestedLOD: previous,
        fixedDetail: descriptor.fixedDetail,
        sharedInvariantBanks: share,
        commonBuilds,
        buildMs,
        revision: descriptor.revision,
        localLights: lights?.lights.length ?? 0,
        transmissionMaterials: ownedMaterials.materials.filter(
          (m) => m.subSurface.isRefractionEnabled,
        ).length,
        transmissionTargets: ownedMaterials.transmission.target ? 1 : 0,
      }),
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

export type ReviewedPlanetRuntime = Awaited<
  ReturnType<typeof createReviewedPlanetRuntime>
>;
