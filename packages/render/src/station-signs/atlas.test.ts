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
  const fakeCtx = new Proxy(
    { getImageData: () => ({ data: rgba }) },
    {
      get: (target, name) =>
        name in target
          ? (target as Record<PropertyKey, unknown>)[name]
          : name === "measureText"
            ? () => ({ width: 1 })
            : String(name).startsWith("create")
              ? () => ({ addColorStop() {} })
              : () => {},
      set: () => true,
    },
  );
  vi.stubGlobal("document", {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => fakeCtx,
    }),
  });
  try {
    const glWear = createWearTexture(scene);
    expect(glWear).toBeInstanceOf(DynamicTexture);

    Object.defineProperty(engine, "isWebGPU", {
      value: true,
      configurable: true,
    });
    const gpuWear = createWearTexture(scene);
    expect(gpuWear).toBeInstanceOf(RawTexture);
    expect(gpuWear.hasAlpha).toBe(true);
    const { texture: gpuAtlas } = createSignAtlas(scene, {
      letters: "AB",
      marks: ["solid"],
    });
    expect(gpuAtlas).toBeInstanceOf(RawTexture);
    expect(gpuAtlas.hasAlpha).toBe(true);
  } finally {
    vi.stubGlobal("document", origDoc);
    engine.dispose();
  }
});
