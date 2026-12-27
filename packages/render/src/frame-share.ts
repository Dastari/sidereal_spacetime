import type { Scene } from "@babylonjs/core/scene";

/** Milliseconds of such work in one picture, all of it together. */
const SHARE_MS = 1.2;
const spent = new WeakMap<Scene, { frame: number; ms: number }>();
/**
 * Work that a hit asks for and that is too long for one picture, as a generator that rests after each small
 * step. Goes on until it is done or this picture has given its share. True when it is done. It only makes
 * something look better: when it fails the game goes on without.
 */
export function workOn(scene: Scene, work: Iterator<void>, shareMs = SHARE_MS) {
  const frame = scene.getFrameId();
  let used = spent.get(scene);
  if (used?.frame !== frame) spent.set(scene, (used = { frame, ms: 0 }));
  while (used.ms < shareMs) {
    const begun = performance.now();
    let done: boolean | undefined = true;
    try {
      ({ done } = work.next());
    } catch (error) {
      console.error("Work on the picture failed", error);
    }
    used.ms += performance.now() - begun;
    if (done) return true;
  }
  return false;
}
