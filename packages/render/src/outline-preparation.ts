import type { WebGPUEngine } from "@babylonjs/core/Engines/webgpuEngine";
import type { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import type { Scene } from "@babylonjs/core/scene";
import { prepareJumpQuad } from "./environment/jump-quad";
import { shaderBudget } from "./shader-budget";
import {
  getWebGPUPipelinePrewarm,
  isWebGPUPipelineEngine,
} from "./webgpu-pipeline-prewarm";
import {
  canPrewarmIsolated,
  createIsolatedPipelinesAsync,
} from "./webgpu-pipeline-prewarm-mrt";

/** Compile the shared static mask variant and the edge pass in spare
 * frames. Never attach a pass, allocate a view-sized mask or gate entry. */
export function prepareOutline(
  scene: Scene,
  mask: ShaderMaterial,
  edge: PostProcess,
) {
  const engine = scene.getEngine();
  if (!engine.isWebGPU && !("webGLVersion" in engine)) return;
  const gpu = isWebGPUPipelineEngine(engine) && canPrewarmIsolated(engine);
  const budget = shaderBudget(scene);
  let step = 0,
    mesh: Mesh | undefined;
  const preparation = scene.onAfterRenderObservable.add(() => {
    if (budget.due("background")) return;
    if (
      engine.isWebGPU &&
      (!gpu || !getWebGPUPipelinePrewarm(scene)?.snapshot().prewarmEnabled)
    )
      return stop();
    const start = performance.now();
    try {
      if (step === 1) {
        if (!edge.isReady()) return;
        if (gpu)
          prepareJumpQuad(
            scene,
            "outline-quad",
            edge.getEffect(),
            { sampleCount: 1, invertY: true, colorFormat: "rgba8unorm" },
            true,
          );
        return stop();
      }
      // Selected, cover, plain and coloured static meshes share one mask
      // shader and pipeline, so a single position-only sample warms all four.
      if (!mesh) {
        mesh = new Mesh("outline-sample", scene);
        mesh.setEnabled(false);
        mesh.setVerticesData("position", [0, 0, 0, 1, 0, 0, 0, 1, 0]);
        mesh.setIndices([0, 1, 2]);
      }
      const sample = mesh.subMeshes[0]!;
      if (!mask.isReadyForSubMesh(mesh, sample, false) || !sample.effect)
        return;
      if (gpu)
        void Promise.allSettled(
          createIsolatedPipelinesAsync(
            engine as unknown as WebGPUEngine,
            undefined,
            [
              {
                mesh,
                effect: sample.effect,
                depthTest: true,
                depthWrite: true,
                alphaMode: 0,
                cullEnabled: false,
                frontFace: 2,
                sampleCount: 1,
                colorFormat: "rgba8unorm",
                depthStencilFormat: "depth32float",
              },
            ],
            true,
          ),
        );
      sample.setEffect(null);
      step++;
    } catch {
      // A device that cannot prepare a variant still has the normal draw.
      stop();
    } finally {
      budget.charge(start);
    }
  });
  function stop() {
    scene.onAfterRenderObservable.remove(preparation);
    mesh?.dispose();
    mesh = undefined;
  }
  return stop;
}
