import { expect, it } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Scene } from "@babylonjs/core/scene";
import { Vector3, Matrix } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { createCargoPreview } from "./cargo-preview";
import {
  createWebGPUShaderHarness,
  describeShaderFailure,
} from "./webgpu-shader-harness";

it("compiles the cargo footprint and prop hologram through the game's WebGPU pipeline", async () => {
  const harness = await createWebGPUShaderHarness();
  const scene = new Scene(harness.engine);
  try {
    new ArcRotateCamera("camera", 0.4, 0.89, 8, Vector3.Zero(), scene);
    const parent = new TransformNode("test", scene);
    const preview = createCargoPreview(
      parent,
      cargoContainerSpec("cargo-crate-small")!,
    );
    preview.move(Matrix.Identity(), Matrix.Identity(), true);
    preview.bind([CreateBox("probe", {}, scene)], Matrix.Identity());
    const meshes = parent.getChildMeshes();
    expect(meshes).toHaveLength(2);
    for (const m of meshes) await m.material!.forceCompilationAsync(m);
    expect(harness.failures.map(describeShaderFailure)).toEqual([]);
    expect(harness.glslStages.count).toBeGreaterThanOrEqual(4);
    preview.dispose();
  } finally {
    scene.dispose();
    harness.dispose();
  }
}, 30000);
