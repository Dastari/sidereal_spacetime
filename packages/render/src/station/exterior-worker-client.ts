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

/** Maximum time without any progress message for an active build before terminating the worker. */
export const WORKER_STALL_TIMEOUT_MS = 10_000;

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
  /** Milliseconds without progress before marking the worker broken and falling back. */
  timeoutMs?: number;
}

interface ActiveBuild {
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
  let nextId = 0;
  let disposed = false;
  const active = new Map<number, ActiveBuild>();

  function clearTimer(entry: ActiveBuild) {
    if (entry.timer !== undefined) {
      clearTimeout(entry.timer);
      entry.timer = undefined;
    }
  }

  function failAll(reason: string) {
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

  function armTimer(id: number, entry: ActiveBuild) {
    clearTimer(entry);
    entry.lastProgressMs = performance.now();
    if (timeoutMs <= 0 || !Number.isFinite(timeoutMs)) return;
    entry.timer = setTimeout(() => {
      if (disposed || !active.has(id)) return;
      failBroken("Station exterior worker timed out without progress");
    }, timeoutMs);
  }

  function ensureWorker(): Worker | undefined {
    if (disposed || broken) return undefined;
    if (worker) return worker;
    try {
      worker = makeWorker();
      worker.onmessage = ({ data }: MessageEvent<ExteriorWorkerMessage>) => {
        const entry = active.get(data.id);
        if (!entry) return;
        if (data.kind === "quickFar") {
          armTimer(data.id, entry);
          entry.callbacks.onQuickFar(data.data);
        } else if (data.kind === "near") {
          armTimer(data.id, entry);
          entry.callbacks.onNear(data.data);
        } else if (data.kind === "far") {
          clearTimer(entry);
          active.delete(data.id);
          entry.callbacks.onFar(data.data);
        } else if (data.kind === "assetError") {
          clearTimer(entry);
          active.delete(data.id);
          if (entry.callbacks.onAssetError)
            entry.callbacks.onAssetError(data.urls, data.message, data.kit);
          else entry.callbacks.onError(data.message);
        } else if (data.kind === "error") {
          clearTimer(entry);
          active.delete(data.id);
          entry.callbacks.onError(data.message);
        }
      };
      worker.onerror = (ev) => {
        failBroken(ev.message || "Station exterior worker error");
      };
      worker.onmessageerror = () => {
        failBroken("Station exterior worker message error");
      };
      return worker;
    } catch {
      broken = true;
      return undefined;
    }
  }

  return {
    get available() {
      return !disposed && !broken;
    },
    /** Checks active builds against `nowMs` so stalled workers fail over even when timers are throttled or simulated. */
    checkStalls(nowMs = performance.now()) {
      if (disposed || broken || timeoutMs <= 0 || !Number.isFinite(timeoutMs))
        return;
      for (const entry of active.values()) {
        if (nowMs - entry.lastProgressMs >= timeoutMs) {
          failBroken("Station exterior worker timed out without progress");
          return;
        }
      }
    },
    start(
      request: Omit<ExteriorWorkerRequest, "id">,
      callbacks: ExteriorWorkerCallbacks,
    ): (() => void) | undefined {
      const w = ensureWorker();
      if (!w) return undefined;
      const id = ++nextId;
      const entry: ActiveBuild = {
        callbacks,
        lastProgressMs: performance.now(),
      };
      active.set(id, entry);
      armTimer(id, entry);
      try {
        w.postMessage({ kind: "build", request: { ...request, id } });
      } catch (err) {
        clearTimer(entry);
        active.delete(id);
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
        try {
          worker?.postMessage({ kind: "cancel", id });
        } catch {
          // Worker already broken or terminated; ignore cancel send failures.
        }
      };
    },
    dispose() {
      disposed = true;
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
