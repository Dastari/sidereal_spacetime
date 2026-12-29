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
import { surfaceTable } from "./surface-plugin";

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
        relief = reliefPictures(bytes);
      expect(relief.size).toBe(size);
      expect(
        relief.pictures.every(
          (p) => String.fromCharCode(...p.slice(8, 12)) === "WEBP",
        ),
      ).toBe(true);
      const last = relief.pictures.at(-1)!;
      expect(last.byteOffset + last.byteLength).toBe(bytes.byteLength);
      new DataView(bytes).setUint32(0, 20, true);
      expect(() => reliefPictures(bytes)).toThrow("20 layers");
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
    expect(load).toHaveBeenCalledExactlyOnceWith(256);
    engine.dispose();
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
