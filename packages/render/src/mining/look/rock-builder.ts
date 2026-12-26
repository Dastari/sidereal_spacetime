import type { Scene } from "@babylonjs/core/scene";
import { runRockJob, type PackedRock, type RockJob } from "./job";

type Done = (rocks: (PackedRock | undefined)[]) => void;
interface Order {
  job: RockJob;
  /** The smallest goes first; asked again each time, for ships move. */
  rank: () => number;
  done: Done;
  stopped: boolean;
}
/** So many jobs are with the worker at once: few, so that a cut never waits behind a field. */
const AT_ONCE = 2;

/** Has rocks built in one worker, the most urgent first. Without workers, as in tests, it is done at once. */
export function createRockBuilder() {
  const waiting: Order[] = [],
    away = new Map<number, Order>();
  let worker: Worker | undefined,
    serial = 0,
    disposed = false;
  function start() {
    worker = new Worker(new URL("./rock-worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({
      data,
    }: MessageEvent<{
      id: number;
      rocks?: (PackedRock | undefined)[];
      error?: string;
    }>) => {
      const order = away.get(data.id);
      away.delete(data.id);
      if (data.error) console.warn("rock not built", data.error);
      if (order && !order.stopped) order.done(data.rocks ?? []);
      next();
    };
    worker.onerror = (event) => {
      // The rocks stay as they are; the next order starts a new one.
      console.warn("rock worker failed", event.message);
      worker?.terminate();
      worker = undefined;
      const lost = [...away.values()];
      away.clear();
      for (const order of lost) if (!order.stopped) order.done([]);
    };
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
      if (!worker) start();
      away.set(++serial, order!);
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
      const order: Order = { job, rank, done, stopped: false };
      waiting.push(order);
      next();
      return () => {
        order.stopped = true;
      };
    },
    get waiting() {
      return waiting.length + away.size;
    },
    dispose() {
      disposed = true;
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
    builders.set(scene, (builder = createRockBuilder()));
    scene.onDisposeObservable.addOnce(() => builder!.dispose());
  }
  return builder;
}
