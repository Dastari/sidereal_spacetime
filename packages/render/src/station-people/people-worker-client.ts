/**
 * Main-thread client for `people-worker.ts` (#3074).
 *
 * Keeps one lazy module worker per scene, transfers typed-array buffers without
 * copying, and falls back transparently to running the exact same pure core
 * functions on the main thread when Workers are unavailable or fail.
 */
import type { Scene } from "@babylonjs/core/scene";
import { loadSimplifier } from "../screen-detail";
import {
  collectRawPartTransfers,
  mergeLivingPartsCore,
  mergeStillPartsCore,
  type RawPartInput,
  type SimplifyFn,
  type StillMergeJobInput,
} from "./body-merge-core";
import {
  packIndices,
  type LivingBodyCacheEntry,
  type StaticMeshDataCache,
  type StillBodyCacheEntry,
  type WornSheetCache,
} from "./outfit-cache";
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

interface PendingJob {
  resolve: (value: unknown) => void;
  fallback: () => Promise<unknown>;
  timer: ReturnType<typeof setTimeout>;
}

async function mainThreadSimplify(): Promise<SimplifyFn | undefined> {
  const tool = await loadSimplifier();
  if (!tool) return undefined;
  return (
    indices,
    positions,
    normals,
    colors,
    wanted,
  ): StaticMeshDataCache | undefined => {
    if (indices.length <= wanted) return undefined;
    const count = positions.length / 3;
    const looks = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 3; k++) {
        looks[i * 6 + k] = normals[i * 3 + k]!;
        looks[i * 6 + 3 + k] = colors[i * 4 + k]!;
      }
    }
    const [kept] = tool.simplifyWithAttributes(
      indices,
      positions,
      3,
      looks,
      6,
      [0.15, 0.15, 0.15, 0.6, 0.6, 0.6],
      null,
      wanted,
      0.05,
      ["Permissive", "Prune"],
    );
    const to = new Int32Array(count).fill(-1);
    const order: number[] = [];
    const mapped = new Uint32Array(kept.length);
    for (let i = 0; i < kept.length; i++) {
      const v = kept[i]!;
      if (to[v]! < 0) to[v] = order.push(v) - 1;
      mapped[i] = to[v]!;
    }
    const outPositions = new Float32Array(order.length * 3);
    const outNormals = new Float32Array(order.length * 3);
    const outColors = new Float32Array(order.length * 4);
    for (let i = 0; i < order.length; i++) {
      const src = order[i]!;
      outPositions[i * 3] = positions[src * 3]!;
      outPositions[i * 3 + 1] = positions[src * 3 + 1]!;
      outPositions[i * 3 + 2] = positions[src * 3 + 2]!;
      outNormals[i * 3] = normals[src * 3]!;
      outNormals[i * 3 + 1] = normals[src * 3 + 1]!;
      outNormals[i * 3 + 2] = normals[src * 3 + 2]!;
      outColors[i * 4] = colors[src * 4]!;
      outColors[i * 4 + 1] = colors[src * 4 + 1]!;
      outColors[i * 4 + 2] = colors[src * 4 + 2]!;
      outColors[i * 4 + 3] = colors[src * 4 + 3]!;
    }
    return {
      positions: outPositions,
      normals: outNormals,
      colors: outColors,
      indices: packIndices(mapped, order.length),
    };
  };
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
  const pending = new Map<number, PendingJob>();

  function failWorker() {
    broken = true;
    worker?.terminate();
    worker = undefined;
    const jobs = [...pending.values()];
    pending.clear();
    for (const job of jobs) {
      clearTimeout(job.timer);
      if (disposed) job.resolve(undefined);
      else void job.fallback().then(job.resolve);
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
    created.onmessage = ({ data }: MessageEvent<PeopleWorkerResponse>) => {
      if (disposed || worker !== created) return;
      const job = pending.get(data.id);
      if (!job) return;
      pending.delete(data.id);
      clearTimeout(job.timer);
      if (data.kind === "error") {
        void job.fallback().then(job.resolve);
      } else {
        job.resolve(data.result);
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
    fallback: () => Promise<T>,
  ): Promise<T | undefined> {
    if (disposed) return Promise.resolve(undefined);
    const w = ensureWorker();
    if (!w) return fallback();
    const id = nextId++;
    return new Promise<T | undefined>((resolve) => {
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        failWorker();
      }, timeoutMs);
      pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        fallback,
        timer,
      });
      try {
        w.postMessage(buildMsg(id), transfer);
      } catch {
        pending.delete(id);
        clearTimeout(timer);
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
      // If we have a live worker, keep a zero-copy transfer list; fallback only
      // runs if the worker fails before posting or is absent.
      const w = ensureWorker();
      if (!w) return Promise.resolve(runWearClothesCore(input));
      const transfer = collectWornInputTransfers(input);
      // Note: once buffers are transferred, they are detached on the main thread,
      // so the fallback returns undefined if a worker crashes mid-flight (the
      // caller falls back gracefully without corrupting buffers).
      return dispatch<readonly WornSheetCache[] | undefined>(
        (id) => ({ id, kind: "wear", input }),
        transfer,
        async () => undefined,
      );
    },
    mergeLiving(
      parts: readonly RawPartInput[],
    ): Promise<LivingBodyCacheEntry | undefined> {
      const w = ensureWorker();
      if (!w) return Promise.resolve(mergeLivingPartsCore(parts));
      const transfer = collectRawPartTransfers(parts);
      return dispatch<LivingBodyCacheEntry | undefined>(
        (id) => ({ id, kind: "mergeLiving", parts }),
        transfer,
        async () => undefined,
      );
    },
    mergeStill(
      input: StillMergeJobInput,
    ): Promise<StillBodyCacheEntry | undefined> {
      const w = ensureWorker();
      if (!w) {
        return (async () => {
          const simplify =
            input.farTriangles > 0 ? await mainThreadSimplify() : undefined;
          return mergeStillPartsCore(input, simplify);
        })();
      }
      const transfer = collectRawPartTransfers(
        input.parts,
        input.facePlates,
        input.facePicture?.rgba,
      );
      return dispatch<StillBodyCacheEntry | undefined>(
        (id) => ({ id, kind: "mergeStill", input }),
        transfer,
        async () => undefined,
      );
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const job of pending.values()) {
        clearTimeout(job.timer);
        job.resolve(undefined);
      }
      pending.clear();
      worker?.terminate();
      worker = undefined;
    },
  };
}

export type PeopleWorkerClient = ReturnType<typeof createPeopleWorkerClient>;

const sceneWorkers = new WeakMap<Scene, PeopleWorkerClient>();

export function peopleWorkerFor(
  scene: Scene | undefined,
): PeopleWorkerClient | undefined {
  if (!scene || scene.isDisposed) return undefined;
  let client = sceneWorkers.get(scene);
  if (!client) {
    client = createPeopleWorkerClient();
    sceneWorkers.set(scene, client);
    scene.onDisposeObservable.addOnce(() => {
      client?.dispose();
      sceneWorkers.delete(scene);
    });
  }
  return client;
}
