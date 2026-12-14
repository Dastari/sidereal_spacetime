import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { decodeReviewedNativePayload } from "../reviewed-native-planet-encoding";
import { deformedNormalAt } from "./native_deformation_normals";
import { reliefAssembly, reliefFrame } from "./native-relief";
import { unit, type Vec } from "./native_reference_assembly";
import { composeOceanReference } from "./ocean_reference_composition_r007";
import { composeDesertReference } from "./planet_reference_composition";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

it("transports Blender normals through a curved and anisotropic chart with the authored UV seams intact", () => {
  const frame = reliefFrame([0.3, -0.4, 0.8], 0.87, 1.14, 0.021);
  const { emit, finish } = reliefAssembly({
    schema: "sidereal.native-planet-kit.v1",
    materials: [{ name: "cliff", linearColor: [1, 1, 1], roughness: 0.8 }],
    variants: [
      {
        name: "arch",
        positions: [0.3, 0.2, 0.1, 0.2, 0.1, 0.4, 0.4, 0.8, 0.2],
        normals: [0.3, 0.5, 0.9, 1, 0, 0, 0, 0, 1],
        indices: [0, 1, 2],
        uvs: [0, 0, 1, 0, 1, 1],
        triangleMaterials: [0],
      },
    ],
  });
  emit("arch", "ridge", {
    frame,
    scale: 0.21,
    height: 0.13,
    offset: [0.12, 0.21, 0.03],
    spin: 0.72,
  });
  const [b] = finish();
  const transform = ([x, y, z]: Vec): Vec => {
    const c = Math.cos(0.72),
      s = Math.sin(0.72);
    const a = 0.12 + 0.21 * (x * c - y * s),
      d = 1.14 * (0.21 + 0.21 * (x * s + y * c));
    const u = a + 0.021 * Math.sin(17 * d + 0.87),
      v = d + 0.021 * Math.sin(13 * a - 0.87);
    return unit(
      frame.n.map((k, i) => k + u * frame.u[i] + v * frame.v[i]) as Vec,
    ).map((k) => k * (1.03 + z * 0.13)) as Vec;
  };
  const expected = deformedNormalAt(
    [0.3, 0.5, 0.9],
    [0.3, 0.2, 0.1],
    transform,
  );
  for (let i = 0; i < 3; i++) {
    expect(b.normals[i]).toBeCloseTo(expected[i], 5);
    expect(b.positions[i]).toBeCloseTo(transform([0.3, 0.2, 0.1])[i], 6);
  }
  expect([...b.uvs]).toEqual([0, 0, 1, 0, 1, 1]);
});

it.each([
  {
    name: "desert-r014",
    packed: true,
    compose: composeDesertReference,
    limit: 177468,
    parts: "outcrop-",
    count: 18,
  },
  {
    name: "ocean-r007",
    packed: false,
    compose: composeOceanReference,
    limit: 142160,
    parts: "island-",
    count: 18,
  },
])(
  "$name keeps every major landform between levels within its previous triangle budget",
  ({ name, packed, compose, limit, parts, count }) => {
    const bytes = readFileSync(
      new URL(
        "../../../../../assets/reviewed-celestials/reviewed-planets/" +
          name +
          "/kit." +
          (packed ? "snp" : "json"),
        import.meta.url,
      ),
    );
    const kit = decodeReviewedNativePayload(
      bytes,
      packed ? "native-packed-v1" : "json",
    ) as ReviewedComposerInput;
    let commonShelves: string | undefined;
    const inventory = (seed: number, lod: 0 | 1 | 2) => {
      const banks = compose(kit, seed, lod);
      const ids = new Set<string>();
      const shelves = new Set<string>();
      const terraces = new Set<string>();
      const outcrops = new Map<string, number>();
      const peaks = new Map<string, number>();
      const shared = createHash("sha256");
      let bytes = 0;
      const buttes = new Map<string, { foot: number; summit: number }>();
      const hash = createHash("sha256");
      let triangles = 0;
      for (const bank of banks) {
        triangles += bank.indices.length / 3;
        bytes +=
          bank.positions.byteLength +
          bank.normals.byteLength +
          bank.uvs.byteLength +
          bank.indices.byteLength;
        expect(bank.normals.every(Number.isFinite)).toBe(true);
        expect(bank.positions.every(Number.isFinite)).toBe(true);
        expect(bank.indices.every((i) => i < bank.positions.length / 3)).toBe(
          true,
        );
        expect(bank.uvs.length).toBe((bank.positions.length / 3) * 2);
        for (const range of bank.ranges) {
          if (range.partId.startsWith("butte-")) {
            const span = buttes.get(range.partId) ?? {
              foot: Infinity,
              summit: 0,
            };
            for (
              let i = range.firstTriangle * 3;
              i < (range.firstTriangle + range.triangleCount) * 3;
              i++
            ) {
              const p = bank.indices[i] * 3;
              const radius = Math.hypot(
                bank.positions[p],
                bank.positions[p + 1],
                bank.positions[p + 2],
              );
              span.foot = Math.min(span.foot, radius);
              span.summit = Math.max(span.summit, radius);
            }
            buttes.set(range.partId, span);
          }
          if (range.partId.startsWith("shelf-")) {
            shelves.add(range.partId);
            if (+range.partId.slice(6) < 6) {
              shared.update(range.partId);
              const end = (range.firstTriangle + range.triangleCount) * 3;
              for (let i = range.firstTriangle * 3; i < end; i++) {
                const p = bank.indices[i] * 3;
                shared.update(bank.positions.subarray(p, p + 3));
              }
            }
          }
          // Track the new exposed shelves and paired talus across all
          // distances without including them in the butte inventory.
          if (/^(terrace-|talus-ridge-)/.test(range.partId)) {
            terraces.add(range.partId);
          } else if (range.partId.startsWith(parts)) {
            ids.add(range.partId);
            outcrops.set(
              range.partId,
              (outcrops.get(range.partId) ?? 0) + range.triangleCount,
            );
          } else continue;
          hash.update(range.partId);
          const indices = bank.indices.subarray(
            range.firstTriangle * 3,
            (range.firstTriangle + range.triangleCount) * 3,
          );
          const data = new Float32Array(indices.length * 3);
          indices.forEach((v, i) =>
            data.set(bank.positions.subarray(v * 3, v * 3 + 3), i * 3),
          );
          if (name === "desert-r014") {
            let peak = peaks.get(range.partId) ?? 0;
            for (let i = 0; i < data.length; i += 3)
              peak = Math.max(
                peak,
                Math.hypot(data[i], data[i + 1], data[i + 2]),
              );
            peaks.set(range.partId, peak);
          }
          hash.update(data);
        }
      }
      if (name === "desert-r014") {
        expect(shelves.size).toBe([12, 6, 0][lod]);
        expect(terraces.size).toBe(14);
        const trianglesFor = (name: string) =>
          kit.variants.find((v) => v.name === name)!.indices.length / 3;
        const types = [...outcrops.values()];
        expect(
          types.filter((size) => size === trianglesFor("tower-group")),
        ).toHaveLength(9);
        for (const suffix of ["a", "b", "c"])
          expect(types).toContain(trianglesFor("mesa-group-" + suffix));
        for (const suffix of ["a", "b"])
          expect(
            types.filter(
              (size) => size === trianglesFor("broad-shelf-" + suffix),
            ),
          ).toHaveLength(3);
        // Each of the three lowland faults has a short rise followed by
        // a taller face. Both must survive every mesh simplification.
        for (const start of [0, 6, 12]) {
          const low = peaks.get("outcrop-" + (start + 3))!;
          const high = peaks.get("outcrop-" + (start + 5))!;
          expect(low).toBeGreaterThan(1.17);
          expect(high).toBeGreaterThan(low + 0.015);
          expect(high).toBeLessThan(1.32);
        }
        expect(triangles).toBeLessThanOrEqual([139070, 103814, 94508][lod]);
        // Blender split normals and seams make hard edges costlier per
        // triangle than the sphere, so test bytes independently.
        expect(bytes).toBeLessThanOrEqual([8889808, 6973504, 6354160][lod]);
        if (lod === 0) commonShelves = shared.digest("hex");
        if (lod === 1) expect(shared.digest("hex")).toBe(commonShelves);
        expect(buttes.size).toBe(6);
        for (const { foot, summit } of buttes.values()) {
          expect(foot).toBeLessThan(1);
          expect(summit).toBeGreaterThan(1.3);
          expect(summit).toBeLessThan(1.35);
        }
      }
      expect(ids.size).toBe(count);
      expect(triangles).toBeLessThanOrEqual(limit);
      return hash.digest("hex");
    };
    const hero = inventory(348112, 0);
    expect(inventory(348112, 1)).toBe(hero);
    expect(inventory(348112, 2)).toBe(hero);
    expect(inventory(348113, 2)).not.toBe(hero);
  },
  25000,
);
