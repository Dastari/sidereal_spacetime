/**
 * What answers a sensor ping with a hologram of itself. A view says it once of the node of a thing. Only what is
 * in the scene can answer, so a ping never shows more than the server has told.
 */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";

/** Each kind has its own lines, so that they are told apart without colour. */
export const PING_KINDS = [
  "rock",
  "ship",
  "station",
  "wreck",
  "goods",
  /** Scenery far below the ships. */
  "deep",
] as const;
export type PingKind = (typeof PING_KINDS)[number];
export interface PingAnswer {
  readonly kind: PingKind;
  /** Of a ship. */
  readonly shipId?: string;
  /** Its lines show only where the thing itself is in clear view: fog keeps it hidden. */
  readonly clearOnly?: boolean;
}
const all = new WeakMap<Scene, Map<TransformNode, PingAnswer>>();
const revisions = new WeakMap<Scene, number>();
const bump = (scene: Scene) =>
  revisions.set(scene, (revisions.get(scene) ?? 0) + 1);
export function answersPing<T extends TransformNode>(
  node: T,
  kind: PingKind,
  more: Omit<PingAnswer, "kind"> = {},
): T {
  const scene = node.getScene();
  let nodes = all.get(scene);
  if (!nodes) all.set(scene, (nodes = new Map()));
  if (!nodes.has(node))
    node.onDisposeObservable.addOnce(() => {
      nodes.delete(node);
      bump(scene);
    });
  nodes.set(node, { kind, ...more });
  bump(scene);
  return node;
}
export const pingAnswers = (
  scene: Scene,
): ReadonlyMap<TransformNode, PingAnswer> => all.get(scene) ?? new Map();
export const pingAnswersRevision = (scene: Scene): number =>
  revisions.get(scene) ?? 0;
