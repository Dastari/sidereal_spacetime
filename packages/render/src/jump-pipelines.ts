import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { WebGPUCacheRenderPipeline } from "@babylonjs/core/Engines/WebGPU/webgpuCacheRenderPipeline";

type Name = "jump-wave" | "jump-sky" | "jump-sky-over";
// Babylon carries the shader path object through to Effect.name. Never record
// arbitrary mesh names, identifiers, shader source, or the player's surroundings.
const names = new WeakMap<object, Name>();
export function labelJumpShader(path: unknown, name: Name) {
  if (path && typeof path === "object") names.set(path, name);
}
export const jumpShaderName = (path: unknown) => names.get(path as object);
export type JumpDraws = Partial<
  Record<Name | "other", { hits: number; misses: number }>
>;

/** The shader compiler observable cannot see render pipeline misses. Only
 * instrument the synchronous draw lookup while the jump report is armed.
 * Async warm-ups use preWarmPipeline and never enter this counter. */
export function observeJumpDraws(
  engine: AbstractEngine,
  frame: () => JumpDraws,
) {
  const cache = (engine as { _cacheRenderPipeline?: WebGPUCacheRenderPipeline })
    ._cacheRenderPipeline;
  if (
    !engine.isWebGPU ||
    !cache ||
    typeof cache.getRenderPipeline !== "function"
  )
    return;
  const stats = cache.constructor as typeof WebGPUCacheRenderPipeline;
  if (typeof stats.NumCacheMiss !== "number") return;
  const original = cache.getRenderPipeline;
  const own = Object.hasOwn(cache, "getRenderPipeline");
  const read: typeof original = function (
    this: WebGPUCacheRenderPipeline,
    fill,
    effect,
    samples,
    textures,
  ) {
    const before = stats.NumCacheMiss;
    const pipeline = original.call(this, fill, effect, samples, textures);
    const missed = stats.NumCacheMiss !== before;
    const name = jumpShaderName(effect.name);
    if (name || missed) {
      const row = (frame()[name ?? "other"] ??= { hits: 0, misses: 0 });
      if (missed) row.misses++;
      else row.hits++;
    }
    return pipeline;
  };
  cache.getRenderPipeline = read;
  return () => {
    if (cache.getRenderPipeline !== read) return;
    if (own) cache.getRenderPipeline = original;
    else Reflect.deleteProperty(cache, "getRenderPipeline");
  };
}
