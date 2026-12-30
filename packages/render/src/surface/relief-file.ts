/** Reads the relief picture (#2969). `scripts/surface-relief/pack.py` writes the files. */
import { LAYERS, MARKS } from "./relief-layers";

export interface Relief {
  size: number;
  /** Each layer by itself, four bytes a point: the picture, then the same at half its size and so on down to a point. */
  layers: Uint8Array<ArrayBuffer>[];
}

export const RELIEF_VERSION = 1;
/** What a graphics step downloads. The lowest one shows no fine relief, so it gets only the marks of use. */
export const RELIEF_FILES = {
  512: { url: "/assets/surface/r001/relief-512.bin", size: 512 },
  256: { url: "/assets/surface/r001/relief-256.bin", size: 256 },
  marks: { url: "/assets/surface/r001/marks-256.bin", size: 256 },
} as const;
export type ReliefFile = keyof typeof RELIEF_FILES;
export const layersIn = (file: ReliefFile) =>
  (file === "marks" ? MARKS : LAYERS).length;

/** The pictures in the file, one a layer. Throws before anything is made of it when the file has another layout,
 * another list of layers or another size than what was asked for, or when it is cut off. */
export function reliefPictures(
  file: ArrayBuffer,
  size: number,
  count: number = LAYERS.length,
) {
  const start = 12 + 4 * count;
  if (file.byteLength < start) throw Error("The relief file is cut off");
  const head = new DataView(file),
    number = (i: number) => head.getUint32(4 * i, true);
  if (number(0) !== RELIEF_VERSION)
    throw Error(
      `The relief file has layout ${number(0)}, not ${RELIEF_VERSION}`,
    );
  if (number(1) !== count)
    throw Error(`The relief file has ${number(1)} layers, not ${count}`);
  if (number(2) !== size)
    throw Error(`The relief file has size ${number(2)}, not ${size}`);
  const bytes = Array.from({ length: count }, (_, i) => number(3 + i));
  if (bytes.reduce((a, b) => a + b, start) !== file.byteLength)
    throw Error("The relief file is cut off");
  let at = start;
  return bytes.map((n) => new Uint8Array(file, (at += n) - n, n));
}

/** Puts the four grey tiles of a picture (r g above b a) back into one layer. */
export function reliefLayer(
  pixels: ArrayLike<number>,
  size: number,
  out: Uint8Array,
) {
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      for (let c = 0; c < 4; c++)
        out[(y * size + x) * 4 + c] =
          pixels[((y + (c >> 1) * size) * 2 * size + x + (c & 1) * size) * 4]!;
}

/** The bytes of a layer with all its smaller pictures. */
export const layerBytes = (size: number): number =>
  size * size * 4 + (size > 1 ? layerBytes(size / 2) : 0);

/** Writes the smaller pictures of a layer behind the first one. Made here, the graphics card needs not work them out. */
export function shrinkLayer(layer: Uint8Array, size: number) {
  for (let from = 0; size > 1; size /= 2) {
    const to = from + size * size * 4,
      half = size / 2;
    for (let y = 0; y < half; y++)
      for (let x = 0; x < half; x++) {
        const at = from + (y * size + x) * 8;
        for (let c = at; c < at + 4; c++)
          layer[to + (y * half + x) * 4 + c - at] =
            (layer[c]! +
              layer[c + 4]! +
              layer[c + size * 4]! +
              layer[c + size * 4 + 4]! +
              2) >>
            2;
      }
    from = to;
  }
}

/** Fetched here, so that the download counts like every other; unpacked in a thread of its own. When `stop`
 * is called off, because the world is gone, download and thread end at once. */
export const loadRelief = (name: ReliefFile, stop?: AbortSignal) =>
  loadLayers(
    RELIEF_FILES[name].url,
    RELIEF_FILES[name].size,
    layersIn(name),
    stop,
  );

/** The same for any file that is laid out like this one. */
export async function loadLayers(
  url: string,
  size: number,
  count: number,
  stop?: AbortSignal,
): Promise<Relief> {
  const response = await fetch(url, { signal: stop });
  if (!response.ok) throw Error(`No relief picture: ${response.status}`);
  const file = await response.arrayBuffer();
  stop?.throwIfAborted();
  const worker = new Worker(new URL("./relief-worker.ts", import.meta.url), {
    type: "module",
  });
  let give!: () => void;
  try {
    const relief = await new Promise<Relief>((done, failed) => {
      give = () => failed(stop!.reason);
      stop?.addEventListener("abort", give);
      worker.onmessage = ({ data }: MessageEvent<Relief | string>) =>
        typeof data === "string" ? failed(Error(data)) : done(data);
      worker.onerror = worker.onmessageerror = () =>
        failed(Error("The relief picture could not be unpacked"));
      worker.postMessage({ file, size, count }, [file]);
    });
    if (
      relief.size !== size ||
      relief.layers.length !== count ||
      relief.layers.some((layer) => layer.length !== layerBytes(size))
    )
      throw Error("The relief picture has the wrong length");
    return relief;
  } finally {
    stop?.removeEventListener("abort", give);
    worker.terminate();
  }
}

export interface LayerPack {
  readonly size: number;
  readonly count: number;
  decode(
    indices: readonly number[],
    stop?: AbortSignal,
  ): Promise<Map<number, Uint8Array<ArrayBuffer>>>;
  dispose(): void;
}

/** Downloads a packed layer file once, then decodes only the requested layers on demand in a worker. */
export async function openLayerPack(
  url: string,
  size: number,
  count: number,
  stop?: AbortSignal,
): Promise<LayerPack> {
  const response = await fetch(url, { signal: stop });
  if (!response.ok) throw Error(`No relief picture: ${response.status}`);
  const file = await response.arrayBuffer();
  stop?.throwIfAborted();
  const pictures = reliefPictures(file, size, count);
  let worker: Worker | undefined,
    disposed = false,
    nextId = 1;
  const pending = new Map<
    number,
    {
      done: (layers: Map<number, Uint8Array<ArrayBuffer>>) => void;
      failed: (error: unknown) => void;
    }
  >();
  const releaseIdleWorker = () => {
    if (pending.size === 0 && worker) {
      worker.terminate();
      worker = undefined;
    }
  };
  const ensureWorker = () => {
    if (worker) return worker;
    worker = new Worker(new URL("./relief-worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({
      data,
    }: MessageEvent<{
      kind: "pick";
      id: number;
      error?: string;
      results?: { index: number; layer: Uint8Array<ArrayBuffer> }[];
    }>) => {
      const job = pending.get(data.id);
      if (!job) {
        releaseIdleWorker();
        return;
      }
      pending.delete(data.id);
      releaseIdleWorker();
      if (data.error || !data.results) {
        job.failed(Error(data.error ?? "Layer decode failed"));
        return;
      }
      const out = new Map<number, Uint8Array<ArrayBuffer>>();
      for (const { index, layer } of data.results) {
        if (layer.length !== layerBytes(size)) {
          job.failed(Error("The relief picture has the wrong length"));
          return;
        }
        out.set(index, layer);
      }
      job.done(out);
    };
    worker.onerror = worker.onmessageerror = () => {
      for (const job of pending.values())
        job.failed(Error("The relief picture could not be unpacked"));
      pending.clear();
      worker?.terminate();
      worker = undefined;
    };
    return worker;
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const job of pending.values())
      job.failed(new DOMException("Aborted", "AbortError"));
    pending.clear();
    worker?.terminate();
    worker = undefined;
  };
  stop?.addEventListener("abort", dispose, { once: true });
  return {
    size,
    count,
    decode(indices, signal) {
      if (disposed || signal?.aborted)
        return Promise.reject(
          signal?.reason ?? new DOMException("Aborted", "AbortError"),
        );
      const unique = [...new Set(indices)].filter((i) => i >= 0 && i < count);
      if (!unique.length) return Promise.resolve(new Map());
      const id = nextId++,
        items = unique.map((index) => ({
          index,
          picture: pictures[index]!.slice().buffer,
        })),
        w = ensureWorker();
      return new Promise((done, failed) => {
        const onAbort = () => {
          pending.delete(id);
          releaseIdleWorker();
          failed(signal!.reason);
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        pending.set(id, {
          done: (layers) => {
            signal?.removeEventListener("abort", onAbort);
            done(layers);
          },
          failed: (error) => {
            signal?.removeEventListener("abort", onAbort);
            failed(error);
          },
        });
        w.postMessage(
          { kind: "pick", id, size, items },
          items.map(({ picture }) => picture),
        );
      });
    },
    dispose,
  };
}
