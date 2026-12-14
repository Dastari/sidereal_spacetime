export interface PlanetBuildSchedulerOptions {
  /** Conservative spare-frame-time budget in ms for executing additional fast
   * continuations queued via `schedule(...)` (default 4 ms). At least one queued
   * step always runs per animation frame regardless of duration. */
  frameBudgetMs?: number;
  /** Monotonic millisecond clock (defaults to `performance.now`). */
  now?: () => number;
}

export interface PlanetBuildScheduleOptions {
  /** Higher priority runs first (default 0; FIFO within equal priority). */
  priority?: number;
  /** Optional AbortSignal to evict the queued continuation immediately without burning a frame. */
  signal?: AbortSignal;
}

export interface ScheduledPlanetBuildHandle<T = void> {
  promise: Promise<T | undefined>;
  /** Cancel and evict from the queue immediately without burning a frame. */
  cancel(): boolean;
}

interface QueueEntry {
  priority: number;
  seq: number;
  cancelled: boolean;
  hasTask: boolean;
  run: () => void;
  cancelResolve: () => void;
  cleanup: () => void;
}

const DEFAULT_FRAME_BUDGET_MS = 4;

/** Prioritized, cancellable, time-budgeted upload/compile continuation scheduler.
 * Backwards-compatible `next()` admits one continuation per frame in priority order;
 * `schedule(task, opts)` drains additional fast continuations within `frameBudgetMs`. */
export function createPlanetBuildScheduler(
  options: PlanetBuildSchedulerOptions = {},
) {
  const frameBudgetMs = Math.max(
    0,
    options.frameBudgetMs ?? DEFAULT_FRAME_BUDGET_MS,
  );
  const now = options.now ?? (() => performance.now());
  // Stored in ascending priority, descending seq order so `queue.pop()` yields
  // the highest-priority, earliest-enqueued continuation in O(1).
  const queue: QueueEntry[] = [];
  let frame: number | undefined,
    seq = 0,
    disposed = false;

  function insert(entry: QueueEntry) {
    let idx = queue.length;
    while (idx > 0) {
      const prev = queue[idx - 1];
      if (
        prev.priority < entry.priority ||
        (prev.priority === entry.priority && prev.seq > entry.seq)
      )
        break;
      idx--;
    }
    queue.splice(idx, 0, entry);
  }

  function remove(entry: QueueEntry): boolean {
    if (entry.cancelled) return false;
    entry.cancelled = true;
    entry.cleanup();
    const idx = queue.indexOf(entry);
    if (idx < 0) return false;
    queue.splice(idx, 1);
    if (queue.length === 0 && frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
    }
    entry.cancelResolve();
    return true;
  }

  function scheduleFrame() {
    if (frame !== undefined || !queue.length || disposed) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      if (disposed || !queue.length) return;
      const frameStart = now();
      let ran = 0;
      while (!disposed && queue.length > 0) {
        const top = queue[queue.length - 1];
        if (ran > 0) {
          if (!top.hasTask) break;
          if (now() - frameStart >= frameBudgetMs) break;
        }
        const entry = queue.pop()!;
        if (entry.cancelled) continue;
        entry.cancelled = true;
        entry.cleanup();
        entry.run();
        ran++;
        // Bare `next()` continuations run asynchronously in a microtask outside
        // this timing loop, so stop after admitting one to preserve frame pacing.
        if (!entry.hasTask) break;
      }
      scheduleFrame();
    });
  }

  function enqueue<T>(
    task: (() => T) | undefined,
    opts?: PlanetBuildScheduleOptions,
  ): ScheduledPlanetBuildHandle<T> {
    if (disposed || opts?.signal?.aborted) {
      return {
        promise: Promise.resolve(undefined),
        cancel: () => false,
      };
    }
    const priority = opts?.priority ?? 0;
    const signal = opts?.signal;
    let entry!: QueueEntry;
    const promise = new Promise<T | undefined>((resolve, reject) => {
      const onAbort = () => {
        remove(entry);
      };
      entry = {
        priority,
        seq: ++seq,
        cancelled: false,
        hasTask: task !== undefined,
        run() {
          if (!task) {
            resolve(undefined);
            return;
          }
          try {
            resolve(task());
          } catch (error) {
            reject(error);
          }
        },
        cancelResolve() {
          resolve(undefined);
        },
        cleanup() {
          signal?.removeEventListener("abort", onAbort);
        },
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      insert(entry);
      scheduleFrame();
    });
    return {
      promise,
      cancel: () => remove(entry),
    };
  }

  return {
    next: (opts?: PlanetBuildScheduleOptions): Promise<void> =>
      enqueue<void>(undefined, opts).promise as Promise<void>,
    schedule: <T>(
      task: () => T,
      opts?: PlanetBuildScheduleOptions,
    ): ScheduledPlanetBuildHandle<T> => enqueue(task, opts),
    pending: () => queue.length,
    dispose() {
      disposed = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      for (const entry of queue.splice(0)) {
        if (entry.cancelled) continue;
        entry.cancelled = true;
        entry.cleanup();
        entry.cancelResolve();
      }
    },
  };
}
