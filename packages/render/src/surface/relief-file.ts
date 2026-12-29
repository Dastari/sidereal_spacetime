/** Reads the relief picture (#2969). `scripts/surface-relief/pack.py` writes the files. */
import { LAYERS } from "./relief-layers";

export interface Relief {
  size: number;
  /** All layers, one after the other, four bytes a point. */
  layers: Uint8Array<ArrayBuffer>;
}

/** The pictures in the file, one a layer. Throws if it was made for another list of layers. */
export function reliefPictures(file: ArrayBuffer) {
  const head = new DataView(file),
    count = head.getUint32(0, true),
    size = head.getUint32(4, true);
  if (count !== LAYERS.length)
    throw Error(`The relief file has ${count} layers, not ${LAYERS.length}`);
  let at = 8 + 4 * count;
  const pictures = Array.from({ length: count }, (_, i) => {
    const bytes = head.getUint32(8 + 4 * i, true);
    at += bytes;
    return new Uint8Array(file, at - bytes, bytes);
  });
  return { size, pictures };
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

/** Fetched here, so that the download counts like every other; unpacked in a thread of its own. */
export async function loadRelief(size: keyof typeof RELIEF_URLS) {
  const response = await fetch(RELIEF_URLS[size]);
  if (!response.ok) throw Error(`No relief picture: ${response.status}`);
  const file = await response.arrayBuffer(),
    worker = new Worker(new URL("./relief-worker.ts", import.meta.url), {
      type: "module",
    });
  try {
    return await new Promise<Relief>((done, failed) => {
      worker.onmessage = ({ data }: MessageEvent<Relief | string>) =>
        typeof data === "string" ? failed(Error(data)) : done(data);
      worker.onerror = worker.onmessageerror = () =>
        failed(Error("The relief picture could not be unpacked"));
      worker.postMessage(file, [file]);
    });
  } finally {
    worker.terminate();
  }
}
