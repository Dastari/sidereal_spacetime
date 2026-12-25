/** The hologram as the game uses it: pieces that drones build or repair (`repair-drone-view.ts`) and
 * pieces that are placed in the ship builder (`prefab-ship/loose-pieces.ts`). */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  createBuildHologram,
  type HologramState as Look,
} from "./build-hologram";

export type HologramState =
  | "building"
  | "repairing"
  | "waiting"
  | "paused"
  | "finished"
  | "plan"
  | "fits"
  | "blocked";
const LOOK: Readonly<Record<HologramState, Look>> = {
  building: "building",
  repairing: "building",
  waiting: "waiting",
  paused: "paused",
  finished: "finished",
  plan: "planned",
  fits: "building",
  blocked: "blocked",
};

export interface HologramFrameInput {
  /** 0 to 1: how much of the piece is real, from the bottom up. */
  readonly progress: number;
  readonly state: HologramState;
  readonly timeMs: number;
  readonly reducedMotion?: boolean;
}
export interface HologramDressInput extends HologramFrameInput {
  /** Its up is the up of the piece, and the piece moves with it. */
  readonly parent: TransformNode;
  readonly meshes: readonly AbstractMesh[];
  /** The finished part shows as the piece itself. Without it there is only the projection. */
  readonly reveal: boolean;
}
export interface HologramDressing {
  readonly bottom: number;
  readonly top: number;
  /** False when the light of a finished piece is gone. */
  update(frame: HologramFrameInput): boolean;
  dispose(): void;
}

export function dressHologramMeshes({
  parent,
  meshes,
  reveal,
  ...first
}: HologramDressInput): HologramDressing {
  const hologram = createBuildHologram(parent, { reveal });
  hologram.dress(meshes);
  const update = ({
    progress,
    state,
    timeMs,
    reducedMotion,
  }: HologramFrameInput) =>
    hologram.update({
      state: LOOK[state],
      progress,
      time: timeMs / 1000,
      reducedMotion,
    });
  update(first);
  return {
    bottom: hologram.bottom,
    top: hologram.top,
    update,
    dispose: hologram.dispose,
  };
}
