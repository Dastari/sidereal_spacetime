import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { Effect } from "@babylonjs/core/Materials/effect";
import {
  getWebGPUPipelinePrewarm,
  type WebGPUPipelinePrewarmTag,
} from "../webgpu-pipeline-prewarm";
import { createOpaquePlanetPreparationMaterial } from "./planet-shadow-preparation-material";
import { appears } from "../appear-fade";
import {
  backgroundPrepRemainingMs,
  chargeBackgroundPrep,
  isStationBuilding,
} from "../station/build-budget";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Light } from "@babylonjs/core/Lights/light";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Scene } from "@babylonjs/core/scene";

/** Preparation-only light order. Babylon normally derives this from live exclusions. */
class PreparationMesh extends Mesh {
  snapshot: Light[] = [];
  override get lightSources(): Light[] {
    return this.snapshot;
  }
}
/** Babylon resynchronizes the inclusion arrays in the base constructor,
 * even with dontAddToScene. A regular key joins every mesh, then leaves on
 * setEnabled(false), invalidating every lit shader twice for each planet.
 * This override runs during construction, before any instance fields exist. */
class PreparationKey extends DirectionalLight {
  override canAffectMesh(mesh: AbstractMesh) {
    return mesh instanceof PreparationMesh;
  }
}
export interface PlanetShadowPreparationRequest {
  mesh: Mesh;
  /** Exact runtime orders, e.g. initial-far, return-far, hero. No inferred sorting. */
  variants: readonly { lights: readonly Light[]; receiveShadows: boolean }[];
  cast: boolean;
  /** Caller confirms this mesh participates in the opaque transmission target. */
  opaqueRefraction?: RenderTargetTexture;
  tag?: WebGPUPipelinePrewarmTag;
  signal?: AbortSignal;
}
export interface PlanetShadowPreparationOptions {
  hero: DirectionalLight;
  shadows: ShadowGenerator;
  /** Caller-owned shared scheduler: no private frame queue is created here. */
  yield: () => Promise<void>;
}
/** Maximum time planet shadow prep waits for a station build or budget before proceeding. */
export const PLANET_PREP_MAX_WAIT_MS = 5000;
/** Preparation only compiles receiver and caster shaders; shadow map size is a runtime
 * uniform (`shadowsInfo`), never a shader define or WebGPU pipeline target key. */
export const PREPARATION_SHADOW_MAP_SIZE = 1;

function preparationShadowMapSize(source: ShadowGenerator): number {
  const needsBlur =
    source.useBlurExponentialShadowMap ||
    source.useBlurCloseExponentialShadowMap;
  return needsBlur
    ? Math.max(PREPARATION_SHADOW_MAP_SIZE, Math.ceil(source.blurScale || 1))
    : PREPARATION_SHADOW_MAP_SIZE;
}

/** One manager-owned adapter. Caller serializes requests and invalidates them on light changes.
 * Shares authored material/geometry; never changes actual lighting or visible meshes.
 * NullEngine readiness is not evidence of GPU compilation or hardware performance.
 */
export function createPlanetShadowPreparation(
  scene: Scene,
  options: PlanetShadowPreparationOptions,
) {
  let disposed = false;
  let busy = false;
  const active = new Set<PreparationMesh>();
  return {
    async prepare(request: PlanetShadowPreparationRequest): Promise<void> {
      if (busy)
        throw new Error(
          "Shadow preparation must use the shared serialized scheduler",
        );
      const source = request.mesh;
      const material = source.material;
      const check = () => {
        if (disposed || request.signal?.aborted || source.isDisposed())
          throw new Error("Shadow preparation cancelled");
      };
      check();
      if (!(material instanceof PBRMaterial) || !source.geometry)
        throw new Error("Native PBR geometry required");
      if (!request.variants.length)
        throw new Error("Explicit lighting variants required");
      busy = true;
      let key: DirectionalLight | undefined;
      let shadows: ShadowGenerator | undefined;
      let proxy: PreparationMesh | undefined;
      let opaque:
        ReturnType<typeof createOpaquePlanetPreparationMaterial> | undefined;
      const yieldWhenReady = async () => {
        const waitedSince = performance.now();
        do {
          await options.yield();
          check();
        } while (
          (isStationBuilding(scene) || backgroundPrepRemainingMs(scene) <= 0) &&
          performance.now() - waitedSince < PLANET_PREP_MAX_WAIT_MS
        );
      };
      try {
        // Respect the handover before allocating temporary preparation resources as well as between links.
        await yieldWhenReady();
        const setupStart = performance.now();
        key = new PreparationKey(
          "planet-preparation-key",
          options.hero.direction.clone(),
          scene,
          true,
        );
        key.setEnabled(false);
        key.specular.copyFrom(options.hero.specular);
        key.diffuse.copyFrom(options.hero.diffuse);
        key.falloffType = options.hero.falloffType;
        key.lightmapMode = options.hero.lightmapMode;
        key.shadowEnabled = options.hero.shadowEnabled;
        shadows = new ShadowGenerator(
          preparationShadowMapSize(options.shadows),
          key,
        );
        shadows.filter = options.shadows.filter;
        shadows.filteringQuality = options.shadows.filteringQuality;
        shadows.transparencyShadow = options.shadows.transparencyShadow;
        shadows.enableSoftTransparentShadow =
          options.shadows.enableSoftTransparentShadow;
        shadows.bias = options.shadows.bias;
        shadows.normalBias = options.shadows.normalBias;
        proxy = new PreparationMesh("planet-preparation-surface", scene);
        proxy.metadata = {
          ...source.metadata,
          role: "planet",
          // It hangs from nothing, so what the planet has from its root comes along: with another shader
          // than that of the planet all of this would be for nothing.
          appears: appears(source),
          planetShadowPreparation: true,
          preparationSourceMeshId: source.uniqueId,
        };
        active.add(proxy);
        proxy.setEnabled(false);
        proxy.isVisible = false;
        proxy.isPickable = false;
        source.geometry.applyToMesh(proxy);
        proxy.material = material;
        proxy.sideOrientation = source.sideOrientation;
        proxy.useVertexColors = source.useVertexColors;
        proxy.hasVertexAlpha = source.hasVertexAlpha;
        proxy.applyFog = source.applyFog;
        source.computeWorldMatrix(true);
        proxy.scaling.copyFrom(source.absoluteScaling);
        proxy.computeWorldMatrix(true);
        // Nonempty isolated list is required for receiver shadow defines even for a noncaster.
        shadows.getShadowMap()!.renderList = [proxy];
        key.includedOnlyMeshes = [proxy];
        if (request.opaqueRefraction)
          opaque = createOpaquePlanetPreparationMaterial(material);
        chargeBackgroundPrep(scene, setupStart);
        for (const [index, variant] of request.variants.entries()) {
          if (index) await yieldWhenReady();
          proxy.snapshot = variant.lights.map((light) =>
            light === options.hero ? key! : light,
          );
          proxy.receiveShadows = variant.receiveShadows;
          if (opaque) {
            proxy.material = opaque.material;
            // The first light order is the one at arrival. The proxy changes
            // material on the next step, so keep its effect with the real mesh.
            const target = request.opaqueRefraction;
            const queue =
              index === 0 && target
                ? getWebGPUPipelinePrewarm(scene)
                : undefined;
            let copyEffect: Effect | undefined;
            if (queue?.supported)
              opaque.material.onEffectCreatedObservable.addOnce(
                ({ effect }) => {
                  copyEffect = effect;
                },
              );
            const opaqueStart = performance.now();
            const opaqueCompile = opaque.material.forceCompilationAsync(proxy);
            chargeBackgroundPrep(scene, opaqueStart);
            await opaqueCompile;
            check();
            copyEffect ??= opaque.material.getEffect() ?? undefined;
            if (copyEffect && !copyEffect.isDisposed && copyEffect.isReady())
              queue?.enqueue(
                source,
                request.tag ?? "planet-arrival",
                target,
                copyEffect,
              );
            await yieldWhenReady();
          }
          proxy.material = material;
          const matStart = performance.now();
          const matCompile = material.forceCompilationAsync(proxy);
          chargeBackgroundPrep(scene, matStart);
          await matCompile;
          check();
        }
        if (request.cast) {
          await yieldWhenReady();
          const castStart = performance.now();
          const castCompile = shadows.forceCompilationAsync();
          chargeBackgroundPrep(scene, castStart);
          await castCompile;
          check();
        }
      } finally {
        try {
          if (proxy) {
            active.delete(proxy);
            proxy.material = null;
            proxy.dispose(false, false);
          }
        } finally {
          try {
            try {
              opaque?.dispose();
            } finally {
              shadows?.dispose();
            }
          } finally {
            try {
              key?.dispose();
            } finally {
              busy = false;
            }
          }
        }
      }
    },
    /** Pending compile retains its invisible resources until settling, then finally releases them. */
    dispose() {
      disposed = true;
    },
    stats: () => ({ disposed, pending: busy ? 1 : 0, proxies: active.size }),
  };
}
