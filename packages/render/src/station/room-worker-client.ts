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
  /** Loaded and at work. */
  readonly ready: boolean;
  /** Sends the shapes of a job in small steps, before it. */
  share(job: RoomJob): Generator<void, void>;
  /** What has a lower rank is sent first; that may still change while it waits.
   * Undefined: there is no worker, or it is not loaded yet. */
  start(job: RoomJob, pace: Pick<RoomPace, "rank">): RoomTicket | undefined;
  /** Drawings and lightings that no job will use again. */
  forget(parts: readonly number[], lightings: readonly number[]): void;
  dispose(): void;
}

/** Jobs that the worker has at one time: one to do and one to go on with. */
const AT_ONCE = 2;
/** Shapes kept in the worker, bytes. Beyond that it starts anew. */
const SHAPE_BYTES = 48 * 1024 * 1024;
/** Of new shapes, sent in one step. */
const PARCEL_POINTS = 1_500;
/** Silent for this long while somebody asks in every frame: it is broken. */
const SILENT_MS = 8_000;
/** One frame counts for no more than this: a page that slept did not wait. */
const FRAME_MS = 100;

interface Entry extends RoomTicket {
  id: number;
  job: RoomJob;
  pace: Pick<RoomPace, "rank">;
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
    lightings = new Set<number>(),
    shapes = new Set<number>();
  let shapeBytes = 0;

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

  const post = (message: RoomWorkerRequest, transfer: Transferable[] = []) =>
    worker?.postMessage(message, { transfer });
  /** Shapes that the worker has not seen, on their way to it. */
  let parcel: StationShape[] = [],
    parcelPoints = 0,
    fresh = false;
  function postShapes() {
    if (!parcel.length) return;
    const heads = new Uint32Array(parcel.length * 5);
    let count = 0,
      last = 0;
    for (const [i, shape] of parcel.entries()) {
      const { id, positions, shades, tints, indices } = shape,
        points = positions.length / 3;
      heads.set(
        [id, points, indices.length, Number(!!shades), Number(!!tints)],
        i * 5,
      );
      count += points * (6 + Number(!!shades) + 3 * Number(!!tints));
      last += indices.length;
    }
    const numbers = new Float64Array(count),
      corners = new Uint32Array(last);
    count = last = 0;
    for (const shape of parcel) {
      for (const kind of ["positions", "normals", "shades", "tints"] as const) {
        const values = shape[kind];
        if (!values) continue;
        numbers.set(values, count);
        count += values.length;
      }
      corners.set(shape.indices, last);
      last += shape.indices.length;
    }
    shapeBytes += numbers.byteLength + corners.byteLength;
    post({ kind: "shapes", fresh, heads, numbers, corners }, [
      heads.buffer,
      numbers.buffer,
      corners.buffer,
    ]);
    [parcel, parcelPoints, fresh] = [[], 0, false];
  }
  /** Puts a shape that is new on its way. */
  function share(shape: StationShape) {
    if (shapes.has(shape.id)) return;
    shapes.add(shape.id);
    parcel.push(shape);
    parcelPoints += shape.positions.length / 3;
  }
  function send({ id, job }: Entry) {
    const message: RoomWorkerJob = {
      ...{ kind: "job", id },
      turn: job.turn,
      tileM: job.tileM,
      groups: job.groups,
      lighting: lightings.has(job.lighting.id)
        ? { ...job.lighting, lamps: new Float64Array(), walls: [] }
        : job.lighting,
      parts: job.parts.map(({ id, said, shapes, once }) =>
        parts.has(id)
          ? { id, once }
          : {
              ...{ id, once, said },
              shapes: Uint32Array.from(shapes, (shape) => {
                share(shape);
                return shape.id;
              }),
            },
      ),
    };
    lightings.add(job.lighting.id);
    for (const { id, once } of job.parts)
      if (once) parts.delete(id);
      else parts.add(id);
    postShapes();
    post(message);
  }
  function pump() {
    while (worker && flying.size < AT_ONCE && queue.length) {
      const first = queue.reduce((a, b) => (b.pace.rank < a.pace.rank ? b : a)),
        [entry] = queue.splice(queue.indexOf(first), 1) as [Entry];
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
    get ready() {
      return !!worker && ready;
    },
    *share(job) {
      if (!worker || !ready) return;
      if (shapeBytes > SHAPE_BYTES) {
        shapes.clear();
        shapeBytes = 0;
        [parcel, parcelPoints, fresh] = [[], 0, true];
      }
      for (const part of job.parts) {
        if (parts.has(part.id)) continue;
        for (const shape of part.shapes) {
          share(shape);
          if (parcelPoints < PARCEL_POINTS) continue;
          postShapes();
          yield;
        }
      }
      postShapes();
    },
    start(job, pace) {
      if (!worker || !ready) return undefined;
      if (!flying.size) {
        silentMs = 0;
        asked = performance.now();
      }
      let done = false;
      const entry: Entry = {
        ...{ id: ++sequence, job, pace },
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
      queue.push(entry);
      pump();
      return entry;
    },
    forget(oldParts, oldLightings) {
      const message = {
        kind: "forget" as const,
        parts: oldParts.filter((id) => parts.delete(id)),
        lightings: oldLightings.filter((id) => lightings.delete(id)),
      };
      if (message.parts.length || message.lightings.length) post(message);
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
  /** Somebody looks at where it is missing: rather than only wait, the same is
   * begun here as well, and what is ready first is used. */
  helps?: boolean;
}
export function* roomNumbers(
  job: RoomJob,
  pace: RoomPace,
  store: RoomStore,
): Generator<void, RoomResult> {
  const { worker } = pace,
    here = roomJobSteps(job, store);
  let ticket: RoomTicket | undefined;
  if (worker && !pace.now) {
    yield* worker.share(job);
    ticket = worker.start(job, pace);
  }
  if (ticket) {
    try {
      pace.waits = true;
      while (!pace.now && !ticket.done) {
        if (pace.helps) {
          const { done, value } = here.next();
          if (done) return value;
        }
        yield;
      }
      if (ticket.done && ticket.result) return ticket.result;
    } finally {
      pace.waits = false;
      ticket.cancel();
    }
  }
  return yield* here;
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
