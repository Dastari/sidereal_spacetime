import { Layer } from "@babylonjs/core/Layers/layer";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import type { Scene } from "@babylonjs/core/scene";
import { interfaceWork } from "@sidereal/render/interface-work";
import type { Rect } from "./layout";
import { LineLayer } from "./line-layer";
import type { CanvasSurface } from "./toolkit";

/** The parts of both engines that send a piece of a canvas. */
interface PartEngine {
  readonly isWebGPU?: boolean;
  _gl?: WebGL2RenderingContext;
  _bindTextureDirectly?(
    target: number,
    texture: InternalTexture | null,
    forTextureDataUpdate?: boolean,
    force?: boolean,
  ): boolean;
  _unpackFlipY?(value: boolean): void;
  _device?: {
    queue: {
      copyExternalImageToTexture(
        source: object,
        target: object,
        size: object,
      ): void;
    };
  };
}

/** A canvas texture of which only the changed part is sent to the graphics
 * card. The picture on the card stands on its head, as Babylon sends it. */
class InterfaceTexture extends DynamicTexture {
  /** Its size and content are on the card, so a part may follow. */
  private sent?: InternalTexture | null;
  /** `part` in pixels from the top left. Without it everything is sent. */
  send(part?: Rect) {
    const texture = this.getInternalTexture();
    const canvas = (this.getContext() as unknown as CanvasRenderingContext2D)
      .canvas;
    if (
      !part ||
      !texture ||
      texture !== this.sent ||
      (part.w >= canvas.width && part.h >= canvas.height) ||
      !this.sendPart(texture, canvas, part)
    )
      this.update(true);
    this.sent = texture;
  }
  private sendPart(
    texture: InternalTexture,
    canvas: HTMLCanvasElement,
    { x, y, w, h }: Rect,
  ) {
    const engine = this._getEngine() as unknown as PartEngine;
    const flipped = canvas.height - y - h;
    if (engine.isWebGPU) {
      const target = (
        texture as unknown as {
          _hardwareTexture?: { underlyingResource?: unknown };
        }
      )._hardwareTexture?.underlyingResource;
      if (!engine._device || !target) return false;
      engine._device.queue.copyExternalImageToTexture(
        { source: canvas, origin: { x, y }, flipY: true },
        {
          texture: target,
          origin: { x, y: flipped },
          premultipliedAlpha: false,
        },
        { width: w, height: h },
      );
      return true;
    }
    const gl = engine._gl;
    if (
      !gl?.UNPACK_SKIP_PIXELS ||
      !engine._bindTextureDirectly ||
      !engine._unpackFlipY
    )
      return false;
    const bound = engine._bindTextureDirectly(gl.TEXTURE_2D, texture, true);
    engine._unpackFlipY(true);
    // The rows are counted in the turned picture, on both sides.
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, flipped);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      x,
      flipped,
      w,
      h,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      canvas,
    );
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    if (!bound) engine._bindTextureDirectly(gl.TEXTURE_2D, null);
    return true;
  }
}

/** The interface as a layer over a 3D scene. Apart from `CanvasUI`, so screens
 * without 3D, such as sign-in, do not need the 3D engine. */
export const sceneSurface =
  (scene: Scene): CanvasSurface =>
  (paint, dispose) => {
    const engine = scene.getEngine();
    let previousViewport = engine.currentViewport;
    const layerOf = (name: string) => {
      const texture = new InterfaceTexture(
        name,
        { width: 1, height: 1 },
        scene,
        false,
      );
      texture.hasAlpha = true;
      const layer = new Layer(name, null, scene, false);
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
    // Drawn in this order: lines, marks, panels.
    const lines = new LineLayer("game-interface-lines", scene);
    whole(lines);
    const marks = layerOf("game-interface-marks");
    marks.layer.isEnabled = false;
    // Empty, but sent: a texture that never was keeps the whole scene "not ready",
    // and the game then opens only after its 20 s of patience.
    marks.texture.update(true);
    const main = layerOf("game-interface");
    // The scene's before-render hook still holds the previous camera transform.
    // This hook runs after the displayed camera's view/projection is installed.
    const observer = scene.onBeforeCameraRenderObservable.add(paint);
    scene.doNotHandleCursors = true;
    scene.onDisposeObservable.add(dispose);
    return {
      ...main,
      marks,
      lines,
      measure: (read) => interfaceWork.set(scene, read),
      stop: () => scene.onBeforeCameraRenderObservable.remove(observer),
    };
  };
