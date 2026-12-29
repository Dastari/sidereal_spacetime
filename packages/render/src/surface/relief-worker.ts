import { reliefLayer, reliefPictures, type Relief } from "./relief-file";

async function unpack(file: ArrayBuffer): Promise<Relief> {
  const { size, pictures } = reliefPictures(file),
    bytes = size * size * 4,
    layers = new Uint8Array(bytes * pictures.length),
    pen = new OffscreenCanvas(2 * size, 2 * size).getContext("2d", {
      willReadFrequently: true,
    })!;
  for (const [i, picture] of pictures.entries()) {
    // These are numbers, not colours: the browser must not correct them.
    const image = await createImageBitmap(
      new Blob([picture], { type: "image/webp" }),
      { colorSpaceConversion: "none", premultiplyAlpha: "none" },
    );
    pen.drawImage(image, 0, 0);
    image.close();
    const { data } = pen.getImageData(0, 0, 2 * size, 2 * size);
    reliefLayer(data, size, layers.subarray(i * bytes, (i + 1) * bytes));
  }
  return { size, layers };
}
self.onmessage = ({ data }: MessageEvent<ArrayBuffer>) =>
  unpack(data).then(
    (relief) => self.postMessage(relief, { transfer: [relief.layers.buffer] }),
    (error) => self.postMessage(String(error)),
  );
