import { expect, it } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { createContactShading } from "./contact-shading";
import {
  ensureScenePassTarget,
  resolveScenePassTarget,
} from "./webgpu-pipeline-prewarm";

it("knows its targets while loading and after a change, before any picture is drawn", () => {
  // Otherwise all that is prepared under the cover is for the canvas, and the first pictures build it again.
  const engine = new NullEngine();
  engine.getCaps().drawBuffersExtension = true;
  engine._features.supportSSAO2 = true;
  engine.createMultipleRenderTarget = (size) =>
    engine.createRenderTargetTexture(size, {});
  engine.buildTextureLayout = () => [];
  const scene = new Scene(engine),
    camera = new ArcRotateCamera("camera", 0, 1, 20, Vector3.Zero(), scene);
  scene.activeCamera = camera;
  try {
    const shading = createContactShading(
      scene,
      camera,
      { snapshot: () => ({ effective: { mode: "msaa", samples: 4 } }) },
      true,
    );
    shading.prepare();
    ensureScenePassTarget(scene);
    expect(scene.getFrameId()).toBe(0);
    expect(resolveScenePassTarget(scene).mrt).toBe(true);
    shading.enabled = false;
    expect(shading.active).toBe(false);
    shading.enabled = true;
    ensureScenePassTarget(scene);
    expect(resolveScenePassTarget(scene).mrt).toBe(true);
  } finally {
    engine.dispose();
  }
});
