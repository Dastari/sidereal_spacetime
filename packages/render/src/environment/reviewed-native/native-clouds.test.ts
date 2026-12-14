import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { planetRecipe } from "@sidereal/content/environment";
import {
  cloudColours,
  composeNativeClouds,
} from "./native_cloud_composition_r002";
import { validateReviewedWeather } from "./reviewed-weather-validation";
import {
  globeAnchor,
  nativeAssembly,
  unit,
  type Vec,
} from "./native_reference_assembly";

const raw = readFileSync(
  new URL(
    "../../../../../assets/reviewed-celestials/reviewed-planets/cloud-r002/kit.json",
    import.meta.url,
  ),
);
const kit = validateReviewedWeather(JSON.parse(raw.toString()), raw.byteLength);

it.each(["temperate", "ocean"] as const)(
  "distributes %s clouds around the globe with bounded coverage",
  (style) => {
    const recipe = planetRecipe(style, 348112);
    const [clouds] = composeNativeClouds(
      kit,
      recipe.seed,
      recipe.cloudCoverage,
      0,
      style,
    );
    expect(clouds.ranges).toHaveLength(10);
    expect(clouds.indices.length / 3).toBeLessThanOrEqual(
      style === "ocean" ? 16416 : 17064,
    );
    let low = Infinity,
      high = 0;
    for (let i = 0; i < clouds.positions.length; i += 3) {
      const radius = Math.hypot(
        clouds.positions[i],
        clouds.positions[i + 1],
        clouds.positions[i + 2],
      );
      low = Math.min(radius, low);
      high = Math.max(radius, high);
    }
    expect(low).toBeGreaterThan(1.02);
    expect(high).toBeLessThan(1.33);
    const centres = clouds.ranges.map(({ firstTriangle, triangleCount }) => {
      const centre: Vec = [0, 0, 0];
      for (
        let i = firstTriangle * 3;
        i < (firstTriangle + triangleCount) * 3;
        i++
      ) {
        for (let axis = 0; axis < 3; axis++)
          centre[axis] += clouds.positions[clouds.indices[i] * 3 + axis];
      }
      return unit(centre);
    });
    // No orbit should present a bare hemisphere or only edge-on clouds.
    for (let i = 0; i < 256; i++) {
      const [x, y, z] = globeAnchor(i, 256, 0);
      expect(centres.some(([u, v, w]) => x * u + y * v + z * w > 0.4)).toBe(
        true,
      );
    }
    const [full] = composeNativeClouds(kit, recipe.seed, 1, 0, style);
    expect(full.indices.length / 3).toBeLessThanOrEqual(27324);
    expect(full.ranges.slice(0, clouds.ranges.length)).toEqual(clouds.ranges);
    expect(
      full.positions
        .subarray(0, clouds.positions.length)
        .every((component, i) => component === clouds.positions[i]),
    ).toBe(true);
  },
);

it("keeps climate-specific weather deterministic and phase a rigid rotation", () => {
  const cloud = (style: "temperate" | "ocean", phase = 0) =>
    composeNativeClouds(kit, 348112, 0.42, phase, style)[0];
  const water = cloud("ocean"),
    land = cloud("temperate"),
    again = cloud("ocean"),
    rotated = cloud("ocean", Math.PI * 0.5);
  expect(again.positions.every((p, i) => p === water.positions[i])).toBe(true);
  expect(land.ranges).toHaveLength(water.ranges.length);
  for (const [i, range] of water.ranges.entries()) {
    const a = range.firstTriangle * 9,
      b = land.ranges[i].firstTriangle * 9;
    expect(
      Math.hypot(
        water.positions[a] - land.positions[b],
        water.positions[a + 1] - land.positions[b + 1],
        water.positions[a + 2] - land.positions[b + 2],
      ),
    ).toBeGreaterThan(0.05);
  }
  expect(
    rotated.positions.every((p, i) => {
      const axis = i % 3;
      const expected =
        axis === 0
          ? water.positions[i + 2]
          : axis === 1
            ? water.positions[i]
            : -water.positions[i - 2];
      return Math.abs(p - expected) < 1e-6;
    }),
  ).toBe(true);
  expect(
    composeNativeClouds(kit, 348112, 0, 0, "ocean")[0].indices,
  ).toHaveLength(0);
});

it("transforms each authored puff vertex once and preserves every triangle corner", () => {
  const assembly = nativeAssembly(kit),
    variant = kit.variants[0];
  let calls = 0;
  assembly.emit(variant.name, "single-bank", (p) => {
    calls++;
    return p;
  });
  const [result] = assembly.finish();
  expect(calls).toBe(new Set(variant.indices).size);
  expect(result.positions).toHaveLength(variant.indices.length * 3);
  expect(
    result.positions.every(
      (p, i) =>
        p ===
        variant.positions[variant.indices[Math.floor(i / 3)] * 3 + (i % 3)],
    ),
  ).toBe(true);
});

it("cools downward cloud facets without tinting the tops or changing alpha", () => {
  const colours = cloudColours(
    new Float32Array([0, 1.1, 0, 0, 1.1, 0]),
    new Float32Array([0, -1, 0, 0, 1, 0]),
  );
  expect(colours[0]).toBeLessThan(colours[1]);
  expect(colours[1]).toBeLessThan(colours[2]);
  expect(Array.from(colours.slice(3))).toEqual([1, 1, 1, 1, 1]);
});

it.each(["temperate", "ocean"] as const)(
  "keeps the tightened %s bevels outward-facing across all cloud variants",
  (style) => {
    // In cloud-r002 every disconnected Blender puff is a contiguous run
    // of 108 faces. A collapsed or folded bevel invalidates its face normals.
    const components = 108 * 3 * 3;
    const [{ positions, normals }] = composeNativeClouds(
      kit,
      348113,
      1,
      0,
      style,
    );
    expect(positions.length % components).toBe(0);
    let minimum = Infinity;
    for (let start = 0; start < positions.length; start += components) {
      const centre = [0, 0, 0];
      for (let j = 0; j < components; j++)
        centre[j % 3] += positions[start + j] / (components / 3);
      for (let i = start; i < start + components; i += 9) {
        let distance = 0;
        for (let a = 0; a < 3; a++)
          distance += normals[i + a] * (positions[i + a] - centre[a]);
        minimum = Math.min(minimum, distance);
      }
    }
    expect(minimum).toBeGreaterThan(0);
  },
);

it.each(["temperate", "ocean"] as const)(
  "leaves clear gaps around the outer %s puffs while retaining tall cores",
  (style) => {
    const seed = 348112;
    const [{ positions, ranges }] = composeNativeClouds(
      kit,
      seed,
      planetRecipe(style, seed).cloudCoverage,
      0,
      style,
    );
    let detached = 0;
    let tallest = 0;
    for (const range of ranges) {
      // Disjoint enclosing spheres prove a real gap between whole puffs,
      // independent of camera, orbital phase and screen resolution.
      const bounds = [];
      const end = (range.firstTriangle + range.triangleCount) * 9;
      const stride = 108 * 9;
      for (let start = range.firstTriangle * 9; start < end; start += stride) {
        const centre: Vec = [0, 0, 0];
        for (let k = 0; k < stride; k++)
          centre[k % 3] += positions[start + k] / (stride / 3);
        let radius = 0,
          top = 0,
          bottom = Infinity;
        for (let k = start; k < start + stride; k += 3) {
          const x = positions[k],
            y = positions[k + 1],
            z = positions[k + 2];
          radius = Math.max(
            radius,
            Math.hypot(x - centre[0], y - centre[1], z - centre[2]),
          );
          const height = Math.hypot(x, y, z);
          top = Math.max(top, height);
          bottom = Math.min(bottom, height);
        }
        tallest = Math.max(tallest, top - bottom);
        bounds.push({ centre, radius });
      }
      for (const a of bounds) {
        if (
          bounds.every(
            (b) =>
              a === b ||
              Math.hypot(
                a.centre[0] - b.centre[0],
                a.centre[1] - b.centre[1],
                a.centre[2] - b.centre[2],
              ) >
                a.radius + b.radius,
          )
        )
          detached++;
      }
    }
    expect(detached).toBeGreaterThanOrEqual(25);
    expect(tallest).toBeGreaterThan(0.09);
  },
);
