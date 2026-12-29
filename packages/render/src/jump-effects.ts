import type { WebGPUEngine } from "@babylonjs/core/Engines/webgpuEngine";
import type { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import type { Scene } from "@babylonjs/core/scene";
import { bodyShapes } from "./crew/joined-body";
import { prepareJumpQuad } from "./environment/jump-quad";
import { shaderBudget } from "./shader-budget";
import {
  buildGlowPipelineOptions,
  getWebGPUPipelinePrewarm,
  isWebGPUPipelineEngine,
  resolveScenePassTarget,
} from "./webgpu-pipeline-prewarm";
import {
  canPrewarmIsolated,
  createIsolatedPipelinesAsync,
} from "./webgpu-pipeline-prewarm-mrt";

/** The fixed local layer can be asleep until the first thrust after arrival.
 * Use the existing exhaust sample and never switch on the layer or draw it. */
export function createJumpGlowPreparation(scene: Scene, layer: GlowLayer) {
  const engine = scene.getEngine();
  const parts = layer as unknown as {
    _postProcesses: PostProcess[];
    _thinEffectLayer: {
      _options: { alphaBlendingMode: number };
      _mergeDrawWrapper: { effect: Effect }[];
    };
  };
  let stage = 0,
    previous = -1;
  return (sample: Mesh) => {
    if (
      stage >= 3 ||
      !isWebGPUPipelineEngine(engine) ||
      previous === scene.getFrameId() ||
      sample.isDisposed()
    )
      return;
    const budget = shaderBudget(scene);
    if (budget.due("next")) return;
    previous = scene.getFrameId();
    if (
      !canPrewarmIsolated(engine) ||
      !getWebGPUPipelinePrewarm(scene)?.snapshot().prewarmEnabled
    ) {
      stage = 3;
      return;
    }
    const start = performance.now();
    try {
      if (stage === 0) {
        const { result } = buildGlowPipelineOptions(
          scene,
          sample,
          layer,
          false,
          true,
        );
        // Retry pending shaders only. An unsupported sample or target goes
        // through the normal first draw without polling it at every gate.
        if (result.status === "skip") stage = 3;
        if (result.status !== "ready") return;
        const entries = [...result.entries];
        for (const shape of bodyShapes(scene)) {
          if (
            shape === sample ||
            shape.isDisposed() ||
            shape.getTotalVertices() <= 0 ||
            !shape.material
          )
            continue;
          const occluder = buildGlowPipelineOptions(
            scene,
            shape,
            layer,
            false,
            true,
          );
          if (occluder.result.status === "ready") {
            entries.push(...occluder.result.entries);
          }
        }
        void Promise.allSettled(
          createIsolatedPipelinesAsync(
            engine as unknown as WebGPUEngine,
            undefined,
            entries,
          ),
        );
      } else if (stage === 1) {
        // The horizontal and vertical passes use one kernel and two equal
        // formats. Both blur textures are single-sampled and depthless.
        const blur = parts._postProcesses[0];
        if (!blur?.isReady()) return;
        prepareJumpQuad(
          scene,
          "jump-blur",
          blur.getEffect(),
          {
            sampleCount: 1,
            invertY: true,
            colorFormat: engine.getCaps().textureHalfFloatRender
              ? "rgba16float"
              : "rgba8unorm",
          },
          true,
        );
      } else {
        const target = resolveScenePassTarget(scene);
        if (target.mrt) {
          stage = 3;
          return;
        }
        if (!target.ready) return;
        const thin = parts._thinEffectLayer;
        const effect = thin._mergeDrawWrapper[0]?.effect;
        if (!effect?.isReady()) return;
        prepareJumpQuad(
          scene,
          "jump-merge",
          effect,
          target,
          false,
          thin._options.alphaBlendingMode,
        );
      }
      stage++;
    } catch (error) {
      stage = 3;
      console.warn("Jump glow will build on first use", error);
    } finally {
      budget.charge(start);
    }
  };
}
