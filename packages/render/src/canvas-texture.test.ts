import { expect, it, vi } from "vitest";
import { CanvasTexture } from "./canvas-texture";

it("skips zero-sized rects and clamps fractional partial uploads to canvas bounds", () => {
  const copyExternalImageToTexture = vi.fn();
  const update = vi.fn();
  const underlying = { format: "rgba8unorm" };
  const writeTexture = vi.fn();
  const texture = { _hardwareTexture: { underlyingResource: underlying } };
  const fake = Object.assign(Object.create(CanvasTexture.prototype), {
    sent: texture,
    getInternalTexture: () => texture,
    getContext: () => ({ canvas: { width: 200, height: 100 } }),
    _getEngine: () => ({
      isWebGPU: true,
      _device: { queue: { copyExternalImageToTexture, writeTexture } },
    }),
    update,
  }) as CanvasTexture;

  fake.send({ x: 10, y: 10, w: 0, h: 20 });
  fake.send({ x: 10, y: 10, w: 20, h: -5 });
  fake.send({ x: 250, y: 10, w: 20, h: 20 });
  expect(copyExternalImageToTexture).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();

  fake.send({ x: 10.4, y: 20.6, w: 30.2, h: 15.7 });
  expect(copyExternalImageToTexture).toHaveBeenCalledTimes(1);
  expect(copyExternalImageToTexture).toHaveBeenCalledWith(
    {
      source: { width: 200, height: 100 },
      origin: { x: 10, y: 20 },
      flipY: true,
    },
    {
      texture: underlying,
      origin: { x: 10, y: 100 - 20 - 17 },
      premultipliedAlpha: false,
    },
    { width: 31, height: 17 },
  );

  // The small opaque inset is already bottom up. No GPU canvas copy.
  const bytes = new Uint8ClampedArray(12 * 4 * 4);
  fake.send({ x: 11, y: 32, w: 12, h: 4 }, bytes);
  expect(writeTexture).toHaveBeenCalledWith(
    { texture: underlying, origin: { x: 11, y: 64 } },
    bytes,
    { bytesPerRow: 48 },
    { width: 12, height: 4 },
  );
  expect(copyExternalImageToTexture).toHaveBeenCalledTimes(1);
});

it("uploads just the first marker to a fresh texture, bottom row first", () => {
  const writeTexture = vi.fn(),
    update = vi.fn();
  const texture = {
    isReady: false,
    _hardwareTexture: { underlyingResource: { format: "rgba8unorm" } },
  };
  const getImageData = vi.fn(() => ({
    data: new Uint8ClampedArray([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
  }));
  const fake = Object.assign(Object.create(CanvasTexture.prototype), {
    getInternalTexture: () => texture,
    getContext: () => ({
      canvas: { width: 3000, height: 1000 },
      getContextAttributes: () => ({ willReadFrequently: true }),
      getImageData,
    }),
    _getEngine: () => ({
      isWebGPU: true,
      _device: { queue: { writeTexture } },
    }),
    update,
  }) as CanvasTexture;
  fake.send({ x: 80, y: 65, w: 1, h: 3 });
  expect(update).not.toHaveBeenCalled();
  expect(texture.isReady).toBe(true);
  expect(getImageData).toHaveBeenCalledWith(80, 65, 1, 3);
  expect(writeTexture).toHaveBeenCalledWith(
    {
      texture: texture._hardwareTexture.underlyingResource,
      origin: { x: 80, y: 932 },
    },
    new Uint8ClampedArray([9, 10, 11, 12, 5, 6, 7, 8, 1, 2, 3, 4]),
    { bytesPerRow: 4 },
    { width: 1, height: 3 },
  );
});
