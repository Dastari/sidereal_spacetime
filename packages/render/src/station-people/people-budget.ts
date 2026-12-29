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
const HIDDEN_CANCEL_POLL_MS = 250;

export interface PeopleCancelSignal {
  subscribe(listener: () => void): () => void;
}

/**
 * Polls `check` gently only while `document.hidden` is true (when render
 * callbacks pause), so external `!wanted()` cancellations still dispose
 * temporary rigs promptly without leaving active timers in visible tabs.
 */
export function watchHiddenCancel(check: () => void): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    if (stopped || timer !== undefined) return;
    if (typeof document !== "undefined" && document.hidden) {
      timer = setTimeout(() => {
        timer = undefined;
        if (stopped) return;
        check();
        arm();
      }, HIDDEN_CANCEL_POLL_MS);
    }
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", arm);
    arm();
  }
  return () => {
    stopped = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", arm);
    }
  };
}

/**
 * Races an async operation against `isCancelled()` + `signal` so preemption,
 * cancellation or disposal settles immediately instead of waiting for a worker
 * reply or file download. If the promise resolves late, `onLate` cleans it up.
 */
export function raceCancel<T>(
  promise: Promise<T>,
  isCancelled: () => boolean,
  signal?: PeopleCancelSignal,
  onLate?: (value: T) => void,
): Promise<T | undefined> {
  if (isCancelled()) {
    void promise.then(
      (v) => onLate?.(v),
      () => {},
    );
    return Promise.resolve(undefined);
  }
  return new Promise<T | undefined>((resolve, reject) => {
    let settled = false;
    const off = signal?.subscribe(() => {
      if (!settled && isCancelled()) {
        settled = true;
        off?.();
        resolve(undefined);
      }
    });
    promise.then(
      (value) => {
        if (settled) {
          onLate?.(value);
          return;
        }
        settled = true;
        off?.();
        if (isCancelled()) {
          onLate?.(value);
          resolve(undefined);
        } else {
          resolve(value);
        }
      },
      (error) => {
        if (settled) return;
        settled = true;
        off?.();
        reject(error);
      },
    );
  });
}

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
 *   to advance on a subsequent rendered picture, while also settling promptly
 *   on cancellation or disposal even when rendering is paused (page hidden).
 */
export function waitPeopleTurn(
  scene: Scene,
  isCancelled: () => boolean,
  forceYield = false,
  signal?: PeopleCancelSignal,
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
    return new Promise((resolve) => {
      let done = false;
      const off = signal?.subscribe(() => {
        if (done) return;
        if (scene.isDisposed || isCancelled()) {
          done = true;
          clearTimeout(timer);
          off?.();
          resolve(false);
        }
      });
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        off?.();
        if (scene.isDisposed || isCancelled()) return resolve(false);
        if (
          scene.getFrameId() !== startFrame ||
          peopleBudgetRemainingMs(scene) > 0.25
        ) {
          return resolve(true);
        }
        void waitNextFrame(scene, startFrame, isCancelled, signal).then(
          resolve,
        );
      });
    });
  }
  return waitNextFrame(scene, startFrame, isCancelled, signal);
}

function waitNextFrame(
  scene: Scene,
  startFrame: number,
  isCancelled: () => boolean,
  signal?: PeopleCancelSignal,
): Promise<boolean> {
  if (scene.isDisposed || isCancelled()) return Promise.resolve(false);
  if (scene.getFrameId() !== startFrame) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      offHidden();
      offSignal?.();
      if (!scene.isDisposed) {
        scene.onAfterRenderObservable.remove(afterRender);
        scene.onDisposeObservable.remove(onDispose);
      }
      resolve(ok);
    };
    const check = () => {
      if (scene.isDisposed || isCancelled()) {
        finish(false);
      } else if (scene.getFrameId() !== startFrame) {
        finish(true);
      }
    };
    const afterRender = scene.onAfterRenderObservable.add(check);
    const onDispose = scene.onDisposeObservable.addOnce(() => finish(false));
    const offSignal = signal?.subscribe(check);
    const offHidden = watchHiddenCancel(check);
  });
}
