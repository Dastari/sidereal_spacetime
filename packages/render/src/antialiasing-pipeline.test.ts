import { afterEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import { PassPostProcess } from "@babylonjs/core/PostProcesses/passPostProcess";
import { createAntialiasing } from "./antialiasing-pipeline";
import { ANTIALIASING_STORAGE_KEY } from "./antialiasing-settings";
afterEach(() => vi.restoreAllMocks());
it("warms before attachment, owns true first-target samples, tracks external passes and disposes only owned resources", () => {
  const engine = new NullEngine();
  engine.getCaps().maxMSAASamples = 4;
  const scene = new Scene(engine),
    camera = new FreeCamera("camera", Vector3.Zero(), scene);
  scene.activeCamera = camera;
  const display = new PassPostProcess("display", 1, camera),
    selection = new PassPostProcess("selection", 1, null, undefined, engine);
  const data = new Map<string, string>();
  const aa = createAntialiasing(scene, camera, {
    storage: {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        data.set(k, v);
      },
    },
  });
  const ready = vi
    .spyOn(PostProcess.prototype, "isReady")
    .mockReturnValue(false);
  const tick = () => scene.onBeforeRenderObservable.notifyObservers(scene);
  tick();
  expect(camera._postProcesses.filter(Boolean)).toEqual([display]);
  expect(aa.snapshot().pending).toBe(true);
  ready.mockReturnValue(true);
  tick();
  expect(camera._postProcesses.filter(Boolean)[0]?.name).toBe(
    "sidereal-aa-scene",
  );
  expect(camera._postProcesses.filter(Boolean)[0]?.samples).toBe(4);
  aa.set({ mode: "msaa-fxaa" });
  tick();
  camera.attachPostProcess(selection);
  scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  expect(camera._postProcesses.filter(Boolean).map((p) => p!.name)).toEqual([
    "sidereal-aa-scene",
    "display",
    "selection",
    "sidereal-aa-fxaa",
  ]);
  aa.set({ mode: "off" });
  tick();
  expect(camera._postProcesses.filter(Boolean)[0]?.samples).toBe(1);
  expect(aa.snapshot().effective.mode).toBe("off");
  expect(JSON.parse(data.get(ANTIALIASING_STORAGE_KEY)!)).toEqual({
    mode: "off",
    samples: 4,
  });
  aa.dispose();
  aa.dispose();
  expect(camera._postProcesses.filter(Boolean)).toEqual([display, selection]);
  scene.dispose();
  engine.dispose();
});
it("restores device preference and falls back honestly when temporal integration is absent", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera("camera", Vector3.Zero(), scene);
  scene.activeCamera = camera;
  vi.spyOn(PostProcess.prototype, "isReady").mockReturnValue(true);
  const aa = createAntialiasing(scene, camera, {
    storage: {
      getItem: () => '{"mode":"taa","samples":8}',
      setItem: () => {
        throw new Error("storage denied");
      },
    },
  });
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(aa.snapshot()).toMatchObject({
    requested: { mode: "taa", samples: 8 },
    effective: { mode: "fxaa", reason: expect.any(String) },
    pending: false,
  });
  expect(() => aa.reset()).not.toThrow();
  aa.dispose();
  scene.dispose();
  engine.dispose();
});
it("unready replacement does not detach a working pass and reports bounded warmup failure", () => {
  const engine = new NullEngine();
  engine.getCaps().maxMSAASamples = 4;
  const scene = new Scene(engine),
    camera = new FreeCamera("camera", Vector3.Zero(), scene);
  scene.activeCamera = camera;
  const ready = vi
    .spyOn(PostProcess.prototype, "isReady")
    .mockReturnValue(true);
  const aa = createAntialiasing(scene, camera, {
    storage: { getItem: () => null, setItem: () => {} },
  });
  scene.onBeforeRenderObservable.notifyObservers(scene);
  const first = camera._postProcesses.find(Boolean);
  ready.mockReturnValue(false);
  aa.set({ mode: "fxaa" });
  for (let i = 0; i < 301; i++)
    scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(camera._postProcesses.find(Boolean)).toBe(first);
  expect(aa.snapshot()).toMatchObject({
    pending: false,
    effective: { mode: "msaa" },
    error: expect.any(String),
  });
  aa.dispose();
  scene.dispose();
  engine.dispose();
});
it("resets temporal history and releases its material jitter owner across repeat toggles", async () => {
  const { StandardMaterial } =
    await import("@babylonjs/core/Materials/standardMaterial");
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera("camera", Vector3.Zero(), scene);
  scene.activeCamera = camera;
  Object.assign(engine.getCaps(), {
    texelFetch: true,
    drawBuffersExtension: true,
    textureHalfFloatRender: true,
    textureHalfFloatLinearFiltering: true,
  });
  const material = new StandardMaterial("subject", scene);
  vi.spyOn(PostProcess.prototype, "isReady").mockReturnValue(true);
  const aa = createAntialiasing(scene, camera, {
    temporalResetIntegrated: true,
    storage: { getItem: () => '{"mode":"taa","samples":4}', setItem: () => {} },
  });
  const tick = () => scene.onBeforeRenderObservable.notifyObservers(scene);
  for (let i = 0; i < 3; i++) {
    aa.set({ mode: "taa" });
    tick();
    expect(aa.snapshot().effective.mode).toBe("taa");
    const plugin = material.pluginManager!.getPlugin(
      "TAAJitter",
    ) as unknown as { isEnabled: boolean; manager: unknown };
    expect(plugin.isEnabled).toBe(true);
    const previewScene = new Scene(engine);
    const preview = new StandardMaterial("inventory-preview", previewScene);
    expect(preview.pluginManager?.getPlugin("TAAJitter")).toBeFalsy();
    previewScene.dispose();
    aa.resetHistory();
    expect(camera._postProcesses.length).toBeLessThanOrEqual(4);
    expect(camera._postProcesses.filter(Boolean).map((p) => p!.name)).toEqual([
      "TAA",
      "TAAPass",
    ]);
    aa.set({ mode: "off" });
    tick();
    expect(plugin.isEnabled).toBe(false);
    expect(plugin.manager).toBeNull();
  }
  aa.dispose();
  scene.dispose();
  engine.dispose();
});
it("samples skin changes after later scene observers and coalesces one reset before the actual camera draw", async () => {
  const { Skeleton } = await import("@babylonjs/core/Bones/skeleton");
  const { Mesh } = await import("@babylonjs/core/Meshes/mesh");
  const { ThinTAAPostProcess } =
    await import("@babylonjs/core/PostProcesses/thinTAAPostProcess");
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera("camera", Vector3.Zero(), scene);
  scene.activeCamera = camera;
  Object.assign(engine.getCaps(), {
    texelFetch: true,
    drawBuffersExtension: true,
    textureHalfFloatRender: true,
    textureHalfFloatLinearFiltering: true,
  });
  vi.spyOn(PostProcess.prototype, "isReady").mockReturnValue(true);
  const aa = createAntialiasing(scene, camera, {
    temporalResetIntegrated: true,
    storage: { getItem: () => '{"mode":"taa","samples":4}', setItem: () => {} },
  });
  const skeleton = new Skeleton("skin", "skin", scene),
    mesh = new Mesh("skin", scene);
  mesh.skeleton = skeleton;
  const palette = new Float32Array([1, 0, 0, 1]);
  vi.spyOn(skeleton, "isUsingTextureForMatrices", "get").mockReturnValue(true);
  vi.spyOn(skeleton, "getTransformMatrices").mockReturnValue(palette);
  const reset = vi.spyOn(ThinTAAPostProcess.prototype, "_reset");
  scene.onBeforeRenderObservable.notifyObservers(scene);
  scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  reset.mockClear();
  scene.onBeforeRenderObservable.add(() => {
    palette[1] = 0.5;
    aa.resetHistory();
    aa.resetHistory();
  });
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(reset).not.toHaveBeenCalled();
  scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  expect(reset).toHaveBeenCalledTimes(1);
  expect(aa.snapshot().effective.reason).toContain("skin changes");
  scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  expect(reset).toHaveBeenCalledTimes(1);
  aa.dispose();
  scene.dispose();
  engine.dispose();
});

function configureWebGLContext(
  engine: NullEngine,
  antialias: boolean,
  extra?: { snapshotRendering?: boolean; isWebGPU?: boolean; mockGl?: boolean },
) {
  if (extra?.mockGl !== false) {
    Object.assign(engine, {
      _gl: {
        getContextAttributes: () => ({ antialias }),
        getExtension: () => null,
      },
    });
  }
  if (extra?.snapshotRendering !== undefined) {
    vi.spyOn(engine, "snapshotRendering", "get").mockReturnValue(
      extra.snapshotRendering,
    );
  }
  (
    engine as unknown as { _creationOptions: { antialias?: boolean } }
  )._creationOptions.antialias = antialias;
  if (extra?.isWebGPU !== undefined) {
    vi.spyOn(engine, "isWebGPU", "get").mockReturnValue(extra.isWebGPU);
  }
}

it("bypasses off-mode RTT capture on a confirmed single-sample WebGL context with no foreign passes", () => {
  const engine = new NullEngine();
  engine.getCaps().maxMSAASamples = 4;
  configureWebGLContext(engine, false);
  const scene = new Scene(engine),
    camera = new FreeCamera("camera", Vector3.Zero(), scene);
  scene.activeCamera = camera;
  vi.spyOn(PostProcess.prototype, "isReady").mockReturnValue(true);
  const data = new Map<string, string>();
  const aa = createAntialiasing(scene, camera, {
    storage: {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        data.set(k, v);
      },
    },
  });
  const tick = () => {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  };
  // Default MSAA uses capture RTT.
  tick();
  expect(camera._postProcesses.filter(Boolean).map((p) => p!.name)).toEqual([
    "sidereal-aa-scene",
  ]);
  expect(camera._postProcesses[0]?.samples).toBe(4);
  // Switching to off bypasses capture RTT completely and preserves preferred samples.
  aa.set({ mode: "off" });
  tick();
  expect(camera._postProcesses).toEqual([]);
  expect(scene.postProcesses).toEqual([]);
  expect(aa.snapshot()).toMatchObject({
    requested: { mode: "off", samples: 4 },
    effective: { mode: "off", samples: 1, renderScale: 1, fxaa: false },
    pending: false,
  });
  expect(JSON.parse(data.get(ANTIALIASING_STORAGE_KEY)!)).toEqual({
    mode: "off",
    samples: 4,
  });
  aa.dispose();
  scene.dispose();
  engine.dispose();
});

it("keeps single-sample off-mode capture when hardware AA, WebGPU, snapshot replay, or multi-camera is active", () => {
  const cases: {
    name: string;
    setup: (engine: NullEngine, scene: Scene, camera: FreeCamera) => void;
  }[] = [
    {
      name: "hardware-aa",
      setup: (engine) => configureWebGLContext(engine, true),
    },
    {
      name: "webgpu",
      setup: (engine) =>
        configureWebGLContext(engine, false, { isWebGPU: true }),
    },
    {
      name: "snapshot-replay",
      setup: (engine) =>
        configureWebGLContext(engine, false, { snapshotRendering: true }),
    },
    {
      name: "multi-camera",
      setup: (engine, scene, camera) => {
        configureWebGLContext(engine, false);
        const aux = new FreeCamera("aux", Vector3.Zero(), scene);
        scene.activeCameras = [camera, aux];
      },
    },
    {
      name: "output-render-target",
      setup: (engine, _scene, camera) => {
        configureWebGLContext(engine, false);
        camera.outputRenderTarget = {} as FreeCamera["outputRenderTarget"];
      },
    },
  ];
  for (const testCase of cases) {
    const engine = new NullEngine();
    const scene = new Scene(engine),
      camera = new FreeCamera("camera", Vector3.Zero(), scene);
    scene.activeCamera = camera;
    testCase.setup(engine, scene, camera);
    vi.spyOn(PostProcess.prototype, "isReady").mockReturnValue(true);
    const aa = createAntialiasing(scene, camera, {
      storage: {
        getItem: () => '{"mode":"off","samples":4}',
        setItem: () => {},
      },
    });
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onBeforeCameraRenderObservable.notifyObservers(camera);
    expect(
      camera._postProcesses.filter(Boolean).map((p) => p!.name),
      testCase.name,
    ).toEqual(["sidereal-aa-scene"]);
    expect(camera._postProcesses[0]?.samples, testCase.name).toBe(1);
    aa.dispose();
    scene.dispose();
    engine.dispose();
    vi.restoreAllMocks();
  }
});

it("transitions cleanly out of and back into off-mode bypass when a late selection pass attaches and detaches", () => {
  const engine = new NullEngine();
  configureWebGLContext(engine, false);
  const scene = new Scene(engine),
    camera = new FreeCamera("camera", Vector3.Zero(), scene);
  scene.activeCamera = camera;
  const ready = vi
    .spyOn(PostProcess.prototype, "isReady")
    .mockReturnValue(false);
  const aa = createAntialiasing(scene, camera, {
    storage: {
      getItem: () => '{"mode":"off","samples":4}',
      setItem: () => {},
    },
  });
  scene.onBeforeRenderObservable.notifyObservers(scene);
  scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  expect(camera._postProcesses).toEqual([]);
  expect(aa.snapshot().pending).toBe(false);

  // Late foreign selection pass attaches while capture pass is still warming.
  const selection = new PassPostProcess(
    "selection-outline",
    1,
    null,
    undefined,
    engine,
  );
  camera.attachPostProcess(selection);
  scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  expect(camera._postProcesses.filter(Boolean)).toEqual([selection]);
  expect(aa.snapshot().pending).toBe(true);

  // Once warmed, capture attaches before the selection pass prior to draw.
  ready.mockReturnValue(true);
  scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  expect(camera._postProcesses.filter(Boolean).map((p) => p!.name)).toEqual([
    "sidereal-aa-scene",
    "selection-outline",
  ]);
  expect(camera._postProcesses[0]?.samples).toBe(1);
  expect(aa.snapshot().pending).toBe(false);

  // Removing the selection pass returns cleanly to zero-RTT bypass.
  camera.detachPostProcess(selection);
  scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  expect(camera._postProcesses).toEqual([]);
  expect(scene.postProcesses.filter((p) => p !== selection)).toEqual([]);

  selection.dispose(camera);
  aa.dispose();
  scene.dispose();
  engine.dispose();
});

it("exits and re-enters off-mode bypass when pre-pass or SSAO render pipelines toggle", () => {
  const engine = new NullEngine();
  configureWebGLContext(engine, false);
  const scene = new Scene(engine),
    camera = new FreeCamera("camera", Vector3.Zero(), scene);
  scene.activeCamera = camera;
  vi.spyOn(PostProcess.prototype, "isReady").mockReturnValue(true);
  const aa = createAntialiasing(scene, camera, {
    storage: {
      getItem: () => '{"mode":"off","samples":4}',
      setItem: () => {},
    },
  });
  const tick = () => {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  };
  tick();
  expect(camera._postProcesses).toEqual([]);

  // Pre-pass renderer activation disables bypass.
  const fakePrePass = {
    enabled: true,
    defaultRT: { enabled: true },
    markAsDirty: () => {},
  };
  (scene as unknown as { _prePassRenderer?: unknown })._prePassRenderer =
    fakePrePass;
  tick();
  expect(camera._postProcesses.filter(Boolean).map((p) => p!.name)).toEqual([
    "sidereal-aa-scene",
  ]);

  // Disabling pre-pass returns cleanly to bypass.
  fakePrePass.enabled = false;
  fakePrePass.defaultRT.enabled = false;
  tick();
  expect(camera._postProcesses).toEqual([]);

  // Foreign render pipeline attached to this camera also disables bypass.
  const fakePipelines: Record<string, { cameras: FreeCamera[] } | undefined> = {
    ssao2: { cameras: [camera] },
  };
  (
    scene as unknown as {
      _postProcessRenderPipelineManager?: {
        _renderPipelines: typeof fakePipelines;
      };
    }
  )._postProcessRenderPipelineManager = { _renderPipelines: fakePipelines };
  tick();
  expect(camera._postProcesses.filter(Boolean).map((p) => p!.name)).toEqual([
    "sidereal-aa-scene",
  ]);

  delete fakePipelines.ssao2;
  tick();
  expect(camera._postProcesses).toEqual([]);
  expect(scene.postProcesses).toEqual([]);

  (scene as unknown as { _prePassRenderer?: unknown })._prePassRenderer =
    undefined;
  (
    scene as unknown as { _postProcessRenderPipelineManager?: unknown }
  )._postProcessRenderPipelineManager = undefined;
  aa.dispose();
  scene.dispose();
  engine.dispose();
});

it("handles repeated mode toggling with off-mode bypass without leaking post-processes or null slots", () => {
  const engine = new NullEngine();
  engine.getCaps().maxMSAASamples = 4;
  configureWebGLContext(engine, false);
  const scene = new Scene(engine),
    camera = new FreeCamera("camera", Vector3.Zero(), scene);
  scene.activeCamera = camera;
  vi.spyOn(PostProcess.prototype, "isReady").mockReturnValue(true);
  const aa = createAntialiasing(scene, camera, {
    storage: { getItem: () => null, setItem: () => {} },
  });
  const tick = () => {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  };
  for (let i = 0; i < 4; i++) {
    aa.set({ mode: "msaa", samples: 4 });
    tick();
    expect(camera._postProcesses.map((p) => p?.name)).toEqual([
      "sidereal-aa-scene",
    ]);
    aa.set({ mode: "msaa-fxaa", samples: 4 });
    tick();
    expect(camera._postProcesses.map((p) => p?.name)).toEqual([
      "sidereal-aa-scene",
      "sidereal-aa-fxaa",
    ]);
    aa.set({ mode: "fxaa" });
    tick();
    expect(camera._postProcesses.map((p) => p?.name)).toEqual([
      "sidereal-aa-scene",
      "sidereal-aa-fxaa",
    ]);
    aa.set({ mode: "off" });
    tick();
    expect(camera._postProcesses).toEqual([]);
    expect(scene.postProcesses).toEqual([]);
  }
  aa.dispose();
  aa.dispose();
  scene.dispose();
  engine.dispose();
});

it("bounds warmup failure when exiting off-mode bypass and does not retry infinitely", () => {
  const engine = new NullEngine();
  configureWebGLContext(engine, false);
  const scene = new Scene(engine),
    camera = new FreeCamera("camera", Vector3.Zero(), scene);
  scene.activeCamera = camera;
  const ready = vi
    .spyOn(PostProcess.prototype, "isReady")
    .mockReturnValue(false);
  const aa = createAntialiasing(scene, camera, {
    storage: {
      getItem: () => '{"mode":"off","samples":4}',
      setItem: () => {},
    },
  });
  scene.onBeforeRenderObservable.notifyObservers(scene);
  scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  expect(camera._postProcesses).toEqual([]);

  const selection = new PassPostProcess(
    "selection",
    1,
    null,
    undefined,
    engine,
  );
  camera.attachPostProcess(selection);
  for (let i = 0; i < 305; i++) {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  }
  expect(aa.snapshot()).toMatchObject({
    pending: false,
    effective: { mode: "off" },
    error: expect.any(String),
  });
  expect(camera._postProcesses.filter(Boolean)).toEqual([selection]);

  // Removing and re-attaching resets retry eligibility once ready.
  camera.detachPostProcess(selection);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  ready.mockReturnValue(true);
  camera.attachPostProcess(selection);
  scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  expect(camera._postProcesses.filter(Boolean).map((p) => p!.name)).toEqual([
    "sidereal-aa-scene",
    "selection",
  ]);

  selection.dispose(camera);
  aa.dispose();
  scene.dispose();
  engine.dispose();
});

it("allows a single-sample comparison link without overwriting preferred MSAA", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera("camera", Vector3.Zero(), scene);
  const storage = {
    getItem: () => '{"mode":"msaa","samples":8}',
    setItem: vi.fn(),
  };
  for (const initialMode of ["off", "invalid", null]) {
    const aa = createAntialiasing(scene, camera, { storage, initialMode });
    expect(aa.snapshot().requested).toEqual({
      mode: initialMode === "off" ? "off" : "msaa",
      samples: 8,
    });
    aa.dispose();
  }
  expect(storage.setItem).not.toHaveBeenCalled();
  engine.dispose();
});
