import { rockWork } from "../../interface-work";
import type { Scene } from "@babylonjs/core/scene";
import { runRockJob, type PackedRock, type RockJob } from "./job";

type Done = (rocks: (PackedRock | undefined)[]) => void;
interface Order {
  job: RockJob;
  /** The smallest goes first; asked again each time, for ships move. */
  rank: () => number;
  done: Done;
  /** When, in ms. */
  asked: number;
  /** When posted to the worker, in ms. */
  started: number;
  stopped: boolean;
}
/** So many jobs are with the worker at once: few, so that a cut never waits behind a field. */
const AT_ONCE = 2;
/** Maximum silence without any reply or heartbeat from an active rock worker before restarting it. */
export const ROCK_WORKER_STALL_TIMEOUT_MS = 60_000;
/** Maximum restarts of a silent rock worker before giving up without freezing the main thread. */
export const MAX_ROCK_WORKER_RETRIES = 2;

const isTabHidden = () => typeof document !== "undefined" && !!document.hidden;

/** Has rocks built in one worker, the most urgent first. Without workers, as in tests, it is done at once. */
export function createRockBuilder(scene?: Scene) {
  const waiting: Order[] = [],
    away = new Map<number, Order>(),
    /** Of the last jobs, in ms: in the worker, from the order to the picture, and of that in the page. */
    times: {
      kind: RockJob["kind"];
      parts: number;
      worker: number;
      whole: number;
      page: number;
    }[] = [];
  let worker: Worker | undefined,
    serial = 0,
    stalls = 0,
    unavailable = false,
    hiddenAt: number | undefined,
    stallTimer: ReturnType<typeof setTimeout> | undefined,
    disposed = false;
  function clearStallTimer() {
    if (stallTimer !== undefined) {
      clearTimeout(stallTimer);
      stallTimer = undefined;
    }
  }
  function syncVisibility(now = performance.now()): boolean {
    if (isTabHidden()) {
      if (away.size && hiddenAt === undefined) {
        hiddenAt = now;
        clearStallTimer();
      }
      return true;
    }
    if (hiddenAt !== undefined) {
      const pausedMs = Math.max(0, now - hiddenAt);
      hiddenAt = undefined;
      for (const order of away.values()) order.started += pausedMs;
      if (away.size) armStallTimer(now);
    }
    return false;
  }
  const onVisibility = () => {
    if (!disposed) syncVisibility();
  };
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", onVisibility);
  function armStallTimer(now = performance.now()) {
    clearStallTimer();
    if (disposed || !away.size) {
      hiddenAt = undefined;
      return;
    }
    if (isTabHidden()) {
      hiddenAt ??= now;
      return;
    }
    let oldest = now;
    for (const order of away.values())
      if (order.started < oldest) oldest = order.started;
    const waitMs = Math.max(
      1,
      ROCK_WORKER_STALL_TIMEOUT_MS - Math.max(0, now - oldest),
    );
    stallTimer = setTimeout(() => {
      stallTimer = undefined;
      checkStalls();
    }, waitMs);
  }
  function giveUp(reason: string) {
    console.warn("rock worker unavailable", reason);
    unavailable = true;
    hiddenAt = undefined;
    clearStallTimer();
    worker?.terminate();
    worker = undefined;
    const lost = [...away.values(), ...waiting.splice(0)];
    away.clear();
    for (const order of lost) if (!order.stopped && !disposed) order.done([]);
  }
  function checkStalls() {
    if (disposed || !away.size) {
      hiddenAt = undefined;
      return;
    }
    const now = performance.now();
    if (syncVisibility(now)) return;
    let stalled = false;
    for (const order of away.values()) {
      if (now - order.started >= ROCK_WORKER_STALL_TIMEOUT_MS) {
        stalled = true;
        break;
      }
    }
    if (!stalled) return;
    clearStallTimer();
    worker?.terminate();
    worker = undefined;
    if (stalls >= MAX_ROCK_WORKER_RETRIES) {
      giveUp("timed out without reply");
      return;
    }
    stalls++;
    console.warn(
      `rock worker stalled; restarting (${stalls}/${MAX_ROCK_WORKER_RETRIES})`,
    );
    const retry = [...away.values()];
    away.clear();
    for (const order of retry) if (!order.stopped) waiting.push(order);
    next();
  }
  function start(): boolean {
    try {
      worker = new Worker(new URL("./rock-worker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      unavailable = true;
      return false;
    }
    worker.onmessage = ({
      data,
    }: MessageEvent<{
      id: number;
      alive?: boolean;
      rocks?: (PackedRock | undefined)[];
      ms?: number;
      error?: string;
    }>) => {
      stalls = 0;
      const now = performance.now();
      syncVisibility(now);
      if (data.alive) {
        for (const active of away.values()) active.started = now;
        armStallTimer(now);
        return;
      }
      const order = away.get(data.id);
      away.delete(data.id);
      for (const active of away.values()) active.started = now;
      if (!away.size) {
        hiddenAt = undefined;
        clearStallTimer();
      } else armStallTimer(now);
      if (data.error) console.warn("rock not built", data.error);
      if (order && !order.stopped) order.done(data.rocks ?? []);
      if (order) {
        const { kind } = order.job;
        times.push({
          ...{ kind, parts: kind === "parts" ? order.job.parts.length : 1 },
          worker: data.ms ?? 0,
          whole: now - order.asked,
          page: performance.now() - now,
        });
        if (scene) rockWork.get(scene)?.(data.ms ?? 0, times.at(-1)!.page);
        if (times.length > 200) times.shift();
      }
      next();
    };
    worker.onerror = (event) => {
      // The rocks stay as they are; the next order starts a new one.
      console.warn("rock worker failed", event.message);
      hiddenAt = undefined;
      clearStallTimer();
      worker?.terminate();
      worker = undefined;
      const lost = [...away.values()];
      away.clear();
      for (const order of lost) if (!order.stopped) order.done([]);
    };
    return true;
  }
  function next() {
    while (!disposed && away.size < AT_ONCE && waiting.length) {
      let first = 0,
        least = Infinity;
      waiting.forEach((order, i) => {
        const rank = order.stopped ? -Infinity : order.rank();
        if (rank < least) [least, first] = [rank, i];
      });
      const [order] = waiting.splice(first, 1);
      if (order!.stopped) continue;
      if (!worker && !start()) {
        order!.done([]);
        const rest = waiting.splice(0);
        for (const pending of rest) if (!pending.stopped) pending.done([]);
        return;
      }
      const now = performance.now();
      order!.started = now;
      away.set(++serial, order!);
      armStallTimer(now);
      worker!.postMessage({ id: serial, job: order!.job });
    }
  }
  return {
    /** Answers what takes the order back. */
    build(job: RockJob, rank: () => number, done: Done): () => void {
      if (disposed) return () => {};
      if (typeof Worker === "undefined") {
        done(runRockJob(job));
        return () => {};
      }
      if (unavailable) {
        done([]);
        return () => {};
      }
      const order: Order = {
        ...{ job, rank, done, stopped: false },
        asked: performance.now(),
        started: 0,
      };
      waiting.push(order);
      next();
      return () => {
        order.stopped = true;
      };
    },
    checkStalls,
    get unavailable() {
      return unavailable;
    },
    times: times as readonly (typeof times)[number][],
    get waiting() {
      return waiting.length + away.size;
    },
    dispose() {
      disposed = true;
      hiddenAt = undefined;
      if (typeof document !== "undefined")
        document.removeEventListener("visibilitychange", onVisibility);
      clearStallTimer();
      waiting.length = 0;
      away.clear();
      worker?.terminate();
      worker = undefined;
    },
  };
}
export type RockBuilder = ReturnType<typeof createRockBuilder>;
const builders = new WeakMap<Scene, RockBuilder>();
/** One for all rocks of a scene. */
export function rockBuilderOf(scene: Scene): RockBuilder {
  let builder = builders.get(scene);
  if (!builder) {
    builders.set(scene, (builder = createRockBuilder(scene)));
    scene.onDisposeObservable.addOnce(() => builder!.dispose());
  }
  return builder;
}
