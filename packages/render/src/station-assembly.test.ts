import { stationCutawayGeometry } from "./station-cutaway";
import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  stationAssembly,
  stationAssemblyFamilies,
} from "@sidereal/content/station-assembly";
import {
  createStationAssembly,
  stationAssemblyGeometry,
} from "./station-assembly";
import { factionFinishes } from "./faction-finishes";
import { every } from "@sidereal/content/test-every";

test("every exterior stays in the floor envelope and fits a fixed set of batches", () =>
  every(stationAssemblyFamilies, (family) => {
    const plan = stationAssembly(family, 713);
    const { bounds, batches } = stationAssemblyGeometry(plan);
    // A chamfer removes part of the bounding box on rotated wings.
    for (const inset of [
      bounds.minX - plan.bounds.minX,
      plan.bounds.maxX - bounds.maxX,
      bounds.minY - plan.bounds.minY,
      plan.bounds.maxY - bounds.maxY,
    ]) {
      expect(inset).toBeGreaterThanOrEqual(-1e-6);
      expect(inset).toBeLessThan(2);
    }
    expect(batches.size).toBeLessThanOrEqual(11);
    let triangles = 0;
    for (const {
      positions,
      normals,
      indices,
      colors,
      uvs,
    } of batches.values()) {
      const n = positions.length / 3;
      expect(n).toBeLessThan(65536);
      expect(normals.length).toBe(positions.length);
      expect(colors.length).toBe(4 * n);
      expect(uvs.length).toBe(2 * n);
      expect(
        [positions, normals, uvs, colors].every((b) =>
          b.every(Number.isFinite),
        ),
      ).toBe(true);
      expect(indices.every((i) => i >= 0 && i < n)).toBe(true);
      triangles += indices.length / 3;
      // Babylon stores clockwise faces. A reversed annular wedge or collapsed
      // short corner would make this area non-negative.
      let inverted = 0;
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i] * 3,
          b = indices[i + 1] * 3,
          c = indices[i + 2] * 3;
        const x = positions[b] - positions[a],
          y = positions[b + 1] - positions[a + 1],
          z = positions[b + 2] - positions[a + 2];
        const u = positions[c] - positions[a],
          v = positions[c + 1] - positions[a + 1],
          w = positions[c + 2] - positions[a + 2];
        const area =
          (y * w - z * v) * normals[a] +
          (z * u - x * w) * normals[a + 1] +
          (x * v - y * u) * normals[a + 2];
        if (area >= -1e-8) inverted++;
      }
      expect(inverted).toBe(0);
    }
    expect(triangles).toBeLessThan(60000);
  }));

test("repainting and changing power leave geometry intact, with complete release on exit", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    scene.useRightHandedSystem = true;
    const before = scene.materials.length;
    const assembly = createStationAssembly(scene, stationAssembly("ring", 124));
    const meshes = [...scene.meshes];
    const paint = scene.getMaterialByName("primary") as PBRMaterial;
    const light = scene.getMaterialByName("ice") as PBRMaterial;
    const locator = scene.getMaterialByName("locator") as PBRMaterial;
    const unpainted = paint.albedoColor.clone();
    const cyan = light.emissiveColor.clone();
    assembly.paint({
      original: false,
      dye: factionFinishes[1].dye,
      mapping: {},
    });
    expect(paint.albedoColor.equals(unpainted)).toBe(false);
    expect(light.emissiveColor.equals(cyan)).toBe(true);
    assembly.tick(0, false);
    expect(light.emissiveIntensity).toBe(0);
    expect(locator.emissiveIntensity).toBe(0);
    assembly.tick(0.095, true);
    expect(light.emissiveIntensity).toBeGreaterThan(1);
    const pulse = locator.emissiveIntensity;
    assembly.tick(0.655, true);
    expect(locator.emissiveIntensity).toBeLessThan(pulse);
    expect(scene.meshes.every((m, i) => m === meshes[i])).toBe(true);
    expect(scene.meshes.every((m) => !m.isPickable)).toBe(true);
    assembly.dispose();
    expect(scene.transformNodes).toHaveLength(0);
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials).toHaveLength(before);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test("fits the districts and terminals of every family into the same orbital envelope", () =>
  every(stationAssemblyFamilies, (family) => {
    const assembly = stationAssembly(family, 713, 16);
    for (const geometry of [stationAssemblyGeometry, stationCutawayGeometry]) {
      const { bounds, batches } = geometry(assembly);
      for (const key of ["minX", "maxX", "minY", "maxY"] as const)
        expect(Math.abs(bounds[key] - assembly.bounds[key])).toBeLessThan(32);
      expect(batches.size).toBeLessThanOrEqual(11);
      let triangles = 0;
      for (const { indices, positions, normals } of batches.values()) {
        expect(positions.every(Number.isFinite)).toBe(true);
        expect(normals.every(Number.isFinite)).toBe(true);
        expect(indices.every((i) => i >= 0 && i < positions.length / 3)).toBe(
          true,
        );
        triangles += indices.length / 3;
      }
      expect(triangles).toBeLessThan(150000);
    }
  }));

test("dense freight districts keep cutaway signage in existing 16-bit batches", () => {
  const station = stationAssembly("spine", 2415085369, 16);
  expect(station.terminals.length).toBeGreaterThanOrEqual(70);
  const { batches } = stationCutawayGeometry(station);
  expect(batches.size).toBeLessThanOrEqual(11);
  let triangles = 0;
  for (const { positions, indices } of batches.values()) {
    expect(positions.length / 3).toBeLessThan(65536);
    triangles += indices.length / 3;
  }
  expect(triangles).toBeLessThan(150000);
});
