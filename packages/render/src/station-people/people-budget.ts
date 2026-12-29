/**
 * Shared ~3 ms per-frame main-thread budget for station people preparation (#3074).
 *
 * Under the loading cover (`scene.getFrameId() === 0`), steps proceed without
 * animation-frame throttling so entry never slows down. During live play,
 * main-thread people work yields once ~3 ms has been spent in the current frame.
 */
import type { Scene } from "@babylonjs/core/scene";

export const PEOPLE_FRAME_BUDGET_MS = 3.0;

interface FrameBudget {
  frame: number;
  spentMs: number;
}

const budgets = new WeakMap<Scene, FrameBudget>();

function budgetOf(scene: Scene): FrameBudget {
  let state = budgets.get(scene);
  if (!state) {
    state = { frame: -1, spentMs: 0 };
    budgets.set(scene, state);
  }
  const frame = scene.getFrameId();
  if (state.frame !== frame) {
    state.frame = frame;
    state.spentMs = 0;
  }
  return state;
}

/** Remaining main-thread people budget (ms) for the current frame. */
export function peopleBudgetRemainingMs(scene: Scene): number {
  if (scene.isDisposed) return 0;
  if (scene.getFrameId() === 0) return Infinity;
  return Math.max(0, PEOPLE_FRAME_BUDGET_MS - budgetOf(scene).spentMs);
}

/** Charges elapsed main-thread milliseconds to the current frame's people budget. */
export function chargePeopleBudget(
  scene: Scene,
  startedMs: number,
  nowMs = performance.now(),
) {
  if (scene.isDisposed || scene.getFrameId() === 0) return;
  budgetOf(scene).spentMs += Math.max(0, nowMs - startedMs);
}

/**
 * Waits until a picture has remaining people budget (up to ~3 ms/frame).
 * Always yields at least one macrotask when `forceYield` is true so expensive
 * continuations never stack directly after `onAfterRenderObservable`.
 * Caps waits to avoid stalling in background tabs or fake-timer tests.
 */
export function waitPeopleTurn(
  scene: Scene,
  isCancelled: () => boolean,
  forceYield = false,
): Promise<boolean> {
  if (scene.isDisposed || isCancelled()) return Promise.resolve(false);
  if (scene.getFrameId() === 0) {
    if (!forceYield) return Promise.resolve(true);
    return new Promise((resolve) =>
      setTimeout(() => resolve(!scene.isDisposed && !isCancelled())),
    );
  }
  const startFrame = scene.getFrameId();
  if (!forceYield && peopleBudgetRemainingMs(scene) > 0.25) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let waited = 0;
    const step = () => {
      if (scene.isDisposed || isCancelled()) return resolve(false);
      if (
        scene.getFrameId() !== startFrame ||
        peopleBudgetRemainingMs(scene) > 0.25 ||
        waited >= 1
      ) {
        if (scene.getFrameId() === startFrame && waited >= 1) {
          budgetOf(scene).spentMs = 0;
        }
        return resolve(true);
      }
      waited++;
      setTimeout(step, 8);
    };
    setTimeout(step);
  });
}
