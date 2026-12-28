import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { createEntryBeam, entryPose, ENTRY_BEAM_MS } from "./entry-beam";
import { askBrowser, browserWanted } from "./webgpu-browser-check";
it("charges before lift, accelerates and runs backwards on arrival", () => {
  expect(entryPose(600, false).lift).toBe(0);
  expect(entryPose(700, false).stretch).toBeLessThan(1);
  expect(entryPose(1100, false).lift).toBeGreaterThan(
    5 * entryPose(900, false).lift,
  );
  for (let t = 0; t <= ENTRY_BEAM_MS; t += 25) {
    const a = entryPose(t, false),
      b = entryPose(ENTRY_BEAM_MS - t, true);
    expect(a.lift).toBeCloseTo(b.lift);
    expect(a.width).toBeCloseTo(b.width);
  }
});
it("leaves the avatar and nearby objects at their actual deck pose after rendering", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const root = new TransformNode("deck", scene),
      actor = new TransformNode("body", scene),
      crate = new TransformNode("crate", scene);
    actor.parent = crate.parent = root;
    actor.position.y = 2;
    const beam = createEntryBeam(actor, true);
    beam.draw(0, () => {
      expect(actor.position.y).toBeGreaterThan(4);
      expect(crate.position.y).toBe(0);
    });
    expect(actor.position.y).toBe(2);
    expect(actor.scaling.x).toBe(1);
    expect(beam.draw(ENTRY_BEAM_MS, () => {})).toBe(false);
    expect(scene.meshes.length).toBe(0);
  } finally {
    engine.dispose();
  }
});

it.each([false, true])(
  "compiles the entry column on WebGPU with native WGSL %s",
  async (native) => {
    const { createWebGPUShaderHarness, describeShaderFailure } =
      await import("./webgpu-shader-harness");
    const { ArcRotateCamera } =
      await import("@babylonjs/core/Cameras/arcRotateCamera");
    const { Vector3 } = await import("@babylonjs/core/Maths/math.vector");
    const harness = await createWebGPUShaderHarness();
    const scene = new Scene(harness.engine);
    try {
      vi.stubGlobal("location", { search: native ? "?wgsl=1" : "" });
      new ArcRotateCamera("camera", 0.4, 1, 6, Vector3.Zero(), scene);
      const beam = createEntryBeam(new TransformNode("actor", scene), true);
      const column = scene.meshes[0];
      await column.material!.forceCompilationAsync(column);
      expect(harness.failures.map(describeShaderFailure)).toEqual([]);
      expect(harness.glslStages.count).toBe(native ? 0 : 2);
      expect(harness.modules.length).toBeGreaterThanOrEqual(2);
      if (browserWanted)
        expect((await askBrowser(harness.modules)).filter(Boolean)).toEqual([]);
      beam.dispose();
    } finally {
      vi.unstubAllGlobals();
      scene.dispose();
      harness.dispose();
    }
  },
  60000,
);
