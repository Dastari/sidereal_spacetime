import { Layer } from "@babylonjs/core/Layers/layer";
import type { Scene } from "@babylonjs/core/scene";
import type { Rect } from "./layout";

/** A canvas of the interface over the scene. Only the bands that hold ink are
 * drawn: on a sharp screen the empty rest would cost more than the ink. */
export class BandLayer extends Layer {
  /** In pixels of the texture, from the top left. Without them all of it. */
  bands?: readonly Rect[];
  constructor(
    name: string,
    private readonly over: Scene,
  ) {
    super(name, null, over, false);
  }
  override render() {
    const { bands, texture } = this;
    if (!bands || !texture) return super.render();
    const engine = this.over.getEngine(),
      { width, height } = texture.getSize(),
      renderW = engine.getRenderWidth(),
      renderH = engine.getRenderHeight();
    if (width <= 0 || height <= 0 || renderW <= 0 || renderH <= 0)
      return super.render();
    const across = renderW / width,
      down = renderH / height,
      ordered = bands.length > 1 ? [...bands].sort((a, b) => a.y - b.y) : bands;
    let prevFoot = renderH;
    try {
      for (const { x, y, w, h } of ordered) {
        const left = Math.max(0, Math.min(renderW, Math.floor(x * across))),
          right = Math.max(
            left,
            Math.min(renderW, Math.ceil((x + w) * across)),
          ),
          top = Math.max(0, Math.min(prevFoot, Math.ceil((height - y) * down))),
          foot = Math.max(
            0,
            Math.min(top, Math.floor((height - y - h) * down)),
          );
        prevFoot = foot;
        if (right <= left || top <= foot) continue;
        engine.enableScissor(left, foot, right - left, top - foot);
        super.render();
      }
    } finally {
      engine.disableScissor();
    }
  }
}
