import type {} from "@babylonjs/core/Engines/AbstractEngine/abstractEngine.scissor";
import {
  GlowLayer,
  type IGlowLayerOptions,
} from "@babylonjs/core/Layers/glowLayer";
import type { Scene } from "@babylonjs/core/scene";

export const fullGlowBlurScenes = new WeakSet<Scene>();

/** Keep the mask, depth and merge intact. Only blur columns within reach of
 * the ship. Both APIs agree on horizontal coordinates, including at half size. */
export class ShipGlowLayer extends GlowLayer {
  constructor(scene: Scene, options: Partial<IGlowLayerOptions>) {
    super("prefab-ship-glow", scene, options);
    const engine = scene.getEngine();
    let left = 1,
      right = 0;
    // Accumulate across all rendering groups in this mask refresh.
    this.mainTexture.onBeforeBindObservable.add(() => {
      left = 1;
      right = 0;
    });
    this.onBeforeRenderMeshToEffect.add((mesh) => {
      if (left === 0 && right === 1) return;
      // Only the batched occluders have known, current world-space bounds.
      if (
        !mesh.metadata?.glowOccluder ||
        mesh.hasInstances ||
        mesh.hasThinInstances ||
        mesh.skeleton ||
        mesh.doNotSyncBoundingInfo
      ) {
        left = 0;
        right = 1;
        return;
      }
      const m = scene.getTransformMatrix().m;
      for (const { x, y, z } of mesh.getBoundingInfo().boundingBox
        .vectorsWorld) {
        const w = x * m[3] + y * m[7] + z * m[11] + m[15];
        const u = 0.5 + (0.5 * (x * m[0] + y * m[4] + z * m[8] + m[12])) / w;
        if (!(w > 0 && Number.isFinite(u))) {
          left = 0;
          right = 1;
          return;
        }
        left = Math.min(left, u);
        right = Math.max(right, u);
      }
    });

    // Fixed-size GlowLayer owns four passes for the lifetime of the ship.
    for (const pass of this._postProcesses) {
      let clipped = false;
      pass.onBeforeRenderObservable.add(() => {
        if (
          right < left ||
          engine.snapshotRendering ||
          fullGlowBlurScenes.has(scene)
        )
          return;
        const width = engine.getRenderWidth();
        // Each horizontal kernel spans half blurKernelSize. Allow both radii,
        // the 2:1 downsample, kernel rounding and bilinear neighbours.
        const pad = Math.ceil(this.blurKernelSize) + 6;
        const x = Math.max(0, Math.floor(left * width) - pad);
        const end = Math.min(width, Math.ceil(right * width) + pad);
        if (end <= x || end - x >= width) return;
        // Babylon reuses these targets without clearing. Erase the previous
        // pose outside this strip before restricting the draw.
        engine.clear(this.neutralColor, true, false, false);
        engine.enableScissor(x, 0, end - x, engine.getRenderHeight());
        clipped = true;
      });
      pass.onAfterRenderObservable.add(() => {
        if (clipped) engine.disableScissor();
        clipped = false;
      });
    }
  }
}
