import { expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { createWebGPUShaderHarness } from "@sidereal/render/webgpu-shader-harness";
import { HologramLayer } from "./hologram-layer";
import { hologramBuilder, LINE_LOOK, PANEL_LOOK } from "./hologram-model";

it.each([false, true])(
  "compiles for WebGPU after the first picture and keeps no scene waiting (native shaders %s)",
  async (native) => {
    vi.stubGlobal("location", { search: native ? "?wgsl=1" : "?wgsl=0" });
    const harness = await createWebGPUShaderHarness();
    const scene = new Scene(harness.engine);
    new FreeCamera("camera", Vector3.Zero(), scene);
    const before = harness.modules.length;
    const layer = new HologramLayer("hologram", scene);
    try {
      expect(layer.isReady()).toBe(true);
      const stop = layer.prepare();
      expect(harness.modules).toHaveLength(before);
      scene.onAfterRenderObservable.notifyObservers(scene);
      for (let i = 0; i < 40 && !layer.ready(); i++)
        await new Promise((done) => setTimeout(done, 50));
      expect(harness.failures.map((f) => f.log)).toEqual([]);
      expect(layer.ready()).toBe(true);
      expect(harness.glslStages.count).toBe(native ? 0 : 4);
      stop();

      const b = hologramBuilder();
      b.wall([0, 0], [4, 0], 0, 3, 0, [1, 1, 1], PANEL_LOOK.wall, 0);
      b.line([0, 0, 0], [4, 0, 0], [0, 0], [1, 1, 1], 1, 2, LINE_LOOK.plain);
      const picture = {
        ...{ rect: { x: 0, y: 0, w: 640, h: 400 }, model: b.model() },
        ...{ eye: new Float32Array(16), heights: [0], light: [1] },
        ...{ furniture: 1, fine: 1, still: true },
      };
      expect(layer.show(picture, 1280, 800)).toBeGreaterThan(0);
      // Turning it sends a few numbers, never the model again.
      expect(layer.show({ ...picture }, 1280, 800)).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      scene.dispose();
      harness.dispose();
    }
  },
  60_000,
);

it("has its WebGPU pipelines made while it is hidden, so the first map opens without a wait", async () => {
  vi.stubGlobal("location", { search: "?wgsl=1" });
  const harness = await createWebGPUShaderHarness(),
    engine = harness.engine as unknown as {
      _device: GPUDevice;
      _cacheRenderPipeline: { _device: GPUDevice };
    },
    made = { now: 0, ahead: 0 };
  engine._device = new Proxy(engine._device, {
    get: (target, key) =>
      key === "createRenderPipeline"
        ? () => (made.now++, {})
        : key === "createRenderPipelineAsync"
          ? () => (made.ahead++, Promise.resolve({}))
          : Reflect.get(target, key),
  });
  engine._cacheRenderPipeline._device = engine._device;
  const scene = new Scene(harness.engine);
  new FreeCamera("camera", Vector3.Zero(), scene);
  const layer = new HologramLayer("hologram", scene);
  try {
    const stop = layer.prepare();
    for (let i = 0; i < 40 && !made.ahead; i++) {
      scene.onAfterRenderObservable.notifyObservers(scene);
      await new Promise((done) => setTimeout(done, 50));
    }
    expect(made).toEqual({ now: 0, ahead: 3 });
    const b = hologramBuilder();
    b.wall([0, 0], [4, 0], 0, 3, 0, [1, 1, 1], PANEL_LOOK.wall, 0);
    b.line([0, 0, 0], [4, 0, 0], [0, 0], [1, 1, 1], 1, 2, LINE_LOOK.plain);
    const model = b.model();
    layer.show(
      {
        ...{ rect: { x: 0, y: 0, w: 640, h: 400 }, model, way: model.lines },
        ...{ eye: new Float32Array(16), heights: [0], light: [1] },
        ...{ furniture: 1, fine: 1, still: true },
      },
      1280,
      800,
    );
    harness.engine.beginFrame();
    harness.engine.setDepthBuffer(false);
    layer.render();
    harness.engine.setDepthBuffer(true);
    harness.engine.endFrame();
    expect(made.now).toBe(0);
    stop();
  } finally {
    vi.unstubAllGlobals();
    scene.dispose();
    harness.dispose();
  }
}, 60_000);
