import { afterEach, expect, it, vi } from "vitest";
import { Tools } from "@babylonjs/core/Misc/tools";
import { WebGPUEngine } from "@babylonjs/core/Engines/webgpuEngine";
import {
  __resetWebGPUCompilersForTest,
  createWebGPUEngine,
  prepareWebGPUCompilers,
} from "./webgpu-backend";

afterEach(() => {
  __resetWebGPUCompilersForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("resets prepareWebGPUCompilers on blocked files and still starts createWebGPUEngine", async () => {
  vi.stubGlobal("navigator", {
    gpu: { getPreferredCanvasFormat: () => "bgra8unorm" },
  });
  vi.stubGlobal("document", {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  const scope = globalThis as unknown as {
    glslang?: (path: string) => Promise<unknown>;
    twgsl?: (path: string) => Promise<unknown>;
  };
  delete scope.glslang;
  delete scope.twgsl;

  // Both compiler files blocked on first attempt.
  let blocked = true;
  const loadSpy = vi
    .spyOn(Tools, "LoadBabylonScriptAsync")
    .mockImplementation(async (url: string) => {
      if (blocked) throw new Error(`blocked: ${url}`);
      if (url.includes("glslang")) {
        scope.glslang = async () => ({ compileGLSL: vi.fn() });
      }
      if (url.includes("twgsl")) {
        scope.twgsl = async () => ({ convertSpirV2WGSL: vi.fn() });
      }
    });

  const first = await prepareWebGPUCompilers();
  expect(first).toEqual({});
  expect(loadSpy).toHaveBeenCalledTimes(2);

  // Engine startup must still succeed without waiting or failing on the blocked preload.
  vi.spyOn(WebGPUEngine, "IsSupportedAsync", "get").mockResolvedValue(true);
  const initSpy = vi
    .spyOn(WebGPUEngine.prototype, "initAsync")
    .mockResolvedValue(undefined);
  const fakeCanvas = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getContext: vi.fn(),
  } as unknown as HTMLCanvasElement;
  const engine = await createWebGPUEngine(fakeCanvas);
  expect(engine).toBeInstanceOf(WebGPUEngine);
  expect(initSpy).toHaveBeenCalledTimes(1);
  const [glslangOpts, twgslOpts] = initSpy.mock.calls[0]!;
  expect(glslangOpts?.glslang).toBeUndefined();
  expect(twgslOpts?.twgsl).toBeUndefined();

  // Because failure cleared compilersPromise, unblocking allows a later retry to succeed.
  blocked = false;
  const second = await prepareWebGPUCompilers();
  expect(second.glslang).toBeDefined();
  expect(second.twgsl).toBeDefined();
  expect(loadSpy).toHaveBeenCalledTimes(4);
});

it("does not block createWebGPUEngine when compiler preloading hangs", async () => {
  vi.stubGlobal("navigator", {
    gpu: { getPreferredCanvasFormat: () => "bgra8unorm" },
  });
  vi.stubGlobal("document", {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  const scope = globalThis as unknown as {
    glslang?: (path: string) => Promise<unknown>;
    twgsl?: (path: string) => Promise<unknown>;
  };
  delete scope.glslang;
  delete scope.twgsl;

  // Both compiler files hang indefinitely.
  vi.spyOn(Tools, "LoadBabylonScriptAsync").mockImplementation(
    () => new Promise<void>(() => {}),
  );
  void prepareWebGPUCompilers();

  vi.spyOn(WebGPUEngine, "IsSupportedAsync", "get").mockResolvedValue(true);
  const initSpy = vi
    .spyOn(WebGPUEngine.prototype, "initAsync")
    .mockResolvedValue(undefined);
  const fakeCanvas = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getContext: vi.fn(),
  } as unknown as HTMLCanvasElement;
  const engine = await createWebGPUEngine(fakeCanvas);
  expect(engine).toBeInstanceOf(WebGPUEngine);
  expect(initSpy).toHaveBeenCalledTimes(1);
});
