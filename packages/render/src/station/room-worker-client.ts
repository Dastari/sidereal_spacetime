/**
 * Sends the number work of rooms to `room-worker.ts`. There is one worker for a
 * scene. When it cannot be had, breaks or falls silent, every job that waits is
 * handed back without a result and whoever asked does it here, from the same
 * drawings.
 */
import type { Scene } from "@babylonjs/core/scene";
import type { StationShape } from "./room-drawing";
import {
  roomJobSteps,
  type RoomJob,
  type RoomResult,
  type RoomStore,
} from "./room-job";
import type {
  RoomWorkerJob,
  RoomWorkerReply,
  RoomWorkerRequest,
} from "./room-worker";

export interface RoomTicket {
  /** With or without a result, there is nothing more to wait for. */
  readonly done: boolean;
  readonly result?: RoomResult;
  /** Nobody waits for it any more. */
  cancel(): void;
}
export interface RoomWorkerClient {
  /** False once it is of no use any more. */
  readonly alive: boolean;
  /** What has a lower `rank` is sent first. Undefined: there is no worker, or
   * it is not loaded yet. */
  start(job: RoomJob, rank: number): RoomTicket | undefined;
  /** Drawings and lightings that no job will use again. */
  forget(parts: readonly number[], lightings: readonly number[]): void;
  dispose(): void;
}

/** Jobs that the worker has at one time: one to do and one to go on with. */
const AT_ONCE = 2;
/** Shapes kept in the worker, bytes. Beyond that it starts anew. */
const SHAPE_BYTES = 48 * 1024 * 1024;
/** Silent for this long while somebody asks in every frame: it is broken. */
const SILENT_MS = 8_000;
/** One frame counts for no more than this: a page that slept did not wait. */
const FRAME_MS = 100;

interface Entry extends RoomTicket {
  id: number;
  job: RoomJob;
  rank: number;
  done: boolean;
  result?: RoomResult;
}

export function createRoomWorkerClient(
  makeWorker = () =>
    new Worker(new URL("./room-worker.ts", import.meta.url), {
      type: "module",
    }),
): RoomWorkerClient {
  let worker: Worker | undefined,
    ready = false,
    sequence = 0,
    silentMs = 0,
    asked = 0;
  const queue: Entry[] = [],
    flying = new Map<number, Entry>();
  /** What the worker has. */
  const parts = new Set<number>(),
    lightings = new Set<number>();
  let shapes = new WeakMap<
      StationShape["positions"],
      [StationShape, number][]
    >(),
    shapeBytes = 0,
    shapeCount = 0;

  function close() {
    worker?.terminate();
    worker = undefined;
    const left = [...flying.values(), ...queue.splice(0)];
    flying.clear();
    for (const entry of left) entry.done = true;
  }
  try {
    worker = makeWorker();
  } catch {
    worker = undefined;
  }
  if (worker) {
    worker.onmessage = ({ data }: MessageEvent<RoomWorkerReply>) => {
      if ("ready" in data) {
        ready = true;
        return;
      }
      const entry = flying.get(data.id);
      if (!entry) return;
      if ("error" in data) return close();
      flying.delete(data.id);
      silentMs = 0;
      entry.result = data.result;
      entry.done = true;
      pump();
    };
    worker.onerror = worker.onmessageerror = close;
  }

  /** Numbers of shapes, and those that the worker has not seen. */
  function shapeSender() {
    const fresh = shapeBytes > SHAPE_BYTES;
    if (fresh) {
      shapes = new WeakMap();
      shapeBytes = 0;
    }
    const sent: [number, StationShape][] = [],
      transfer: Transferable[] = [];
    const copy = (values: ArrayLike<number>) => {
      const data = Float64Array.from(values as number[]);
      transfer.push(data.buffer);
      shapeBytes += data.byteLength;
      return data;
    };
    return {
      ...{ fresh, sent, transfer },
      numberOf(shape: StationShape) {
        const { positions, normals, shades, tints, indices } = shape;
        let same = shapes.get(positions);
        if (!same) shapes.set(positions, (same = []));
        for (const [other, id] of same)
          if (
            other.indices === indices &&
            other.shades === shades &&
            other.normals === normals &&
            other.tints === tints
          )
            return id;
        const id = ++shapeCount,
          corners = Uint32Array.from(indices as number[]);
        same.push([shape, id]);
        transfer.push(corners.buffer);
        shapeBytes += corners.byteLength;
        sent.push([
          id,
          {
            positions: copy(positions),
            normals: copy(normals),
            shades: shades && copy(shades),
            tints: tints && copy(tints),
            indices: corners,
          },
        ]);
        return id;
      },
    };
  }
  function send({ id, job }: Entry) {
    const { fresh, sent, transfer, numberOf } = shapeSender();
    const message: RoomWorkerJob = {
      kind: "job",
      ...{ id, fresh, shapes: sent },
      turn: job.turn,
      tileM: job.tileM,
      groups: job.groups,
      lighting: lightings.has(job.lighting.id)
        ? { id: job.lighting.id }
        : job.lighting,
      parts: job.parts.map(({ id, said, shapes, once }) =>
        parts.has(id)
          ? { id, once }
          : { id, once, said, shapes: shapes.map(numberOf) },
      ),
    };
    lightings.add(job.lighting.id);
    for (const { id, once } of job.parts)
      if (once) parts.delete(id);
      else parts.add(id);
    worker!.postMessage(message satisfies RoomWorkerRequest, { transfer });
  }
  function pump() {
    while (worker && flying.size < AT_ONCE && queue.length) {
      const entry = queue.shift()!;
      flying.set(entry.id, entry);
      try {
        send(entry);
      } catch {
        close();
      }
    }
  }
  function waitMore() {
    const now = performance.now();
    silentMs += Math.min(FRAME_MS, now - asked);
    asked = now;
    if (silentMs > SILENT_MS) close();
  }

  return {
    get alive() {
      return !!worker;
    },
    start(job, rank) {
      if (!worker || !ready) return undefined;
      if (!flying.size) {
        silentMs = 0;
        asked = performance.now();
      }
      let done = false;
      const entry: Entry = {
        ...{ id: ++sequence, job, rank },
        get done() {
          if (!done) waitMore();
          return done;
        },
        set done(value) {
          done = value;
        },
        cancel() {
          done = true;
          const at = queue.indexOf(entry);
          if (at >= 0) queue.splice(at, 1);
        },
      };
      const later = queue.findIndex((other) => other.rank > rank);
      queue.splice(later < 0 ? queue.length : later, 0, entry);
      pump();
      return entry;
    },
    forget(oldParts, oldLightings) {
      const message = {
        kind: "forget",
        parts: oldParts.filter((id) => parts.delete(id)),
        lightings: oldLightings.filter((id) => lightings.delete(id)),
      } satisfies RoomWorkerRequest;
      if (message.parts.length || message.lightings.length)
        worker?.postMessage(message);
    },
    dispose: close,
  };
}

/** How the number work of a room goes on. */
export interface RoomPace {
  /** Where it is done; without one, here. */
  worker?: RoomWorkerClient;
  /** What is seen comes before what is only near. */
  rank: number;
  /** Nothing waits: all that is left is done here and now. */
  now?: boolean;
  /** It waits for the worker. More steps are of no use in this frame. */
  waits?: boolean;
}
export function* roomNumbers(
  job: RoomJob,
  pace: RoomPace,
  store: RoomStore,
): Generator<void, RoomResult> {
  const ticket = pace.now ? undefined : pace.worker?.start(job, pace.rank);
  if (ticket) {
    try {
      pace.waits = true;
      while (!pace.now && !ticket.done) yield;
      if (ticket.done && ticket.result) return ticket.result;
    } finally {
      pace.waits = false;
      ticket.cancel();
    }
  }
  return yield* roomJobSteps(job, store);
}

const clients = new WeakMap<Scene, RoomWorkerClient>();
/** The one of a scene; undefined where the platform has no workers. */
export function roomWorkerFor(scene: Scene) {
  let client = clients.get(scene);
  if (!client && typeof Worker !== "undefined" && !scene.isDisposed)
    setRoomWorker(scene, (client = createRoomWorkerClient()));
  return client;
}
/** For tests: another worker for a scene that has none yet. */
export function setRoomWorker(scene: Scene, client: RoomWorkerClient) {
  clients.set(scene, client);
  scene.onDisposeObservable.addOnce(() => client.dispose());
}
