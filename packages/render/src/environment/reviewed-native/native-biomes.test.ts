import { readFileSync } from "node:fs";
import { it, expect } from "vitest";
import { reviewedNativePlanet } from "../reviewed-native-planet-catalog";
import { decodeReviewedNativePayload } from "../reviewed-native-planet-encoding";
import { composeIceReference } from "./ice_reference_composition_r025";
import { composeToxicReference } from "./toxic_reference_composition_r007";
import { composeRockyReference } from "./rocky_reference_composition_r010";
import { composeVolcanicReference } from "./volcanic_reference_composition_r023";
import { composeGasReference } from "./gas_reference_composition";
import { composeCrystalReference } from "./crystal_reference_composition_r013";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

function load(id: string) {
  const d = reviewedNativePlanet(id)!;
  return decodeReviewedNativePayload(
    readFileSync(
      new URL(
        "../../../../../assets/reviewed-celestials" + d.kitURL,
        import.meta.url,
      ),
    ),
    d.encoding,
  ) as ReviewedComposerInput;
}

it.each([
  ["ice-r026", composeIceReference],
  ["rocky-r010", composeRockyReference],
  ["toxic-r007", composeToxicReference],
] as const)(
  "retains 12 authored regions and their material ranges on %s",
  (id, compose) => {
    const kit = load(id);
    const batches = compose(kit, 348112, 2);
    const ids = new Set<string>();
    for (const b of batches) {
      let triangles = 0;
      for (const range of b.ranges) {
        ids.add(range.partId);
        expect(range.firstTriangle).toBe(triangles);
        triangles += range.triangleCount;
      }
      expect(triangles * 3).toBe(b.indices.length);
      expect(b.positions.every(Number.isFinite)).toBe(true);
      expect(b.normals.every(Number.isFinite)).toBe(true);
      expect(b.uvs.length).toBe((b.positions.length / 3) * 2);
      expect(b.indices.every((i) => i < b.positions.length / 3)).toBe(true);
    }
    for (let i = 0; i < 12; i++) {
      expect(ids.has("region-" + i)).toBe(true);
      if (id === "rocky-r010") expect(ids.has("seam-" + i)).toBe(true);
      if (id === "toxic-r007")
        expect(batches[8].ranges.some((r) => r.partId === "region-" + i)).toBe(
          true,
        );
    }
    if (id === "toxic-r007") {
      // Narrow chimneys and broad ridges share the same native banks. Check
      // actual radial relief rather than assuming a particular seed or yaw.
      const caps = batches[4];
      const peaks = caps.ranges
        .filter((r) => r.partId.startsWith("region-"))
        .map(({ firstTriangle, triangleCount }) => {
          let peak = 0;
          const end = (firstTriangle + triangleCount) * 3;
          for (let i = firstTriangle * 3; i < end; i++) {
            const p = caps.indices[i] * 3;
            peak = Math.max(
              peak,
              Math.hypot(
                caps.positions[p],
                caps.positions[p + 1],
                caps.positions[p + 2],
              ),
            );
          }
          return peak;
        });
      expect(peaks).toHaveLength(12);
      expect(Math.max(...peaks) - Math.min(...peaks)).toBeGreaterThan(0.062);
      expect(Math.max(...peaks)).toBeLessThan(1.26);
    }
    if (id === "ice-r026") {
      // The shortened cuts should remain near the original ground’s snow
      // envelope. Keep all authored faces, including the transmissive shards.
      const count = (name: string) =>
        kit.variants.find((mesh) => mesh.name === name)!.indices.length;
      expect(batches.reduce((sum, b) => sum + b.indices.length, 0)).toBe(
        count("ground-sphere") +
          6 * (count("snow-open-gorge") + count("snow-cut-region")),
      );
      let peak = 0;
      for (const { positions: p } of batches)
        for (let i = 0; i < p.length; i += 3)
          peak = Math.max(peak, Math.hypot(p[i], p[i + 1], p[i + 2]));
      expect(peak).toBeLessThan(1.15);
    }
  },
  30000,
);

it("keeps the ground below all molten floors at every detail level", () => {
  const kit = load("volcanic-r023");
  for (const lod of [0, 1, 2] as const) {
    const banks = composeVolcanicReference(kit, 348112, lod);
    const ground = banks[0],
      lava = banks[3];
    const range = ground.ranges.find((r) => r.partId === "volcanic-ground")!;
    const radius = (p: Float32Array, i: number) =>
      Math.hypot(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    let highest = 0,
      lowest = Infinity;
    for (
      let i = range.firstTriangle * 3;
      i < (range.firstTriangle + range.triangleCount) * 3;
      i++
    )
      highest = Math.max(highest, radius(ground.positions, ground.indices[i]));
    for (const i of lava.indices)
      lowest = Math.min(lowest, radius(lava.positions, i));
    expect(lava.ranges.length).toBe(18);
    expect(highest + 0.003).toBeLessThan(lowest);
  }
}, 25000);

it("inclines gas belts and dust rings as a single rigid system", () => {
  const kit = load("gas-r005"),
    batches = composeGasReference(kit);
  const axis = [-Math.sin(0.38), Math.cos(0.38), 0];
  for (const [role, bank] of batches.entries()) {
    for (const part of bank.ranges) {
      const src = kit.variants.find((v) => v.name === part.partId)!;
      const srcIndex = src.indices[src.triangleMaterials.indexOf(role) * 3],
        targetIndex = bank.indices[part.firstTriangle * 3];
      const p = bank.positions.subarray(targetIndex * 3, targetIndex * 3 + 3),
        q = src.positions.slice(srcIndex * 3, srcIndex * 3 + 3);
      expect(Math.hypot(...p)).toBeCloseTo(Math.hypot(...q), 5);
      expect(p[0] * axis[0] + p[1] * axis[1]).toBeCloseTo(q[2], 5);
    }
  }
});

it("groups crystal spires around broad landmarks below the previous mesh budget", () => {
  const kit = load("crystal-r013");
  const banks = composeCrystalReference(kit, 348112, 0);
  const placements = new Set(
    banks.flatMap((b) => b.ranges.map((range) => range.partId)),
  );
  const count = (prefix: string) =>
    [...placements].filter((name) => name.startsWith(prefix)).length;
  expect(count("colossal-")).toBe(4);
  expect(count("medium-")).toBe(20);
  expect(count("bridge-crystals-")).toBe(12);
  expect(
    banks.reduce((total, b) => total + b.indices.length / 3, 0),
  ).toBeLessThan(146914);
  for (const b of banks) {
    expect(b.positions.every(Number.isFinite)).toBe(true);
    expect(b.normals.every(Number.isFinite)).toBe(true);
  }
}, 30000);
