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
    expect(clouds.indices.length / 3).toBeLessThanOrEqual(17064);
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
