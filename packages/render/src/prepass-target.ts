import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { PrePassRenderTarget } from "@babylonjs/core/Materials/Textures/prePassRenderTarget";
import type {} from "@babylonjs/core/Rendering/prePassRendererSceneComponent";

type PrePassLike = {
  _currentTarget?: PrePassRenderTarget;
};

/**
 * Sentinel pre-pass target with `enabled = false` used while rendering into a
 * single-attachment auxiliary `RenderTargetTexture` (such as `planet-ice-behind`,
 * outline masks, reflection mirrors, target views, or security camera feeds).
 *
 * Setting `target.noPrePassRenderer = true` alone skips
 * `PrePassRendererSceneComponent._beforeRenderTargetClearStage`, which prevents
 * Babylon from allocating an unused full-screen `PrePassRenderTarget` and running
 * `PrePassRenderer._update()` across every material and submesh in the scene.
 * However, skipping `_beforeRenderTargetClearStage` leaves
 * `scene.prePassRenderer._currentTarget` pointing at `defaultRT` (`enabled = true`),
 * which would cause `bindAttachmentsForEffect` to bind MRT draw-buffer layouts onto
 * a single-color-attachment target on WebGL2/WebGPU.
 *
 * Swapping `_currentTarget` to this disabled sentinel around bind/unbind produces
 * the exact same draw-time state Babylon reaches after creating a disabled
 * `PrePassRenderTarget`, while keeping depth, stencil, MSAA, mipmaps, render lists,
 * and reflection/refraction output intact and avoiding the ~275 ms full-scene rebuild.
 */
const INACTIVE_PREPASS_TARGET = Object.freeze({
  enabled: false,
}) as unknown as PrePassRenderTarget;

const guarded = new WeakSet<RenderTargetTexture>();

/**
 * Exclude an auxiliary/utility `RenderTargetTexture` (or `MirrorTexture`) that
 * does not consume `PrePassRenderer` / SSAO / TAA from Babylon's pre-pass
 * renderer without disturbing MRT attachment state during draws.
 */
export function disablePrePassOnTarget<T extends RenderTargetTexture>(
  target: T,
): T {
  target.noPrePassRenderer = true;
  if (guarded.has(target)) return target;
  guarded.add(target);

  const scene = target.getScene();
  let saved: PrePassRenderTarget | undefined;
  let active = false;

  const restore = () => {
    if (!active) return;
    active = false;
    const prepass = scene?.prePassRenderer as PrePassLike | null | undefined;
    if (prepass && prepass._currentTarget === INACTIVE_PREPASS_TARGET) {
      prepass._currentTarget = saved;
    }
    saved = undefined;
  };

  target.onBeforeBindObservable.add(() => {
    const prepass = scene?.prePassRenderer as PrePassLike | null | undefined;
    if (!prepass) return;
    if (!active) {
      saved = prepass._currentTarget;
      active = true;
    }
    prepass._currentTarget = INACTIVE_PREPASS_TARGET;
  });
  target.onAfterUnbindObservable.add(restore);
  target.onDisposeObservable.addOnce(restore);

  return target;
}
