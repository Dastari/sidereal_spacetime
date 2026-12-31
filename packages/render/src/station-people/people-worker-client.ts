/**
 * Main-thread client for `people-worker.ts` (#3074).
 *
 * - Keeps one lazy module worker per desktop scene (never spawned on Low
 *   quality or coarse-pointer phones).
 * - Resolves every dispatched job through one `settle()` path exactly once:
 *   on `postMessage` throw, `onerror`, `onmessageerror`, `{ kind: "error" }`,
 *   or timeout, the job resolves `undefined` so the caller completes the exact
 *   same job on the main thread from its intact data.
 * - Pauses timeouts while `document.hidden` is true (matching
 *   `exterior-worker-client.ts`) and cleans up all listeners/observers on
 *   station exit or scene disposal.
 */
import type { Scene } from "@babylonjs/core/scene";
import { loadSimplifier, simplifyAttributeMesh } from "../mesh-simplify";
import {
  collectRawPartTransfers,
  mergeLivingPartsCore,
  mergeStillPartsCore,
  type RawPartInput,
  type SimplifyFn,
  type StillMergeJobInput,
} from "./body-merge-core";
import type {
  LivingBodyCacheEntry,
  StillBodyCacheEntry,
  WornSheetCache,
} from "./outfit-cache";
import { isLowPowerPeopleTier } from "./people-budget";
import type {
  PeopleWorkerRequest,
  PeopleWorkerResponse,
} from "./people-worker";
import {
  collectWornInputTransfers,
  runWearClothesCore,
  type WornClothesJobInput,
} from "./worn-clothes-core";

const WORKER_TIMEOUT_MS = 20_000;

const isTabHidden = () => typeof document !== "undefined" && !!document.hidden;

interface PendingJob {
  readonly id: number;
  readonly resolve: (value: unknown) => void;
  timer?: ReturnType<typeof setTimeout>;
  startedMs: number;
  settled: boolean;
}

/** Shared main-thread simplify function (identical rule to `people-worker.ts` and `screen-detail.ts`). */
export async function createMainThreadSimplify(): Promise<
  SimplifyFn | undefined
> {
  const tool = await loadSimplifier();
  if (!tool) return undefined;
  return (indices, positions, normals, colors, wanted) =>
    simplifyAttributeMesh(tool, indices, positions, normals, colors, wanted);
}

export interface PeopleWorkerClientOptions {
  createWorker?: () => Worker;
  timeoutMs?: number;
}

export function createPeopleWorkerClient(
  options: PeopleWorkerClientOptions = {},
) {
  const timeoutMs = options.timeoutMs ?? WORKER_TIMEOUT_MS;
  const makeWorker =
    options.createWorker ??
    (() =>
      new Worker(new URL("./people-worker.ts", import.meta.url), {
        type: "module",
      }));
  let worker: Worker | undefined;
  let broken = !options.createWorker && typeof Worker === "undefined";
  let disposed = false;
  let nextId = 1;
  let hiddenAt: number | undefined;
  const pending = new Map<number, PendingJob>();

  function clearTimer(job: PendingJob) {
    if (job.timer !== undefined) {
      clearTimeout(job.timer);
      job.timer = undefined;
    }
  }

  /** Single exit point: guarantees every pending job resolves at most once. */
  function settle(id: number, value: unknown) {
    const job = pending.get(id);
    if (!job || job.settled) return;
    job.settled = true;
    pending.delete(id);
    clearTimer(job);
    if (!pending.size) hiddenAt = undefined;
    job.resolve(value);
  }

  function armTimer(job: PendingJob, nowMs = performance.now()) {
    clearTimer(job);
    if (
      disposed ||
      job.settled ||
      timeoutMs <= 0 ||
      !Number.isFinite(timeoutMs)
    )
      return;
    if (isTabHidden()) {
      hiddenAt ??= nowMs;
      return;
    }
    const elapsed = Math.max(0, nowMs - job.startedMs);
    const waitMs = Math.max(1, timeoutMs - elapsed);
    job.timer = setTimeout(() => {
      job.timer = undefined;
      if (disposed || job.settled) return;
      if (syncVisibility()) return;
      if (performance.now() - job.startedMs >= timeoutMs) {
        failWorker();
      } else {
        armTimer(job);
      }
    }, waitMs);
  }

  function syncVisibility(nowMs = performance.now()): boolean {
    if (isTabHidden()) {
      if (pending.size && hiddenAt === undefined) {
        hiddenAt = nowMs;
        for (const job of pending.values()) clearTimer(job);
      }
      return true;
    }
    if (hiddenAt !== undefined) {
      const pausedMs = Math.max(0, nowMs - hiddenAt);
      hiddenAt = undefined;
      for (const job of pending.values()) {
        job.startedMs += pausedMs;
        armTimer(job, nowMs);
      }
    }
    return false;
  }

  const onVisibility = () => {
    if (!disposed && !broken) syncVisibility();
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
  }

  function failWorker() {
    broken = true;
    hiddenAt = undefined;
    worker?.terminate();
    worker = undefined;
    for (const id of [...pending.keys()]) settle(id, undefined);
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
    created.onmessage = ({ data }: MessageEvent<PeopleWorkerResponse>) => {
      if (disposed || worker !== created) return;
      if (!data || typeof data.id !== "number") return;
      if (data.kind === "error") {
        settle(data.id, undefined);
      } else {
        settle(data.id, data.result);
      }
    };
    created.onerror = () => {
      if (worker === created) failWorker();
    };
    created.onmessageerror = () => {
      if (worker === created) failWorker();
    };
    return created;
  }

  function dispatch<T>(
    buildMsg: (id: number) => PeopleWorkerRequest,
    transfer: Transferable[],
  ): Promise<T | undefined> {
    if (disposed) return Promise.resolve(undefined);
    const w = ensureWorker();
    if (!w) return Promise.resolve(undefined);
    const id = nextId++;
    return new Promise<T | undefined>((resolve) => {
      const job: PendingJob = {
        id,
        resolve: resolve as (v: unknown) => void,
        startedMs: performance.now(),
        settled: false,
      };
      pending.set(id, job);
      armTimer(job, job.startedMs);
      try {
        w.postMessage(buildMsg(id), transfer);
      } catch {
        // Leave `id` in `pending` so `failWorker()` resolves it cleanly via `settle`.
        failWorker();
      }
    });
  }

  return {
    get usesWorker() {
      return !broken && !disposed;
    },
    wear(
      input: WornClothesJobInput,
    ): Promise<readonly WornSheetCache[] | undefined> {
      const w = ensureWorker();
      if (!w) return Promise.resolve(runWearClothesCore(input));
      const transfer = collectWornInputTransfers(input);
      return dispatch<readonly WornSheetCache[]>(
        (id) => ({ id, kind: "wear", input }),
        transfer,
      );
    },
    mergeLiving(
      parts: readonly RawPartInput[],
    ): Promise<LivingBodyCacheEntry | undefined> {
      const w = ensureWorker();
      if (!w) return Promise.resolve(mergeLivingPartsCore(parts));
      const transfer = collectRawPartTransfers(parts);
      return dispatch<LivingBodyCacheEntry>(
        (id) => ({ id, kind: "mergeLiving", parts }),
        transfer,
      );
    },
    mergeStill(
      input: StillMergeJobInput,
    ): Promise<StillBodyCacheEntry | undefined> {
      const w = ensureWorker();
      if (!w) {
        return (async () => {
          const needsSimplify =
            input.farTriangles > 0 || (input.farShare ?? 0) > 0;
          const simplify = needsSimplify
            ? await createMainThreadSimplify()
            : undefined;
          return mergeStillPartsCore(input, simplify);
        })();
      }
      const transfer = collectRawPartTransfers(
        input.parts,
        input.facePlates,
        input.facePicture?.rgba,
      );
      return dispatch<StillBodyCacheEntry>(
        (id) => ({ id, kind: "mergeStill", input }),
        transfer,
      );
    },
    /** Cancels in-flight worker jobs (e.g. on tab hide) without marking the worker broken. */
    cancelPending() {
      hiddenAt = undefined;
      for (const id of [...pending.keys()]) settle(id, undefined);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      hiddenAt = undefined;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
      for (const id of [...pending.keys()]) settle(id, undefined);
      worker?.terminate();
      worker = undefined;
    },
  };
}

export type PeopleWorkerClient = ReturnType<typeof createPeopleWorkerClient>;

const sceneWorkers = new WeakMap<Scene, PeopleWorkerClient>();
const sceneWorkerFactories = new WeakMap<Scene, PeopleWorkerClientOptions>();
const disposeHooked = new WeakSet<Scene>();

/** Test hook: installs a custom worker factory/timeout for a scene. */
export function setScenePeopleWorkerOptions(
  scene: Scene,
  options?: PeopleWorkerClientOptions,
) {
  disposePeopleWorkerFor(scene);
  if (options) sceneWorkerFactories.set(scene, options);
  else sceneWorkerFactories.delete(scene);
}

/**
 * Returns the scene's people worker client, or `undefined` on Low quality /
 * coarse-pointer phones (unless a test explicitly injected a worker factory).
 */
export function peopleWorkerFor(
  scene: Scene | undefined,
): PeopleWorkerClient | undefined {
  if (!scene || scene.isDisposed) return undefined;
  const custom = sceneWorkerFactories.get(scene);
  if (!custom && isLowPowerPeopleTier(scene)) return undefined;
  let client = sceneWorkers.get(scene);
  if (!client) {
    client = createPeopleWorkerClient(custom);
    sceneWorkers.set(scene, client);
    if (!disposeHooked.has(scene)) {
      disposeHooked.add(scene);
      scene.onDisposeObservable.addOnce(() => {
        disposePeopleWorkerFor(scene);
      });
    }
  }
  return client;
}

/** Terminates the scene's worker and cleans up its listeners (called on station exit or scene disposal). */
export function disposePeopleWorkerFor(scene: Scene | undefined) {
  if (!scene) return;
  const client = sceneWorkers.get(scene);
  if (!client) return;
  sceneWorkers.delete(scene);
  client.dispose();
}
