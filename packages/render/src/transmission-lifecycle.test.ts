import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { expect, test, vi } from "vitest";
import { acquireReferenceTransmission } from "./environment/reviewed-native/planet_reference_transmission";
import { buildWhenQuiet } from "./shader-keeping";
import { createGlassShaders } from "./transmission-lifecycle";

test("the picture behind glass has the shaders of what is near and of what is still hidden (#1637)", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
  const asked: string[] = [];
  const box = (name: string, x: number) => {
    const mesh = CreateBox(name, {}, scene);
    mesh.material = new PBRMaterial(name, scene);
    mesh.position.x = x;
    mesh.computeWorldMatrix(true);
    vi.spyOn(mesh, "isReady").mockImplementation(() => {
      // Only so it is the shader of this picture and not that of the screen.
      if (scene.imageProcessingConfiguration.applyByPostProcess)
        asked.push(name);
      return true;
    });
    return mesh;
  };
  const ice = box("ice", 0).material as PBRMaterial;
  ice.subSurface.isRefractionEnabled = true;
  box("ship", 5);
  box("station far away", 50_000);
  const flame = box("flame", 0);
  flame.setEnabled(false);
  buildWhenQuiet(scene, () => [flame]);
  const step = createGlassShaders(scene);
  step("");
  const glass = acquireReferenceTransmission(scene, [ice]),
    target = glass.target as RenderTargetTexture;
  await vi.waitFor(() => expect(target.renderList).toHaveLength(3));
  for (let i = 0; i < 3; i++) step("");
  expect(asked).toEqual(["flame", "ship"]);
  glass.dispose();
  engine.dispose();
});
