import { describe, expect, it } from "vitest";
import {
  NATIVE_CLOUD_TRIANGLE_LIMIT,
  composeNativeClouds,
} from "./native_cloud_composition_r002";
import { reliefAssembly, reliefFrame } from "./native-relief";
import { nativeShoals } from "./native-shoals";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

const kit = (
  materials: string[],
  variants: ReviewedComposerInput["variants"],
): ReviewedComposerInput => ({
  schema: "sidereal.native-planet-kit.v1",
  materials: materials.map((name) => ({
    name,
    linearColor: [1, 1, 1],
    roughness: 1,
  })),
  variants,
});

describe("shallow water around a coast", () => {
  const island = kit(
    ["deep-cobalt", "island-finish-shelf-blue"],
    [
      {
        name: "island",
        positions: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
        normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
        uvs: [0, 0, 1, 0, 1, 1, 0, 1],
        indices: [0, 1, 2, 0, 2, 3],
        triangleMaterials: [1, 1],
      },
    ],
  );
  const assembly = reliefAssembly(island);
  nativeShoals(island, assembly)(
    "island",
    "shoal",
    { frame: reliefFrame([0.3, 0.2, 0.9], 0.4, 1, 0.03), scale: 0.3 },
    0.4,
    () => 0.5,
  );
  const [water, shelf] = assembly.finish();

  it("belongs to the water and lies just above it", () => {
    expect(shelf.indices).toHaveLength(0);
    expect(water.ranges).toEqual([
      { firstTriangle: 0, triangleCount: 48 * 5, partId: "shoal" },
    ]);
    for (let i = 0; i < water.positions.length; i += 3) {
      const height = Math.hypot(...water.positions.subarray(i, i + 3));
      expect(height).toBeGreaterThan(1.001);
      expect(height).toBeLessThan(1.0025);
    }
  });
  it("faces outwards and ends as open sea", () => {
    const depths = new Set<number>();
    for (let i = 0; i < water.normals.length; i += 3)
      depths.add(+Math.hypot(...water.normals.subarray(i, i + 3)).toFixed(3));
    expect([...depths].sort()).toEqual([1, 1.6, 2]);
    const { positions: p, indices } = water;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => {
        const j = indices[i + k] * 3;
        return p.subarray(j, j + 3);
      });
      const u = b.map((v, k) => v - a[k]),
        v = c.map((w, k) => w - a[k]);
      expect(
        a[0] * (u[1] * v[2] - u[2] * v[1]) +
          a[1] * (u[2] * v[0] - u[0] * v[2]) +
          a[2] * (u[0] * v[1] - u[1] * v[0]),
      ).toBeGreaterThan(0);
    }
  });
});

it("breaks up a cloud bank without moving its puffs", () => {
  const puff = {
    positions: [-0.2, -0.2, 0, 0.2, -0.2, 0, 0, 0.2, 0, 0, 0, 0.3],
    indices: [0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3],
    triangleMaterials: [0, 0, 0, 0],
  };
  const clouds = kit(
    ["cloud-white"],
    ["cloud-towering-bank", "cloud-swept-bank", "cloud-broken-wisp"].map(
      (name) => ({ name, ...puff }),
    ),
  );
  const [near] = composeNativeClouds(clouds, 7, 0.42),
    [far] = composeNativeClouds(clouds, 7, 0.42, 0, "temperate", 0.25);
  const puffs = (bank: typeof near) =>
    bank.ranges
      .filter((range) => range.partId.startsWith("cloud-bank"))
      .map((range) => [
        range.partId,
        ...bank.positions.subarray(
          bank.indices[range.firstTriangle * 3] * 3,
          bank.indices[range.firstTriangle * 3] * 3 + 36,
        ),
      ]);
  expect(puffs(near)).toHaveLength(10);
  expect(puffs(far)).toEqual(puffs(near));
  expect(far.indices.length).toBeLessThan(near.indices.length * 0.4);
});

it("gives a thick cover fewer bricks, never more than the limit", () => {
  const corners = [-0.2, -0.2, 0, 0.2, -0.2, 0, 0, 0.2, 0, 0, 0, 0.3],
    faces = [0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3],
    // As many triangles as a real bank has on average.
    puffs = Array.from({ length: 426 }, (_, i) => i),
    mesh = {
      positions: puffs.flatMap(() => corners),
      indices: puffs.flatMap((i) => faces.map((v) => v + i * 4)),
      triangleMaterials: puffs.flatMap(() => [0, 0, 0, 0]),
    };
  const clouds = kit(
    ["cloud-white"],
    ["cloud-towering-bank", "cloud-swept-bank", "cloud-broken-wisp"].map(
      (name) => ({ name, ...mesh }),
    ),
  );
  const [full] = composeNativeClouds(clouds, 7, 1),
    triangles = full.indices.length / 3;
  expect(triangles).toBeLessThanOrEqual(NATIVE_CLOUD_TRIANGLE_LIMIT);
  expect(triangles).toBeGreaterThan(NATIVE_CLOUD_TRIANGLE_LIMIT - 16 * 12);
});
