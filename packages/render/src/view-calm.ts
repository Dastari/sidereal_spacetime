import type { Scene } from "@babylonjs/core/scene";
import { shaderBudget } from "./shader-budget";

/** After a change of view, milliseconds without preparations for later. */
export const HOLD_MS = 5000;
// Even an asynchronous PBR compilation can block inside the WebGL driver
// when Babylon checks link status. Leave the current LOD in place through
// firing and the gaps between volleys. This never delays combat shaders.
const afterVolley = new WeakMap<Scene, number>();
export const deferPlanetLink = (scene: Scene, nowMs = performance.now()) =>
  nowMs < (afterVolley.get(scene) ?? -Infinity);

/** Somebody who goes through one door after another still gets some of them: after so long without a rest
 * there is one of this length. */
export const MOST_HELD_MS = 30_000,
  REST_MS = 3000;

/**
 * A door, other clothes, going outside or in, the end of a jump, a seat: the picture has enough to do then.
 * What is only prepared for later, such as the shaders of a torn hull, waits until the player has looked
 * at the new view for some seconds. In a fight what the fight needs does not wait, and goes first; all else
 * that is only for later waits for a break.
 *
 * Call in each picture. `view`: any values that are others when the view is another one.
 */
export function createViewCalm(scene: Scene) {
  const budget = shaderBudget(scene);
  let last: readonly unknown[] | undefined,
    moving = false,
    since = 0,
    until = -Infinity,
    restUntil = -Infinity;
  return (
    nowMs: number,
    view: readonly unknown[],
    fighting: boolean,
    preparing = false,
    berthPhase?: string,
  ) => {
    const changed = !!last && view.some((value, i) => value !== last![i]);
    last = view;
    // The pad can carry the ship up or down without changing camera.
    // Include the first stationary picture so a long last frame still
    // leaves the full pause. A reservation alone can last minutes.
    const wasMoving = moving;
    moving =
      berthPhase === "clamping" ||
      berthPhase === "sinking" ||
      berthPhase === "releasing" ||
      berthPhase === "rising" ||
      berthPhase === "departing";
    // On a slow draw a room can take longer to arrive than HOLD_MS.
    // Renew only until the same maximum as walking through several doors.
    if ((changed || preparing || moving || wasMoving) && nowMs >= restUntil) {
      if (nowMs >= until) since = nowMs;
      until = Math.min(nowMs + HOLD_MS, since + MOST_HELD_MS);
      if (until === since + MOST_HELD_MS) restUntil = until + REST_MS;
    }
    if (fighting && !scene.getEngine().isWebGPU)
      afterVolley.set(scene, nowMs + HOLD_MS);
    budget.hold(fighting || nowMs < until, fighting);
  };
}
