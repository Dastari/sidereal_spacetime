import type { Layer } from "@babylonjs/core/Layers/layer";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import type { Scene } from "@babylonjs/core/scene";
import { CanvasTexture } from "@sidereal/render/canvas-texture";
import { drawInterface, interfaceWork } from "@sidereal/render/interface-work";
import { BandLayer } from "./band-layer";
import type { Rect } from "./layout";
import { HologramLayer } from "./hologram-layer";
import { LineLayer } from "./line-layer";
import type { CanvasSurface } from "./toolkit";

/** The interface as a layer over a 3D scene. Apart from `CanvasUI`, so screens
 * without 3D, such as sign-in, do not need the 3D engine. */
export const sceneSurface =
  (scene: Scene): CanvasSurface =>
  (paint, dispose) => {
    const engine = scene.getEngine();
    let previousViewport = engine.currentViewport;
    // Copying even a tiny area directly from a GPU canvas can wait for all
    // previous draws, but painting on the processor costs more. Off until it
    // has been measured on real graphics cards: ?uiCpu=1 compares.
    const onProcessor =
      new URLSearchParams(globalThis.location?.search).get("uiCpu") === "1";
    const backing = () => {
      if (!onProcessor || typeof engine.createCanvas !== "function")
        return { width: 1, height: 1 };
      // Even a small panel upload can wait for earlier scene draws if its
      // source is on the GPU. Only the first context request sets this hint.
      const canvas = engine.createCanvas(1, 1);
      canvas.getContext("2d", { willReadFrequently: true });
      return canvas;
    };
    const layerOf = (name: string) => {
      const texture = new CanvasTexture(name, backing(), scene, false);
      texture.hasAlpha = true;
      // A part at the edge must not read the pixels of the other edge.
      texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
      const layer = new BandLayer(name, scene);
      layer.texture = texture;
      layer.applyPostProcess = false;
      whole(layer);
      return { texture, layer };
    };
    const whole = (layer: Layer) => {
      layer.onBeforeRenderObservable.add(() => {
        previousViewport = engine.currentViewport;
        engine.setViewport(new Viewport(0, 0, 1, 1));
      });
      layer.onAfterRenderObservable.add(() => {
        if (previousViewport) engine.setViewport(previousViewport);
      });
    };
    // Drawn in this order: lines, marks, a hologram, panels.
    const lines = new LineLayer("game-interface-lines", scene);
    whole(lines);
    const stopLinesPrepare = lines.prepare();
    const marks = layerOf("game-interface-marks");
    marks.layer.isEnabled = false;
    // Empty, but sent: a texture that never was keeps the whole scene "not ready",
    // and the game then opens only after its 20 s of patience.
    marks.texture.update(true);
    const hologram = new HologramLayer("game-interface-hologram", scene);
    whole(hologram);
    const stopHologramPrepare = hologram.prepare();
    const main = layerOf("game-interface");
    // Send the empty main layer too: when WebGPU holds the first scene draw under the
    // loading cover until scene.isReady(), onBeforeCameraRenderObservable has not fired yet.
    main.texture.update(true);
    // The scene's before-render hook still holds the previous camera transform.
    // This hook runs after the displayed camera's view/projection is installed.
    const observer = scene.onBeforeCameraRenderObservable.add(paint);
    drawInterface.set(scene, () => {
      paint();
      lines.render();
      marks.layer.render();
      hologram.render();
      main.layer.render();
    });
    scene.doNotHandleCursors = true;
    scene.onDisposeObservable.add(dispose);
    const lastTransform = new Float32Array(16);
    let hasTransform = false;
    return {
      ...main,
      marks,
      lines,
      hologram,
      cameraMoved() {
        const m = scene.getTransformMatrix?.()?.m;
        if (!m || m.length < 16) return false;
        if (!hasTransform) {
          lastTransform.set(m);
          hasTransform = true;
          return false;
        }
        let moved = false;
        for (let i = 0; i < 16; i++) {
          const v = m[i]!;
          if (Math.abs(v - lastTransform[i]!) > 5e-5) moved = true;
          lastTransform[i] = v;
        }
        return moved;
      },
      measure: (read) => interfaceWork.set(scene, read),
      stop() {
        stopLinesPrepare();
        stopHologramPrepare();
        drawInterface.delete(scene);
        scene.onBeforeCameraRenderObservable.remove(observer);
      },
    };
  };
