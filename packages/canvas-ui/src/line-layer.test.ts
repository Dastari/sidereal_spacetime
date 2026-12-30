import { expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { createWebGPUShaderHarness } from "@sidereal/render/webgpu-shader-harness";
import { LineLayer } from "./line-layer";

it.each([false, true])(
  "sends only the needed lines (WebGPU native trial %s)",
  async (native) => {
    vi.stubGlobal("location", { search: native ? "?wgsl=1" : "?wgsl=0" });
    const harness = await createWebGPUShaderHarness();
    const scene = new Scene(harness.engine);
    new FreeCamera("camera", Vector3.Zero(), scene);
    const layer = new LineLayer("lines", scene);
    try {
      const line = (n: number) => {
        layer.pen.clear();
        layer.pen.stroke(
          Array.from({ length: n + 1 }, (_, i) => ({ x: i * 10, y: 5 })),
          { color: "#ffffff", alpha: 1, dashed: true },
        );
        return layer.send(1280, 800);
      };
      line(4);
      expect(line(4)).toBe(4 * 6 * 11 * 4);
      // More than fits: the buffer grows once, then small changes stay small.
      line(400);
      expect(line(1)).toBe(6 * 11 * 4);
      for (let i = 0; i < 40 && !layer.isReady(); i++)
        await new Promise((done) => setTimeout(done, 50));
      expect(harness.failures.map((f) => f.log)).toEqual([]);
      expect(layer.isReady()).toBe(true);
      expect(harness.glslStages.count).toBe(native ? 0 : 2);
      if (native)
        expect(
          harness.modules.some((text) => text.includes("fragmentInputs.vRun")),
        ).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      scene.dispose();
      harness.dispose();
    }
  },
  60_000,
);

it("prewarms the interfaceLines WebGPU pipeline asynchronously so the first draw hits the cache", async () => {
  vi.stubGlobal("location", { search: "?wgsl=1" });
  const harness = await createWebGPUShaderHarness();
  const engineInternals = harness.engine as unknown as {
    _device: GPUDevice;
    _cacheRenderPipeline: { _device: GPUDevice };
  };
  const syncCalls: GPURenderPipelineDescriptor[] = [];
  const asyncCalls: GPURenderPipelineDescriptor[] = [];
  const baseDevice = engineInternals._device;
  engineInternals._device = new Proxy(baseDevice, {
    get: (target, key) => {
      if (key === "createRenderPipeline") {
        return (d: GPURenderPipelineDescriptor) => {
          syncCalls.push(d);
          return {} as GPURenderPipeline;
        };
      }
      if (key === "createRenderPipelineAsync") {
        return (d: GPURenderPipelineDescriptor) => {
          asyncCalls.push(d);
          return Promise.resolve({} as GPURenderPipeline);
        };
      }
      return Reflect.get(target, key);
    },
  });
  engineInternals._cacheRenderPipeline._device = engineInternals._device;
  const scene = new Scene(harness.engine);
  new FreeCamera("camera", Vector3.Zero(), scene);
  const layer = new LineLayer("lines", scene);
  try {
    const stop = layer.prepare();
    for (let i = 0; i < 40 && !layer.isReady(); i++) {
      await new Promise((done) => setTimeout(done, 50));
    }
    expect(layer.isReady()).toBe(true);
    // Simulate a rendered frame while lines are still hidden (e.g. on deck before Tab).
    scene.onAfterRenderObservable.notifyObservers(scene);
    await new Promise((done) => setTimeout(done, 20));
    expect(asyncCalls).toHaveLength(1);
    expect(syncCalls).toHaveLength(0);

    // First real line draw (e.g. pressing Tab into top-down view) must hit the cached pipeline.
    layer.isEnabled = true;
    layer.pen.clear();
    layer.pen.stroke(
      [
        { x: 10, y: 20 },
        { x: 120, y: 80 },
      ],
      { color: "#ffffff", alpha: 1, dashed: false },
    );
    layer.send(1280, 800);
    harness.engine.beginFrame();
    harness.engine.setDepthBuffer(false);
    layer.render();
    harness.engine.setDepthBuffer(true);
    harness.engine.endFrame();
    expect(syncCalls).toHaveLength(0);
    stop();
  } finally {
    vi.unstubAllGlobals();
    scene.dispose();
    harness.dispose();
  }
}, 60_000);
