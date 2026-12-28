import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Scene } from "@babylonjs/core/scene";
import { redactEffectName, redactEffectText } from "./effect-errors";
import { jumpShaderName } from "./jump-pipelines";

export interface PipelineCreation {
  atMs: number;
  frame: number;
  view: string;
  name: string;
  effectId: number;
  samples: number;
}

// Babylon 9.40 enters this factory on a synchronous draw cache miss, even
// when an earlier async attempt failed. preWarmPipeline builds descriptors
// separately, so no extra work is done on a cache hit or background compile.
interface DrawCache {
  _createRenderPipeline(
    effect: Effect,
    topology: GPUPrimitiveTopology,
    samples: number,
  ): GPURenderPipeline;
}
export function visiblePipelines(
  scene: Scene,
  visibleView: () => string | undefined,
) {
  const engine = scene.getEngine();
  const cache = (engine as { _cacheRenderPipeline?: DrawCache })
    ._cacheRenderPipeline;
  if (
    !engine.isWebGPU ||
    !cache ||
    typeof cache._createRenderPipeline !== "function"
  )
    return;
  const entries: PipelineCreation[] = [];
  const start = performance.now();
  const original = cache._createRenderPipeline;
  const own = Object.hasOwn(cache, "_createRenderPipeline");
  const create: DrawCache["_createRenderPipeline"] = function (
    this: DrawCache,
    effect,
    topology,
    samples,
  ) {
    const view = visibleView();
    const atMs = performance.now() - start;
    const pipeline = original.call(this, effect, topology, samples);
    if (view) {
      const material = scene.getCachedMaterial();
      const bound = material?.getEffect() === effect;
      const shader =
        jumpShaderName(effect.name) ?? redactEffectName(effect.name);
      const paint =
        bound && material.name
          ? redactEffectText(material.name, 60)
          : undefined;
      entries.push({
        atMs,
        frame: scene.getFrameId(),
        view,
        name: paint && paint !== shader ? shader + " · " + paint : shader,
        effectId: effect.uniqueId,
        samples,
      });
    }
    return pipeline;
  };
  cache._createRenderPipeline = create;
  scene.onDisposeObservable.addOnce(() => {
    if (cache._createRenderPipeline === create) {
      if (own) cache._createRenderPipeline = original;
      else Reflect.deleteProperty(cache, "_createRenderPipeline");
    }
    entries.length = 0;
  });
  return entries as readonly PipelineCreation[];
}
