import type { Engine } from "@babylonjs/core/Engines/engine";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { HDRFiltering } from "@babylonjs/core/Materials/Textures/Filtering/hdrFiltering";

/** What a graphics context says that nobody draws with any more. */
const QUIET: Record<string, (...args: number[]) => unknown> = {
  getError: () => 0,
  isContextLost: () => true,
  getShaderParameter: () => true,
  getAttribLocation: () => -1,
  checkFramebufferStatus: () => WebGL2RenderingContext.FRAMEBUFFER_COMPLETE,
  // Linked and compiled, with nothing in it.
  getProgramParameter: (_program, what) =>
    what !== WebGL2RenderingContext.ACTIVE_UNIFORMS &&
    what !== WebGL2RenderingContext.ACTIVE_ATTRIBUTES &&
    what !== WebGL2RenderingContext.ACTIVE_UNIFORM_BLOCKS,
};

/**
 * A canvas has one WebGL context for good, so the next view of the game gets that of the last one. Files
 * and programs on their way for a view that has ended still arrive, and Babylon binds and draws with them.
 * The next view does not know of it: its light picture was filtered from nothing, and no metal shone until
 * the page was loaded again. An engine that has ended therefore does not reach its context any more.
 */
export function quietWhenEnded(engine: Engine) {
  const end = engine.dispose.bind(engine),
    own = engine as unknown as { _gl: WebGL2RenderingContext };
  engine.dispose = () => {
    if (engine.isDisposed) return;
    end();
    own._gl = new Proxy(own._gl, {
      get(gl, key: string) {
        const value: unknown = Reflect.get(gl, key, gl);
        if (typeof value !== "function") return value;
        return QUIET[key] ?? (() => (key.startsWith("create") ? {} : null));
      },
    });
  };
  return engine;
}

type FilterInstance = {
  _engine?: { isDisposed?: boolean };
  _effectWrapper?: {
    effect?: {
      isDisposed?: boolean;
      getPipelineContext?: () => unknown;
    } | null;
  };
  prefilter(texture: BaseTexture): Promise<void>;
  _prefilterInternal(texture: BaseTexture): BaseTexture;
};
let guarded = false;
/**
 * Babylon waits for a shader program before filtering an HDR light map.
 * Effect._isReadyInternal() returns true once engine.isDisposed is set even
 * when no pipeline context was compiled (getPipelineContext() === null), which
 * makes EffectRenderer.applyEffectWrapper -> Engine.enableEffect ->
 * Engine.bindSamplers throw reading .program on null (#2964). Skip prefiltering
 * once the engine, texture, or effect pipeline is gone without catching live errors.
 */
export function guardLightFilter() {
  if (guarded) return;
  guarded = true;
  const filter = HDRFiltering.prototype as unknown as FilterInstance,
    prefilter = filter.prefilter,
    run = filter._prefilterInternal;
  filter.prefilter = async function (this: FilterInstance, texture) {
    if (this._engine?.isDisposed || !texture.getInternalTexture()) return;
    return prefilter.call(this, texture);
  };
  filter._prefilterInternal = function (this: FilterInstance, texture) {
    const effect = this._effectWrapper?.effect;
    if (
      this._engine?.isDisposed ||
      !texture.getInternalTexture() ||
      !effect ||
      effect.isDisposed ||
      !effect.getPipelineContext?.()
    )
      return texture;
    return run.call(this, texture);
  };
}
