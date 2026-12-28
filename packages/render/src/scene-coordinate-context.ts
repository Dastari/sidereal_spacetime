import type { Scene } from "@babylonjs/core/scene";
import { EngineStore } from "@babylonjs/core/Engines/engineStore";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import {
  FloatingOriginCurrentScene,
  OverrideMatrixFunctions,
} from "@babylonjs/core/Materials/floatingOriginMatrixOverrides";

type MatrixWriter = (name: string, matrix: unknown) => void;

/**
 * Keeps Babylon's floating-origin matrix functions for good once a scene has asked for them.
 *
 * `OverrideMatrixFunctions()` puts a wrapper on `UniformBuffer.prototype`, and every buffer copies
 * that wrapper when it is made. Disposing the last scene of ANY engine calls
 * `ResetMatrixFunctions()`, which clears the function that all these copies call: the next upload of
 * a world that is still alive throws (#532), and new buffers of that world lose the origin. An old
 * world that ends after its successor has begun does just that. The clearing is the last thing the
 * reset does, so it is undone right here, whoever disposed the scene.
 *
 * Nothing is lost by it: without a floating scene the wrapper passes every matrix on unchanged.
 */
function keepMatrixFunctions() {
  const field = "_updateMatrixForUniformOverride",
    proto = UniformBuffer.prototype as unknown as Record<string, unknown>;
  let original = proto[field] as MatrixWriter | undefined;
  Object.defineProperty(proto, field, {
    configurable: true,
    get: () => original,
    set(next: MatrixWriter | undefined) {
      if (next) original = next;
      else if (original) OverrideMatrixFunctions();
    },
  });
}
keepMatrixFunctions();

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

/** Leaves the matrix functions with a scene that is alive when the last one has ended. */
function returnToLiveScene() {
  const current = FloatingOriginCurrentScene.getScene();
  if (current && !current.isDisposed) return;
  const live = liveFloatingOriginScene();
  if (live)
    FloatingOriginCurrentScene.getScene = () =>
      live.isDisposed ? undefined : live;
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
  FloatingOriginCurrentScene.getScene = () =>
    scene?.floatingOriginMode ? scene : undefined;
  FloatingOriginCurrentScene.eyeAtCamera = true;
  try {
    return draw();
  } finally {
    FloatingOriginCurrentScene.getScene = previousScene;
    FloatingOriginCurrentScene.eyeAtCamera = previousEye;
    returnToLiveScene();
  }
}
