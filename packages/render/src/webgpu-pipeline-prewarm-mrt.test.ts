import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Shaders/ShadersInclude/instancesDeclaration";
import "@babylonjs/core/Shaders/ShadersInclude/instancesVertex";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Constants } from "@babylonjs/core/Engines/constants";
import {
  createWebGPUShaderHarness,
  type WebGPUShaderHarness,
} from "./webgpu-shader-harness";
import { createWebGPUPipelinePrewarm } from "./webgpu-pipeline-prewarm";
import {
  prePassAttachments,
  resolvePrePassLayout,
  type PrePassPipelineLayout,
} from "./webgpu-pipeline-prewarm-mrt";

const FORMATS = ["rgba16float", "rgba16float", "r16float"] as const;

type Descriptor = Omit<GPURenderPipelineDescriptor, "fragment" | "vertex"> & {
  fragment: { targets: GPUColorTargetState[] };
  vertex: { buffers: GPUVertexBufferLayout[] };
};

/** The live state createRenderPipelineAsync would otherwise disturb. */
function liveState(harness: WebGPUShaderHarness) {
  const engine = harness.engine as unknown as Record<
    string,
    Record<string, unknown>
  >;
  const cache = engine._cacheRenderPipeline!;
  return JSON.stringify([
    cache._states,
    cache._mrtFormats,
    cache._mrtEnabledMask,
    cache._alphaBlendEnabled,
    cache._depthWriteEnabled,
    cache._writeMask,
    cache._webgpuColorFormat,
    engine._alphaMode,
    engine._alphaState!._alphaBlend,
    engine._alphaState!._blendFunctionParameters,
    engine._depthCullingState!._depthMask,
    engine._depthCullingState!._zOffset,
  ]);
}

describe("pre-pass (SSAO) pipeline prewarming on the real WebGPU engine", () => {
  let harness: WebGPUShaderHarness;
  let scene: Scene;
  let bank: TransformNode;
  let descriptors: Descriptor[];
  let prepass: Record<string, unknown>;

  beforeEach(async () => {
    harness = await createWebGPUShaderHarness();
    scene = new Scene(harness.engine);
    new ArcRotateCamera("cam", 0.4, 1, 20, Vector3.Zero(), scene);
    bank = new TransformNode("hidden-bank", scene);
    bank.setEnabled(false);
    descriptors = [];
    const engine = harness.engine as unknown as { _device: GPUDevice };
    const device = engine._device;
    engine._device = new Proxy(device, {
      get: (target, key) =>
        key === "createRenderPipelineAsync"
          ? (d: Descriptor) => {
              descriptors.push(d);
              return Promise.resolve({} as GPURenderPipeline);
            }
          : Reflect.get(target, key),
    });
    const cache = (
      harness.engine as unknown as {
        _cacheRenderPipeline: { _device: GPUDevice };
      }
    )._cacheRenderPipeline;
    cache._device = engine._device;
    prepass = {
      enabled: true,
      mrtCount: FORMATS.length,
      excludedMaterials: [] as Material[],
      defaultRT: {
        enabled: true,
        renderTarget: {
          samples: 4,
          textures: FORMATS.map((format) => ({ _hardwareTexture: { format } })),
          _depthStencilTexture: {
            format: Constants.TEXTUREFORMAT_DEPTH24_STENCIL8,
            // Babylon keeps the MSAA resolve format here.
            _hardwareTexture: { format: "r32float" },
          },
        },
      },
      dispose() {},
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    scene.dispose();
    harness.dispose();
  });

  const usePrePass = () => {
    Object.defineProperty(scene, "prePassRenderer", {
      value: prepass,
      configurable: true,
      writable: true,
    });
  };

  const hiddenBox = async (name: string, multiTarget: boolean) => {
    const mesh = CreateBox(name, {}, scene);
    mesh.parent = bank;
    const material = new ShaderMaterial(
      name,
      scene,
      {
        vertexSource: `precision highp float;
attribute vec3 position;
#include<instancesDeclaration>
uniform mat4 viewProjection;
void main() {
#include<instancesVertex>
gl_Position = viewProjection * finalWorld * vec4(position, 1.0); }`,
        fragmentSource: `precision highp float;
void main() { gl_FragColor = vec4(1.0); }`,
      },
      {
        attributes: ["position"],
        uniforms: ["world", "viewProjection"],
        // Identical shaders share one effect; keep each mesh's own.
        defines: [`#define VARIANT_${name.replaceAll("-", "_")}`],
      },
    );
    Object.defineProperty(material, "isPrePassCapable", {
      value: multiTarget,
    });
    mesh.material = material;
    return mesh;
  };

  const compile = async (mesh: Mesh, multiTarget: boolean) => {
    await mesh.material!.forceCompilationAsync(mesh, {
      useInstances: mesh.instances.length > 0,
    });
    // Compilation ran on a temporary submesh; this puts the cached effect on the real ones.
    expect(mesh.isReady(true)).toBe(true);
    for (const subMesh of mesh.subMeshes)
      subMesh.effect!._multiTarget = multiTarget;
  };

  const controller = () => {
    const prewarm = createWebGPUPipelinePrewarm(scene);
    prewarm.markFirstFrameReady();
    return prewarm;
  };

  it("warms the flight glass blend on a single target without changing the live alpha mode", async () => {
    const glass = await hiddenBox("glass", false);
    glass.material!.alpha = 0.5;
    glass.material!.alphaMode = Constants.ALPHA_COMBINE;
    await compile(glass, false);
    const prewarm = controller();
    prewarm.enqueue(glass, "ship-bank");
    const before = liveState(harness);
    prewarm.step({ maxCpuMsPerFrame: 1000 });
    expect(descriptors[0]?.fragment.targets[0]?.blend?.color).toMatchObject({
      srcFactor: "src-alpha",
      dstFactor: "one-minus-src-alpha",
    });
    expect(liveState(harness)).toBe(before);
    prewarm.dispose();
  });

  it("creates the exact attachments of a pre-pass draw and leaves the engine state alone", async () => {
    usePrePass();
    const lit = await hiddenBox("lit", true);
    const flat = await hiddenBox("flat", false);
    lit.material!.zOffset = -2;
    await compile(lit, true);
    await compile(flat, false);
    const prewarm = controller();
    prewarm.enqueue([lit, flat], "ship-bank");
    const before = liveState(harness);
    for (let i = 0; i < 4; i++) prewarm.step({ maxCpuMsPerFrame: 1000 });
    expect(liveState(harness)).toBe(before);

    expect(descriptors).toHaveLength(2);
    for (const d of descriptors) {
      expect(d.fragment.targets.map((t) => t.format)).toEqual(FORMATS);
      expect(d.multisample?.count).toBe(4);
      expect(d.depthStencil?.format).toBe("depth24plus-stencil8");
    }
    // Pre-pass shaders write depth and normals; others must leave those attachments alone.
    expect(descriptors[0]!.fragment.targets.map((t) => t.writeMask)).toEqual([
      15, 15, 15,
    ]);
    expect(descriptors[1]!.fragment.targets.map((t) => t.writeMask)).toEqual([
      15, 0, 0,
    ]);
    expect(descriptors[0]!.depthStencil?.depthBiasSlopeScale).toBe(-2);
    expect(descriptors[1]!.depthStencil?.depthBiasSlopeScale).toBe(0);

    await vi.waitFor(() => expect(prewarm.snapshot().inFlight).toBe(0));
    expect(prewarm.snapshot()).toMatchObject({
      meshesWarmed: 2,
      pipelinesCreated: 2,
      mrtPipelinesCreated: 2,
      pipelinesFailed: 0,
      skippedMrt: 0,
    });
    // The warmed pipelines are in the cache every draw reads.
    prewarm.invalidateTarget();
    prewarm.enqueue([lit, flat], "ship-bank");
    for (let i = 0; i < 4; i++) prewarm.step({ maxCpuMsPerFrame: 1000 });
    expect(descriptors).toHaveLength(2);
    expect(prewarm.snapshot().pipelinesAlreadyCached).toBe(2);
    prewarm.dispose();
  }, 60_000);

  it("warms the shared source of hidden hardware instances with their matrix layout", async () => {
    const source = await hiddenBox("hull", false);
    const instances = [0, 1].map((i) => source.createInstance(`hull-${i}`));
    await compile(source, false);
    const prewarm = controller();
    // Both instances are drawn by one source mesh, so it is queued once.
    expect(prewarm.enqueue(instances, "eva")).toBe(1);
    const before = liveState(harness);
    expect(prewarm.step({ maxCpuMsPerFrame: 1000 })).toBe(1);
    expect(liveState(harness)).toBe(before);
    const instanced = descriptors[0]!.vertex.buffers.filter(
      (b) => b.stepMode === "instance",
    );
    expect(instanced).toHaveLength(1);
    expect(instanced[0]!.arrayStride).toBe(64);
    expect([...instanced[0]!.attributes].map((a) => a.offset)).toEqual([
      0, 16, 32, 48,
    ]);
    // Without SSAO this stays a single-target pipeline.
    expect(descriptors[0]!.fragment.targets).toHaveLength(1);
    expect(prewarm.snapshot()).toMatchObject({
      skippedInstanced: 0,
      mrtPipelinesCreated: 0,
    });
    prewarm.dispose();
  }, 60_000);

  it("keeps the per-frame pipeline budget while the pre-pass is active", async () => {
    usePrePass();
    const meshes: Mesh[] = [];
    for (let i = 0; i < 5; i++) {
      const mesh = await hiddenBox(`part-${i}`, true);
      await compile(mesh, true);
      meshes.push(mesh);
    }
    const prewarm = controller();
    prewarm.enqueue(meshes, "ship-bank");
    const started: number[] = [];
    for (let i = 0; i < 8; i++) {
      started.push(prewarm.step({ maxCpuMsPerFrame: 1000 }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    }
    expect(Math.max(...started)).toBeLessThanOrEqual(2);
    expect(started.reduce((a, b) => a + b, 0)).toBe(5);
    prewarm.dispose();
  }, 60_000);

  it("notices a live SSAO switch with nothing queued so hidden banks are queued again", () => {
    const prewarm = controller();
    prewarm.step();
    const before = prewarm.targetRevision();
    usePrePass();
    for (let i = 0; i < 15; i++) prewarm.step();
    expect(prewarm.targetRevision()).toBe(before + 1);
    expect(prewarm.targetSignature()).toContain("mrt|c:rgba16float");
    prewarm.dispose();
  });

  it("warms nothing, and says so, when the engine internals are missing", async () => {
    usePrePass();
    const mesh = await hiddenBox("hull", true);
    await compile(mesh, true);
    const prewarm = controller();
    prewarm.enqueue(mesh, "ship-bank");
    (harness.engine as unknown as { _emptyVertexBuffer: unknown })[
      "_emptyVertexBuffer"
    ] = undefined;
    expect(prewarm.step()).toBe(0);
    expect(descriptors).toHaveLength(0);
    expect(prewarm.snapshot()).toMatchObject({ skippedMrt: 1, queued: 1 });
    prewarm.dispose();
  }, 60_000);

  it("waits while the pre-pass target is being rebuilt", () => {
    usePrePass();
    expect(resolvePrePassLayout(scene)?.colorFormats).toEqual(FORMATS);
    prepass._isDirty = true;
    expect(resolvePrePassLayout(scene)).toBeUndefined();
    prepass._isDirty = false;
    prepass.mrtCount = 4;
    expect(resolvePrePassLayout(scene)).toBeUndefined();
  });

  it("chooses the written attachments the way the pre-pass renderer does", () => {
    const capable = { isPrePassCapable: true } as Material;
    const layout = {
      multiAttachments: [1, 2, 3],
      defaultAttachments: [1, 0, 0],
      excludedMaterials: [] as Material[],
    } as unknown as PrePassPipelineLayout;
    const effect = { _multiTarget: true } as Effect;
    expect(prePassAttachments(layout, effect, capable)).toEqual([1, 2, 3]);
    expect(
      prePassAttachments(layout, { _multiTarget: false } as Effect, capable),
    ).toEqual([1, 0, 0]);
    expect(
      prePassAttachments(
        { ...layout, excludedMaterials: [capable] },
        effect,
        capable,
      ),
    ).toEqual([1, 0, 0]);
  });
});
