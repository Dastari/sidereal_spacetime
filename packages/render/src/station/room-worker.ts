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
      /** All of before are not needed any more. */
      fresh: boolean;
      /** Of each shape its number, points and corners, and whether it has shades
       * and tints. */
      heads: Uint32Array;
      /** One after the other: positions, normals, shades, tints of each. */
      numbers: Float64Array;
      corners: Uint32Array;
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
    const { heads, numbers, corners } = data;
    let at = 0,
      first = 0;
    const take = (count: number) => numbers.subarray(at, (at += count));
    for (let i = 0; i < heads.length; i += 5) {
      const [id, points, count, shaded, tinted] = heads.subarray(
        i,
        i + 5,
      ) as unknown as [number, number, number, number, number];
      shapes.set(id, {
        id,
        positions: take(points * 3),
        normals: take(points * 3),
        shades: shaded ? take(points) : undefined,
        tints: tinted ? take(points * 3) : undefined,
        indices: corners.subarray(first, (first += count)),
      });
    }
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
