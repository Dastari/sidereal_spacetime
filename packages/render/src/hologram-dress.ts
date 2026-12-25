/**
 * Single drop-in hook for dressing hologram preview meshes across:
 *  - drone building & drone repairing (`repair-drone-view.ts`, upper unbuilt/unrepaired half), and
 *  - ship-builder placement previews (`prefab-ship/loose-pieces.ts`).
 *
 * A dedicated hologram look module (cutting height, progress, state, time) can replace the body of
 * `dressHologramMeshes` here without changing callers.
 */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";

export type HologramState =
  "building" | "repairing" | "paused" | "plan" | "fits" | "blocked";

export interface HologramFrameInput {
  /** Local-space cutting height along the ship's upward axis (metres). */
  readonly cuttingHeight?: number;
  /** World-space point on the cutting plane (when clipping the upper missing half). */
  readonly cutPoint?: Vector3;
  /** World-space upward normal of the cutting plane (hologram keeps the side >= cutPoint). */
  readonly cutNormal?: Vector3;
  /** Completion progress in [0, 1]. */
  readonly progress: number;
  readonly state: HologramState;
  /** Monotonic animation clock in milliseconds. */
  readonly timeMs: number;
}

export interface HologramDressInput extends HologramFrameInput {
  readonly scene: Scene;
  readonly meshes: readonly AbstractMesh[];
  readonly name?: string;
}

export interface HologramDressing {
  update(frame: HologramFrameInput): void;
  dispose(): void;
}

const STATE_COLOURS: Record<HologramState, readonly [number, number, number]> =
  {
    building: [0.24, 0.78, 1.0],
    repairing: [0.24, 0.92, 0.78],
    paused: [1.0, 0.68, 0.22],
    plan: [0.28, 0.74, 1.0],
    fits: [0.24, 0.95, 0.64],
    blocked: [1.0, 0.3, 0.24],
  };

/**
 * Dresses `meshes` as a see-through projection of the real piece.
 * When `cutPoint` and `cutNormal` are supplied, clips to the missing upper portion above the cut.
 */
export function dressHologramMeshes(
  input: HologramDressInput,
): HologramDressing {
  const mat = new StandardMaterial(
    `hologram-dress:${input.name ?? "piece"}`,
    input.scene,
  );
  mat.backFaceCulling = false;
  mat.needDepthPrePass = true;
  mat.disableLighting = true;
  mat.alpha = 0.34;
  const clipPlane = new Plane(0, -1, 0, 0);
  let disposed = false;

  const apply = (frame: HologramFrameInput) => {
    if (disposed) return;
    const [r, g, b] = STATE_COLOURS[frame.state];
    mat.emissiveColor.set(r, g, b);
    mat.diffuseColor.set(r * 0.4, g * 0.4, b * 0.4);
    const hideAll = frame.cutPoint !== undefined && frame.progress >= 0.995;
    if (frame.cutPoint && frame.cutNormal) {
      // Opposite of the solid lower-half clip: keep pixels where dot(p - cutPoint, cutNormal) >= 0.
      clipPlane.normal.set(
        -frame.cutNormal.x,
        -frame.cutNormal.y,
        -frame.cutNormal.z,
      );
      clipPlane.d = Vector3.Dot(frame.cutPoint, frame.cutNormal);
      mat.clipPlane = clipPlane;
    } else {
      mat.clipPlane = null;
    }
    for (const mesh of input.meshes) {
      if (mesh.isDisposed()) continue;
      mesh.isVisible = !hideAll;
      mesh.isPickable = false;
      mesh.material = mat;
    }
  };

  apply(input);

  return {
    update: apply,
    dispose() {
      if (disposed) return;
      disposed = true;
      mat.dispose();
    },
  };
}
