import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { PLACE_LOOKS } from "@sidereal/content/station-panels";
import {
  createSignAtlas,
  createWearTexture,
  drawSignAtlas,
  type SignMark,
} from "./atlas";

/** A canvas that draws nothing: only the places on the sheet matter here. */
const canvas = new Proxy(
  {},
  {
    get: (_canvas, name) =>
      name === "measureText"
        ? () => ({ width: 1 })
        : String(name).startsWith("create")
          ? () => ({ addColorStop() {} })
          : () => {},
    set: () => true,
  },
) as CanvasRenderingContext2D;

it("has room for every letter and mark, also those of the states", () => {
  const atlas = drawSignAtlas(canvas);
  const marks = Object.values(PLACE_LOOKS).map(({ mark }) => mark as SignMark);
  for (const mark of [...marks, "chevron", "run", "warn", "no-entry"] as const)
    expect([mark, atlas.mark(mark)?.length]).toEqual([mark, 4]);
});

it("uses RawTexture on WebGPU and keeps DynamicTexture on WebGL", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const origDoc = globalThis.document;
  const rgba = new Uint8ClampedArray(512 * 512 * 4).fill(255);
  const canvases: { width: number; height: number }[] = [];
  const fontListeners = new Set<() => void>();
  let fontsReady = false;
  const fakeCtx = new Proxy(
    {
      getImageData: () => ({ data: rgba }),
      measureText: () => ({ width: fontsReady ? undefined : 1 }),
    },
    {
      get: (target, name) =>
        name in target
          ? (target as Record<PropertyKey, unknown>)[name]
          : String(name).startsWith("create")
            ? () => ({ addColorStop() {} })
            : () => {},
      set: () => true,
    },
  );
  vi.stubGlobal("document", {
    fonts: {
      addEventListener: (_: string, fn: () => void) => fontListeners.add(fn),
      removeEventListener: (_: string, fn: () => void) =>
        fontListeners.delete(fn),
    },
    createElement: () => {
      const c = {
        width: 0,
        height: 0,
        getContext: () => fakeCtx,
      };
      canvases.push(c);
      return c;
    },
  });
  try {
    const glWear = createWearTexture(scene);
    expect(glWear).toBeInstanceOf(DynamicTexture);

    Object.defineProperty(engine, "isWebGPU", {
      value: true,
      configurable: true,
    });
    canvases.length = 0;
    const gpuWear = createWearTexture(scene);
    expect(gpuWear).toBeInstanceOf(RawTexture);
    expect(gpuWear.hasAlpha).toBe(true);
    expect(canvases.every((c) => c.width === 0 && c.height === 0)).toBe(true);
    expect(
      (gpuWear.getInternalTexture() as { _bufferView?: unknown } | null)
        ?._bufferView ?? null,
    ).toBeNull();

    const { texture: gpuAtlas } = createSignAtlas(scene, {
      letters: "AB",
      marks: ["solid"],
    });
    expect(gpuAtlas).toBeInstanceOf(RawTexture);
    expect(gpuAtlas.hasAlpha).toBe(true);
    expect(canvases.every((c) => c.width === 0 && c.height === 0)).toBe(true);
    expect(fontListeners.size).toBe(1);

    // Late font arrival repaints cleanly, detaches listeners, and frees the scratch canvas.
    fontsReady = true;
    const updateSpy = vi.spyOn(gpuAtlas as RawTexture, "update");
    for (const fn of [...fontListeners]) fn();
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(fontListeners.size).toBe(0);
    expect(canvases.every((c) => c.width === 0 && c.height === 0)).toBe(true);
    expect(
      (gpuAtlas.getInternalTexture() as { _bufferView?: unknown } | null)
        ?._bufferView ?? null,
    ).toBeNull();

    // Context restore repaints on demand without holding a recovery buffer.
    engine.onContextRestoredObservable.notifyObservers(engine);
    expect(updateSpy).toHaveBeenCalledTimes(2);
    expect(canvases.every((c) => c.width === 0 && c.height === 0)).toBe(true);
  } finally {
    vi.stubGlobal("document", origDoc);
    engine.dispose();
  }
});
