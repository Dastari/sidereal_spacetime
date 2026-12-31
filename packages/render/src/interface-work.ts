import type { Scene } from "@babylonjs/core/scene";

/** Counters of the interface over a scene, growing since its start. */
export interface InterfaceWork {
  readonly repaints: number;
  readonly textureUploads?: number;
  readonly fullTextureUploads?: number;
  /** Paint passes where the interface had nothing left to paint or upload. */
  readonly idlePaintChecks?: number;
  readonly markPaints?: number;
  /** Parts painted alone, without the rest of the interface. */
  readonly pieces?: number;
  readonly uploadedBytes?: number;
  readonly panelPixels?: number;
  readonly markPixels?: number;
  readonly paintMs?: number;
  /** What made it paint, and how often. Names of the code only, never what a player sees or writes. */
  readonly causes?: ReadonlyMap<string, number>;
}
/** Active only for the developer's bounded frame report. */
export const frameWork = new WeakMap<
  Scene,
  (
    end: number,
    worldMs: number,
    interpolationMs: number,
    renderMs: number,
  ) => void
>();
/** The interface lies above this package, so it hands its counters in here. */
export const interfaceWork = new WeakMap<Scene, () => InterfaceWork>();

/** Counts for the duration of an F3 recording only. */
export const materialScanWork = new WeakMap<
  Scene,
  {
    steady: number;
    rescans: number;
    hiddenAudits: number;
    /** Draws without the numbers of their paint; those whose recorded command went out again too; and those whose
     * command went out again after all of their numbers. */
    shortDraws: number;
    keptDraws: number;
    boundDraws: number;
    reasons: Record<string, number>;
  }
>();

/** Paint and draw just the game interface over a retained picture, without a camera pass. */
export const drawInterface = new WeakMap<Scene, () => void>();

/** Developer jump recording only. Fixed scope names, never object identifiers. */
export const jumpWork = new WeakMap<
  Scene,
  (
    scope: "environment" | "stations" | "gates" | "ships" | "preload" | "other",
  ) => void
>();
export const audioDecodeWork = new Set<(elapsedMs: number) => void>();

export const rockWork = new WeakMap<
  Scene,
  (workerMs: number, uploadMs: number) => void
>();

export { observeJumpDraws, type JumpDraws } from "./jump-pipelines";
