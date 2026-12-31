import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import {
  jumpShaderName,
  observeJumpDraws,
  type JumpDraws,
} from "./jump-pipelines";
import { createJumpSky } from "./environment/hyperspace";
import { createJumpWaves } from "./environment/jump-wave-pass";
import { keepShaders } from "./shader-keeping";
import { createIsolatedPipelinesAsync } from "./webgpu-pipeline-prewarm-mrt";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3, Matrix } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { IWebGPURenderPipelineAsyncCreationOptions } from "@babylonjs/core/Engines/webgpuEngine";
import { WebGPUCacheRenderPipeline } from "@babylonjs/core/Engines/WebGPU/webgpuCacheRenderPipeline";
import { createWebGPUShaderHarness } from "./webgpu-shader-harness";
import {
  WEBGPU_ASYNC_PIPELINES_STORAGE_KEY,
  buildGlowPipelineOptions,
  buildMeshPipelineOptions,
  buildShadowPipelineOptions,
  createWebGPUPipelinePrewarm,
  enqueueWebGPUPipelinePrewarm,
  ensureScenePassTarget,
  getWebGPUPipelinePrewarm,
  readWebGPUAsyncPipelines,
  resolveScenePassTarget,
  resolveWebGPUPipelinePreferences,
  writeWebGPUAsyncPipelines,
} from "./webgpu-pipeline-prewarm";

function createMemoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

/** Lightweight mock WebGPU engine over NullEngine for deterministic unit tests. */
function createMockWebGPUScene(options?: {
  createRenderPipelineAsync?: (
    entries: IWebGPURenderPipelineAsyncCreationOptions[],
  ) => Promise<GPURenderPipeline>[];
}) {
  const engine = new NullEngine();
  const calls: IWebGPURenderPipelineAsyncCreationOptions[][] = [];
  const createRenderPipelineAsync = vi.fn(
    (
      arg:
        | IWebGPURenderPipelineAsyncCreationOptions
        | IWebGPURenderPipelineAsyncCreationOptions[],
    ) => {
      const entries = Array.isArray(arg) ? arg : [arg];
      calls.push(entries);
      if (options?.createRenderPipelineAsync) {
        return options.createRenderPipelineAsync(entries);
      }
      return entries.map(() => Promise.resolve({} as GPURenderPipeline));
    },
  );
  Object.defineProperty(engine, "isWebGPU", {
    value: true,
    configurable: true,
  });
  Object.defineProperty(engine, "currentSampleCount", {
    value: 1,
    configurable: true,
  });
  Object.assign(engine, {
    asynchronousPipelineCreation: false,
    createRenderPipelineAsync,
    _colorFormat: "bgra8unorm",
    _depthTextureFormat: "depth24plus-stencil8",
    _cacheRenderPipeline: { numAwaitedPipelines: 0 },
  });
  const scene = new Scene(engine);
  const camera = new ArcRotateCamera("cam", 0, 1, 20, Vector3.Zero(), scene);
  return { engine, scene, camera, calls, createRenderPipelineAsync };
}

function attachReadyEffect(
  mesh: ReturnType<typeof CreateBox>,
  uniqueId: number,
) {
  const effect = {
    uniqueId,
    isReady: () => true,
    dispose: () => {},
    _pipelineContext: {
      shaderProcessingContext: {
        attributeNamesFromEffect: ["position", "normal"],
      },
    },
  };
  for (const subMesh of mesh.subMeshes) {
    subMesh.setEffect(effect as never);
  }
  return effect;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("webgpu pipeline prewarm preferences and WebGL parity", () => {
  it("defaults asynchronousPipelineCreation to false and honors precedence", () => {
    const storage = createMemoryStorage();
    expect(readWebGPUAsyncPipelines(storage)).toBe(false);
    expect(resolveWebGPUPipelinePreferences({ storage })).toEqual({
      prewarmEnabled: true,
      asyncPipelineCreation: false,
    });

    expect(writeWebGPUAsyncPipelines(storage, true)).toBe(true);
    expect(storage.data.get(WEBGPU_ASYNC_PIPELINES_STORAGE_KEY)).toBe("1");
    expect(readWebGPUAsyncPipelines(storage)).toBe(true);
    expect(resolveWebGPUPipelinePreferences({ storage })).toEqual({
      prewarmEnabled: true,
      asyncPipelineCreation: true,
    });

    // Explicit option overrides storage; URL query overrides both.
    expect(
      resolveWebGPUPipelinePreferences({
        storage,
        asyncPipelineCreation: false,
        prewarm: false,
      }),
    ).toEqual({
      prewarmEnabled: false,
      asyncPipelineCreation: false,
    });
    expect(
      resolveWebGPUPipelinePreferences({
        storage,
        asyncPipelineCreation: false,
        prewarm: false,
        search: "?webgpuAsyncPipelines=1&webgpuPrewarm=on",
      }),
    ).toEqual({
      prewarmEnabled: true,
      asyncPipelineCreation: true,
    });
    expect(
      resolveWebGPUPipelinePreferences({
        storage,
        asyncPipelineCreation: true,
        search: "?webgpuAsyncPipelines=off&webgpuPrewarm=0",
      }),
    ).toEqual({
      prewarmEnabled: false,
      asyncPipelineCreation: false,
    });
  });

  it("stays a clean no-op on WebGL2 / NullEngine without mutating engine state", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const prewarm = createWebGPUPipelinePrewarm(scene, {
        asyncPipelineCreation: true,
      });
      const box = CreateBox("webgl-box", {}, scene);
      expect(prewarm.supported).toBe(false);
      expect(prewarm.enqueue(box, "ship-bank")).toBe(0);
      expect(enqueueWebGPUPipelinePrewarm(scene, box, "eva")).toBe(0);
      prewarm.markFirstFrameReady();
      expect(prewarm.step()).toBe(0);
      expect(prewarm.snapshot()).toMatchObject({
        supported: false,
        prewarmEnabled: false,
        asyncCreationRequested: true,
        asyncCreationActive: false,
        firstFrameReady: true,
        queued: 0,
        pipelinesCreated: 0,
      });
      expect("asynchronousPipelineCreation" in engine).toBe(false);
      prewarm.dispose();
      expect(getWebGPUPipelinePrewarm(scene)).toBeUndefined();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});

describe("opt-in asynchronousPipelineCreation guard, fallback, and disposal", () => {
  it("preserves first-frame readiness before activating opt-in async pipeline creation", () => {
    const { engine, scene } = createMockWebGPUScene();
    const webgpu = engine as unknown as {
      asynchronousPipelineCreation: boolean;
    };
    try {
      // Force initial dirty flag on engine to prove controller guards startup immediately.
      webgpu.asynchronousPipelineCreation = true;
      const prewarm = createWebGPUPipelinePrewarm(scene, {
        asyncPipelineCreation: true,
      });
      expect(webgpu.asynchronousPipelineCreation).toBe(false);
      expect(prewarm.snapshot()).toMatchObject({
        supported: true,
        asyncCreationRequested: true,
        asyncCreationActive: false,
        firstFrameReady: false,
      });

      // Only activates after first-frame readiness completes.
      prewarm.markFirstFrameReady();
      expect(webgpu.asynchronousPipelineCreation).toBe(true);
      expect(prewarm.snapshot().asyncCreationActive).toBe(true);

      // Suspension pauses async creation cleanly and restores on resume.
      prewarm.setSuspended(true);
      expect(webgpu.asynchronousPipelineCreation).toBe(false);
      prewarm.setSuspended(false);
      expect(webgpu.asynchronousPipelineCreation).toBe(true);

      // Disposal always resets engine flag to false.
      prewarm.dispose();
      expect(webgpu.asynchronousPipelineCreation).toBe(false);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("queues the sky separately for the camera and ice, within one frame budget", () => {
    const { engine, scene, calls } = createMockWebGPUScene();
    try {
      const queue = createWebGPUPipelinePrewarm(scene, {
        budget: { maxMeshesPerFrame: 1 },
      });
      const sky = CreateBox("sky", {}, scene);
      sky.material = new StandardMaterial("sky", scene);
      attachReadyEffect(sky, 88);
      const target = {
        renderTarget: {
          samples: 4,
          texture: { type: Constants.TEXTURETYPE_HALF_FLOAT },
          depthStencilTexture: {
            format: Constants.TEXTUREFORMAT_DEPTH32_FLOAT,
          },
        },
      };
      const ice = target as unknown as RenderTargetTexture;
      expect(queue.enqueue(sky, "planet-arrival")).toBe(1);
      expect(queue.enqueue(sky, "planet-arrival", ice)).toBe(1);
      expect(queue.enqueue(sky, "planet-arrival", ice)).toBe(0);
      expect(queue.step()).toBe(0);
      queue.markFirstFrameReady();
      expect(queue.step()).toBe(1);
      expect(calls[0]![0]).toMatchObject({
        sampleCount: 1,
        colorFormat: "bgra8unorm",
        depthStencilFormat: "depth24plus-stencil8",
      });
      expect(queue.step()).toBe(1);
      expect(calls[1]![0]).toMatchObject({
        sampleCount: 4,
        colorFormat: "rgba16float",
        depthStencilFormat: "depth32float",
      });
      expect(calls[1]![0]!.frontFace).not.toBe(calls[0]![0]!.frontFace);
      expect(queue.enqueue(sky, "planet-arrival")).toBe(0);
      const cancelled = {
        renderTarget: target.renderTarget as typeof target.renderTarget | null,
      };
      queue.enqueue(
        sky,
        "planet-arrival",
        cancelled as unknown as RenderTargetTexture,
      );
      cancelled.renderTarget = null;
      expect(queue.step()).toBe(0);
      expect(calls).toHaveLength(2);

      // An opaque ice surface uses a different effect in the copy pass.
      const surface = CreateBox("ice", {}, scene);
      surface.material = new StandardMaterial("snow", scene);
      const copy = attachReadyEffect(surface, 89);
      const main = attachReadyEffect(surface, 90);
      expect(queue.enqueue(surface, "planet-arrival", ice, copy as never)).toBe(
        1,
      );
      expect(queue.step()).toBe(1);
      expect(calls[2]![0]!.effect).toBe(copy);
      expect(surface.subMeshes[0]!.effect).toBe(main);
      queue.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("falls back to synchronous pipeline creation when async creation rejects", async () => {
    let rejectPipeline!: (err: Error) => void;
    const { engine, scene } = createMockWebGPUScene({
      createRenderPipelineAsync: () => [
        new Promise<GPURenderPipeline>((_resolve, reject) => {
          rejectPipeline = reject;
        }),
      ],
    });
    const webgpu = engine as unknown as {
      asynchronousPipelineCreation: boolean;
    };
    const onFallback = vi.fn();
    try {
      const prewarm = createWebGPUPipelinePrewarm(scene, {
        asyncPipelineCreation: true,
        onFallback,
      });
      prewarm.markFirstFrameReady();
      expect(webgpu.asynchronousPipelineCreation).toBe(true);

      const box = CreateBox("failing-bank", {}, scene);
      box.material = new StandardMaterial("failing-mat", scene);
      attachReadyEffect(box, 101);
      prewarm.enqueue(box, "ship-bank");
      expect(prewarm.step()).toBe(1);
      expect(prewarm.snapshot().inFlight).toBe(1);

      rejectPipeline(new Error("WGSL validation error"));
      await vi.waitFor(() =>
        expect(prewarm.snapshot().pipelinesFailed).toBe(1),
      );
      expect(webgpu.asynchronousPipelineCreation).toBe(false);
      expect(onFallback).toHaveBeenCalledTimes(1);
      expect(prewarm.snapshot()).toMatchObject({
        asyncCreationActive: false,
        inFlight: 0,
        pipelinesFailed: 1,
      });
      expect(prewarm.snapshot().fallbackReason).toContain(
        "WGSL validation error",
      );
      prewarm.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("ignores late pipeline rejections after disposal without mutating state", async () => {
    let rejectPipeline!: (err: Error) => void;
    const { engine, scene } = createMockWebGPUScene({
      createRenderPipelineAsync: () => [
        new Promise<GPURenderPipeline>((_resolve, reject) => {
          rejectPipeline = reject;
        }),
      ],
    });
    const onFallback = vi.fn();
    try {
      const prewarm = createWebGPUPipelinePrewarm(scene, {
        asyncPipelineCreation: true,
        onFallback,
      });
      prewarm.markFirstFrameReady();
      const box = CreateBox("disposed-bank", {}, scene);
      box.material = new StandardMaterial("disposed-mat", scene);
      attachReadyEffect(box, 102);
      prewarm.enqueue(box, "eva");
      expect(prewarm.step()).toBe(1);

      prewarm.dispose();
      rejectPipeline(new Error("device destroyed"));
      await Promise.resolve();
      await Promise.resolve();
      expect(onFallback).not.toHaveBeenCalled();
      expect(prewarm.snapshot().pipelinesFailed).toBe(0);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});

describe("bounded scheduling, priority, and render-target matching", () => {
  it("respects per-frame mesh, pipeline, CPU, and in-flight bounds in priority order", async () => {
    const resolvers: Array<() => void> = [];
    let clock = 0;
    const { engine, scene, calls } = createMockWebGPUScene({
      createRenderPipelineAsync: (entries) =>
        entries.map(
          () =>
            new Promise<GPURenderPipeline>((resolve) => {
              resolvers.push(() => resolve({} as GPURenderPipeline));
            }),
        ),
    });
    try {
      const prewarm = createWebGPUPipelinePrewarm(scene, {
        budget: {
          maxMeshesPerFrame: 4,
          maxPipelinesPerFrame: 2,
          maxInFlight: 3,
          maxCpuMsPerFrame: 10,
        },
        now: () => (clock += 0.25),
      });
      prewarm.markFirstFrameReady();

      const makeMesh = (name: string, id: number) => {
        const m = CreateBox(name, {}, scene);
        m.material = new StandardMaterial(`${name}-mat`, scene);
        attachReadyEffect(m, id);
        return m;
      };

      const sceneMesh = makeMesh("scene-mesh", 1);
      const lodMesh = makeMesh("planet-lod-mesh", 2);
      const arrivalMesh = makeMesh("planet-arrival-mesh", 3);
      const bankMesh = makeMesh("ship-bank-mesh", 4);
      const evaMesh = makeMesh("eva-mesh", 5);

      // Enqueue in reverse priority order; controller must drain highest priority first.
      prewarm.enqueue(sceneMesh, "scene");
      prewarm.enqueue(lodMesh, "planet-lod");
      prewarm.enqueue(arrivalMesh, "planet-arrival");
      prewarm.enqueue(bankMesh, "ship-bank");
      prewarm.enqueue(evaMesh, "eva");
      expect(prewarm.snapshot().queued).toBe(5);

      // Frame 1: capped by maxPipelinesPerFrame = 2 -> eva + ship-bank.
      expect(prewarm.step()).toBe(2);
      expect(calls.map((batch) => batch[0]!.mesh.name)).toEqual([
        "eva-mesh",
        "ship-bank-mesh",
      ]);
      expect(prewarm.snapshot().inFlight).toBe(2);

      // Frame 2: capped by maxInFlight = 3 -> only 1 more (planet-arrival).
      expect(prewarm.step()).toBe(1);
      expect(calls[2]![0]!.mesh.name).toBe("planet-arrival-mesh");
      expect(prewarm.snapshot().inFlight).toBe(3);

      // Frame 3: inFlight === maxInFlight -> backpressure blocks new submissions.
      expect(prewarm.step()).toBe(0);

      // Resolve in-flight pipelines -> next frame drains planet-lod + scene.
      for (const resolve of resolvers.splice(0)) resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(prewarm.snapshot().inFlight).toBe(0);

      expect(prewarm.step()).toBe(2);
      expect(calls.slice(3).map((batch) => batch[0]!.mesh.name)).toEqual([
        "planet-lod-mesh",
        "scene-mesh",
      ]);
      expect(prewarm.snapshot()).toMatchObject({
        queued: 0,
        meshesWarmed: 5,
        pipelinesCreated: 5,
        byTag: {
          eva: { queued: 0, warmed: 1, created: 1 },
          "ship-bank": { queued: 0, warmed: 1, created: 1 },
          "planet-arrival": { queued: 0, warmed: 1, created: 1 },
          "planet-lod": { queued: 0, warmed: 1, created: 1 },
          scene: { queued: 0, warmed: 1, created: 1 },
        },
      });
      prewarm.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("derives RTT MSAA formats, Y-flipped frontFace, transparency, and skips MRT/hardware instances", () => {
    const { engine, scene, camera } = createMockWebGPUScene();
    try {
      const opaque = CreateBox("opaque-hull", {}, scene);
      const opaqueMat = new PBRMaterial("opaque-mat", scene);
      opaqueMat.backFaceCulling = true;
      opaque.material = opaqueMat;
      attachReadyEffect(opaque, 201);

      const glass = CreateBox("canopy-glass", {}, scene);
      const glassMat = new PBRMaterial("glass-mat", scene);
      glassMat.alpha = 0.4;
      glassMat.needDepthPrePass = true;
      glassMat.backFaceCulling = false;
      glass.material = glassMat;
      attachReadyEffect(glass, 202);

      const inst = opaque.createInstance("hw-instance");

      // 1. Direct canvas target (no post-processes): invertY = false.
      const directTarget = resolveScenePassTarget(scene);
      expect(directTarget).toMatchObject({
        ready: true,
        mrt: false,
        invertY: false,
        colorFormat: "bgra8unorm",
        depthStencilFormat: "depth24plus-stencil8",
        sampleCount: 1,
      });
      const directOpaque = buildMeshPipelineOptions(
        scene,
        opaque,
        directTarget,
      );
      expect(directOpaque.status).toBe("ready");
      if (directOpaque.status === "ready") {
        expect(directOpaque.entries).toHaveLength(1);
        expect(directOpaque.entries[0]!).toMatchObject({
          colorFormat: "bgra8unorm",
          depthStencilFormat: "depth24plus-stencil8",
          sampleCount: 1,
          alphaMode: Constants.ALPHA_DISABLE,
          depthWrite: true,
          cullEnabled: true,
        });
      }

      // Hardware InstancedMesh is skipped cleanly.
      expect(buildMeshPipelineOptions(scene, inst, directTarget)).toEqual({
        status: "skip",
        reason: "instanced",
      });

      // 2. Unallocated post-process capture RT: waits (ready = false).
      const fakePass = {
        name: "sidereal-aa-scene",
        samples: 4,
        inputTexture: null as unknown,
        dispose: () => {},
      };
      (camera as unknown as { _postProcesses: unknown[] })._postProcesses = [
        fakePass,
      ];
      expect(resolveScenePassTarget(scene).ready).toBe(false);

      // 3. Allocated MSAA 4x offscreen capture RT: invertY = true, frontFace flips!
      // Mirrors Babylon's MSAA depth-stencil quirk where _hardwareTexture.format becomes "r32float"
      // (resolve format) while format/originalFormat carry the true depth-stencil attachment format.
      fakePass.inputTexture = {
        samples: 4,
        _disableEngineYFlip: false,
        texture: { _hardwareTexture: { format: "rgba8unorm" } },
        _depthStencilTexture: {
          format: Constants.TEXTUREFORMAT_DEPTH24_STENCIL8,
          _hardwareTexture: {
            format: "r32float",
            originalFormat: "depth24plus-stencil8",
          },
        },
      };
      const rtTarget = resolveScenePassTarget(scene);
      expect(rtTarget).toMatchObject({
        ready: true,
        mrt: false,
        invertY: true,
        colorFormat: "rgba8unorm",
        depthStencilFormat: "depth24plus-stencil8",
        sampleCount: 4,
      });

      const rtOpaque = buildMeshPipelineOptions(scene, opaque, rtTarget);
      expect(rtOpaque.status).toBe("ready");
      if (directOpaque.status === "ready" && rtOpaque.status === "ready") {
        // Y-flipped render target reverses front-face winding relative to canvas.
        expect(rtOpaque.entries[0]!.frontFace).not.toBe(
          directOpaque.entries[0]!.frontFace,
        );
        expect(rtOpaque.entries[0]!.sampleCount).toBe(4);
        expect(rtOpaque.entries[0]!.colorFormat).toBe("rgba8unorm");
      }

      // Transparent mesh with needDepthPrePass emits both depth-only and blended entries.
      const rtGlass = buildMeshPipelineOptions(scene, glass, rtTarget);
      expect(rtGlass.status).toBe("ready");
      if (rtGlass.status === "ready") {
        expect(rtGlass.entries).toHaveLength(2);
        expect(rtGlass.entries[0]!).toMatchObject({
          writeMask: 0,
          alphaMode: Constants.ALPHA_DISABLE,
          depthWrite: true,
          cullEnabled: false,
        });
        expect(rtGlass.entries[1]!).toMatchObject({
          writeMask: 0xf,
          alphaMode: glassMat.alphaMode,
          depthWrite: false,
          cullEnabled: false,
        });
      }

      // 4. An active pre-pass target without textures yet is not something to warm against.
      (scene as unknown as { prePassRenderer: unknown }).prePassRenderer = {
        enabled: true,
        defaultRT: {
          enabled: true,
          renderTarget: { samples: 1, _disableEngineYFlip: false },
        },
        dispose: () => {},
      };
      expect(resolveScenePassTarget(scene)).toMatchObject({
        ready: false,
        mrt: true,
      });
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("stops within maxCpuMsPerFrame and defers meshes whose shaders are still compiling", () => {
    let clock = 0;
    const { engine, scene, calls } = createMockWebGPUScene();
    try {
      const prewarm = createWebGPUPipelinePrewarm(scene, {
        budget: {
          maxMeshesPerFrame: 10,
          maxPipelinesPerFrame: 10,
          maxCpuMsPerFrame: 0.9,
          maxRetriesPerMesh: 2,
        },
        now: () => {
          const current = clock;
          clock += 1.0;
          return current;
        },
      });
      prewarm.markFirstFrameReady();

      const pendingMesh = CreateBox("compiling-planet", {}, scene);
      pendingMesh.material = new StandardMaterial("compiling-mat", scene);
      let shaderReady = false;
      vi.spyOn(pendingMesh, "isReady").mockImplementation(() => {
        if (!shaderReady) return false;
        attachReadyEffect(pendingMesh, 301);
        return true;
      });

      const readyA = CreateBox("bank-a", {}, scene);
      readyA.material = new StandardMaterial("bank-a-mat", scene);
      attachReadyEffect(readyA, 302);

      const readyB = CreateBox("bank-b", {}, scene);
      readyB.material = new StandardMaterial("bank-b-mat", scene);
      attachReadyEffect(readyB, 303);

      prewarm.enqueue([pendingMesh, readyA, readyB], "planet-arrival");

      // Frame 1: pendingMesh is deferred (not ready); clock advances past 0.9ms so readyA & readyB wait.
      expect(prewarm.step()).toBe(0);
      expect(calls).toHaveLength(0);
      expect(prewarm.snapshot().queued).toBe(3);

      // Frame 2: readyA runs; budget stops before readyB.
      shaderReady = true;
      expect(prewarm.step()).toBe(1);
      expect(calls[0]![0]!.mesh.name).toBe("bank-a");
      expect(prewarm.snapshot().queued).toBe(2);

      // Frame 3 & Frame 4: readyB then deferred pendingMesh drain one per frame within budget.
      expect(prewarm.step()).toBe(1);
      expect(calls[1]![0]!.mesh.name).toBe("bank-b");
      expect(prewarm.step()).toBe(1);
      expect(calls[2]![0]!.mesh.name).toBe("compiling-planet");
      expect(prewarm.snapshot()).toMatchObject({
        queued: 0,
        meshesWarmed: 3,
        pipelinesCreated: 3,
      });
      prewarm.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});

describe("real Babylon 9.40 WebGPUEngine pipeline cache verification", () => {
  it("prewarms real GPURenderPipelines into Babylon's cache and yields synchronous cache hits on draw", async () => {
    vi.spyOn(BaseTexture.prototype, "isReady").mockReturnValue(true);
    vi.spyOn(BaseTexture.prototype, "isReadyOrNotBlocking").mockReturnValue(
      true,
    );
    const harness = await createWebGPUShaderHarness();
    const scene = new Scene(harness.engine);
    // Avoid network XHR for Babylon's default BRDF LUT in Node tests.
    scene.environmentBRDFTexture = new BaseTexture(scene);
    new ArcRotateCamera("cam", 0.4, 1, 20, Vector3.Zero(), scene);
    scene.useRightHandedSystem = true;

    const internals = harness.engine as unknown as {
      _cacheRenderPipeline: WebGPUCacheRenderPipeline;
      _colorFormat: GPUTextureFormat;
      _depthTextureFormat: GPUTextureFormat;
    };
    const preWarmSpy = vi.spyOn(
      internals._cacheRenderPipeline,
      "preWarmPipeline",
    );
    const syncSpy = vi.spyOn(
      internals._cacheRenderPipeline,
      "getRenderPipeline",
    );

    try {
      const prewarm = createWebGPUPipelinePrewarm(scene, {
        budget: {
          maxMeshesPerFrame: 4,
          maxPipelinesPerFrame: 4,
          maxInFlight: 8,
        },
      });
      prewarm.markFirstFrameReady();

      // Inactive ship bank (disabled parent), thin-instanced hull bank, and upcoming planet shader.
      const flightBank = new TransformNode(
        "authored-template:wayfarer:flight",
        scene,
      );
      flightBank.setEnabled(false);
      const hullMesh = CreateBox("hull-flight-bank", { size: 2 }, scene);
      hullMesh.parent = flightBank;
      const hullMat = new PBRMaterial("hull-mat", scene);
      hullMat.metallic = 0.2;
      hullMat.roughness = 0.6;
      hullMesh.material = hullMat;

      const thinMesh = CreateBox("kit-thin-instanced", { size: 1 }, scene);
      thinMesh.parent = flightBank;
      thinMesh.material = hullMat;
      thinMesh.thinInstanceSetBuffer(
        "matrix",
        new Float32Array(Matrix.Identity().toArray()),
        16,
        true,
      );

      const planetRoot = new TransformNode("arrival-planet", scene);
      planetRoot.setEnabled(false);
      const planetMesh = CreateSphere("planet-surface", { segments: 8 }, scene);
      planetMesh.parent = planetRoot;
      const planetMat = new ShaderMaterial(
        "planet-shader",
        scene,
        {
          vertexSource: `precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
void main() { gl_Position = worldViewProjection * vec4(position, 1.0); }`,
          fragmentSource: `precision highp float;
void main() { gl_FragColor = vec4(0.2, 0.5, 0.8, 1.0); }`,
        },
        {
          attributes: ["position"],
          uniforms: ["worldViewProjection"],
        },
      );
      planetMesh.material = planetMat;

      // Compile effects (shaders only — no render pipelines created yet).
      await hullMat.forceCompilationAsync(hullMesh);
      await hullMat.forceCompilationAsync(thinMesh, { useInstances: true });
      await planetMat.forceCompilationAsync(planetMesh);
      expect(preWarmSpy).not.toHaveBeenCalled();
      expect(syncSpy).not.toHaveBeenCalled();

      // Enqueue inactive ship bank + upcoming arrival planet and drain in bounded frame steps.
      prewarm.enqueue([hullMesh, thinMesh], "ship-bank");
      prewarm.enqueue(planetMesh, "planet-arrival");

      const cacheMissBefore = WebGPUCacheRenderPipeline.NumCacheMiss;
      let totalStarted = 0;
      let frames = 0;
      while (prewarm.snapshot().queued > 0 && frames < 16) {
        totalStarted += prewarm.step({
          maxMeshesPerFrame: 2,
          maxPipelinesPerFrame: 2,
          maxCpuMsPerFrame: 50,
        });
        frames++;
        await Promise.resolve();
      }
      expect(frames).toBeGreaterThanOrEqual(2);
      expect(totalStarted).toBe(3);
      expect(preWarmSpy).toHaveBeenCalledTimes(3);
      expect(syncSpy).not.toHaveBeenCalled();

      // Wait for async pipeline compilation to land in Babylon's WebGPUCacheRenderPipeline.
      await vi.waitFor(() => expect(prewarm.snapshot().inFlight).toBe(0));
      expect(WebGPUCacheRenderPipeline.NumCacheMiss - cacheMissBefore).toBe(3);
      expect(prewarm.snapshot()).toMatchObject({
        supported: true,
        meshesWarmed: 3,
        pipelinesCreated: 3,
        pipelinesFailed: 0,
      });

      // Verify exact cache hit via Babylon's real createRenderPipelineAsync + tryGetRenderPipeline
      // for all three cohorts (opaque PBR, thin-instanced PBR, and custom planet ShaderMaterial).
      const target = resolveScenePassTarget(scene);
      for (const mesh of [hullMesh, thinMesh, planetMesh]) {
        const built = buildMeshPipelineOptions(scene, mesh, target);
        expect(built.status, mesh.name).toBe("ready");
        if (built.status === "ready") {
          expect(
            harness.engine.createRenderPipelineAsync(built.entries),
            mesh.name,
          ).toHaveLength(0);
          const entry = built.entries[0]!;
          const cache = internals._cacheRenderPipeline;
          cache.setColorFormat(entry.colorFormat ?? internals._colorFormat);
          cache.setDepthStencilFormat(
            entry.depthStencilFormat ?? internals._depthTextureFormat,
          );
          cache.setBuffers(
            mesh.geometry!.getVertexBuffers(),
            mesh.geometry!.getIndexBuffer(),
            null,
          );
          cache.setAlphaBlendEnabled([false], 0);
          cache.setDepthWriteEnabled(entry.depthWrite ?? true);
          cache.setDepthTestEnabled(entry.depthTest ?? true);
          cache.setDepthCompare(entry.depthCompare ?? Constants.LEQUAL);
          cache.setCullEnabled(entry.cullEnabled ?? true);
          cache.setCullFace(entry.cullFace ?? 1);
          cache.setFrontFace(entry.frontFace!);
          cache.setWriteMask(entry.writeMask ?? 0xf);
          cache.setStencilEnabled(entry.stencilEnabled ?? false);
          const hit = cache.tryGetRenderPipeline(
            entry.fillMode ?? 0,
            entry.effect,
            entry.sampleCount ?? 1,
            0,
          );
          expect(hit, `cache hit for ${mesh.name}`).not.toBeNull();
        }
      }

      // Re-running prewarm after invalidateTarget records cache hits without recreating pipelines.
      const beforeHitChecks = WebGPUCacheRenderPipeline.NumCacheMiss;
      prewarm.invalidateTarget();
      prewarm.enqueue([hullMesh, thinMesh, planetMesh], "ship-bank");
      let hitCheckFrames = 0;
      while (prewarm.snapshot().queued > 0 && hitCheckFrames < 10) {
        expect(
          prewarm.step({
            maxMeshesPerFrame: 2,
            maxPipelinesPerFrame: 2,
            maxCpuMsPerFrame: 50,
          }),
        ).toBe(0);
        hitCheckFrames++;
      }
      expect(prewarm.snapshot().pipelinesAlreadyCached).toBeGreaterThanOrEqual(
        3,
      );
      expect(WebGPUCacheRenderPipeline.NumCacheMiss).toBe(beforeHitChecks);
      expect(syncSpy).not.toHaveBeenCalled();
      expect(harness.failures).toEqual([]);
      prewarm.dispose();
    } finally {
      scene.dispose();
      harness.dispose();
    }
  }, 60_000);
});

it("puts jump-wave, jump-sky and jump-sky-over in Babylon's WebGPU cache before flight", async () => {
  vi.spyOn(BaseTexture.prototype, "isReady").mockReturnValue(true);
  const harness = await createWebGPUShaderHarness();
  const scene = new Scene(harness.engine);
  try {
    new ArcRotateCamera("cam", 0.4, 1, 20, Vector3.Zero(), scene);
    scene.useRightHandedSystem = true;
    const controller = createWebGPUPipelinePrewarm(scene);
    controller.markFirstFrameReady();
    const create = vi.spyOn(
      WebGPUCacheRenderPipeline.prototype,
      "preWarmPipeline",
    );
    const quad = createJumpWaves(scene);
    const sky = CreateSphere(
      "ordinary",
      { diameter: 1200, sideOrientation: 1 },
      scene,
    );
    sky.material = new StandardMaterial("ordinary", scene);
    const image = new BaseTexture(scene);
    const jump = createJumpSky(
      scene,
      sky,
      {
        mesh: CreateBox("stars", {}, scene),
        jump() {},
      } as unknown as Parameters<typeof createJumpSky>[2],
      { nebula: image, violet: image, cube: () => image },
    );
    await vi.waitFor(
      () =>
        expect(
          quad.prepare(),
          JSON.stringify(harness.failures).slice(0, 200),
        ).toBe(true),
      { timeout: 15000 },
    );
    expect(quad.attached).toBe(false);
    expect(create.mock.calls[0]?.[1].name).toMatchObject({
      fragment: "siderealJumpWave",
    });
    await vi.waitFor(() => expect(jump.prepare()).toBe(true), {
      timeout: 15000,
    });
    expect(sky.material.name).toBe("ordinary");
    const parked = jump.prewarmMeshes();
    expect(parked.map((m) => m.name)).toEqual(["jump-sky", "jump-sky-over"]);
    expect(parked.every((m) => !m.isEnabled())).toBe(true);
    await vi.waitFor(
      () => {
        controller.step();
        expect(controller.snapshot().queued).toBe(0);
        expect(controller.snapshot().inFlight).toBe(0);
      },
      { timeout: 15000 },
    );
    expect(controller.snapshot().pipelinesCreated).toBe(2);
    expect(create.mock.calls).toHaveLength(3);
    await Promise.all(create.mock.results.map((call) => call.value));
    expect(
      create.mock.calls.map(([, effect]) => jumpShaderName(effect.name)).sort(),
    ).toEqual(["jump-sky", "jump-sky-over", "jump-wave"]);
    const before = WebGPUCacheRenderPipeline.NumCacheMiss;
    // Bind the actual Babylon post-process buffers on the main target.
    // A differently packed vertex buffer would miss despite the same shader.
    const pp = scene.postProcessManager as unknown as {
      _prepareBuffers(): void;
      _vertexBuffers: Parameters<WebGPUCacheRenderPipeline["setBuffers"]>[0];
      _indexBuffer: Parameters<WebGPUCacheRenderPipeline["setBuffers"]>[1];
    };
    pp._prepareBuffers();
    const cache = (
      harness.engine as unknown as {
        _cacheRenderPipeline: WebGPUCacheRenderPipeline;
      }
    )._cacheRenderPipeline;
    const targetFormats = harness.engine as unknown as {
      _colorFormat: GPUTextureFormat;
      _depthTextureFormat: GPUTextureFormat;
    };
    cache.setColorFormat(targetFormats._colorFormat);
    cache.setDepthStencilFormat(targetFormats._depthTextureFormat);
    cache.setAlphaBlendEnabled([false], 0);
    cache.setWriteMask(0xf);
    cache.setStencilEnabled(false);
    cache.setDepthCompare(Constants.LEQUAL);
    cache.setCullFace(1);
    cache.setBuffers(pp._vertexBuffers, pp._indexBuffer, null);
    cache.setDepthTestEnabled(false);
    cache.setDepthWriteEnabled(true);
    cache.setCullEnabled(false);
    cache.setFrontFace(1);
    const draw: JumpDraws = {};
    const remove = observeJumpDraws(harness.engine, () => draw);
    cache.getRenderPipeline(
      0,
      create.mock.calls[0]![1],
      harness.engine.currentSampleCount,
      0,
    );
    remove?.();
    expect(draw).toEqual({ "jump-wave": { hits: 1, misses: 0 } });
    jump.update(
      {
        phase: "build-up",
        elapsed: 1,
        length: 3.1,
        ship: { length: 19.5, width: 9 },
      },
      { camera: new Vector3(0, 60, 0), heading: 0, reducedMotion: false },
      { tint: Vector3.One(), tint2: Vector3.One(), gas: 1 },
    );
    expect(sky.material.name).toBe("jump-sky");
    const target = resolveScenePassTarget(scene);
    for (const mesh of [sky, parked[1]!]) {
      expect(mesh.isReady(true)).toBe(true);
      const built = buildMeshPipelineOptions(scene, mesh, target);
      expect(built.status, mesh.name).toBe("ready");
      if (built.status === "ready")
        expect(
          createIsolatedPipelinesAsync(
            harness.engine,
            target.prepass,
            built.entries,
          ),
          mesh.name,
        ).toHaveLength(0);
    }
    expect(WebGPUCacheRenderPipeline.NumCacheMiss).toBe(before);
    expect(harness.failures).toEqual([]);
    jump.dispose();
    quad.dispose();
    controller.dispose();
  } finally {
    scene.dispose();
    harness.dispose();
  }
}, 60000);

it("switches already queued surfaces between helm and airlock without losing FIFO or bypassing the frame cap", () => {
  const { engine, scene, calls } = createMockWebGPUScene();
  try {
    const prewarm = createWebGPUPipelinePrewarm(scene, {
      budget: { maxMeshesPerFrame: 1 },
    });
    prewarm.markFirstFrameReady();
    for (const [i, tag] of (
      ["eva", "ship-bank", "ship-bank", "eva"] as const
    ).entries()) {
      const mesh = CreateBox(tag + i, {}, scene);
      mesh.material = new StandardMaterial(tag, scene);
      attachReadyEffect(mesh, 501 + i);
      prewarm.enqueue(mesh, tag);
    }
    prewarm.preferHelm(true);
    prewarm.step();
    prewarm.preferHelm(false);
    prewarm.step();
    prewarm.step();
    prewarm.step();
    expect(calls.map((batch) => batch[0]!.mesh.name)).toEqual([
      "ship-bank1",
      "eva0",
      "eva3",
      "ship-bank2",
    ]);
    prewarm.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("binds the non-filterable helm palettes by PBR sampler name even without shadows", () => {
  const { engine, scene } = createMockWebGPUScene();
  try {
    const mesh = CreateBox("helm", {}, scene);
    mesh.metadata = { helmBatch: true };
    mesh.receiveShadows = false;
    const finish = new PBRMaterial("finish", scene);
    mesh.material = finish;
    const texture = new BaseTexture(scene);
    const raw = { type: Constants.TEXTURETYPE_FLOAT };
    vi.spyOn(texture, "getInternalTexture").mockReturnValue(raw as never);
    finish.albedoTexture = texture;
    finish.emissiveTexture = texture;
    finish.metallicTexture = texture;
    attachReadyEffect(mesh, 321);
    const caps = engine.getCaps();
    const build = () =>
      buildMeshPipelineOptions(scene, mesh, resolveScenePassTarget(scene));
    caps.textureFloatLinearFiltering = false;
    expect(build()).toMatchObject({
      status: "ready",
      entries: [
        {
          textures: {
            albedoSampler: raw,
            emissiveSampler: raw,
            reflectivitySampler: raw,
          },
        },
      ],
    });
    caps.textureFloatLinearFiltering = true;
    const filtered = build();
    expect(
      filtered.status === "ready" && filtered.entries[0]?.textures,
    ).toBeUndefined();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("prewarms first-view pipelines asynchronously under the loading cover with bounded concurrency", async () => {
  const resolvers: Array<() => void> = [];
  const { engine, scene, calls } = createMockWebGPUScene({
    createRenderPipelineAsync: (entries) =>
      entries.map(
        () =>
          new Promise<GPURenderPipeline>((resolve) => {
            resolvers.push(() => resolve({} as GPURenderPipeline));
          }),
      ),
  });
  try {
    const prewarm = createWebGPUPipelinePrewarm(scene);
    const meshes = Array.from({ length: 5 }, (_, i) => {
      const m = CreateBox(`deck-${i}`, {}, scene);
      m.material = new StandardMaterial(`deck-mat-${i}`, scene);
      attachReadyEffect(m, 600 + i);
      return m;
    });
    expect(prewarm.enqueueFirstView("first-view")).toBe(meshes.length);
    // Normal step() does nothing before markFirstFrameReady(), while stepLoading() runs under cover.
    expect(prewarm.step()).toBe(0);
    expect(calls).toHaveLength(0);

    // Concurrency cap maxInFlight=2 holds remaining meshes in queue until earlier promises settle.
    expect(
      prewarm.stepLoading({ maxPipelinesPerFrame: 4, maxInFlight: 2 }),
    ).toBe(2);
    expect(prewarm.pendingForTag("first-view")).toMatchObject({
      queued: 3,
      inFlight: 2,
      total: 5,
    });
    expect(
      prewarm.stepLoading({ maxPipelinesPerFrame: 4, maxInFlight: 2 }),
    ).toBe(0);

    resolvers.splice(0).forEach((r) => r());
    await Promise.resolve();
    await Promise.resolve();
    expect(
      prewarm.stepLoading({ maxPipelinesPerFrame: 4, maxInFlight: 2 }),
    ).toBe(2);
    resolvers.splice(0).forEach((r) => r());
    await Promise.resolve();
    await Promise.resolve();
    expect(
      prewarm.stepLoading({ maxPipelinesPerFrame: 4, maxInFlight: 2 }),
    ).toBe(1);
    resolvers.splice(0).forEach((r) => r());
    await Promise.resolve();
    await Promise.resolve();

    expect(prewarm.pendingForTag("first-view").total).toBe(0);
    expect(calls).toHaveLength(5);
    prewarm.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("derives PCF shadow writeMask=0 (filter=6) and non-PCF writeMask=0xf in buildShadowPipelineOptions", () => {
  const { engine, scene } = createMockWebGPUScene();
  try {
    const mesh = CreateBox("caster", {}, scene);
    mesh.material = new PBRMaterial("caster-mat", scene);
    const shadowEffect = {
      uniqueId: 777,
      isReady: () => true,
      _pipelineContext: {
        shaderProcessingContext: { attributeNamesFromEffect: ["position"] },
      },
    };
    const subMesh = mesh.subMeshes[0]!;
    const drawSpy = vi.spyOn(subMesh, "_getDrawWrapper").mockReturnValue({
      effect: shadowEffect,
    } as never);
    const fakeShadowMap = {
      renderPassId: 99,
      renderTarget: {
        isMulti: false,
        samples: 1,
        _disableEngineYFlip: false,
        texture: { _hardwareTexture: { format: "rgba16float" } },
        depthStencilTexture: {
          format: Constants.TEXTUREFORMAT_DEPTH32_FLOAT,
          _hardwareTexture: { format: "depth32float" },
        },
      },
    };
    const mkGenerator = (filter: number) =>
      ({
        _filter: filter,
        filter,
        forceBackFacesOnly: true,
        getShadowMap: () => fakeShadowMap,
        getShadowMapForRendering: () => fakeShadowMap,
        isReady: () => true,
      }) as never;

    const pcf = buildShadowPipelineOptions(scene, mesh, mkGenerator(6));
    expect(pcf.result.status).toBe("ready");
    if (pcf.result.status === "ready") {
      expect(pcf.result.entries[0]?.writeMask).toBe(0);
      expect(pcf.result.entries[0]?.cullEnabled).toBe(true);
    }

    const plain = buildShadowPipelineOptions(scene, mesh, mkGenerator(0));
    expect(plain.result.status).toBe("ready");
    if (plain.result.status === "ready") {
      expect(plain.result.entries[0]?.writeMask).toBe(0xf);
    }
    drawSpy.mockRestore();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("ensureTargetReady reuses matching main-pass pipelines and gates mismatched targets until async warm finishes", async () => {
  const resolvers: Array<() => void> = [];
  const { engine, scene } = createMockWebGPUScene({
    createRenderPipelineAsync: (entries) =>
      entries.map(
        () =>
          new Promise<GPURenderPipeline>((resolve) => {
            resolvers.push(() => resolve({} as GPURenderPipeline));
          }),
      ),
  });
  try {
    const prewarm = createWebGPUPipelinePrewarm(scene);
    const mesh = CreateBox("feed-wall", {}, scene);
    mesh.material = new StandardMaterial("feed-wall-mat", scene);
    attachReadyEffect(mesh, 801);

    // Camera RTT with matching single-target format & samples (after main pass is warmed).
    const rtt = {
      renderTarget: {
        isMulti: false,
        samples: 4,
        _disableEngineYFlip: false,
        texture: { _hardwareTexture: { format: "rgba8unorm" } },
        depthStencilTexture: {
          format: Constants.TEXTUREFORMAT_DEPTH24_STENCIL8,
          _hardwareTexture: { format: "depth24plus-stencil8" },
        },
      },
    } as unknown as RenderTargetTexture;

    // Not warmed yet: returns false and enqueues async warm-up.
    expect(prewarm.ensureTargetReady([mesh], rtt, "scene")).toBe(false);
    expect(prewarm.stepLoading()).toBe(1);
    // Still in-flight: must keep returning false so feeds do not draw synchronously.
    expect(prewarm.ensureTargetReady([mesh], rtt, "scene")).toBe(false);

    resolvers.splice(0).forEach((r) => r());
    await Promise.resolve();
    await Promise.resolve();
    expect(prewarm.ensureTargetReady([mesh], rtt, "scene")).toBe(true);

    // ensureScenePassTarget resizes an unallocated first post-process without drawing.
    let resized = false;
    const fakePass = {
      _options: 1,
      samples: 4,
      renderTargetSamplingMode: 2,
      inputTexture: null as unknown,
      resize: () => {
        resized = true;
        fakePass.inputTexture = rtt.renderTarget;
      },
    };
    scene.activeCamera!._postProcesses = [fakePass as never];
    expect(ensureScenePassTarget(scene)).toBe(true);
    expect(resized).toBe(true);
    scene.activeCamera!._postProcesses = [];
    prewarm.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("re-enqueues a previously warmed mesh when its compiled effect changes (e.g. late lighting update)", async () => {
  const { engine, scene, calls } = createMockWebGPUScene();
  try {
    const prewarm = createWebGPUPipelinePrewarm(scene);
    const mesh = CreateBox("guest-face", {}, scene);
    mesh.material = new StandardMaterial("guest-face-mat", scene);
    attachReadyEffect(mesh, 901);

    expect(prewarm.enqueueFirstView("first-view")).toBe(1);
    expect(prewarm.stepLoading()).toBe(1);
    await Promise.resolve();
    expect(calls).toHaveLength(1);
    // Same effect: skipped cleanly.
    expect(prewarm.enqueueFirstView("first-view")).toBe(0);

    // Lighting changes produce a new effect.uniqueId: must re-enqueue and warm the new variant.
    attachReadyEffect(mesh, 902);
    expect(prewarm.enqueueFirstView("first-view")).toBe(1);
    expect(prewarm.stepLoading()).toBe(1);
    expect(calls).toHaveLength(2);
    prewarm.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("does not re-enqueue failed, skipped, or retry-exhausted first-view meshes across repeated enqueueFirstView calls", async () => {
  let rejectFirst: ((err: Error) => void) | undefined;
  const { engine, scene, calls } = createMockWebGPUScene({
    createRenderPipelineAsync: (entries) =>
      entries.map(
        () =>
          new Promise<GPURenderPipeline>((_resolve, reject) => {
            rejectFirst = reject;
          }),
      ),
  });
  try {
    const prewarm = createWebGPUPipelinePrewarm(scene, {
      budget: { maxRetriesPerMesh: 2 },
    });
    const failedMesh = CreateBox("failed-mesh", {}, scene);
    failedMesh.material = new StandardMaterial("failed-mat", scene);
    attachReadyEffect(failedMesh, 910);

    const skippedMesh = CreateBox("skipped-mesh", {}, scene);
    skippedMesh.material = null;

    const unreadyMesh = CreateBox("unready-mesh", {}, scene);
    const unreadyMat = new StandardMaterial("unready-mat", scene);
    unreadyMesh.material = unreadyMat;
    vi.spyOn(unreadyMesh, "isReady").mockReturnValue(false);

    expect(prewarm.enqueueFirstView("first-view")).toBe(3);
    expect(prewarm.stepLoading({ maxRetriesPerMesh: 2 })).toBe(1);
    expect(calls).toHaveLength(1);

    // Async rejection must record failedKeys and settle failedMesh so repeated enqueueFirstView
    // never retries it or holds the loading cover.
    rejectFirst?.(new Error("simulated gpu rejection"));
    await Promise.resolve();
    await Promise.resolve();

    // Exhaust retries on unreadyMesh (2 retries) while calling enqueueFirstView every tick.
    for (let tick = 0; tick < 5; tick++) {
      prewarm.enqueueFirstView("first-view");
      prewarm.stepLoading({ maxRetriesPerMesh: 2 });
    }

    expect(prewarm.pendingForTag("first-view").total).toBe(0);
    expect(prewarm.enqueueFirstView("first-view")).toBe(0);
    // Even if explicitly enqueued, failedKeys guard prevents calling createRenderPipelineAsync again.
    prewarm.enqueue(failedMesh, "first-view");
    prewarm.stepLoading();
    expect(calls).toHaveLength(1);

    // After invalidateTarget(), skipped/unready meshes may be retried, while failedKeys still
    // guards the same failed warmKey if target signature matches.
    prewarm.invalidateTarget();
    expect(prewarm.enqueue(skippedMesh, "first-view")).toBe(1);
    prewarm.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("checks transmission opaque target eligibility without calling _shouldRender()", () => {
  const { engine, scene } = createMockWebGPUScene();
  try {
    const prewarm = createWebGPUPipelinePrewarm(scene);
    const opaqueBox = CreateBox("opaque-hull", {}, scene);
    opaqueBox.material = new StandardMaterial("opaque-mat", scene);
    attachReadyEffect(opaqueBox, 920);

    const shouldRenderSpy = vi.fn(() => true);
    const fakeOpaqueTarget = {
      refreshRate: 1,
      renderList: [opaqueBox],
      _shouldRender: shouldRenderSpy,
      renderTarget: {
        isMulti: false,
        samples: 1,
        _disableEngineYFlip: false,
        texture: { _hardwareTexture: { format: "rgba8unorm" } },
        depthStencilTexture: {
          format: Constants.TEXTUREFORMAT_DEPTH24_STENCIL8,
          _hardwareTexture: { format: "depth24plus-stencil8" },
        },
      },
    } as unknown as RenderTargetTexture;

    const glass = CreateBox("glass-pane", {}, scene);
    const glassMat = new PBRMaterial("glass-mat", scene);
    glassMat.subSurface.isRefractionEnabled = true;
    glassMat.subSurface.refractionTexture = fakeOpaqueTarget;
    glass.material = glassMat;
    attachReadyEffect(glass, 921);

    (
      scene as unknown as {
        _transmissionHelper?: { getOpaqueTarget: () => RenderTargetTexture };
      }
    )._transmissionHelper = {
      getOpaqueTarget: () => fakeOpaqueTarget,
    };

    // Main pass (2 meshes) + transmission opaque copy pass (1 mesh) = 3 enqueued, 0 _shouldRender calls.
    expect(prewarm.enqueueFirstView("first-view")).toBe(3);
    expect(shouldRenderSpy).not.toHaveBeenCalled();
    prewarm.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("promotes queued and in-flight lower-priority meshes to first-view so pendingForTag('first-view') stays accurate", async () => {
  const resolvers: Array<() => void> = [];
  const { engine, scene } = createMockWebGPUScene({
    createRenderPipelineAsync: (entries) =>
      entries.map(
        () =>
          new Promise<GPURenderPipeline>((resolve) => {
            resolvers.push(() => resolve({} as GPURenderPipeline));
          }),
      ),
  });
  try {
    const prewarm = createWebGPUPipelinePrewarm(scene);
    const meshQueued = CreateBox("queued-under-bank", {}, scene);
    meshQueued.material = new StandardMaterial("bank-mat-a", scene);
    attachReadyEffect(meshQueued, 930);

    const meshInFlight = CreateBox("inflight-under-bank", {}, scene);
    meshInFlight.material = new StandardMaterial("bank-mat-b", scene);
    attachReadyEffect(meshInFlight, 931);

    // Enqueue both under lower-priority ship-bank first; start compiling meshInFlight.
    expect(prewarm.enqueue([meshInFlight, meshQueued], "ship-bank")).toBe(2);
    expect(prewarm.stepLoading({ maxMeshesPerFrame: 1 })).toBe(1);
    expect(prewarm.pendingForTag("ship-bank")).toMatchObject({
      queued: 1,
      inFlight: 1,
      total: 2,
    });
    expect(prewarm.pendingForTag("first-view").total).toBe(0);

    // Now enqueueFirstView runs: both the queued mesh and the in-flight mesh must promote to first-view.
    prewarm.enqueueFirstView("first-view");
    expect(prewarm.pendingForTag("first-view")).toMatchObject({
      queued: 1,
      inFlight: 1,
      total: 2,
    });
    expect(prewarm.pendingForTag("ship-bank").total).toBe(0);

    // Step the remaining queued mesh and settle both promises.
    expect(prewarm.stepLoading()).toBe(1);
    expect(prewarm.pendingForTag("first-view")).toMatchObject({
      queued: 0,
      inFlight: 2,
      total: 2,
    });
    resolvers.splice(0).forEach((r) => r());
    await Promise.resolve();
    await Promise.resolve();
    expect(prewarm.pendingForTag("first-view").total).toBe(0);
    expect(prewarm.pendingForTag("ship-bank").total).toBe(0);
    prewarm.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("ensureMeshReady gates main-pass meshes and ensureTargetReady honors RTT pass-override materials", async () => {
  const resolvers: Array<() => void> = [];
  const { engine, scene, calls } = createMockWebGPUScene({
    createRenderPipelineAsync: (entries) =>
      entries.map(
        () =>
          new Promise<GPURenderPipeline>((resolve) => {
            resolvers.push(() => resolve({} as GPURenderPipeline));
          }),
      ),
  });
  try {
    const prewarm = createWebGPUPipelinePrewarm(scene);
    prewarm.markFirstFrameReady();

    // 1. Main-pass ensureMeshReady returns false while queued/in-flight, true once settled.
    const front = CreateBox("ping-front", {}, scene);
    front.material = new StandardMaterial("front-mat", scene);
    attachReadyEffect(front, 940);

    expect(prewarm.ensureMeshReady([front], "eva")).toBe(false);
    expect(prewarm.step()).toBe(1);
    expect(prewarm.ensureMeshReady([front], "eva")).toBe(false);
    resolvers.splice(0).forEach((r) => r());
    await Promise.resolve();
    await Promise.resolve();
    expect(prewarm.ensureMeshReady([front], "eva")).toBe(true);

    // 2. RTT pass-override material (e.g. sensor-ping target.setMaterialForRendering)
    // compiles using the override material's effect on texture.renderPassId without touching pass 0.
    const rock = CreateBox("rock-hull", {}, scene);
    const rockMat = new StandardMaterial("rock-mat", scene);
    rock.material = rockMat;
    attachReadyEffect(rock, 941);

    const overrideMat = new StandardMaterial("ping-answer-mat", scene);
    const overrideEffect = {
      uniqueId: 942,
      isReady: () => true,
      dispose: () => {},
      _pipelineContext: {
        shaderProcessingContext: { attributeNamesFromEffect: ["position"] },
      },
    };
    const rttPassId = 77;
    rock.setMaterialForRenderPass(rttPassId, overrideMat);
    const prevPassId = engine.currentRenderPassId;
    engine.currentRenderPassId = rttPassId;
    rock.subMeshes[0]!.setEffect(overrideEffect as never);
    engine.currentRenderPassId = prevPassId;

    const rtt = {
      renderPassId: rttPassId,
      renderTarget: {
        isMulti: false,
        samples: 1,
        _disableEngineYFlip: false,
        texture: { _hardwareTexture: { format: "rgba16float" } },
        depthStencilTexture: {
          format: Constants.TEXTUREFORMAT_DEPTH32_FLOAT,
          _hardwareTexture: { format: "depth32float" },
        },
      },
    } as unknown as RenderTargetTexture;

    expect(prewarm.ensureTargetReady([rock], rtt, "eva")).toBe(false);
    expect(prewarm.step()).toBe(1);
    expect(calls[calls.length - 1]?.[0]?.effect.uniqueId).toBe(942);
    // Pass 0 effect must remain untouched.
    expect(rock.subMeshes[0]!.effect?.uniqueId).toBe(941);
    resolvers.splice(0).forEach((r) => r());
    await Promise.resolve();
    await Promise.resolve();
    expect(prewarm.ensureTargetReady([rock], rtt, "eva")).toBe(true);
    prewarm.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("orders jump tag above eva and below first-view with per-tag counts, and allows hiddenSample in buildGlowPipelineOptions", async () => {
  const { engine, scene, calls } = createMockWebGPUScene();
  try {
    const prewarm = createWebGPUPipelinePrewarm(scene);
    const mEva = CreateBox("eva-sample", {}, scene);
    const mJump = CreateBox("jump-sample", {}, scene);
    const mFirst = CreateBox("first-sample", {}, scene);
    for (const [idx, mesh] of [mEva, mJump, mFirst].entries()) {
      mesh.material = new StandardMaterial(`mat-${idx}`, scene);
      attachReadyEffect(mesh, 960 + idx);
    }

    prewarm.enqueue([mEva], "eva");
    prewarm.enqueue([mJump], "jump");
    prewarm.enqueue([mFirst], "first-view");
    expect(prewarm.pendingForTag("jump")).toMatchObject({
      queued: 1,
      inFlight: 0,
      total: 1,
    });

    // Step 1 picks first-view (50), step 2 picks jump (45), step 3 picks eva (40).
    expect(
      prewarm.stepLoading({ maxMeshesPerFrame: 1, maxPipelinesPerFrame: 1 }),
    ).toBe(1);
    expect(calls[0]?.[0]?.effect.uniqueId).toBe(962);
    expect(
      prewarm.stepLoading({ maxMeshesPerFrame: 1, maxPipelinesPerFrame: 1 }),
    ).toBe(1);
    expect(calls[1]?.[0]?.effect.uniqueId).toBe(961);
    expect(
      prewarm.stepLoading({ maxMeshesPerFrame: 1, maxPipelinesPerFrame: 1 }),
    ).toBe(1);
    expect(calls[2]?.[0]?.effect.uniqueId).toBe(960);

    await Promise.resolve();
    await Promise.resolve();
    expect(prewarm.snapshot().byTag.jump).toMatchObject({
      queued: 0,
      warmed: 1,
      created: 1,
    });

    // buildGlowPipelineOptions(..., hiddenSample = true) bypasses !layer.isEnabled and !layer.hasMesh(mesh).
    const hiddenMesh = CreateBox("hidden-plume", {}, scene);
    hiddenMesh.material = new StandardMaterial("hidden-plume-mat", scene);
    const fakeGlowEffect = {
      uniqueId: 970,
      isReady: () => true,
      dispose: () => {},
      _pipelineContext: {
        shaderProcessingContext: { attributeNamesFromEffect: ["position"] },
      },
    };
    const fakeLayer = {
      isEnabled: false,
      hasMesh: () => false,
      mainTexture: {
        renderPassId: 55,
        renderTarget: {
          isMulti: false,
          samples: 1,
          _disableEngineYFlip: false,
          texture: { _hardwareTexture: { format: "rgba8unorm" } },
          depthStencilTexture: {
            format: Constants.TEXTUREFORMAT_DEPTH24UNORM_STENCIL8,
            _hardwareTexture: { format: "depth24plus-stencil8" },
          },
        },
      },
      _thinEffectLayer: {
        _isSubMeshReady: () => true,
        _effectLayerMapGenerationOptions: {},
      },
    } as never;
    const prevPassId = engine.currentRenderPassId;
    engine.currentRenderPassId = 55;
    hiddenMesh.subMeshes[0]!.setEffect(fakeGlowEffect as never);
    engine.currentRenderPassId = prevPassId;

    expect(
      buildGlowPipelineOptions(scene, hiddenMesh, fakeLayer, false, false)
        .result.status,
    ).toBe("skip");
    const built = buildGlowPipelineOptions(
      scene,
      hiddenMesh,
      fakeLayer,
      false,
      true,
    );
    expect(built.result.status).toBe("ready");
    if (built.result.status === "ready") {
      expect(built.result.entries[0]?.effect.uniqueId).toBe(970);
    }

    prewarm.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("re-enqueues a glowing own-material mesh in enqueueFirstView when its compiled effect changes", async () => {
  const { engine, scene, calls } = createMockWebGPUScene();
  try {
    const prewarm = createWebGPUPipelinePrewarm(scene);
    const bars = CreateBox("signal-light-bars", {}, scene);
    bars.material = new StandardMaterial("signal-light-bars-mat", scene);
    attachReadyEffect(bars, 710);

    const glowPassId = 56;
    const fakeLayer = {
      isEnabled: true,
      hasMesh: (m: unknown) => m === bars,
      mainTexture: {
        renderPassId: glowPassId,
        renderTarget: {
          isMulti: false,
          samples: 1,
          _disableEngineYFlip: false,
          texture: { _hardwareTexture: { format: "rgba8unorm" } },
          depthStencilTexture: {
            format: Constants.TEXTUREFORMAT_DEPTH32_FLOAT,
            _hardwareTexture: { format: "depth32float" },
          },
        },
      },
      _thinEffectLayer: {
        _useMeshMaterial: () => true,
        _isSubMeshReady: (subMesh: {
          _drawWrappers?: Array<{ effect?: unknown } | undefined>;
          setEffect: (e: unknown) => void;
        }) => {
          const mainEff = subMesh._drawWrappers?.[0]?.effect;
          if (mainEff) subMesh.setEffect(mainEff);
          return true;
        },
        _effectLayerMapGenerationOptions: {},
      },
    };
    scene.effectLayers.push(fakeLayer as never);

    prewarm.enqueueFirstView("first-view");
    prewarm.stepLoading({ maxMeshesPerFrame: 8, maxPipelinesPerFrame: 8 });
    await Promise.resolve();
    await Promise.resolve();
    const firstGlowCalls = calls.filter(
      (c) =>
        c[0]?.effect.uniqueId === 710 &&
        c[0]?.depthStencilFormat === "depth32float",
    );
    expect(firstGlowCalls).toHaveLength(1);

    // Lighting changes under cover -> mesh compiles a new main-pass effect (711).
    attachReadyEffect(bars, 711);
    prewarm.enqueueFirstView("first-view");
    prewarm.stepLoading({ maxMeshesPerFrame: 8, maxPipelinesPerFrame: 8 });
    await Promise.resolve();
    await Promise.resolve();
    const updatedGlowCalls = calls.filter(
      (c) =>
        c[0]?.effect.uniqueId === 711 &&
        c[0]?.depthStencilFormat === "depth32float",
    );
    expect(updatedGlowCalls).toHaveLength(1);
    prewarm.dispose();
  } finally {
    scene.effectLayers.length = 0;
    scene.dispose();
    engine.dispose();
  }
});

it("warms the folded arrival while leaving the walking pose and shader bound", async () => {
  vi.spyOn(BaseTexture.prototype, "isReady").mockReturnValue(true);
  vi.spyOn(BaseTexture.prototype, "isReadyOrNotBlocking").mockReturnValue(true);
  const harness = await createWebGPUShaderHarness();
  keepShaders(harness.engine);
  const scene = new Scene(harness.engine);
  scene.environmentBRDFTexture = new BaseTexture(scene);
  const camera = new ArcRotateCamera("cam", 0.4, 1, 20, Vector3.Zero(), scene);
  const prewarm = createWebGPUPipelinePrewarm(scene);
  try {
    const mesh = CreateBox("crew", {}, scene);
    const material = new PBRMaterial("crew", scene);
    mesh.material = material;
    await material.forceCompilationAsync(mesh);
    const engine = harness.engine;
    const previous = engine.currentRenderPassId;
    engine.currentRenderPassId = camera.renderPassId;
    expect(mesh.isReady(true)).toBe(true);
    const walking = mesh.subMeshes[0]!.effect;
    expect(walking?.defines).not.toContain("#define NONUNIFORMSCALING");
    engine.currentRenderPassId = previous;
    expect(prewarm.enqueueArrival([mesh])).toBe(1);
    expect(prewarm.enqueueArrival([mesh])).toBe(0);
    await vi.waitFor(() => {
      prewarm.stepLoading();
      expect(prewarm.pendingForTag("first-view").total).toBe(0);
    });
    expect(engine.currentRenderPassId).toBe(previous);
    engine.currentRenderPassId = camera.renderPassId;
    expect(mesh.scaling.y).toBe(1);
    expect(mesh.nonUniformScaling).toBe(false);
    expect(mesh.subMeshes[0]!.effect).toBe(walking);
    mesh.scaling.y = 0.25;
    scene.incrementRenderId();
    expect(mesh.isReady(true)).toBe(true);
    expect(mesh.subMeshes[0]!.effect?.defines).toContain(
      "#define NONUNIFORMSCALING",
    );
    const built = buildMeshPipelineOptions(
      scene,
      mesh,
      resolveScenePassTarget(scene),
    );
    expect(built.status).toBe("ready");
    if (built.status === "ready")
      expect(
        harness.engine.createRenderPipelineAsync(built.entries),
      ).toHaveLength(0);
    expect(harness.failures).toEqual([]);
  } finally {
    prewarm.dispose();
    scene.dispose();
    harness.dispose();
  }
}, 60_000);

it("prepares plain-instanced source meshes with useInstances=true instead of mesh.isReady(true)", async () => {
  vi.spyOn(BaseTexture.prototype, "isReady").mockReturnValue(true);
  vi.spyOn(BaseTexture.prototype, "isReadyOrNotBlocking").mockReturnValue(true);
  const harness = await createWebGPUShaderHarness();
  keepShaders(harness.engine);
  const scene = new Scene(harness.engine);
  scene.environmentBRDFTexture = new BaseTexture(scene);
  new ArcRotateCamera("cam", 0.4, 1, 20, Vector3.Zero(), scene);
  const prewarm = createWebGPUPipelinePrewarm(scene);
  try {
    const source = CreateBox("shop-model-src", {}, scene);
    const mat = new PBRMaterial("shop-goods", scene);
    source.material = mat;
    const copy = source.createInstance("shop-model-inst");
    copy.setEnabled(false);
    source.setEnabled(false);

    const meshReadySpy = vi.spyOn(source, "isReady");
    const subReadySpy = vi.spyOn(mat, "isReadyForSubMesh");

    expect(prewarm.ensureMeshReady([copy], "scene")).toBe(false);
    await vi.waitFor(() => {
      prewarm.stepLoading();
      expect(prewarm.ensureMeshReady([copy], "scene")).toBe(true);
    });
    expect(subReadySpy).toHaveBeenCalledWith(source, source.subMeshes[0], true);
    expect(meshReadySpy).not.toHaveBeenCalled();
    expect(source.subMeshes[0]!.effect?.defines).toContain("#define INSTANCES");
    expect(harness.failures).toEqual([]);
  } finally {
    prewarm.dispose();
    scene.dispose();
    harness.dispose();
  }
}, 60_000);

it("warms a mesh whose shader was still compiling when its retries ran out", async () => {
  const { engine, scene } = createMockWebGPUScene({
    createRenderPipelineAsync: (entries) =>
      entries.map(() => Promise.resolve({} as GPURenderPipeline)),
  });
  try {
    const prewarm = createWebGPUPipelinePrewarm(scene, {
      budget: { maxRetriesPerMesh: 2 },
    });
    // A mesh whose shader is still compiling exhausts retries, then compiles later:
    // ensureMeshReady must warm it instead of treating retry-exhaustion as permanently settled.
    const late = CreateBox("late-shader", {}, scene);
    late.material = new StandardMaterial("late-mat", scene);
    const isReadySpy = vi.spyOn(late, "isReady").mockReturnValue(false);
    expect(prewarm.enqueue(late, "scene")).toBe(1);
    for (let i = 0; i < 4; i++) prewarm.stepLoading({ maxRetriesPerMesh: 2 });
    expect(prewarm.pendingForTag("scene").total).toBe(0);

    isReadySpy.mockRestore();
    attachReadyEffect(late, 941);
    expect(prewarm.ensureMeshReady([late], "eva")).toBe(false);
    expect(prewarm.stepLoading()).toBe(1);
    await Promise.resolve();
    expect(prewarm.ensureMeshReady([late], "eva")).toBe(true);
    prewarm.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("gives a shader up that never gets ready: nobody waits longer and its glow is not tried for ever", () => {
  const { engine, scene } = createMockWebGPUScene();
  try {
    const prewarm = createWebGPUPipelinePrewarm(scene, {
        budget: { maxRetriesPerMesh: 2 },
      }),
      steps = (count: number) => {
        for (let i = 0; i < count; i++)
          prewarm.stepLoading({ maxRetriesPerMesh: 2 });
      };
    const never = CreateBox("never", {}, scene);
    never.material = new StandardMaterial("never-mat", scene);
    attachReadyEffect(never, 949).isReady = () => false;
    vi.spyOn(never, "isReady").mockReturnValue(false);
    expect(prewarm.ensureMeshReady([never])).toBe(false);
    steps(4);
    expect(prewarm.ensureMeshReady([never])).toBe(true);
    // The body is ready, its glow never.
    const lamp = CreateBox("lamp", {}, scene);
    lamp.material = new StandardMaterial("lamp-mat", scene);
    attachReadyEffect(lamp, 950);
    const asked = vi.fn(() => false);
    scene.effectLayers.push({
      isEnabled: true,
      hasMesh: (mesh: unknown) => mesh === lamp,
      mainTexture: {
        renderPassId: 57,
        renderTarget: {
          isMulti: false,
          samples: 1,
          _disableEngineYFlip: false,
          texture: { _hardwareTexture: { format: "rgba8unorm" } },
          depthStencilTexture: {
            format: Constants.TEXTUREFORMAT_DEPTH32_FLOAT,
            _hardwareTexture: { format: "depth32float" },
          },
        },
      },
      _thinEffectLayer: {
        _isSubMeshReady: asked,
        _effectLayerMapGenerationOptions: {},
      },
    } as never);
    for (let i = 0; i < 10; i++) {
      prewarm.enqueueFirstView("first-view");
      steps(4);
    }
    // One turn, and one more in case it comes late.
    expect(asked).toHaveBeenCalledTimes(6);
    prewarm.dispose();
  } finally {
    scene.effectLayers.length = 0;
    scene.dispose();
    engine.dispose();
  }
});

it("still knows after a change of target what was prepared, one mesh for each shader first", () => {
  const { engine, scene } = createMockWebGPUScene();
  try {
    const prewarm = createWebGPUPipelinePrewarm(scene),
      meshes = [960, 960, 961].map((shader, i) => {
        const mesh = CreateBox("room-" + i, {}, scene);
        mesh.material = new StandardMaterial("paint", scene);
        attachReadyEffect(mesh, shader);
        return mesh;
      });
    CreateBox("unknown", {}, scene);
    prewarm.enqueue(meshes, "scene");
    prewarm.stepLoading();
    prewarm.invalidateTarget();
    expect(prewarm.known()).toEqual({
      first: [meshes[0], meshes[2]],
      rest: [meshes[1]],
    });
    prewarm.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
