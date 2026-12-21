import { expect, test } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { castEvaHullBeam, hullSurfaceAt, prefabEvaModel } from "./eva";
import { metresToVoxel, VOXEL_SIZE_M } from "./ship-voxel-damage";
import {
  ARMOUR_HP,
  structuralAbsorption,
  surfaceStrikeCell,
} from "./structure-strike";

test("every beam contact on every prefab hull resolves to an occupied lattice cell", () => {
  const catalog = defaultPrefabComponentCatalog();
  let contacts = 0,
    naiveOutside = 0;
  for (const doc of PREFAB_SHIPS) {
    const hull = prefabEvaModel(doc, catalog);
    for (let i = 0; i < 360; i += 5) {
      const a = (i * Math.PI) / 180,
        r = hull.radiusM + 5;
      const hit = castEvaHullBeam(
        hull,
        { x: 0, y: 0, heading: 0 },
        [-Math.sin(a) * r, -Math.cos(a) * r],
        a,
        r * 2,
      );
      if (!hit) continue;
      contacts++;
      const [x, y] = hit.point;
      const floor: [number, number] = [
        (metresToVoxel(x) + 0.5) * VOXEL_SIZE_M,
        (metresToVoxel(y) + 0.5) * VOXEL_SIZE_M,
      ];
      if (hullSurfaceAt(hull, floor) === undefined) naiveOutside++;
      const cell = surfaceStrikeCell(hull, hit.point);
      expect(cell, `${doc.id} @${i}°`).toBeDefined();
      const [cx, cy, cz] = cell!.centre;
      expect(hullSurfaceAt(hull, [cx, cy])).toBeDefined();
      expect(cell!.snapM).toBeLessThan(VOXEL_SIZE_M * 3);
      expect(cz).toBeGreaterThanOrEqual(0);
      // Deterministic: the same contact always names the same cell.
      expect(surfaceStrikeCell(hull, hit.point)).toEqual(cell);
    }
  }
  expect(contacts).toBeGreaterThan(PREFAB_SHIPS.length * 40);
  // Plain rounding is the regression this guards against.
  expect(naiveOutside).toBeGreaterThan(contacts * 0.2);
});

test("contacts far off the hull or non-finite resolve to no cell", () => {
  const hull = prefabEvaModel(
    PREFAB_SHIPS[0]!,
    defaultPrefabComponentCatalog(),
  );
  expect(surfaceStrikeCell(hull, [hull.radiusM + 10, 0])).toBeUndefined();
  expect(surfaceStrikeCell(hull, [Number.NaN, 0])).toBeUndefined();
});

test("a struck cell absorbs up to its remaining hull integrity, then penetrates", () => {
  const hp = ARMOUR_HP.hull;
  expect(structuralAbsorption(undefined, 40)).toEqual({
    absorbed: 40,
    penetration: 0,
    delta: 40 / hp,
  });
  expect(structuralAbsorption(0.5, hp)).toEqual({
    absorbed: hp / 2,
    penetration: hp / 2,
    delta: 0.5,
  });
  expect(structuralAbsorption(0, 25)).toEqual({
    absorbed: 0,
    penetration: 25,
    delta: 0,
  });
  expect(() => structuralAbsorption(1, -1)).toThrow();
  expect(() => structuralAbsorption(1, Infinity)).toThrow();
});
