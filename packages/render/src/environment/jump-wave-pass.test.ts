import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { WebGPUCacheRenderPipeline } from "@babylonjs/core/Engines/WebGPU/webgpuCacheRenderPipeline";
import { WebGPUTextureHelper } from "@babylonjs/core/Engines/WebGPU/webgpuTextureHelper";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { createAntialiasing } from "../antialiasing-pipeline";
import { createWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { createWebGPUShaderHarness } from "../webgpu-shader-harness";
import { createWorldResolution } from "../world-resolution";
import { createJumpWaves } from "./jump-wave-pass";

it.each([1, 0.5])(
  "uses the prepared capture and wave on the first jump at scale %s",
  async (scale) => {
    const harness = await createWebGPUShaderHarness();
    const scene = new Scene(harness.engine);
    // The recording device's GPUTexture proxy supplies every method, even
    // dispose(). Only Babylon's own texture wrappers are internal textures.
    const internal = WebGPUTextureHelper.IsInternalTexture;
    vi.spyOn(WebGPUTextureHelper, "IsInternalTexture").mockImplementation(
      (texture) => typeof texture !== "function" && internal(texture),
    );
    try {
      const resolution = createWorldResolution(harness.engine);
      resolution.set(scale, 1);
      const camera = new FreeCamera("eye", new Vector3(0, 10, 0), scene);
      const aa = createAntialiasing(scene, camera, { initialMode: "msaa" });
      const controller = createWebGPUPipelinePrewarm(scene);
      controller.markFirstFrameReady();
      const waves = createJumpWaves(scene);
      const frame = () => {
        scene.onBeforeRenderObservable.notifyObservers(scene);
        scene.onBeforeCameraRenderObservable.notifyObservers(camera);
      };
      const draw = () => {
        expect(scene.postProcessManager._prepareFrame()).toBe(true);
        scene.postProcessManager._finalizeFrame(false);
      };
      await vi.waitFor(
        () => {
          frame();
          expect(aa.snapshot().effective.mode).toBe("msaa");
        },
        { timeout: 15000 },
      );
      draw();
      const warm = vi.spyOn(
        WebGPUCacheRenderPipeline.prototype,
        "preWarmPipeline",
      );
      // The pass before it does not count as long as its shader is not there.
      let there = false;
      const { capture, ...targets } = aa.waveTargets();
      const late: NonNullable<typeof capture> = Object.create(capture!, {
        isReady: { value: () => there },
      });
      const turns: number[] = [];
      const prepare = () => {
        const before = warm.mock.calls.length;
        const ready = waves.prepare({ ...targets, capture: late });
        turns.push(warm.mock.calls.length - before);
        return ready;
      };
      await vi.waitFor(() => (prepare(), expect(turns).toContain(1)), {
        timeout: 15000,
      });
      expect([prepare(), prepare()]).toEqual([false, false]);
      there = true;
      await vi.waitFor(() => expect(prepare()).toBe(true), { timeout: 15000 });
      expect(turns.filter(Boolean)).toEqual([1, 1]);
      await Promise.all(warm.mock.results.map((r) => r.value));
      expect(waves.attached).toBe(false);
      const wave = {
        key: "a",
        shipId: "a",
        kind: "arrive",
        drive: true,
        own: true,
        x: 0,
        y: 0,
        heading: 0,
        ship: { length: 10, width: 4 },
        at: 0.1,
      } as const;
      waves.update([wave], wave);
      frame();
      expect(waves.attached).toBe(true);
      // Drive Babylon itself. Its alpha mode restores depth writes, and the
      // destination determines winding, samples and the depth attachment.
      const before = WebGPUCacheRenderPipeline.NumCacheMiss;
      const draws = vi.spyOn(harness.engine, "drawElementsType");
      draw();
      expect(draws).toHaveBeenCalledTimes(scale === 1 ? 2 : 3);
      expect(WebGPUCacheRenderPipeline.NumCacheMiss).toBe(before);

      // Other smoothing puts another pass behind the wave.
      waves.update([], wave);
      aa.set({ mode: "fxaa" });
      await vi.waitFor(
        () => {
          frame();
          expect(aa.snapshot().effective.mode).toBe("fxaa");
        },
        { timeout: 15000 },
      );
      draw();
      await vi.waitFor(
        () => expect(waves.prepare(aa.waveTargets())).toBe(true),
        { timeout: 15000 },
      );
      await Promise.all(warm.mock.results.map((r) => r.value));
      waves.update([wave], wave);
      frame();
      const second = WebGPUCacheRenderPipeline.NumCacheMiss;
      draw();
      expect(waves.attached).toBe(true);
      expect(WebGPUCacheRenderPipeline.NumCacheMiss).toBe(second);
      expect(harness.failures).toEqual([]);
      waves.dispose();
      aa.dispose();
      controller.dispose();
    } finally {
      scene.dispose();
      harness.dispose();
      vi.restoreAllMocks();
    }
  },
  60000,
);
