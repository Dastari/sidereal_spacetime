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
  for (const layer of scene.layers ?? []) {
    if (!layer.isReady()) names.push(layer.name || "layer");
  }
  for (const layer of scene.effectLayers ?? []) {
    if (!layer.isLayerReady()) names.push(layer.name || "effect-layer");
  }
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
  maxWaitMs = Math.max(FIRST_FRAME_PATIENCE_MS, patienceMs),
) {
  let firstAt: number | undefined,
    last: number | undefined,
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
      firstAt ??= nowMs;
      waited += Math.min(
        Math.max(0, nowMs - (last ?? nowMs)),
        LONGEST_FRAME_MS,
      );
      last = nowMs;
      look(nowMs);
      if (waited < patienceMs && nowMs - firstAt < maxWaitMs) return false;
      console.warn(
        `Shown although parts are not ready: ${parts.slice(0, 12).join(", ") || "unknown"}${parts.length > 12 ? ` and ${parts.length - 12} more` : ""}`,
      );
      return true;
    },
    /** Pause patience accumulation while presentation is suspended (e.g. on character roster). */
    pause() {
      last = undefined;
    },
    /** Re-arm the gate for a fresh view (ENTER, second character, or new vessel behind cover). */
    reset() {
      firstAt = undefined;
      last = undefined;
      lookedAt = -Infinity;
      waited = 0;
      most = 0;
      fewest = Infinity;
      parts = [];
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

export interface RearmEntryGateInput {
  firstFrame: boolean;
  coverShown: boolean;
  sameVesselRebuild: boolean;
  fromAhead: boolean;
  cachedEvaReturn: boolean;
}

export interface PrepareEvaStepInput {
  prepareEva: boolean;
  firstFrame: boolean;
  interior: boolean;
  initialStateApplied: boolean;
  crewPending: boolean;
  viewReady: boolean;
  webgpuPrewarm: boolean;
  hasSuitMeshes: boolean;
  suitUp: () => boolean;
}

/** Advance or clear the loading-cover EVA suit preparation flag.
 * - Entering outside (`!interior`, e.g. EVA suit or space flight) clears `prepareEva`
 *   immediately so later deck visits still strip roof lamps.
 * - Entering inside (`interior`) steps `suitUp` under the cover until complete.
 * - Once the first frame opens (`!firstFrame`), `prepareEva` is always cleared even
 *   if the cover opened via the next-view or patience limit. */
export function stepPrepareEva(input: PrepareEvaStepInput): boolean {
  if (!input.firstFrame) return false;
  if (!input.initialStateApplied || input.crewPending || !input.viewReady) {
    return input.prepareEva;
  }
  if (!input.interior) return false;
  if (input.prepareEva || (input.webgpuPrewarm && input.hasSuitMeshes)) {
    return !input.suitUp();
  }
  return false;
}

/** Decide whether setVessel should re-arm the first-view entry gate.
 * Never re-arms during live play when no cover is shown (docked ship/station
 * lock crossing, airlock EVA, EVA return without parked copy, clinic wake-up
 * after death, landing pad or hangar lift, or jump arrival). Re-arms only
 * behind an explicit cover from App (character roster / switch or loading cover). */
export function shouldRearmEntryGate(input: RearmEntryGateInput): boolean {
  if (input.firstFrame) return false;
  if (!input.coverShown) return false;
  if (input.sameVesselRebuild || input.fromAhead || input.cachedEvaReturn) {
    return false;
  }
  return true;
}

export interface EntryGateConfig {
  scene: Pick<Scene, "isReady">;
  patienceMs?: number;
  unready: () => readonly string[];
  extraReady: (nowMs: number) => boolean;
}

/**
 * First-view entry gate owned by the first real view rather than the world object.
 * - While suspended (e.g. character roster before ENTER): accumulates no patience,
 *   never opens, never latches first-view readiness, and spends no first-view tags.
 * - Arms at ENTER (recording `enteredAt` so parallel waits share one common limit)
 *   and re-arms on character switch or a new vessel installed behind a cover.
 * - Patience starts at ENTER and still opens the gate if something never finishes.
 */
export function createEntryGate(config: EntryGateConfig) {
  let armed = true;
  let enteredAtMs: number | undefined;
  let enqueued = false;
  let now = 0;
  const latch = createFirstViewPipelineLatch();
  const gate = createFirstFrameGate(
    config.scene,
    config.patienceMs,
    config.unready,
    () => config.extraReady(now),
  );

  return {
    get armed() {
      return armed;
    },
    get enqueued() {
      return enqueued;
    },
    enteredAt: () => enteredAtMs,
    latch,
    /** Pause while presentation is suspended (roster / paused). Never counts patience or latches. */
    suspend() {
      if (!armed) return;
      gate.pause();
      latch.invalidate();
      if (enteredAtMs === undefined) enqueued = false;
    },
    /** Re-arm for a fresh covered view (second character or new vessel behind a cover). */
    rearm() {
      armed = true;
      enteredAtMs = undefined;
      enqueued = false;
      gate.reset();
      latch.invalidate();
    },
    /** Invalidate latched first-view pipelines when the requested vessel changes before opening,
     * preserving the common ENTER patience deadline if already active. */
    invalidateView() {
      enqueued = false;
      latch.invalidate();
      if (enteredAtMs === undefined) gate.reset();
    },
    /** Record ENTER timestamp on the first active (non-suspended) tick while armed. */
    begin(nowMs: number): number {
      enteredAtMs ??= nowMs;
      return enteredAtMs;
    },
    markEnqueued() {
      enqueued = true;
    },
    waiting(nowMs: number) {
      now = nowMs;
      return gate.waiting(nowMs);
    },
    /** Try to open the gate. Returns true once and disarms until re-armed. */
    open(nowMs: number): boolean {
      if (!armed) return false;
      now = nowMs;
      enteredAtMs ??= nowMs;
      if (!gate.open(nowMs)) return false;
      armed = false;
      return true;
    },
  };
}
