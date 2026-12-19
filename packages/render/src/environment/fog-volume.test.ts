import { test, expect } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { createFogVolume } from "./fog-volume";
test("fog follows authored ellipsoids, rebases accurately and skips deep space", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const fog = createFogVolume(scene, new TransformNode("space", scene));
  fog.setRegion({
    center: { x: 0, y: 0, height: 0 },
    radius: 1e9,
    backgroundId: "deep-space",
    fields: [
      {
        id: "f",
        shape: "ellipsoid",
        x: 1e8,
        y: 7,
        height: 2,
        width: 500,
        length: 300,
        depth: 200,
        vertices: [],
        backgroundId: "veil-expanse",
      },
    ],
  });
  fog.update(0, 0, 0);
  expect(scene.meshes).toHaveLength(0);
  fog.update(1e8 + 0.25, 10, 1);
  expect(scene.meshes).toHaveLength(1);
  expect(scene.meshes[0].position.asArray()).toEqual([-0.25, 2, 3]);
  fog.update(0, 0, 2);
  expect(scene.meshes[0].isEnabled()).toBe(false);
  fog.dispose();
  expect(scene.meshes).toHaveLength(0);
  engine.dispose();
});
