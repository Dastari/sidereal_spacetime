import { expect, it, vi } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { DISTANT_STAR_COUNT } from "../environment/starfield";
import { moldedImageProcessing } from "../molded-plastic";
import {
  createWebGPUShaderHarness,
  describeShaderFailure,
} from "../webgpu-shader-harness";
import { createOrbitalLighting } from "./orbital-lighting";

function preview(scene: Scene) {
  scene.useRightHandedSystem = true;
  return new ArcRotateCamera(
    "preview",
    Math.PI + 0.34,
    Math.PI / 3,
    40,
    Vector3.Zero(),
    scene,
  );
}

it("keeps the two directional sky draws centred during orbit and zoom without light or picking work", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const camera = preview(scene);
  const lighting = createOrbitalLighting(scene);
  expect(scene.meshes).toHaveLength(2);
  expect(scene.lights).toHaveLength(0);
  expect(
    scene.textures.filter((t) => t.name.endsWith("orion-veil-v1.webp")),
  ).toHaveLength(1);
  const stars = scene.getMeshByName("distant-spherical-starfield")!;
  expect(stars.getTotalIndices()).toBe(6 * DISTANT_STAR_COUNT);
  for (const radius of [3, 400]) {
    camera.radius = radius;
    camera.alpha += 0.3;
    camera.getViewMatrix(true);
    for (const mesh of scene.meshes) {
      expect(mesh.metadata.role).toBe("environment");
      expect(mesh.isPickable).toBe(false);
      expect(mesh.material!.disableDepthWrite).toBe(true);
      expect(
        mesh
          .computeWorldMatrix(true)
          .getTranslation()
          .subtract(camera.globalPosition)
          .length(),
      ).toBeLessThan(0.001);
      expect(mesh.rotation.asArray()).toEqual([0, 0, 0]);
    }
  }
  expect(camera._postProcesses.filter(Boolean)).toHaveLength(0);
  lighting.dispose();
  lighting.dispose();
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials).toHaveLength(0);
  expect(scene.textures).toHaveLength(0);
  scene.dispose();
  engine.dispose();
});

it("extracts bright pixels in screen space and releases every preview pass on explicit or scene disposal", () => {
  const engine = new NullEngine();
  engine.getCaps().textureHalfFloatRender = true;
  engine.getCaps().textureHalfFloatLinearFiltering = true;
  const scene = new Scene(engine),
    camera = preview(scene);
  const lighting = createOrbitalLighting(scene);
  expect(camera._postProcesses.filter(Boolean).map((p) => p!.name)).toEqual([
    "highlights",
    "horizontal blur",
    "vertical blur",
    "bloomMerge",
    "imageProcessing",
    "fxaa",
  ]);
  expect(scene.imageProcessingConfiguration.applyByPostProcess).toBe(true);
  const grading = moldedImageProcessing(scene);
  expect(grading.applyByPostProcess).toBe(true);
  expect(
    camera._postProcesses.find((pass) => pass?.name === "imageProcessing"),
  ).toHaveProperty("imageProcessingConfiguration", grading);
  lighting.dispose();
  expect(camera._postProcesses.filter(Boolean)).toHaveLength(0);
  expect(scene.autoClear).toBe(true);
  expect(scene.imageProcessingConfiguration.applyByPostProcess).toBe(false);
  expect(grading.applyByPostProcess).toBe(false);
  expect(engine.postProcesses).toHaveLength(0);
  createOrbitalLighting(scene);
  scene.dispose();
  expect(engine.postProcesses).toHaveLength(0);
  engine.dispose();
});

it("compiles the directional sky through Babylon's WebGPU GLSL translation", async () => {
  const harness = await createWebGPUShaderHarness();
  const ready = vi
    .spyOn(BaseTexture.prototype, "isReady")
    .mockReturnValue(true);
  const scene = new Scene(harness.engine);
  scene.useDelayedTextureLoading = true;
  try {
    preview(scene);
    createOrbitalLighting(scene);
    const mesh = scene.getMeshByName("orbital-nebula")!;
    await mesh.material!.forceCompilationAsync(mesh);
    expect(harness.glslStages.count).toBeGreaterThanOrEqual(2);
    expect(harness.failures.map(describeShaderFailure)).toEqual([]);
  } finally {
    ready.mockRestore();
    scene.dispose();
    harness.dispose();
  }
}, 60_000);
