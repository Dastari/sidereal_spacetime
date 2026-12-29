import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { WebGPUCacheRenderPipeline } from "@babylonjs/core/Engines/WebGPU/webgpuCacheRenderPipeline";
import { WebGPUTextureHelper } from "@babylonjs/core/Engines/WebGPU/webgpuTextureHelper";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { createFlightEffects } from "./flight-effects";
import { createJumpGlowPreparation } from "./jump-effects";
import { buildWhenQuiet, createQuietBuild } from "./shader-keeping";
import { createWebGPUPipelinePrewarm } from "./webgpu-pipeline-prewarm";
import { createWebGPUShaderHarness } from "./webgpu-shader-harness";

it("promotes only the imminent effects when a gate enters range after the quiet scan", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const queue = createWebGPUPipelinePrewarm(scene);
    const submit = vi.spyOn(queue, "enqueue");
    const wake = CreateBox("wake", {}, scene),
      other = CreateBox("unrelated", {}, scene);
    buildWhenQuiet(scene, () => [wake], "jump");
    buildWhenQuiet(scene, () => [other]);
    const scan = createQuietBuild(scene);
    scan(0, false);
    expect(submit).not.toHaveBeenCalled();
    scan(1, true);
    scan(1002, true);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]?.[0]).toBe(wake);
    expect(submit.mock.calls[0]?.[1]).toBe("jump");
    queue.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("prepares the three local glow draws on separate turns without enabling the plume or its layer", async () => {
  const harness = await createWebGPUShaderHarness();
  const scene = new Scene(harness.engine);
  const internal = WebGPUTextureHelper.IsInternalTexture;
  vi.spyOn(WebGPUTextureHelper, "IsInternalTexture").mockImplementation(
    (texture) => typeof texture !== "function" && internal(texture),
  );
  try {
    scene.useRightHandedSystem = true;
    new FreeCamera("eye", new Vector3(0, 10, 0), scene);
    const queue = createWebGPUPipelinePrewarm(scene);
    queue.markFirstFrameReady();
    const layer = new GlowLayer("local-instruments", scene, {
      mainTextureFixedSize: 512,
      blurKernelSize: 24,
    });
    layer.isEnabled = false;
    const plume = createFlightEffects(scene, new TransformNode("ship", scene));
    const step = createJumpGlowPreparation(scene, layer);
    const warm = vi.spyOn(
      WebGPUCacheRenderPipeline.prototype,
      "preWarmPipeline",
    );
    const original = harness.engine.currentRenderPassId;
    let frame = 0;
    vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
    const unsupported = createJumpGlowPreparation(scene, layer);
    const empty = new Mesh("empty", scene);
    const inspect = vi.spyOn(queue, "snapshot");
    unsupported(empty);
    frame++;
    unsupported(empty);
    expect(inspect).toHaveBeenCalledTimes(1);
    inspect.mockRestore();
    empty.dispose();
    const turns: number[] = [];
    await vi.waitFor(
      () => {
        frame++;
        const before = warm.mock.calls.length;
        step(plume.sample);
        step(plume.sample);
        turns.push(warm.mock.calls.length - before);
        expect(warm.mock.calls).toHaveLength(3);
      },
      { timeout: 15000 },
    );
    await Promise.all(warm.mock.results.map((r) => r.value));
    expect(turns.filter(Boolean)).toEqual([1, 1, 1]);
    expect(
      warm.mock.calls.map(([, e]) =>
        typeof e.name === "string" ? e.name : e.name.fragment,
      ),
    ).toEqual(["glowMapGeneration", "kernelBlur", "glowMapMerge"]);
    expect(harness.engine.currentRenderPassId).toBe(original);
    expect(layer.isEnabled).toBe(false);
    expect(plume.sample.isEnabled()).toBe(false);
    expect(plume.meshes).toHaveLength(0);
    expect(harness.failures).toEqual([]);
    plume.dispose();
    queue.dispose();
  } finally {
    scene.dispose();
    harness.dispose();
    vi.restoreAllMocks();
  }
}, 60000);
