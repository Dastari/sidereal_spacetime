/**
 * Per-frame CPU budget and ahead-of-walking gate for station people (#3074).
 *
 * - Counts synchronous processor time per `scene.getFrameId()` (capped at ~3 ms
 *   during live play; never reset by a timer inside the same frame).
 * - Gates ahead-of-walking preparation through the scene's existing budgets:
 *   never under the loading cover (`frameId === 0`), never during `viewCalm` /
 *   busy shader frames (`shaderBudget(scene).due("background")`), never when
 *   station exterior build-budget pauses background prep, and disabled on Low
 *   quality and coarse-pointer phones.
 */
import type { Scene } from "@babylonjs/core/scene";
import { qualityOf } from "../quality-presets";
import { shaderBudget } from "../shader-budget";
import { backgroundPrepRemainingMs } from "../station/build-budget";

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

/** True on Low quality preset or coarse-pointer touch devices (phones). */
export function isLowPowerPeopleTier(scene?: Scene): boolean {
  if (scene && qualityOf(scene).preset === "low") return true;
  return (
    typeof globalThis.matchMedia === "function" &&
    globalThis.matchMedia("(pointer: coarse)").matches
  );
}

/**
 * True only when ahead-of-walking background people preparation is permitted:
 * - not under the loading cover (`frameId === 0`)
 * - not on Low quality or phones
 * - not during `viewCalm` 5 s post-view-change hold or busy shader frame
 * - not while `build-budget` pauses background prep
 * - remaining people CPU budget > 0.25 ms in this frame
 */
export function canPreparePeopleAhead(scene: Scene): boolean {
  if (scene.isDisposed || scene.getFrameId() === 0) return false;
  if (isLowPowerPeopleTier(scene)) return false;
  if (shaderBudget(scene).due("background")) return false;
  if (backgroundPrepRemainingMs(scene) <= 0) return false;
  return peopleBudgetRemainingMs(scene) > 0.25;
}

/** Remaining main-thread people CPU budget (ms) for the current frame id. */
export function peopleBudgetRemainingMs(scene: Scene): number {
  if (scene.isDisposed) return 0;
  if (scene.getFrameId() === 0) return Infinity;
  return Math.max(0, PEOPLE_FRAME_BUDGET_MS - budgetOf(scene).spentMs);
}

/** Charges synchronous CPU milliseconds to the current frame id's people budget. */
export function chargePeopleBudget(
  scene: Scene,
  startedMs: number,
  nowMs = performance.now(),
) {
  if (scene.isDisposed || scene.getFrameId() === 0) return;
  budgetOf(scene).spentMs += Math.max(0, nowMs - startedMs);
}

/**
 * Waits until a picture has remaining people CPU budget (up to ~3 ms/frame id).
 *
 * - Never resets `spentMs` inside the same `frameId`.
 * - If `forceYield` is true and this frame still has remaining budget, yields
 *   one macrotask so work breaks out of `onAfterRenderObservable`.
 * - If this frame's 3 ms CPU budget is spent, waits for `scene.getFrameId()`
 *   to advance on a subsequent rendered picture.
 */
export function waitPeopleTurn(
  scene: Scene,
  isCancelled: () => boolean,
  forceYield = false,
): Promise<boolean> {
  if (scene.isDisposed || isCancelled()) return Promise.resolve(false);
  const startFrame = scene.getFrameId();
  if (startFrame === 0) {
    if (!forceYield) return Promise.resolve(true);
    return new Promise((resolve) =>
      setTimeout(() => resolve(!scene.isDisposed && !isCancelled())),
    );
  }
  if (peopleBudgetRemainingMs(scene) > 0.25) {
    if (!forceYield) return Promise.resolve(true);
    return new Promise((resolve) =>
      setTimeout(() => {
        if (scene.isDisposed || isCancelled()) return resolve(false);
        if (
          scene.getFrameId() !== startFrame ||
          peopleBudgetRemainingMs(scene) > 0.25
        ) {
          return resolve(true);
        }
        void waitNextFrame(scene, startFrame, isCancelled).then(resolve);
      }),
    );
  }
  return waitNextFrame(scene, startFrame, isCancelled);
}

function waitNextFrame(
  scene: Scene,
  startFrame: number,
  isCancelled: () => boolean,
): Promise<boolean> {
  if (scene.isDisposed || isCancelled()) return Promise.resolve(false);
  if (scene.getFrameId() !== startFrame) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      scene.onAfterRenderObservable.remove(afterRender);
      scene.onDisposeObservable.remove(onDispose);
      resolve(ok);
    };
    const afterRender = scene.onAfterRenderObservable.add(() => {
      if (scene.isDisposed || isCancelled()) {
        finish(false);
      } else if (scene.getFrameId() !== startFrame) {
        finish(true);
      }
    });
    const onDispose = scene.onDisposeObservable.addOnce(() => finish(false));
  });
}
