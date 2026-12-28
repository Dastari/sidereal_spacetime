import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { expect, it } from "vitest";
import { createShipLanding } from "./landing";

it("knows where the gear of a ship is that already stands still", () => {
  const scene = new Scene(new NullEngine()),
    ship = new TransformNode("ship", scene);
  ship.position.set(500, -7.6, 300);
  const view = createShipLanding(
    scene,
    ship,
    prefabById("fed.m.wayfarer-plan")!,
    defaultPrefabComponentCatalog(),
  )!;
  const [mesh] = view.meshes,
    middle = () => {
      // As the renderer asks for it in every frame, before it leaves out what is not in the picture.
      ship.computeWorldMatrix();
      mesh!.computeWorldMatrix();
      return mesh!.getBoundingInfo().boundingBox.centerWorld;
    };
  middle();
  view.setStruts(1, 1);
  expect(Math.abs(middle().x - 500)).toBeLessThan(20);
  middle();
  view.setStairs(1, "personnel-outer");
  expect(Math.abs(middle().x - 500)).toBeLessThan(20);
  scene.dispose();
});

it.each([false, true])(
  "packs the struts and steps without overlapping the lamps (far %s)",
  (far) => {
    const scene = new Scene(new NullEngine()),
      ship = new TransformNode("ship", scene);
    const view = createShipLanding(
      scene,
      ship,
      prefabById("fed.m.wayfarer-plan")!,
      defaultPrefabComponentCatalog(),
      { far },
    )!;
    view.setStruts(1, 1);
    for (const mesh of view.meshes) {
      const count = mesh.getTotalVertices();
      expect(count).toBeGreaterThan(0);
      const indices = mesh.getIndices()!;
      expect(indices.every((i) => i >= 0 && i < count)).toBe(true);
      expect(mesh.getVerticesData("normal")).toHaveLength(3 * count);
      if (mesh.metadata.shipLanding === "paint") {
        expect(mesh.getVerticesData("color")).toHaveLength(4 * count);
        expect(mesh.getVerticesData("shipSkin")).toHaveLength(2 * count);
      }
    }
    const steps = () => view.meshes[0]!.getVerticesData("position")!.slice();
    view.setStairs(1, "personnel-outer");
    const down = steps();
    view.setStairs(0, "personnel-outer");
    expect(steps().some((v, i) => v !== down[i])).toBe(true);
    view.setStairs(1, "personnel-outer");
    expect(steps().every((v, i) => v === down[i])).toBe(true);
    scene.dispose();
  },
);
