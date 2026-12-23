import { Layer } from "@babylonjs/core/Layers/layer";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import type { Scene } from "@babylonjs/core/scene";
import type { CanvasSurface } from "./toolkit";

/** The interface as a layer over a 3D scene. Apart from `CanvasUI`, so screens
 * without 3D, such as sign-in, do not need the 3D engine. */
export const sceneSurface =
  (scene: Scene): CanvasSurface =>
  (paint, dispose) => {
    const texture = new DynamicTexture(
      "game-interface",
      { width: 1, height: 1 },
      scene,
      false,
    );
    texture.hasAlpha = true;
    const layer = new Layer("game-interface", null, scene, false);
    layer.texture = texture;
    layer.applyPostProcess = false;
    let previousViewport = scene.getEngine().currentViewport;
    layer.onBeforeRenderObservable.add(() => {
      previousViewport = scene.getEngine().currentViewport;
      scene.getEngine().setViewport(new Viewport(0, 0, 1, 1));
    });
    layer.onAfterRenderObservable.add(() => {
      if (previousViewport) scene.getEngine().setViewport(previousViewport);
    });
    // The scene's before-render hook still holds the previous camera transform.
    // This hook runs after the displayed camera's view/projection is installed.
    const observer = scene.onBeforeCameraRenderObservable.add(paint);
    scene.doNotHandleCursors = true;
    scene.onDisposeObservable.add(dispose);
    return {
      texture,
      layer,
      stop: () => scene.onBeforeCameraRenderObservable.remove(observer),
    };
  };
