import {
  layerBytes,
  reliefLayer,
  reliefPictures,
  shrinkLayer,
  type Relief,
} from "./relief-file";

interface Job {
  file: ArrayBuffer;
  size: number;
  count: number;
}
interface PickJob {
  kind: "pick";
  id: number;
  size: number;
  items: { index: number; picture: ArrayBuffer }[];
}
async function openPicture(picture: BlobPart, size: number) {
  // These are numbers, not colours: the browser must not correct them.
  const image = await createImageBitmap(
    new Blob([picture], { type: "image/webp" }),
    { colorSpaceConversion: "none", premultiplyAlpha: "none" },
  );
  if (image.width === 2 * size && image.height === 2 * size) return image;
  image.close();
  throw Error("A layer of the relief file has another size than its head says");
}
async function unpack({ file, size, count }: Job): Promise<Relief> {
  const pictures = reliefPictures(file, size, count);
  // Nothing large is made before the first picture turns out to be what the head promises.
  let image = await openPicture(pictures[0]!, size);
  const layers = pictures.map(() => new Uint8Array(layerBytes(size))),
    pen = new OffscreenCanvas(2 * size, 2 * size).getContext("2d", {
      willReadFrequently: true,
    })!;
  for (let i = 0; i < pictures.length; i++) {
    if (i) image = await openPicture(pictures[i]!, size);
    pen.drawImage(image, 0, 0);
    image.close();
    const { data } = pen.getImageData(0, 0, 2 * size, 2 * size);
    reliefLayer(data, size, layers[i]!);
    shrinkLayer(layers[i]!, size);
  }
  return { size, layers };
}
let cachedSize = 0,
  cachedPen: OffscreenCanvasRenderingContext2D | undefined;
async function unpackPick({ id, size, items }: PickJob) {
  if (!cachedPen || cachedSize !== size) {
    cachedSize = size;
    cachedPen = new OffscreenCanvas(2 * size, 2 * size).getContext("2d", {
      willReadFrequently: true,
    })!;
  }
  const results: { index: number; layer: Uint8Array<ArrayBuffer> }[] = [];
  for (const { index, picture } of items) {
    const image = await openPicture(picture, size);
    cachedPen.drawImage(image, 0, 0);
    image.close();
    const { data } = cachedPen.getImageData(0, 0, 2 * size, 2 * size),
      layer = new Uint8Array(layerBytes(size));
    reliefLayer(data, size, layer);
    shrinkLayer(layer, size);
    results.push({ index, layer });
  }
  return { kind: "pick" as const, id, results };
}
self.onmessage = ({ data }: MessageEvent<Job | PickJob>) => {
  if ("kind" in data && data.kind === "pick") {
    void unpackPick(data).then(
      (out) =>
        self.postMessage(out, {
          transfer: out.results.map(({ layer }) => layer.buffer),
        }),
      (error) =>
        self.postMessage({ kind: "pick", id: data.id, error: String(error) }),
    );
    return;
  }
  void unpack(data as Job).then(
    (relief) =>
      self.postMessage(relief, {
        transfer: relief.layers.map(({ buffer }) => buffer),
      }),
    (error) => self.postMessage(String(error)),
  );
};
