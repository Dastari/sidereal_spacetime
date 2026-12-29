import type { Scene } from "@babylonjs/core/scene";

/** Long enough for slow shader compilers, short enough that nobody waits for a fault. */
export const FIRST_FRAME_PATIENCE_MS = 20_000;
/** One long frame says that the computer was busy, not that a part is broken. */
const LONGEST_FRAME_MS = 1000;

/** What the scene still waits for, by name: its meshes, else what is left. */
export function unreadyParts(scene: Scene) {
  const names = scene.meshes
    .filter((mesh) => mesh.subMeshes?.length && !mesh.isReady(true))
    .map((mesh) => mesh.name);
  if (scene.getWaitingItemsCount()) names.push("files");
  if (!scene.getEngine().areAllEffectsReady()) names.push("shaders");
  return [...new Set(names)];
}

/** The game shows itself once everything is ready. One part that never gets ready must
 * not keep the player out: when nothing more gets ready for a while, the world opens
 * without it. */
export function createFirstFrameGate(
  scene: Pick<Scene, "isReady">,
  patienceMs = FIRST_FRAME_PATIENCE_MS,
  unready: () => readonly string[] = () => unreadyParts(scene as Scene),
  extraReady: () => boolean = () => true,
) {
  let last: number | undefined,
    lookedAt = -Infinity,
    waited = 0,
    most = 0,
    fewest = Infinity,
    parts: readonly string[] = [];
  /** Looked up twice a second at most. */
  const look = (nowMs: number) => {
    if (nowMs - lookedAt <= 500) return;
    lookedAt = nowMs;
    parts = unready();
    most = Math.max(most, parts.length);
    if (parts.length < fewest) waited = 0;
    fewest = Math.min(fewest, parts.length);
  };
  return {
    /** For the loading screen: names of what is not ready, and the share that is. */
    waiting(nowMs: number) {
      look(nowMs);
      return { parts, part: most ? 1 - parts.length / most : 0 };
    },
    open(nowMs: number) {
      if (scene.isReady() && extraReady()) return true;
      waited += Math.min(nowMs - (last ?? nowMs), LONGEST_FRAME_MS);
      last = nowMs;
      look(nowMs);
      if (waited < patienceMs) return false;
      console.warn(
        `Shown although parts are not ready: ${parts.slice(0, 12).join(", ") || "unknown"}${parts.length > 12 ? ` and ${parts.length - 12} more` : ""}`,
      );
      return true;
    },
  };
}

/** Don't keep drawing an incomplete deck behind the loading cover while files
 * arrive. Some loaders themselves need scene draws, so keep those moving even
 * when a file hangs. Always draw as soon as the last one finishes. */
export function pausePartialDraws() {
  let since: number | undefined;
  return (nowMs: number, pending: boolean) => {
    if (pending && nowMs - (since ??= nowMs) < 200) return true;
    since = undefined;
    return false;
  };
}

export interface FirstViewLatchInput {
  pendingAA: boolean;
  targetReady: boolean;
  targetRevision: number;
  enqueued: boolean;
  sceneReady: boolean;
  firstViewPending: number;
}

export interface FirstViewLatchOpenInput {
  nowMs: number;
  pendingAA: boolean;
  targetReady: boolean;
  targetRevision: number;
  firstViewPending: number;
  nextViewPending: number;
  nextViewBudgetMs: number;
}

/** Tracks whether first-view WebGPU pipelines finished for the current prepared target revision.
 * Invalidates automatically when AA becomes pending, the render target is not ready, or the
 * target revision changes (resize / quality / AA change during the next-view window). */
export function createFirstViewPipelineLatch() {
  let readyRev: number | undefined;
  let readyAt: number | undefined;

  const invalidate = () => {
    readyRev = undefined;
    readyAt = undefined;
  };

  return {
    invalidate,
    isReady(
      targetRevision: number,
      pendingAA: boolean,
      targetReady: boolean,
    ): boolean {
      if (pendingAA || !targetReady || readyRev !== targetRevision) {
        if (readyRev !== undefined) invalidate();
        return false;
      }
      return true;
    },
    update(input: FirstViewLatchInput): boolean {
      if (
        input.pendingAA ||
        !input.targetReady ||
        (readyRev !== undefined && input.targetRevision !== readyRev)
      ) {
        invalidate();
        return false;
      }
      if (input.enqueued && input.sceneReady && input.firstViewPending === 0) {
        readyRev = input.targetRevision;
        return true;
      }
      invalidate();
      return false;
    },
    canOpen(input: FirstViewLatchOpenInput): boolean {
      if (
        input.pendingAA ||
        !input.targetReady ||
        readyRev === undefined ||
        input.targetRevision !== readyRev
      ) {
        if (
          input.pendingAA ||
          !input.targetReady ||
          (readyRev !== undefined && input.targetRevision !== readyRev)
        ) {
          invalidate();
        }
        return false;
      }
      if (input.firstViewPending > 0) return false;
      readyAt ??= input.nowMs;
      if (input.nextViewPending === 0) return true;
      return input.nowMs - readyAt >= input.nextViewBudgetMs;
    },
    waitingForNextView(
      nowMs: number,
      targetRevision: number,
      pendingAA: boolean,
      targetReady: boolean,
      nextViewPending: number,
      nextViewBudgetMs: number,
    ): boolean {
      if (
        pendingAA ||
        !targetReady ||
        readyRev !== targetRevision ||
        nextViewPending <= 0 ||
        readyAt === undefined
      ) {
        return false;
      }
      return nowMs - readyAt < nextViewBudgetMs;
    },
  };
}
