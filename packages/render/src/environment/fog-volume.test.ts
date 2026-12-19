import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { test, expect, vi } from "vitest";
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
  const material = scene.meshes[0].material as ShaderMaterial;
  const vector = vi.spyOn(material, "setVector3");
  const array = vi.spyOn(material, "setArray3");
  fog.update(1e8, 7, 3);
  expect(scene.meshes[0].isEnabled()).toBe(true);
  expect(array).not.toHaveBeenCalled();
  expect(
    vector.mock.calls.map(([name, v]) => [name, [v.x, v.y, v.z]]),
  ).toContainEqual(["radii", [250, 100, 150]]);
  expect(
    vector.mock.calls.map(([name, v]) => [name, [v.x, v.y, v.z]]),
  ).toContainEqual(["hue", [0.29, 0.54, 0.63]]);
  fog.dispose();
  expect(scene.meshes).toHaveLength(0);
  engine.dispose();
});
