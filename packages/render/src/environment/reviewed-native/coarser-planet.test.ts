import { existsSync, readdirSync, readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { planetRecipe } from "@sidereal/content/environment";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { expect, it } from "vitest";
import { measured } from "@sidereal/content/test-measured";
import { REVIEWED_NATIVE_PLANETS } from "../reviewed-native-planet-catalog";
import { coarserParts, type Picture } from "./coarser-planet";
import { createReviewedMaterialSet } from "./material-set";
import type { ReferenceMaterialRole } from "./planet_reference_materials";
import { createReviewedWorkerRegistry } from "./reviewed-worker-registry";

/** Hills of `height` on a patch of ground, and where it lies in its picture. */
function patch(height: number, at = 0) {
  const side = 24,
    positions: number[] = [],
    uvs: number[] = [],
    indices: number[] = [];
  for (let y = 0; y <= side; y++)
    for (let x = 0; x <= side; x++) {
      const bump = ((x * 7 + y * 13) % 5) / 4;
      positions.push(at + x / side, y / side, 1 + height * bump);
      uvs.push(x / side, y / side);
      if (x === side || y === side) continue;
      const a = y * (side + 1) + x,
        b = a + side + 1;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  const count = positions.length / 3;
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from({ length: count * 3 }, (_, i) =>
      i % 3 === 2 ? 1 : 0,
    ),
    uvs: Float32Array.from(uvs),
    indices: Uint32Array.from(indices),
    ranges: [
      { firstTriangle: 0, triangleCount: indices.length / 3, partId: "hills" },
    ],
  };
}
const role = (name: string, more: Partial<ReferenceMaterialRole> = {}) => ({
    ...{ name, linearColor: [1, 1, 1], roughness: 1 },
    ...more,
  }),
  /** The left half dark, the right half bright. */
  halves: Picture = {
    ...{ width: 2, height: 1 },
    data: Uint8ClampedArray.from([0, 0, 0, 255, 255, 255, 255, 255]),
  },
  read = async () => halves;

it("keeps hills that are seen and flattens those smaller than half a point", async () => {
  await MeshoptSimplifier.ready;
  const header = { layout: "test", materials: [role("a")] },
    count = async (height: number, lod: 1 | 2) =>
      (await coarserParts(MeshoptSimplifier, [patch(height)], lod, header))[0]!
        .indices.length;
  expect(await count(0.001, 1)).toBeLessThan(200);
  expect(await count(0.006, 1)).toBeGreaterThan(1000);
  expect(await count(0.006, 2)).toBeLessThan(200);
  expect(await count(0.04, 2)).toBeGreaterThan(1000);
});

it("joins materials of one finish far away, with their colours in the corners, and leaves out clear ice", async () => {
  await MeshoptSimplifier.ready;
  const header = {
      layout: "rocky-crater-geology",
      materials: [
        role("regolith-lilac", { baseColorTexture: "a.png" }),
        role("sunlit-rim", { linearColor: [1, 0, 0], roughness: 0.5 }),
        role("shore", { alphaMode: "BLEND", baseColorTexture: "a.png" }),
        role("shard", { transmissionFactor: 0.8, thicknessFactor: 0.1 }),
        role("lava", { emissiveTexture: "a.png" }),
      ],
    },
    batches = header.materials.map((_, i) => patch(0, i)),
    parts = await coarserParts(MeshoptSimplifier, batches, 2, header, read);
  expect(parts.map((p) => p.joined?.roles)).toEqual([
    ...[[0, 1], undefined, undefined, undefined, undefined],
  ]);
  expect(parts.map((p) => p.indices.length > 0)).toEqual([
    ...[true, false, true, false, true],
  ]);
  const { positions, colors, joined } = parts[0]!,
    colourAt = (x: number) => {
      let best = 0;
      for (let i = 0; i < positions.length; i += 3)
        if (Math.abs(positions[i]! - x) < Math.abs(positions[best]! - x))
          best = i;
      return [...colors!.subarray((best / 3) * 4, (best / 3) * 4 + 3)];
    };
  expect(colourAt(0.25)[1]).toBeLessThan(0.1);
  expect(colourAt(0.75)[1]).toBeGreaterThan(0.9);
  expect(colourAt(2)).toEqual([1, 0, 0]);
  expect(joined!.roughness).toBeCloseTo(0.75);

  const engine = new NullEngine(),
    scene = new Scene(engine),
    set = await createReviewedMaterialSet(scene, {
      header: { ...header, materials: header.materials.slice(1, 2) },
      textureBaseURL: "/",
    }),
    look = { ...joined!, roles: [0] },
    far = set.joined(look);
  expect(far.albedoColor.asArray()).toEqual([1, 1, 1]);
  expect(far.roughness).toBeCloseTo(0.75);
  expect(set.joined(look)).toBe(far);
  engine.dispose();
});

/** Draws and corners of triangles, clouds included. A planet up to 190 points from its middle to its edge gets
 * the middle version, one up to 50 the far one (`planet-lod.ts`). */
const BUDGET = {
  middle: { draws: 17, indices: 210_000 },
  far: { draws: 10, indices: 140_000 },
};
/** Trees and smoke stay whole in the middle version. */
const MANY = ["temperate-r003", "volcanic-r023"];

it(
  "holds every planet and moon to its budget at a distance (#766)",
  { timeout: 600_000 },
  async () => {
    const here = new URL(".", import.meta.url),
      packs = new URL("../../../../../.runtime/planet-packs/", import.meta.url),
      code = readdirSync(here)
        .filter(
          (name) =>
            name.endsWith(".ts") &&
            !/\.test\.ts$|runtime|material|light|upload/.test(name),
        )
        .sort()
        .map((name) => readFileSync(new URL(name, here), "utf8"));
    // The catalogue holds the hash of each kit.
    const inputs = [
      JSON.stringify(REVIEWED_NATIVE_PLANETS),
      JSON.stringify([BUDGET, MANY]),
      readFileSync(new URL("../planet-lod.ts", here), "utf8"),
      ...code,
    ];
    await measured("planets at a distance", inputs, async () => {
      if (!existsSync(packs))
        throw Error(
          "The kits are not here: git lfs pull the reviewed planets, then node scripts/pack_planets.mjs",
        );
      const registry = createReviewedWorkerRegistry({
          fetch: (async (url: string) =>
            new Response(
              readFileSync(
                new URL(url.replace("/reviewed-planets/", ""), packs),
              ),
            )) as unknown as typeof fetch,
          picture: read,
        }),
        over: string[] = [];
      for (const planet of REVIEWED_NATIVE_PLANETS) {
        const { assetKey, invariantBanks, header } =
          await registry.register(planet);
        for (const [level, lod] of [
          ["far", 2] as const,
          ["middle", 1] as const,
        ]) {
          if (lod === 1 && MANY.includes(planet.id)) continue;
          const { batches, weather, smoke } = await registry.build(assetKey, {
              ...{ bodyId: "test", seed: 7, lod },
              recipe: planetRecipe(planet.style, 7),
              partition: invariantBanks && "temperate-far",
            }),
            drawn = [...batches, weather, smoke].flatMap((part) =>
              part?.indices.length ? [part.indices.length] : [],
            ),
            indices = drawn.reduce((sum, n) => sum + n, 0),
            clear = batches.some(
              (part, i) =>
                part.indices.length > 0 &&
                !("joined" in part && part.joined) &&
                header.materials[i]!.transmissionFactor,
            );
          if (
            drawn.length > BUDGET[level].draws ||
            indices > BUDGET[level].indices ||
            (lod === 2 && clear)
          )
            over.push(`${planet.id} ${level}: ${drawn.length} ${indices}`);
        }
        registry.release(assetKey);
      }
      expect(over).toEqual([]);
    });
  },
);
