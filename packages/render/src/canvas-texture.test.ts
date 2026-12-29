import { expect, it, vi } from "vitest";
import { CanvasTexture } from "./canvas-texture";

it("skips zero-sized rects and clamps fractional partial uploads to canvas bounds", () => {
  const copyExternalImageToTexture = vi.fn();
  const update = vi.fn();
  const underlying = {};
  const texture = { _hardwareTexture: { underlyingResource: underlying } };
  const fake = Object.assign(Object.create(CanvasTexture.prototype), {
    sent: texture,
    getInternalTexture: () => texture,
    getContext: () => ({ canvas: { width: 200, height: 100 } }),
    _getEngine: () => ({
      isWebGPU: true,
      _device: { queue: { copyExternalImageToTexture } },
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
});
