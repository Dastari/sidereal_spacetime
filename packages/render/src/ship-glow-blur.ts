import { Constants } from "@babylonjs/core/Engines/constants";
import type {} from "@babylonjs/core/Engines/AbstractEngine/abstractEngine.scissor";
import {
  GlowLayer,
  type IGlowLayerOptions,
} from "@babylonjs/core/Layers/glowLayer";
import type { Scene } from "@babylonjs/core/scene";

export const fullGlowBlurScenes = new WeakSet<Scene>();

/** Keep mask and depth intact. Only blur and merge columns within reach of
 * the ship. Both APIs agree on horizontal coordinates, including at half size. */
export class ShipGlowLayer extends GlowLayer {
  constructor(scene: Scene, options: Partial<IGlowLayerOptions>) {
    super("prefab-ship-glow", scene, options);
    // In render-once mode Babylon checks every submesh in the list and
    // again in the draw. Our single-submesh proxies use the stock mask
    // shader, which retries a missing effect by resetting the refresh counter.
    // Keep the full test for prewarming and other owners.
    const check = this.mainTexture.customIsReadyFunction!;
    this.mainTexture.customIsReadyFunction = (mesh, rate, warm) =>
      (!warm &&
        mesh.metadata?.glowOccluder === true &&
        mesh.subMeshes?.length === 1) ||
      check(mesh, rate, warm);
    const engine = scene.getEngine();
    let left = 1,
      right = 0;
    // The merge runs even on frames that reuse the previous blur textures.
    let mergeLeft = 1,
      mergeRight = 0,
      completed = 0;
    // Accumulate across all rendering groups in this mask refresh.
    this.mainTexture.onBeforeBindObservable.add(() => {
      left = mergeLeft = 1;
      right = mergeRight = 0;
      completed = 0;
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
        // Include one texture pixel on either side for the bilinear merge.
        mergeLeft = Math.min(mergeLeft, (x - 1) / width);
        mergeRight = Math.max(mergeRight, (end + 1) / width);
        clipped = true;
      });
      pass.onAfterRenderObservable.add(() => {
        if (clipped) {
          engine.disableScissor();
          completed++;
        }
        clipped = false;
      });
    }

    // Black contributes nothing to additive RGB and leaves alpha unchanged.
    const blend = this._options.alphaBlendingMode;
    if (blend !== Constants.ALPHA_ADD && blend !== Constants.ALPHA_ONEONE)
      return;
    let merging = false;
    this.onBeforeComposeObservable.add(() => {
      const view = scene.activeCamera?.viewport;
      if (
        completed !== 4 ||
        engine.snapshotRendering ||
        fullGlowBlurScenes.has(scene) ||
        !view ||
        view.x ||
        view.y ||
        view.width !== 1 ||
        view.height !== 1
      )
        return;
      const width = engine.getRenderWidth();
      const x = Math.max(0, Math.floor(mergeLeft * width));
      const end = Math.min(width, Math.ceil(mergeRight * width));
      if (end <= x || end - x >= width) return;
      engine.enableScissor(x, 0, end - x, engine.getRenderHeight());
      merging = true;
    });
    this.onAfterComposeObservable.add(() => {
      if (merging) engine.disableScissor();
      merging = false;
    });
  }
}
