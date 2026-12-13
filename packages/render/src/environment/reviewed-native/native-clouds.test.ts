import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { planetRecipe } from "@sidereal/content/environment";
import { composeNativeClouds } from "./native_cloud_composition_r002";
import { validateReviewedWeather } from "./reviewed-weather-validation";
import { globeAnchor, unit, type Vec } from "./native_reference_assembly";

const raw = readFileSync(
  new URL(
    "../../../../../assets/reviewed-celestials/reviewed-planets/cloud-r002/kit.json",
    import.meta.url,
  ),
);
const kit = validateReviewedWeather(JSON.parse(raw.toString()), raw.byteLength);

it("distributes the default cloud banks around the globe with bounded coverage", () => {
  const recipe = planetRecipe("temperate", 348112);
  const [clouds] = composeNativeClouds(kit, recipe.seed, recipe.cloudCoverage);
  expect(clouds.ranges).toHaveLength(10);
  expect(clouds.indices.length / 3).toBeLessThanOrEqual(18000);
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
    expect(centres.some(([u, v, w]) => x * u + y * v + z * w > 0.4)).toBe(true);
  }
  const [full] = composeNativeClouds(kit, recipe.seed, 1);
  expect(full.indices.length / 3).toBeLessThanOrEqual(30000);
  expect(full.ranges.slice(0, clouds.ranges.length)).toEqual(clouds.ranges);
  expect(
    full.positions
      .subarray(0, clouds.positions.length)
      .every((component, i) => component === clouds.positions[i]),
  ).toBe(true);
});
