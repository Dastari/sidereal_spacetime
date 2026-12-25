import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import { ammoStore } from "@sidereal/sim/ship-ammo-store";
import { createEmptyTubes, launcherTubes } from "./loaded-tubes";
import { quietMeshes } from "./shader-keeping";

const parts = shipComponentCatalogFor(
  defaultPrefabComponentCatalog().revision,
).components;
const places = (id: string) => {
  const { slots } = ammoStore(parts.find((part) => part.id === id)!)!.policy,
    across = new Set(slots.map(({ x }) => x)).size;
  return [across, slots.length / across];
};

it("has a mouth for every missile that a launcher holds, in the rows of its storage", () => {
  for (const size of ["sm", "md", "lg"]) {
    const id = `missile-pod.${size}`,
      [across, rows] = places(id),
      at = launcherTubes(id).map((tube) => tube.getTranslation());
    expect(at).toHaveLength(across * rows);
    for (const [i, tube] of at.entries()) {
      // From the left in a row, and the next row lower.
      if (i % across) expect(tube.x).toBeGreaterThan(at[i - 1].x);
      if (i >= across) expect(tube.y).toBeLessThan(at[i - across].y);
      expect(tube.z).toBeLessThan(0);
    }
  }
});

it("opens the mouths of the missiles that are gone and closes them again", () => {
  const scene = new Scene(new NullEngine()),
    tubes = createEmptyTubes(scene),
    show = (mask: number) => {
      tubes.begin();
      tubes.add("missile-pod.md", mask, Matrix.Translation(10, 0, 0));
      return tubes.end();
    };
  expect(show(0xff)).toBe(false);
  expect(scene.meshes).toHaveLength(0);
  // One hidden mouth, so that its shader is there before the first launch (#1637).
  const [ahead] = quietMeshes(scene);
  expect(ahead.isEnabled()).toBe(false);
  expect(show(0b11110101)).toBe(true);
  const [mesh] = scene.meshes as import("@babylonjs/core/Meshes/mesh").Mesh[];
  expect(mesh).toBe(ahead);
  expect(mesh.thinInstanceCount).toBe(2);
  const second = mesh.thinInstanceGetWorldMatrices()[0].getTranslation(),
    own = launcherTubes("missile-pod.md")[1].getTranslation();
  expect(Vector3.Distance(second, own.add(new Vector3(10, 0, 0)))).toBeLessThan(
    1e-5,
  );
  expect(show(0xff)).toBe(true);
  expect(mesh.isEnabled()).toBe(false);
  scene.dispose();
});
