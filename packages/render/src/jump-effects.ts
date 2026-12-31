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

/** The light of the own flames, and of the body that stands in front of them, in the glow layer. The layer
 * itself is prepared by webgpu-pipeline-prewarm.ts. `soon`: a jump is about to begin. */
export function createPlumeGlowPreparation(scene: Scene, layer: GlowLayer) {
  const engine = scene.getEngine();
  let done = !isWebGPUPipelineEngine(engine);
  return (sample: Mesh, soon: boolean) => {
    if (done || sample.isDisposed()) return;
    const budget = shaderBudget(scene);
    if (budget.due(soon ? "next" : "background")) return;
    if (
      !canPrewarmIsolated(engine) ||
      !getWebGPUPipelinePrewarm(scene)?.snapshot().prewarmEnabled
    ) {
      done = true;
      return;
    }
    const start = performance.now();
    try {
      const { result } = buildGlowPipelineOptions(
        scene,
        sample,
        layer,
        false,
        true,
      );
      // Retry pending shaders only. An unsupported sample or target goes
      // through the normal first draw without polling it at every gate.
      if (result.status !== "ready") {
        done = result.status === "skip";
        return;
      }
      done = true;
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
        if (occluder.result.status === "ready")
          entries.push(...occluder.result.entries);
      }
      void Promise.allSettled(
        createIsolatedPipelinesAsync(
          engine as unknown as WebGPUEngine,
          undefined,
          entries,
        ),
      );
    } catch (error) {
      done = true;
      console.warn("The glow of the flames will build on first use", error);
    } finally {
      budget.charge(start);
    }
  };
}
