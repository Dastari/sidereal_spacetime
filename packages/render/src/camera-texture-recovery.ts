import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { WebGPUMaterialContext } from "@babylonjs/core/Engines/WebGPU/webgpuMaterialContext";
import type { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import type { Scene } from "@babylonjs/core/scene";

/**
 * In Babylon 9.40 PostProcess.apply can bind source?.texture before a target
 * exists. Inspect the binding after the pass's own setup, since the prepass
 * or a shared output can legitimately supply it instead of inputTexture.
 * Babylon clears the draw observer when the pass is disposed.
 */
export function protectCameraTextures(
  scene: Scene,
  camera: Camera,
  fail: (reason: string) => void,
  onFirstGap?: (passName: string) => void,
) {
  const engine = scene.getEngine();
  if (!engine.isWebGPU) return;
  const seen = new WeakSet<PostProcess>();
  let failed = false,
    reported = false;
  scene.onBeforeCameraRenderObservable.add((active) => {
    if (active !== camera) return;
    for (const pass of camera._postProcesses) {
      if (!pass || seen.has(pass)) continue;
      seen.add(pass);
      let missing = false;
      pass.onBeforeRenderObservable.add((effect) => {
        // Read-only adapter for Babylon's protected EffectWrapper. If a future
        // release moves it, the render-loop failure handler still applies.
        const wrapper = (
          pass as unknown as {
            _effectWrapper?: {
              drawWrapper?: { materialContext?: WebGPUMaterialContext };
            };
          }
        )._effectWrapper;
        const binding =
          wrapper?.drawWrapper?.materialContext?.textures?.textureSampler;
        if (!binding || binding.texture) {
          missing = false;
          return;
        }
        // Supply a valid 2D input for this draw only. Reallocate the real
        // target at next activation, never in the middle of a render pass.
        effect._bindTexture("textureSampler", engine.emptyTexture);
        pass.markTextureDirty();
        if (!reported) {
          reported = true;
          onFirstGap?.(pass.name);
        }
        if (missing && !failed) {
          failed = true;
          fail("Missing camera input on successive draws of " + pass.name);
        }
        missing = true;
      });
    }
  });
}
