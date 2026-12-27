import { Layer } from "@babylonjs/core/Layers/layer";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import type { Scene } from "@babylonjs/core/scene";
import { drawInterface } from "./interface-work";
import { worldResolution } from "./world-resolution";

/** The new place comes in over the old one. */
const FADE_S = 0.25;
/** Then the player sees what there is, whatever is still missing. */
const LONGEST_S = 30;
/** One long frame says that the computer was busy. */
const LONGEST_FRAME_S = 1;

/** How the player sees the place they have come to, once it stands. Somebody who is at the helm before
 * its first picture sees it from outside, and never from inside. */
export const arrivalView = (
  state: { interior: boolean; awaitingInterior?: boolean },
  presented: boolean,
): "inside" | "outside" | undefined =>
  !presented
    ? undefined
    : state.interior
      ? "inside"
      : state.awaitingInterior
        ? undefined
        : "outside";

/** Keeps the last picture of a place in view until the next place can be drawn.
 * The interface stays live on top of it. */
export function createLastPicture(
  scene: Scene,
  options: {
    /** Around the drawing of the picture that is kept: frozen draw lists must go. */
    onDraw?: () => void;
  } = {},
) {
  const whole = new Viewport(0, 0, 1, 1);
  let layer: Layer | undefined,
    painted = -Infinity,
    waited = 0;
  const release = () => {
    layer?.dispose();
    layer = undefined;
  };
  return {
    get active() {
      return !!layer;
    },
    /** Before anything of the old place changes. False when there is no picture. */
    take() {
      if (layer?.color.a === 1) return true;
      const engine = scene.getEngine(),
        canvas = engine.getRenderingCanvas(),
        width = engine.getRenderWidth(),
        height = engine.getRenderHeight();
      if (!canvas || !width || !height) return false;
      // The interface is drawn over the finished picture; it must not be in it.
      const over = scene.layers.filter(
        // A picture that is still going belongs to what is seen now.
        (other) =>
          other !== layer && other.isEnabled && !other.applyPostProcess,
      );
      const texture = new DynamicTexture(
        "last-picture",
        { width, height },
        scene,
        false,
      );
      try {
        for (const other of over) other.isEnabled = false;
        options.onDraw?.();
        // A canvas can only be copied in the task that drew it.
        engine.beginFrame();
        scene.render();
        engine.endFrame();
        const context = texture.getContext() as CanvasRenderingContext2D;
        context.fillStyle = "#000";
        context.fillRect(0, 0, width, height);
        context.drawImage(canvas, 0, 0, width, height);
        texture.update();
      } catch (error) {
        texture.dispose();
        console.warn("The last picture cannot be kept", error);
        return false;
      } finally {
        for (const other of over) other.isEnabled = true;
        options.onDraw?.();
      }
      release();
      layer = new Layer("last-picture", null, scene, false);
      layer.texture = texture;
      layer.applyPostProcess = false;
      // Layers are drawn in this order: under the interface.
      scene.layers.unshift(...scene.layers.splice(scene.layers.indexOf(layer)));
      painted = -Infinity;
      waited = 0;
      return true;
    },
    /** An opaque picture needs no world pass. Keep the interface responsive at 20 Hz,
     * then go straight back to the normal camera pass for every frame of the fade. */
    draw(now: number, resized = false) {
      if (!layer || layer.color.a < 1) return false;
      // Resizing clears the drawing buffer. Repaint in that same frame and
      // set the new viewport before either layer uses the old pixel dimensions.
      if ((!resized && now - painted < 50) || !layer.isReady()) return true;
      const engine = scene.getEngine();
      const depth = engine.getDepthBuffer(),
        viewport = engine.currentViewport,
        resolution = worldResolution(engine);
      engine.setDepthBuffer(false);
      resolution?.toScreen();
      try {
        engine.setViewport(whole);
        layer.render();
        drawInterface.get(scene)?.();
        painted = now;
      } finally {
        resolution?.toWorld();
        if (viewport) engine.setViewport(viewport);
        engine.setDepthBuffer(depth);
      }
      return true;
    },
    /** Once a frame. `ready`: the next place is in the picture underneath. */
    frame(ready: boolean, seconds: number, reducedMotion = false) {
      if (!layer) return;
      waited += Math.min(seconds, LONGEST_FRAME_S);
      if (!ready && waited < LONGEST_S) return;
      layer.color.a -= reducedMotion ? 1 : Math.min(seconds, 0.1) / FADE_S;
      if (layer.color.a <= 0) release();
    },
    release,
  };
}
