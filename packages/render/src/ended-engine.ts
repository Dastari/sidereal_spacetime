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

type Filter = { _prefilterInternal(texture: BaseTexture): BaseTexture };
let guarded = false;
/** Babylon waits for a program before it filters a light picture. Gone meanwhile: nothing to filter. */
export function guardLightFilter() {
  if (guarded) return;
  guarded = true;
  const filter = HDRFiltering.prototype as unknown as Filter,
    run = filter._prefilterInternal;
  filter._prefilterInternal = function (texture) {
    return texture.getInternalTexture() ? run.call(this, texture) : texture;
  };
}
