import type { Scene } from "@babylonjs/core/scene";
import { EngineStore } from "@babylonjs/core/Engines/engineStore";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import {
  FloatingOriginCurrentScene,
  OverrideMatrixFunctions,
} from "@babylonjs/core/Materials/floatingOriginMatrixOverrides";

type UniformBufferProto = typeof UniformBuffer.prototype & {
  _updateMatrixForUniformOverride?: unknown;
};

function hasMatrixOverrides(): boolean {
  return (
    typeof (UniformBuffer.prototype as UniformBufferProto)
      ._updateMatrixForUniformOverride === "function"
  );
}

function liveFloatingOriginScene(): Scene | undefined {
  for (let i = EngineStore.Instances.length - 1; i >= 0; i--) {
    const engine = EngineStore.Instances[i];
    for (let j = engine.scenes.length - 1; j >= 0; j--) {
      const candidate = engine.scenes[j];
      if (!candidate.isDisposed && candidate.floatingOriginMode)
        return candidate;
    }
  }
  return undefined;
}

/**
 * Babylon 9.25 replaces `UniformBuffer.prototype._updateMatrixForUniform` globally and
 * each `UniformBuffer` copies that method to `this.updateMatrix` at construction time.
 * Disposing the last scene of ANY engine calls `ResetMatrixFunctions()`, setting
 * `_updateMatrixForUniformOverride = undefined`, which crashes any still-live UBO that
 * captured the overridden wrapper (#532). Restore overrides whenever another live
 * floating-origin scene exists OR overrides were already active before the call.
 */
export function restoreFloatingOriginOverrides(hadOverrides: boolean) {
  const live = liveFloatingOriginScene();
  if ((hadOverrides || live) && !hasMatrixOverrides()) {
    OverrideMatrixFunctions();
  }
  const current = FloatingOriginCurrentScene.getScene();
  if (live && (!current || current.isDisposed)) {
    FloatingOriginCurrentScene.getScene = () =>
      live.isDisposed ? undefined : live;
  }
}

/** Babylon 9.25 stores matrix-upload context globally, including across engines.
 * A portrait drawn inside the HUD's onBeforeRender must restore the outer scene.
 * Keep this synchronous: a context lease must never span an await. */
export function withSceneCoordinateContext<T>(
  scene: Scene | undefined,
  draw: () => T,
): T {
  const previousScene = FloatingOriginCurrentScene.getScene;
  const previousEye = FloatingOriginCurrentScene.eyeAtCamera;
  const hadOverrides = hasMatrixOverrides();
  FloatingOriginCurrentScene.getScene = () =>
    scene?.floatingOriginMode ? scene : undefined;
  FloatingOriginCurrentScene.eyeAtCamera = true;
  if (scene?.floatingOriginMode) OverrideMatrixFunctions();
  try {
    return draw();
  } finally {
    FloatingOriginCurrentScene.getScene = previousScene;
    FloatingOriginCurrentScene.eyeAtCamera = previousEye;
    // Disposing another engine's last scene calls ResetMatrixFunctions() globally (#532).
    if (previousScene()?.floatingOriginMode) OverrideMatrixFunctions();
    restoreFloatingOriginOverrides(hadOverrides);
  }
}
