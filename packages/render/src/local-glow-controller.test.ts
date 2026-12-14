import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { createDebugFeatures } from "./debug-features";
import { createLocalGlowController } from "./local-glow-controller";

test("local glow controller deduplicates emitters, cleans disposed meshes, and sleeps when idle", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("cam", Vector3.Zero(), scene);
  const glow = new GlowLayer("local-instruments", scene, {
    mainTextureFixedSize: 128,
    blurKernelSize: 16,
  });
  const removeSpy = vi.spyOn(glow, "removeIncludedOnlyMesh");
  const debugFeatures = createDebugFeatures(scene, []);
  const controller = createLocalGlowController(
    glow,
    () => debugFeatures.snapshot().glow,
  );
  try {
    // Starts asleep with no emitters.
    expect(controller.sync()).toBe(false);
    expect(glow.isEnabled).toBe(false);

    // Registering the same emitter repeatedly deduplicates tracking and inclusion.
    const parent = new TransformNode("fx-root", scene);
    const beam = CreateBox("beam", {}, scene);
    beam.parent = parent;
    controller.include(beam);
    controller.include(beam);
    expect(controller.count()).toBe(1);
    expect(glow.hasMesh(beam)).toBe(true);

    // Wakes up when an emitter is enabled and visible.
    expect(controller.sync()).toBe(true);
    expect(glow.isEnabled).toBe(true);

    // Sleeps when hidden via setEnabled, ancestor disable, isVisible, or visibility=0.
    beam.setEnabled(false);
    expect(controller.sync()).toBe(false);
    expect(glow.isEnabled).toBe(false);

    beam.setEnabled(true);
    expect(controller.sync()).toBe(true);
    parent.setEnabled(false);
    expect(controller.sync()).toBe(false);
    parent.setEnabled(true);
    expect(controller.sync()).toBe(true);

    beam.isVisible = false;
    expect(controller.sync()).toBe(false);
    beam.isVisible = true;
    expect(controller.sync()).toBe(true);

    beam.visibility = 0;
    expect(controller.sync()).toBe(false);
    beam.visibility = 0.5;
    expect(controller.sync()).toBe(true);

    // Preserves F3 debugFeatures glow toggle both ways.
    debugFeatures.toggle("glow");
    expect(glow.isEnabled).toBe(false);
    expect(controller.sync()).toBe(false);
    expect(glow.isEnabled).toBe(false);

    // While F3 glow is off, hiding emitter then turning F3 glow back on stays asleep.
    beam.setEnabled(false);
    debugFeatures.toggle("glow");
    expect(controller.sync()).toBe(false);
    expect(glow.isEnabled).toBe(false);

    // Re-enabling emitter with F3 glow on wakes immediately.
    beam.setEnabled(true);
    expect(controller.sync()).toBe(true);
    expect(glow.isEnabled).toBe(true);

    // Toggling F3 glow off while sleeping and back on while active wakes properly.
    beam.setEnabled(false);
    expect(controller.sync()).toBe(false);
    debugFeatures.toggle("glow");
    beam.setEnabled(true);
    debugFeatures.toggle("glow");
    expect(controller.sync()).toBe(true);
    expect(glow.isEnabled).toBe(true);

    // Disposing the mesh removes it from tracked emitters and GlowLayer inclusion list.
    beam.dispose();
    expect(controller.count()).toBe(0);
    expect(removeSpy).toHaveBeenCalledWith(beam);
    expect(controller.sync()).toBe(false);
    expect(glow.isEnabled).toBe(false);
  } finally {
    controller.dispose();
    debugFeatures.dispose();
    glow.dispose();
    scene.dispose();
    engine.dispose();
  }
});
