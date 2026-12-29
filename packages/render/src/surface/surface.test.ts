import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  HIT_MATERIAL,
  SURFACE_MATERIALS,
  surfaceRow,
} from "@sidereal/content/surface-materials";
import { BEFORE_LIGHTS, FUNCTIONS, readers, surfaceCode } from "./surface-code";
import { joinSurfaces } from "./join-surfaces";
import { wearMap, WEAR_SIZE } from "@sidereal/content/surface-wear";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { reliefLayers } from "../../../../scripts/surface-relief/draw";
import { LAYERS } from "./relief-layers";
import { reliefLayer, reliefPictures } from "./relief-file";
import { surfaceSystem, surfacesWanted } from "./surface-system";
import {
  SURFACE_COLOUR_PLACES,
  SURFACE_PARTS,
  SurfaceStore,
  surfaceTable,
} from "./surface-plugin";
import { startStudioPrefilter } from "../studio-prefilter";

const square = (z: number, size = 1) => ({
  positions: [0, 0, z, size, 0, z, size, 0, z + size, 0, 0, z + size],
  normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
  indices: [0, 1, 2, 0, 2, 3],
});

describe("one material system", () => {
  it("has a surface for every hit effect of today, and rust only on iron", () => {
    for (const [hit, id] of Object.entries(HIT_MATERIAL))
      if (hit !== "shield") expect(surfaceRow(id!)).toBeGreaterThanOrEqual(0);
    const rusty = SURFACE_MATERIALS.filter((m) => m.rust > 0).map((m) => m.id);
    expect(rusty).toEqual([
      "enamel",
      "steel",
      "casting",
      "deckplate",
      "grating",
    ]);
    expect(new Set(SURFACE_MATERIALS.map((m) => m.id)).size).toBe(
      SURFACE_MATERIALS.length,
    );
    expect(surfaceTable()).toHaveLength(SURFACE_MATERIALS.length * 32);
  });

  it("turns one text into both shader languages and leaves nothing of the dialect behind", () => {
    for (const gpu of [false, true]) {
      const code = readers(gpu) + surfaceCode(FUNCTIONS + BEFORE_LIGHTS, gpu);
      expect(code).not.toMatch(
        /\b(F|I|V[234]) \w|\b(FN|FETCH|SAMPLE|LOOP|DDX|DDY|IN)\b|\bV[234]\(/,
      );
      expect(code.split("{").length).toBe(code.split("}").length);
      expect(code).toMatch(
        gpu
          ? /fn surfRow\(column: i32, row: i32\) -> vec4f/
          : /vec4 surfRow\(int column, int row\)/,
      );
      if (gpu)
        expect(code).not.toMatch(/\bfloat\b|\bvec[234]\(|dFdx|texelFetch/);
    }
  });

  it("joins shapes of different colours and finds plates and bevels", () => {
    const bevel = {
      positions: [0, 0, 0, 1, 0, 0, 1, 0.02, -0.02, 0, 0.02, -0.02],
      normals: Array.from({ length: 4 }, () => [0, 0.7071, 0.7071]).flat(),
      indices: [0, 1, 2, 0, 2, 3],
    };
    const out = joinSurfaces([
      { ...square(0), material: 3, first: 5, second: 6, part: 9 },
      { ...square(4, 2), material: 4, first: 7, second: 7, part: 10, paint: 1 },
      { ...bevel, material: 3, first: 5, second: 5, part: 9 },
    ]);
    expect(out.indices).toHaveLength(18);
    expect(out.positions).toHaveLength(36);
    expect([...out.keys.slice(0, 4)]).toEqual([3, 5, 6, 0]);
    expect([...out.plates.slice(16, 20)]).toEqual([0, 4, 2, 6]);
    expect([...out.parts.slice(8, 10)]).toEqual([10, 1]);
    expect(out.keys[35]).toBe(255);
  });

  it("draws relief that repeats without a seam", () => {
    const size = 64,
      all = reliefLayers(size),
      step = (layer: number, x: number, x2: number) => {
        let sum = 0;
        for (let y = 0; y < size; y++) {
          const at = (layer * size + y) * size;
          sum += Math.abs(all[(at + x) * 4 + 2]! - all[(at + x2) * 4 + 2]!);
        }
        return sum / size;
      };
    for (let layer = 0; layer < LAYERS.length; layer++) {
      let inside = 0;
      for (let x = 0; x < size - 1; x++)
        inside = Math.max(inside, step(layer, x, x + 1));
      expect(step(layer, size - 1, 0), LAYERS[layer]).toBeLessThanOrEqual(
        inside * 1.6 + 2,
      );
    }
  });

  it("reads the files the game gets, layer by layer", () => {
    for (const size of [512, 256]) {
      const file = readFileSync(
          new URL(
            `../../../../assets/runtime/surface/r001/relief-${size}.bin`,
            import.meta.url,
          ),
        ),
        bytes = new Uint8Array(file).buffer,
        pictures = reliefPictures(bytes, size);
      expect(
        pictures.every(
          (p) => String.fromCharCode(...p.slice(8, 12)) === "WEBP",
        ),
      ).toBe(true);
      const last = pictures.at(-1)!;
      expect(last.byteOffset + last.byteLength).toBe(bytes.byteLength);
      // A wrong head is found before anything is made of it.
      const wrong = (place: number, value: number) => {
        const copy = bytes.slice(0);
        new DataView(copy).setUint32(place * 4, value, true);
        return () => reliefPictures(copy, size);
      };
      expect(wrong(0, 2)).toThrow("layout 2");
      expect(wrong(1, 20)).toThrow("20 layers");
      expect(wrong(2, 128)).toThrow("size 128");
      expect(wrong(3, 5)).toThrow("cut off");
      expect(() => reliefPictures(bytes.slice(0, -1), size)).toThrow("cut off");
      expect(() => reliefPictures(bytes.slice(0, 7), size)).toThrow("cut off");
    }
    // Two by two tiles of one point: r g above b a.
    const out = new Uint8Array(4);
    reliefLayer([1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0], 1, out);
    expect([...out]).toEqual([1, 2, 3, 4]);
  });

  it("loads nothing until it is asked for, and leaves the game alone when the file is missing", async () => {
    expect(surfacesWanted("")).toBe(false);
    expect(surfacesWanted("?surfaces=1")).toBe(true);
    const engine = new NullEngine(),
      scene = new Scene(engine),
      load = vi.fn(() => Promise.reject(Error("lost")));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await surfaceSystem(scene, "high", load, false)).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    expect(await surfaceSystem(scene, "medium", load, true)).toBeUndefined();
    expect(load).toHaveBeenCalledExactlyOnceWith(256, expect.any(AbortSignal));
    engine.dispose();
  });

  it("never keeps a loading screen waiting", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const engine = new NullEngine();
    let stop: AbortSignal | undefined;
    const silent = (_: number, signal?: AbortSignal) => {
      stop = signal;
      return new Promise<never>(() => {});
    };
    // A thread that never answers.
    expect(
      await surfaceSystem(new Scene(engine), "high", silent, true, 20),
    ).toBeUndefined();
    expect(stop!.aborted).toBe(true);
    // The world is closed while the file is on its way.
    const scene = new Scene(engine),
      waiting = surfaceSystem(scene, "high", silent, true, 60_000);
    scene.dispose();
    expect(await waiting).toBeUndefined();
    expect(stop!.aborted).toBe(true);
    engine.dispose();
  });

  const size = 2,
    layers = () => new Uint8Array(size * size * 4 * LAYERS.length),
    capable = () => {
      const engine = new NullEngine(),
        caps = engine.getCaps();
      caps.textureHalfFloat = true;
      caps.texture2DArrayMaxLayerCount = 256;
      // This engine has no pictures with layers.
      vi.spyOn(engine, "createRawTexture2DArray").mockImplementation(
        (_, w, h) => engine.createRawTexture(null, w, h, 5, false, false, 1),
      );
      return engine;
    };

  it("makes nothing on a machine that cannot hold the pictures, and leaves nothing behind", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const load = () => Promise.resolve({ size, layers: layers() });
    const weak = capable();
    weak.getCaps().textureHalfFloat = false;
    expect(
      await surfaceSystem(new Scene(weak), "high", load, true),
    ).toBeUndefined();
    weak.dispose();
    const engine = capable(),
      scene = new Scene(engine);
    vi.spyOn(engine, "createRawTexture2DArray").mockImplementation(() => {
      throw Error("out of memory");
    });
    expect(await surfaceSystem(scene, "high", load, true)).toBeUndefined();
    expect(scene.textures).toHaveLength(0);
    engine.dispose();
  });

  it("waits for the studio light before it lets go", async () => {
    const engine = capable(),
      scene = new Scene(engine),
      system = (await surfaceSystem(
        scene,
        "high",
        () => Promise.resolve({ size, layers: layers() }),
        true,
      ))!,
      gone = vi.spyOn(system.store, "dispose"),
      settled = startStudioPrefilter(scene);
    system.dispose();
    system.dispose();
    await Promise.resolve();
    expect(gone).not.toHaveBeenCalled();
    settled();
    await new Promise((done) => setTimeout(done));
    expect(gone).toHaveBeenCalledOnce();
    engine.dispose();
  });

  it("says when its places are taken instead of failing or painting another ship", () => {
    const engine = capable(),
      store = new SurfaceStore(new Scene(engine), layers(), size),
      colours = store as unknown as { colours: Float32Array };
    // Two dark blues that are close together stay two.
    expect(store.colour([0.0021, 0.0021, 0.0102])).toBe(0);
    expect(store.colour([0.0024, 0.0021, 0.0106])).toBe(1);
    for (let i = 2; i < SURFACE_COLOUR_PLACES; i++)
      expect(store.colour([i / 254, 0, 0])).toBe(i);
    expect(store.colour([0.5, 0.5, 0.5])).toBeUndefined();
    const before = colours.colours.slice();
    store.repaint(0, 256, [9, 9, 9]);
    store.repaint(8, 0, [9, 9, 9]);
    expect(colours.colours).toEqual(before);
    expect(store.takeParts(1000)).toBe(1);
    expect(store.takeParts(24)).toBeUndefined();
    expect(store.takeParts(23)).toBe(1001);
    store.freeParts(1, 1000);
    expect(store.takeParts(24)).toBe(1);
    expect(() => store.set(SURFACE_PARTS, { worn: 1 })).not.toThrow();
    engine.dispose();
  });

  it("joins shapes as long as the largest ships", () => {
    // Two triangles of one plate that only share their corners' places, 32.768 metres apart.
    for (const long of [32.768, 100]) {
      const out = joinSurfaces([
        {
          positions: [
            ...[-long, 0, 0, 0, 0, 0, 0, 0, 1],
            ...[-long, 0, 0, 0, 0, 1, -long, 0, 1],
          ],
          normals: Array.from({ length: 6 }, () => [0, 1, 0]).flat(),
          indices: [0, 1, 2, 3, 4, 5],
          ...{ material: 0, first: 0, second: 0, part: 0 },
        },
      ]);
      expect(out.positions).toHaveLength(12);
      expect(out.indices).toHaveLength(6);
    }
  });

  it("draws the wear of a place with soft borders and leaves the rest of the look alone", () => {
    const { points } = wearMap(
        {
          look: { worn: 0.2, dirt: 0.4 },
          areas: [
            {
              look: { worn: 1 },
              shape: {
                way: [
                  [0, 32],
                  [64, 32],
                ],
                wideM: 16,
              },
              softM: 8,
            },
          ],
        },
        [0, 0, 64, 64],
      ),
      at = (zM: number, kind: number) =>
        points[(zM * 2 * WEAR_SIZE + WEAR_SIZE / 2) * 4 + kind]! / 255;
    expect(at(4, 0)).toBeCloseTo(0.2, 2);
    expect(at(32, 0)).toBeCloseTo(1, 2);
    expect(at(24, 0)).toBeGreaterThan(0.45);
    expect(at(24, 0)).toBeLessThan(0.75);
    expect(at(32, 3)).toBeCloseTo(0.4, 2);
    expect(at(32, 1)).toBe(0);
  });
});
