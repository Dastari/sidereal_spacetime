import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import {
  createVoxelFace,
  loadRgbaImage,
  loadVoxelFaceAtlas,
} from "./voxel-face";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubDecodeEnvironment(
  options: {
    drawError?: Error;
    readbackError?: Error;
    pixels?: Uint8ClampedArray;
  } = {},
) {
  const close = vi.fn();
  const bitmap = { width: 16, height: 16, close };
  const pixels = options.pixels ?? new Uint8ClampedArray(16 * 16 * 4).fill(255);
  const drawImage = vi.fn(() => {
    if (options.drawError) throw options.drawError;
  });
  const getImageData = vi.fn(() => {
    if (options.readbackError) throw options.readbackError;
    return { data: pixels };
  });
  const createImageBitmapMock = vi.fn(async () => bitmap);
  class MockOffscreenCanvas {
    width: number;
    height: number;
    constructor(width: number, height: number) {
      this.width = width;
      this.height = height;
    }
    getContext() {
      return { drawImage, getImageData };
    }
  }
  const blob = new Blob([new Uint8Array([1, 2, 3])]);
  const atlas = {
    cellSize: 16,
    columns: 1,
    rows: 1,
    layers: {},
    expressions: {},
  };
  const fetchMock = vi.fn(async (url: string) => ({
    blob: async () => blob,
    json: async () => ({ ...atlas, url }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("createImageBitmap", createImageBitmapMock);
  vi.stubGlobal("OffscreenCanvas", MockOffscreenCanvas);
  return {
    close,
    bitmap,
    pixels,
    drawImage,
    getImageData,
    createImageBitmapMock,
    fetchMock,
  };
}

describe("voxel-face ImageBitmap lifecycle", () => {
  it("decodes PNG with straight alpha and closes ImageBitmap on success", async () => {
    const env = stubDecodeEnvironment();
    const image = await loadRgbaImage("/face.png");
    expect(image).toEqual({ width: 16, height: 16, data: env.pixels });
    expect(env.createImageBitmapMock).toHaveBeenCalledWith(expect.any(Blob), {
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
    });
    expect(env.drawImage).toHaveBeenCalledWith(env.bitmap, 0, 0);
    expect(env.getImageData).toHaveBeenCalledWith(0, 0, 16, 16);
    expect(env.close).toHaveBeenCalledTimes(1);
  });

  it("closes ImageBitmap when drawImage throws", async () => {
    const env = stubDecodeEnvironment({ drawError: new Error("draw failed") });
    await expect(loadRgbaImage("/face.png")).rejects.toThrow("draw failed");
    expect(env.close).toHaveBeenCalledTimes(1);
  });

  it("closes ImageBitmap when getImageData throws", async () => {
    const env = stubDecodeEnvironment({
      readbackError: new Error("readback failed"),
    });
    await expect(loadRgbaImage("/face.png")).rejects.toThrow("readback failed");
    expect(env.close).toHaveBeenCalledTimes(1);
  });

  it("loadVoxelFaceAtlas consolidates PNG decode and closes ImageBitmap on success and error", async () => {
    const ok = stubDecodeEnvironment();
    const loaded = await loadVoxelFaceAtlas("/face.json", "/face.png");
    expect(loaded.image).toEqual({ width: 16, height: 16, data: ok.pixels });
    expect(ok.close).toHaveBeenCalledTimes(1);

    const fail = stubDecodeEnvironment({
      readbackError: new Error("atlas readback failed"),
    });
    await expect(loadVoxelFaceAtlas("/face.json", "/face.png")).rejects.toThrow(
      "atlas readback failed",
    );
    expect(fail.close).toHaveBeenCalledTimes(1);
  });
});

it.each([
  [true, [3, 4, 1, 2]],
  [false, [1, 2, 3, 4]],
])(
  "keeps the drawn face for others to copy (flipped: %s)",
  (flipRows, want) => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    const face = createVoxelFace(scene, undefined, undefined, { flipRows });
    expect(face.pixels).toBeUndefined();
    let shade = 0;
    // Two by two pixels, numbered from the top left.
    face.setComposer(new PBRMaterial("face", scene), () =>
      Uint8Array.from({ length: 16 }, (_, i) => (i >> 2) + 1 + shade),
    );
    const reds = () => [0, 4, 8, 12].map((i) => face.pixels!.rgba[i]);
    expect(face.pixels!.size).toBe(2);
    expect(reds()).toEqual(want);
    shade = 10;
    face.setLook(1);
    expect(reds()).toEqual(want.map((v) => v + 10));
    face.dispose();
    scene.dispose();
    engine.dispose();
  },
);
