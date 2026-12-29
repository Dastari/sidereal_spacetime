/**
 * Main-thread client for `exterior-worker.ts`: keeps a single shared module
 * worker per scene/manager, routes 3-stage responses (`quickFar`, `near`, `far`),
 * enforces a progress timeout so a silent/hung worker triggers main-thread
 * fallback, supports cancellation, and falls back gracefully when Workers are absent.
 */
import type {
  ExteriorFarResult,
  ExteriorNearResult,
  ExteriorQuickFarResult,
  ExteriorWorkerMessage,
  ExteriorWorkerRequest,
} from "./exterior-build";

/** Maximum silence without any progress or heartbeat message for an active build before terminating the worker. */
export const WORKER_STALL_TIMEOUT_MS = 60_000;
/** Maximum load retries before marking the exterior worker unavailable for the session (2nd load failure falls back to main thread). */
export const MAX_EXTERIOR_LOAD_RETRIES = 1;

const isTabHidden = () => typeof document !== "undefined" && !!document.hidden;

export interface ExteriorWorkerCallbacks {
  onQuickFar(data: ExteriorQuickFarResult): void;
  onNear(data: ExteriorNearResult): void;
  onFar(data: ExteriorFarResult): void;
  onAssetError?(urls: readonly string[], message: string, kit?: boolean): void;
  onError(message: string): void;
}

export interface ExteriorWorkerClientOptions {
  /** Custom worker factory for tests. */
  createWorker?: () => Worker;
  /** Milliseconds of silence without progress before marking the worker broken and falling back. */
  timeoutMs?: number;
}

interface ActiveBuild {
  request: Omit<ExteriorWorkerRequest, "id">;
  callbacks: ExteriorWorkerCallbacks;
  timer?: ReturnType<typeof setTimeout>;
  lastProgressMs: number;
}

export function createExteriorWorkerClient(
  options: ExteriorWorkerClientOptions = {},
) {
  const timeoutMs = options.timeoutMs ?? WORKER_STALL_TIMEOUT_MS;
  const makeWorker =
    options.createWorker ??
    (() =>
      new Worker(new URL("./exterior-worker.ts", import.meta.url), {
        type: "module",
      }));
  let worker: Worker | undefined;
  let broken = !options.createWorker && typeof Worker === "undefined";
  let hasReplied = false;
  let loadFailures = 0;
  let nextId = 0;
  let disposed = false;
  let hiddenAt: number | undefined;
  const active = new Map<number, ActiveBuild>();

  function clearTimer(entry: ActiveBuild) {
    if (entry.timer !== undefined) {
      clearTimeout(entry.timer);
      entry.timer = undefined;
    }
  }

  function syncVisibility(nowMs = performance.now()): boolean {
    if (isTabHidden()) {
      if (active.size && hiddenAt === undefined) {
        hiddenAt = nowMs;
        for (const entry of active.values()) clearTimer(entry);
      }
      return true;
    }
    if (hiddenAt !== undefined) {
      const pausedMs = Math.max(0, nowMs - hiddenAt);
      hiddenAt = undefined;
      for (const [id, entry] of active) {
        entry.lastProgressMs += pausedMs;
        armTimer(id, entry, nowMs, false);
      }
    }
    return false;
  }

  const onVisibility = () => {
    if (!disposed && !broken) syncVisibility();
  };
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", onVisibility);

  function failAll(reason: string) {
    hiddenAt = undefined;
    const pending = [...active.values()];
    active.clear();
    for (const entry of pending) clearTimer(entry);
    for (const entry of pending) entry.callbacks.onError(reason);
  }

  function failBroken(reason: string) {
    broken = true;
    worker?.terminate();
    worker = undefined;
    failAll(reason);
  }

  function armTimer(
    id: number,
    entry: ActiveBuild,
    nowMs = performance.now(),
    reset = true,
  ) {
    clearTimer(entry);
    if (reset) entry.lastProgressMs = nowMs;
    if (timeoutMs <= 0 || !Number.isFinite(timeoutMs)) return;
    if (isTabHidden()) {
      hiddenAt ??= nowMs;
      return;
    }
    const waitMs = Math.max(
      1,
      timeoutMs - Math.max(0, nowMs - entry.lastProgressMs),
    );
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (disposed || !active.has(id)) return;
      checkStalls();
    }, waitMs);
  }

  function touchAll(nowMs: number) {
    for (const [id, entry] of active) armTimer(id, entry, nowMs, true);
  }

  function checkStalls(nowMs = performance.now()) {
    if (
      disposed ||
      broken ||
      !active.size ||
      timeoutMs <= 0 ||
      !Number.isFinite(timeoutMs)
    ) {
      hiddenAt = undefined;
      return;
    }
    if (syncVisibility(nowMs)) return;
    for (const entry of active.values()) {
      if (nowMs - entry.lastProgressMs >= timeoutMs) {
        failBroken("Station exterior worker timed out without progress");
        return;
      }
    }
  }

  function retryLoad(reason: string) {
    loadFailures++;
    worker?.terminate();
    worker = undefined;
    const retry = [...active.entries()];
    if (!retry.length) return;
    const w = ensureWorker();
    if (!w) {
      failBroken(reason);
      return;
    }
    const nowMs = performance.now();
    for (const [id, entry] of retry) {
      armTimer(id, entry, nowMs, true);
      try {
        w.postMessage({ kind: "build", request: { ...entry.request, id } });
      } catch (err) {
        failBroken(
          err instanceof Error
            ? err.message
            : "Station exterior worker postMessage failed",
        );
        return;
      }
    }
  }

  function ensureWorker(): Worker | undefined {
    if (disposed || broken) return undefined;
    if (worker) return worker;
    let created: Worker;
    try {
      created = makeWorker();
    } catch {
      broken = true;
      return undefined;
    }
    worker = created;
    created.onmessage = ({ data }: MessageEvent<ExteriorWorkerMessage>) => {
      if (disposed || worker !== created) return;
      if (
        !data ||
        typeof data !== "object" ||
        typeof data.id !== "number" ||
        typeof data.kind !== "string"
      ) {
        failBroken("Station exterior worker sent an invalid reply");
        return;
      }
      hasReplied = true;
      loadFailures = 0;
      const nowMs = performance.now();
      syncVisibility(nowMs);
      if (data.kind === "progress") {
        if (active.has(data.id)) touchAll(nowMs);
        return;
      }
      const entry = active.get(data.id);
      if (!entry) return;
      if (data.kind === "quickFar") {
        if (
          !data.data ||
          typeof data.data !== "object" ||
          typeof data.data.radius !== "number"
        ) {
          failBroken("Station exterior worker sent a malformed quickFar reply");
          return;
        }
        touchAll(nowMs);
        entry.callbacks.onQuickFar(data.data);
      } else if (data.kind === "near") {
        if (!Array.isArray(data.data?.meshes)) {
          failBroken("Station exterior worker sent a malformed near reply");
          return;
        }
        touchAll(nowMs);
        entry.callbacks.onNear(data.data);
      } else if (data.kind === "far") {
        if (!data.data) {
          failBroken("Station exterior worker sent a malformed far reply");
          return;
        }
        clearTimer(entry);
        active.delete(data.id);
        if (!active.size) hiddenAt = undefined;
        else touchAll(nowMs);
        entry.callbacks.onFar(data.data);
      } else if (data.kind === "assetError") {
        if (!Array.isArray(data.urls) || typeof data.message !== "string") {
          failBroken(
            "Station exterior worker sent a malformed assetError reply",
          );
          return;
        }
        clearTimer(entry);
        active.delete(data.id);
        if (!active.size) hiddenAt = undefined;
        if (entry.callbacks.onAssetError)
          entry.callbacks.onAssetError(data.urls, data.message, data.kit);
        else entry.callbacks.onError(data.message);
      } else if (data.kind === "error") {
        clearTimer(entry);
        active.delete(data.id);
        if (!active.size) hiddenAt = undefined;
        entry.callbacks.onError(
          typeof data.message === "string"
            ? data.message
            : "Station exterior worker error",
        );
      } else {
        failBroken("Station exterior worker sent an unexpected reply");
      }
    };
    created.onerror = (ev) => {
      if (disposed || worker !== created) return;
      const reason = ev?.message || "Station exterior worker error";
      if (!hasReplied && loadFailures < MAX_EXTERIOR_LOAD_RETRIES) {
        retryLoad(reason);
        return;
      }
      failBroken(reason);
    };
    created.onmessageerror = () => {
      if (disposed || worker !== created) return;
      failBroken("Station exterior worker message error");
    };
    return created;
  }

  return {
    get available() {
      return !disposed && !broken;
    },
    /** Checks active builds against `nowMs` so stalled workers fail over even when timers are throttled or simulated. */
    checkStalls,
    start(
      request: Omit<ExteriorWorkerRequest, "id">,
      callbacks: ExteriorWorkerCallbacks,
    ): (() => void) | undefined {
      const w = ensureWorker();
      if (!w) return undefined;
      const id = ++nextId;
      const nowMs = performance.now();
      const entry: ActiveBuild = {
        request,
        callbacks,
        lastProgressMs: nowMs,
      };
      active.set(id, entry);
      armTimer(id, entry, nowMs, true);
      try {
        w.postMessage({ kind: "build", request: { ...request, id } });
      } catch (err) {
        clearTimer(entry);
        active.delete(id);
        if (!active.size) hiddenAt = undefined;
        failBroken(
          err instanceof Error
            ? err.message
            : "Station exterior worker postMessage failed",
        );
        return undefined;
      }
      return () => {
        const cur = active.get(id);
        if (!cur) return;
        clearTimer(cur);
        active.delete(id);
        if (!active.size) hiddenAt = undefined;
        try {
          worker?.postMessage({ kind: "cancel", id });
        } catch {
          // Worker already broken or terminated; ignore cancel send failures.
        }
      };
    },
    dispose() {
      disposed = true;
      hiddenAt = undefined;
      if (typeof document !== "undefined")
        document.removeEventListener("visibilitychange", onVisibility);
      for (const entry of active.values()) clearTimer(entry);
      active.clear();
      worker?.terminate();
      worker = undefined;
    },
  };
}
export type ExteriorWorkerClient = ReturnType<
  typeof createExteriorWorkerClient
>;
