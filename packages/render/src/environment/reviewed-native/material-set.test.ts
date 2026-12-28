import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { createReviewedMaterialSet } from "./material-set";
import { showBehindIce } from "./planet-ice-copy";
import { acquireReferenceTransmission } from "./planet_reference_transmission";
import type { ReferenceMaterialRole } from "./planet_reference_materials";

test("a planet asks for the WebP of each picture its kit names as PNG", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const set = await createReviewedMaterialSet(scene, {
    header: {
      layout: "rocky-crater-geology",
      materials: [
        {
          name: "rock",
          linearColor: [1, 1, 1],
          baseColorTexture: "rock-albedo.png",
          normalTexture: "rock-normal.png",
        } as unknown as ReferenceMaterialRole,
      ],
    },
    textureBaseURL: "/reviewed-planets/rocky-r010/",
  });
  const [{ albedoTexture, bumpTexture }] = set.materials;
  expect([albedoTexture, bumpTexture].map((t) => (t as Texture).url)).toEqual([
    "/reviewed-planets/rocky-r010/rock-albedo.webp",
    "/reviewed-planets/rocky-r010/rock-normal.webp",
  ]);
  set.dispose();
  engine.dispose();
});

test("the ice of a planet shows its own ground and the sky, never a ship or a gate", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera("camera", new Vector3(0, 0, -2000), scene);
  camera.maxZ = 10_000;
  scene.activeCamera = camera;
  const box = (name: string, role: string, z: number, size = 10) => {
    const mesh = CreateBox(name, { size }, scene);
    mesh.metadata = { role };
    mesh.position.z = z;
    mesh.material = new PBRMaterial(name, scene);
    return mesh;
  };
  const ice = box("ice", "planet", 90, 60),
    ground = box("ground", "planet", 90, 60);
  box("ship", "hull", 0);
  box("gate", "remote", 150);
  box("world beyond", "planet", 900, 80);
  box("world beside", "planet", 90, 60).position.x = 300;
  showBehindIce(box("sky", "environment", 0, 1200));
  const clear = ice.material as PBRMaterial;
  clear.subSurface.isRefractionEnabled = true;
  const glass = acquireReferenceTransmission(scene, [clear]),
    target = glass.target as RenderTargetTexture;
  let copies = 0;
  target.onBeforeBindObservable.add(() => void copies++);
  for (let i = 0; i < 3; i++) scene.render();
  expect(target.getCustomRenderList!(0, null, 0)!.map((m) => m.name)).toEqual([
    "sky",
    "ground",
    "world beyond",
  ]);
  // Nothing moves: the picture stays. The planet turns: a new one.
  const still = copies;
  expect(still).toBeGreaterThan(0);
  for (let i = 0; i < 5; i++) scene.render();
  expect(copies).toBe(still);
  ice.rotation.y = ground.rotation.y = 0.5;
  scene.render();
  expect(copies).toBe(still + 1);
  // Every other material stays as it is: no second shader, no other setting (#1637).
  expect(
    (scene as Scene & { _transmissionHelper?: unknown })._transmissionHelper,
  ).toBeUndefined();
  glass.dispose();
  engine.dispose();
});
