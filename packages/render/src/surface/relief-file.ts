/** Reads the relief picture (#2969). `scripts/surface-relief/pack.py` writes the files. */
import { LAYERS } from "./relief-layers";

export interface Relief {
  size: number;
  /** All layers, one after the other, four bytes a point. */
  layers: Uint8Array<ArrayBuffer>;
}

export const RELIEF_VERSION = 1;
/** Bytes of all layers once they are unpacked. */
const unpacked = (size: number, count: number) => size * size * 4 * count;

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

export const RELIEF_URLS = {
  512: "/assets/surface/r001/relief-512.bin",
  256: "/assets/surface/r001/relief-256.bin",
} as const;

/** Nobody waits longer than this for a prettier surface, in milliseconds. */
export const RELIEF_WAIT = 15_000;

/** Fetched here, so that the download counts like every other; unpacked in a thread of its own. When `stop`
 * is called off, by the clock or because the world is gone, download and thread end at once. */
export const loadRelief = (
  size: keyof typeof RELIEF_URLS,
  stop?: AbortSignal,
) => loadLayers(RELIEF_URLS[size], size, LAYERS.length, stop);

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
    if (relief.size !== size || relief.layers.length !== unpacked(size, count))
      throw Error("The relief picture has the wrong length");
    return relief;
  } finally {
    stop?.removeEventListener("abort", give);
    worker.terminate();
  }
}
