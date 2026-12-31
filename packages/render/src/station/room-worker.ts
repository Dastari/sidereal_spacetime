/** Works out the rooms of a station away from the main thread, one after the
 * other. What it keeps, and for how long, is up to `room-worker-client.ts`. */
import { finishSteps } from "../steps";
import type { StationShape } from "./room-drawing";
import {
  createRoomStore,
  roomJobSteps,
  type RoomJob,
  type RoomPart,
  type RoomResult,
} from "./room-job";

export interface RoomWorkerJob extends Omit<RoomJob, "parts"> {
  kind: "job";
  id: number;
  /** Those that are known here come without their drawing. The lamps and walls
   * of a lighting that is known are left out as well. */
  parts: readonly (Pick<RoomPart, "id" | "once"> &
    Partial<Pick<RoomPart, "said">> & { shapes?: Uint32Array })[];
}
export type RoomWorkerRequest =
  | RoomWorkerJob
  | {
      kind: "shapes";
      /** By their numbers. */
      shapes: readonly (readonly [number, StationShape])[];
      /** All of before are not needed any more. */
      fresh: boolean;
    }
  | {
      kind: "forget";
      parts: readonly number[];
      lightings: readonly number[];
    };
/** Number 0: it is loaded and waits for work. */
export type RoomWorkerReply = { id: number } & (
  { result: RoomResult } | { error: string } | { ready: true }
);

const store = createRoomStore(),
  shapes = new Map<number, StationShape>();

function work({ parts, ...job }: RoomWorkerJob) {
  return finishSteps(
    roomJobSteps(
      {
        ...job,
        parts: parts.map(({ shapes: used = [], ...part }) => ({
          ...(part as Pick<RoomPart, "id" | "once" | "said">),
          shapes: Array.from(used, (id) => shapes.get(id)!),
        })),
      },
      store,
    ),
  );
}

self.onmessage = ({ data }: MessageEvent<RoomWorkerRequest>) => {
  if (data.kind === "shapes") {
    if (data.fresh) shapes.clear();
    for (const [id, shape] of data.shapes) shapes.set(id, shape);
    return;
  }
  if (data.kind === "forget") {
    for (const id of data.parts) store.parts.delete(id);
    for (const id of data.lightings) store.grids.delete(id);
    return;
  }
  const { id } = data,
    reply = (message: RoomWorkerReply, transfer: Transferable[] = []) =>
      self.postMessage(message, { transfer });
  try {
    const result = work(data);
    reply(
      { id, result },
      result.groups
        .flat()
        .flatMap(({ channels, indices }) => [
          ...channels.map(({ data }) => data.buffer as ArrayBuffer),
          indices.buffer as ArrayBuffer,
        ]),
    );
  } catch (error) {
    reply({ id, error: error instanceof Error ? error.message : `${error}` });
  }
};
self.postMessage({ id: 0, ready: true } satisfies RoomWorkerReply);
