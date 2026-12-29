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
async function unpack({ file, size, count }: Job): Promise<Relief> {
  const pictures = reliefPictures(file, size, count),
    // These are numbers, not colours: the browser must not correct them.
    open = async (picture: Uint8Array<ArrayBuffer>) => {
      const image = await createImageBitmap(
        new Blob([picture], { type: "image/webp" }),
        { colorSpaceConversion: "none", premultiplyAlpha: "none" },
      );
      if (image.width === 2 * size && image.height === 2 * size) return image;
      image.close();
      throw Error(
        "A layer of the relief file has another size than its head says",
      );
    };
  // Nothing large is made before the first picture turns out to be what the head promises.
  let image = await open(pictures[0]!);
  const layers = pictures.map(() => new Uint8Array(layerBytes(size))),
    pen = new OffscreenCanvas(2 * size, 2 * size).getContext("2d", {
      willReadFrequently: true,
    })!;
  for (let i = 0; i < pictures.length; i++) {
    if (i) image = await open(pictures[i]!);
    pen.drawImage(image, 0, 0);
    image.close();
    const { data } = pen.getImageData(0, 0, 2 * size, 2 * size);
    reliefLayer(data, size, layers[i]!);
    shrinkLayer(layers[i]!, size);
  }
  return { size, layers };
}
self.onmessage = ({ data }: MessageEvent<Job>) =>
  unpack(data).then(
    (relief) =>
      self.postMessage(relief, {
        transfer: relief.layers.map(({ buffer }) => buffer),
      }),
    (error) => self.postMessage(String(error)),
  );
