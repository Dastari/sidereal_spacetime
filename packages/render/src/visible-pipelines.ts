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

// The ten-second export needs the actual draw misses, not the page-wide
// counter which also advances on completed asynchronous warm-ups.
type CapturedPipeline = Omit<PipelineCreation, "name"> & {
  shader: string;
  /** CPU wall time in Babylon's factory. A driver may finish work later. */
  callMs: number;
};
type PipelineWindow = {
  begin: number;
  end: number;
  total: number;
  events: CapturedPipeline[];
};
const trackers = new WeakMap<Scene, { recording?: PipelineWindow }>();
export function recordPipelineMisses(
  scene: Scene,
  begin: number,
  duration: number,
) {
  const tracker = trackers.get(scene);
  if (!tracker) return;
  const recording: PipelineWindow = {
    begin,
    end: begin + duration,
    total: 0,
    events: [],
  };
  tracker.recording = recording;
  return () => {
    if (tracker.recording === recording) tracker.recording = undefined;
    return { total: recording.total, events: recording.events };
  };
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
  const tracker: { recording?: PipelineWindow } = {};
  trackers.set(scene, tracker);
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
    const began = performance.now();
    const recording = tracker.recording;
    const pipeline = original.call(this, effect, topology, samples);
    if (view) {
      const callMs = recording ? performance.now() - began : 0;
      const material = scene.getCachedMaterial();
      const bound = material?.getEffect() === effect;
      const shader =
        jumpShaderName(effect.name) ?? redactEffectName(effect.name);
      const paint =
        bound && material.name
          ? redactEffectText(material.name, 60)
          : undefined;
      const frame = scene.getFrameId();
      if (recording && began >= recording.begin && began < recording.end) {
        recording.total++;
        // Material names can contain player data. Export only symbolic shader
        // names, never the UI label, material, defines or inline source.
        if (recording.events.length < 128)
          recording.events.push({
            atMs: began - recording.begin,
            callMs,
            frame,
            view,
            shader: /^[a-z0-9_./-]{1,64}$/i.test(shader) ? shader : "other",
            effectId: effect.uniqueId,
            samples,
          });
      }
      entries.push({
        atMs: began - start,
        frame,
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
    if (trackers.get(scene) === tracker) trackers.delete(scene);
    tracker.recording = undefined;
    entries.length = 0;
  });
  return entries as readonly PipelineCreation[];
}
