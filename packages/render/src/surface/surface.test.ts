import { describe, expect, it } from "vitest";
import {
  HIT_MATERIAL,
  SURFACE_MATERIALS,
  surfaceRow,
} from "@sidereal/content/surface-materials";
import { BEFORE_LIGHTS, FUNCTIONS, readers, surfaceCode } from "./surface-code";
import { joinSurfaces } from "./join-surfaces";
import { reliefLayers, LAYERS } from "./relief-maps";
import { surfaceTable } from "./surface-plugin";

const square = (z: number, size = 1) => ({
  positions: [0, 0, z, size, 0, z, size, 0, z + size, 0, 0, z + size],
  normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
  indices: [0, 1, 2, 0, 2, 3],
});

describe("one material system (proposal)", () => {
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
});
