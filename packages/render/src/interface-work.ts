import type { Scene } from "@babylonjs/core/scene";

/** Counters of the interface over a scene, growing since its start. */
export interface InterfaceWork {
  readonly repaints: number;
  readonly markPaints?: number;
  readonly uploadedBytes?: number;
  readonly paintMs?: number;
}
/** The interface lies above this package, so it hands its counters in here. */
export const interfaceWork = new WeakMap<Scene, () => InterfaceWork>();
