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
