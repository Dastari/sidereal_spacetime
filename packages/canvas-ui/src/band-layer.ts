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
      across = engine.getRenderWidth() / width,
      down = engine.getRenderHeight() / height;
    try {
      for (const { x, y, w, h } of bands) {
        const left = Math.floor(x * across),
          foot = Math.floor((height - y - h) * down);
        engine.enableScissor(
          left,
          foot,
          Math.ceil((x + w) * across) - left,
          Math.ceil((height - y) * down) - foot,
        );
        super.render();
      }
    } finally {
      engine.disableScissor();
    }
  }
}
