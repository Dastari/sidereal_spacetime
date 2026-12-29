/**
 * Main-thread client for `exterior-worker.ts`: keeps a single shared module
 * worker per scene/manager, routes 3-stage responses (`quickFar`, `near`, `far`),
 * supports cancellation, and falls back gracefully when Workers are absent.
 */
import type {
  ExteriorFarResult,
  ExteriorNearResult,
  ExteriorQuickFarResult,
  ExteriorWorkerMessage,
  ExteriorWorkerRequest,
} from "./exterior-build";

export interface ExteriorWorkerCallbacks {
  onQuickFar(data: ExteriorQuickFarResult): void;
  onNear(data: ExteriorNearResult): void;
  onFar(data: ExteriorFarResult): void;
  onError(message: string): void;
}

export function createExteriorWorkerClient() {
  let worker: Worker | undefined;
  let broken = typeof Worker === "undefined";
  let nextId = 0;
  let disposed = false;
  const active = new Map<number, ExteriorWorkerCallbacks>();

  function failAll(reason: string) {
    const pending = [...active.values()];
    active.clear();
    for (const cb of pending) cb.onError(reason);
  }

  function ensureWorker(): Worker | undefined {
    if (disposed || broken) return undefined;
    if (worker) return worker;
    try {
      worker = new Worker(new URL("./exterior-worker.ts", import.meta.url), {
        type: "module",
      });
      worker.onmessage = ({ data }: MessageEvent<ExteriorWorkerMessage>) => {
        const cb = active.get(data.id);
        if (!cb) return;
        if (data.kind === "quickFar") cb.onQuickFar(data.data);
        else if (data.kind === "near") cb.onNear(data.data);
        else if (data.kind === "far") {
          active.delete(data.id);
          cb.onFar(data.data);
        } else if (data.kind === "error") {
          active.delete(data.id);
          cb.onError(data.message);
        }
      };
      worker.onerror = (ev) => {
        broken = true;
        worker?.terminate();
        worker = undefined;
        failAll(ev.message || "Station exterior worker error");
      };
      worker.onmessageerror = () => {
        broken = true;
        worker?.terminate();
        worker = undefined;
        failAll("Station exterior worker message error");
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
    start(
      request: Omit<ExteriorWorkerRequest, "id">,
      callbacks: ExteriorWorkerCallbacks,
    ): (() => void) | undefined {
      const w = ensureWorker();
      if (!w) return undefined;
      const id = ++nextId;
      active.set(id, callbacks);
      w.postMessage({ kind: "build", request: { ...request, id } });
      return () => {
        if (!active.delete(id)) return;
        worker?.postMessage({ kind: "cancel", id });
      };
    },
    dispose() {
      disposed = true;
      active.clear();
      worker?.terminate();
      worker = undefined;
    },
  };
}
export type ExteriorWorkerClient = ReturnType<
  typeof createExteriorWorkerClient
>;
