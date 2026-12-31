import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { WebGPUEngine } from "@babylonjs/core/Engines/webgpuEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { WebGPUPipelineTargetDescriptor } from "../webgpu-pipeline-prewarm";
import { createIsolatedPipelinesAsync } from "../webgpu-pipeline-prewarm-mrt";

/** PostProcessManager and the glow merge both draw the same float2 quad. Returns what is not built yet. */
export function prepareJumpQuad(
  scene: Scene,
  name: string,
  effect: Effect,
  target: Pick<
    WebGPUPipelineTargetDescriptor,
    "colorFormat" | "depthStencilFormat" | "sampleCount" | "invertY" | "prepass"
  >,
  depthless: boolean,
  alphaMode = 0,
) {
  const engine = scene.getEngine();
  const quad = new Mesh(name, scene);
  quad.setEnabled(false);
  try {
    // setVerticesData loses the stride when creating a new geometry.
    quad.setVerticesBuffer(
      new VertexBuffer(
        engine,
        [1, 1, -1, 1, -1, -1, 1, -1],
        VertexBuffer.PositionKind,
        false,
        false,
        2,
      ),
    );
    quad.setIndices([0, 1, 2, 0, 2, 3]);
    // Babylon defaults even an undefined depth format to the main one.
    // Override only the isolated engine until its helper accepts this flag.
    const isolated = depthless
      ? Object.create(engine, { _depthTextureFormat: { value: undefined } })
      : engine;
    const jobs = createIsolatedPipelinesAsync(
      isolated as WebGPUEngine,
      depthless ? undefined : target.prepass,
      [
        {
          mesh: quad,
          effect,
          depthTest: false,
          // PostProcess.apply finishes with setAlphaMode, restoring the write
          // mask for opaque passes even without a depth attachment.
          depthWrite: alphaMode === 0,
          alphaMode,
          cullEnabled: false,
          frontFace: target.invertY ? 2 : 1,
          sampleCount: target.sampleCount,
          ...(target.colorFormat ? { colorFormat: target.colorFormat } : {}),
          ...(target.depthStencilFormat
            ? { depthStencilFormat: target.depthStencilFormat }
            : {}),
        },
      ],
    );
    void Promise.allSettled(jobs);
    return jobs;
  } finally {
    quad.dispose();
  }
}
