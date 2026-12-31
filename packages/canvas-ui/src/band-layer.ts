import { Layer } from "@babylonjs/core/Layers/layer";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { Rect } from "./layout";

/** A part of the canvas that is shown somewhere else than it was painted, so that it moves without
 * being painted and sent again. In pixels of the texture. */
export interface PlacedPart {
  readonly from: Rect;
  readonly dx: number;
  readonly dy: number;
}

/** A canvas of the interface over the scene. Only the bands that hold ink are
 * drawn: on a sharp screen the empty rest would cost more than the ink. */
export class BandLayer extends Layer {
  /** In pixels of the texture, from the top left. Without them all of it. */
  bands?: readonly Rect[];
  /** Instead of the bands: these parts, each at its new place. */
  placed?: readonly PlacedPart[];
  private shift?: Matrix;
  constructor(
    name: string,
    private readonly over: Scene,
  ) {
    super(name, null, over, false);
  }
  override render() {
    const { bands, texture, placed } = this;
    if (placed && texture) return this.renderPlaced(placed);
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
  /** The layer always fills the view. What moves is where it reads its texture, and the scissor
   * keeps everything but this part out of the picture. */
  private renderPlaced(placed: readonly PlacedPart[]) {
    const engine = this.over.getEngine(),
      texture = this.texture!,
      { width, height } = texture.getSize(),
      renderW = engine.getRenderWidth(),
      renderH = engine.getRenderHeight();
    if (width <= 0 || height <= 0 || renderW <= 0 || renderH <= 0) return;
    const across = renderW / width,
      down = renderH / height,
      // Its offsets would make Babylon look through all materials of the scene for this texture.
      shift = (this.shift ??= Matrix.Identity()),
      own = texture.getTextureMatrix;
    texture.getTextureMatrix = () => shift;
    try {
      for (const { from, dx, dy } of placed) {
        const left = Math.max(0, Math.floor((from.x + dx) * across)),
          right = Math.min(renderW, Math.ceil((from.x + dx + from.w) * across)),
          foot = Math.max(
            0,
            Math.floor((height - from.y - dy - from.h) * down),
          ),
          top = Math.min(renderH, Math.ceil((height - from.y - dy) * down));
        if (right <= left || top <= foot) continue;
        // The bottom row of the picture comes first in the texture.
        shift.setRowFromFloats(2, -dx / width, dy / height, 1, 0);
        engine.enableScissor(left, foot, right - left, top - foot);
        super.render();
      }
    } finally {
      texture.getTextureMatrix = own;
      engine.disableScissor();
    }
  }
}
