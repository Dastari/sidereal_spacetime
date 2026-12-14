import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { exposedRelief } from "./native-scree";
import type { ReviewedComposerInput } from "./reviewed-composer-input";
import { composeRockyReference } from "./rocky_reference_composition_r010";

it("omits only fully buried triangles and retains the source material of a straddling face", () => {
  const shelf = {
    name: "shelf",
    positions: [0, 0, -0.6, 1, 0, -0.5, 0, 1, -0.5, 0, 0, 0.1],
    indices: [0, 1, 2, 3, 1, 2, 1, 0, 3],
    triangleMaterials: [1, 2, 0],
    uvs: [0, 0, 1, 0, 0, 1, 1, 1],
    normals: [0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1],
  };
  const ground = { ...shelf, name: "ground" };
  const kit: ReviewedComposerInput = {
    schema: "sidereal.native-planet-kit.v1",
    materials: ["sand", "rock", "talus"].map((name) => ({
      name,
      linearColor: [1, 1, 1],
      roughness: 1,
    })),
    variants: [shelf, ground],
  };
  const before = structuredClone(kit);
  const reduced = exposedRelief(kit, (name) =>
    name === "shelf" ? -0.5 : undefined,
  );
  expect(reduced.variants[0]).toEqual({
    ...shelf,
    indices: [3, 1, 2, 1, 0, 3],
    triangleMaterials: [2, 0],
  });
  expect(reduced.variants[1]).toBe(ground);
  expect(kit).toEqual(before);
});

it("keeps the rocky crater debris fixed across distance within the previous geometry budget", () => {
  const kit: ReviewedComposerInput = JSON.parse(
    readFileSync(
      new URL(
        "../../../../../assets/reviewed-celestials/reviewed-planets/rocky-r010/kit.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const inventory = (seed: number, lod: 0 | 1 | 2) => {
    const batches = composeRockyReference(kit, seed, lod);
    const sites = new Set<string>();
    const hash = createHash("sha256");
    let bytes = 0,
      triangles = 0;
    for (const b of batches) {
      for (const data of [b.positions, b.normals, b.uvs, b.indices]) {
        bytes += data.byteLength;
        hash.update(data);
      }
      triangles += b.indices.length / 3;
      for (const r of b.ranges)
        if (r.partId.startsWith("ejecta-")) sites.add(r.partId);
    }
    expect(sites.size).toBe(12 * 7);
    expect(triangles).toBeLessThanOrEqual(174728);
    expect(bytes).toBeLessThanOrEqual(14642944);
    return hash.digest("hex");
  };
  const hero = inventory(348112, 0);
  expect(inventory(348112, 2)).toBe(hero);
  expect(inventory(348113, 2)).not.toBe(hero);
  const diagnostic = composeRockyReference(kit, 348112, 0, true);
  expect(
    diagnostic
      .flatMap((b) => b.ranges)
      .every((r) => r.partId === "ground" || r.partId === "region-diagnostic"),
  ).toBe(true);
}, 25000);
