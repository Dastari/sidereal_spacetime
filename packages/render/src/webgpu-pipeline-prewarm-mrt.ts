/**
 * Multi-target (pre-pass) and hardware-instance support for the WebGPU pipeline prewarmer.
 *
 * Babylon 9.40's `WebGPUEngine.createRenderPipelineAsync` has no attachment option: it uses
 * whatever multi-target state the engine's pipeline cache happens to hold, which is "none" between
 * frames. SSAO draws the main pass into the pre-pass renderer's colour + depth + normal targets, so
 * a single-target pipeline would never be the one a draw asks for. It also ignores the per-instance
 * matrix buffers, which the published ship exteriors (EVA, remote ships) are drawn with.
 *
 * Pipelines are stored in a tree shared by every `WebGPUCacheRenderPipelineTree`, while the state
 * used to look them up belongs to each instance. This module therefore describes the draw
 * on a short-lived instance of its own and lets Babylon's own code fill the shared tree. The
 * engine's live pipeline, alpha and depth state are never written.
 */
import type { Scene } from "@babylonjs/core/scene";
import { Buffer } from "@babylonjs/core/Buffers/buffer";
import type { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Material } from "@babylonjs/core/Materials/material";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import type {
  IWebGPURenderPipelineAsyncCreationOptions,
  WebGPUEngine,
} from "@babylonjs/core/Engines/webgpuEngine";

/** Exact attachment layout of the live pre-pass target. */
export interface PrePassPipelineLayout {
  /** Colour textures in attachment order (only their formats matter to a pipeline). */
  textures: readonly InternalTexture[];
  colorFormats: readonly GPUTextureFormat[];
  /** Every attachment is written: pre-pass shader variants. */
  multiAttachments: readonly number[];
  /** Only the colour attachment is written: materials without a pre-pass variant. */
  defaultAttachments: readonly number[];
  excludedMaterials: readonly Material[];
}

type TextureWithHardware = InternalTexture & {
  _hardwareTexture?: { format?: GPUTextureFormat } | null;
};

/** The parts of Babylon's internal pipeline cache that the draw path itself uses. */
interface PipelineStateCache {
  setMRT(textures: readonly InternalTexture[], count?: number): void;
  setMRTAttachments(attachments: readonly number[]): void;
  setBuffers(vertices: unknown, indices: unknown, overrides: unknown): void;
  setDepthBias(units: number): void;
  setDepthBiasSlopeScale(scale: number): void;
}

interface EngineInternals {
  _device?: GPUDevice;
  _emptyVertexBuffer?: unknown;
  _cacheRenderPipeline?: Partial<PipelineStateCache> & {
    constructor: new (device: GPUDevice, empty: unknown) => PipelineStateCache;
  };
  _alphaState?: { constructor: new (perTarget: boolean) => object };
  _depthCullingState?: {
    constructor: new (cache: PipelineStateCache) => object;
  };
}

/**
 * Attachment layout of the active pre-pass target, or undefined while it is being rebuilt (its
 * formats and count are then about to change, and nothing may be warmed against them).
 */
export function resolvePrePassLayout(
  scene: Scene,
): PrePassPipelineLayout | undefined {
  const prepass = scene.prePassRenderer;
  if (!prepass || (prepass as unknown as { _isDirty?: boolean })._isDirty)
    return undefined;
  const target = prepass.defaultRT?.renderTarget as
    RenderTargetWrapper | null | undefined;
  const count = prepass.mrtCount;
  const all = target?.textures;
  if (!all || !count || all.length < count) return undefined;
  const textures = all.slice(0, count);
  const colorFormats: GPUTextureFormat[] = [];
  for (const texture of textures) {
    const format = (texture as TextureWithHardware | null)?._hardwareTexture
      ?.format;
    if (!format) return undefined;
    colorFormats.push(format);
  }
  return {
    textures,
    colorFormats,
    // Same numbering as WebGPUEngine.buildTextureLayout: index + 1 is written, 0 is not.
    multiAttachments: textures.map((_, i) => i + 1),
    defaultAttachments: textures.map((_, i) => (i === 0 ? 1 : 0)),
    excludedMaterials: prepass.excludedMaterials ?? [],
  };
}

/**
 * The attachments a draw writes, as PrePassRenderer.bindAttachmentsForEffect decides it. This must
 * match exactly: Babylon's pipeline key holds the attachment formats but not the write mask, so a
 * pipeline warmed with another mask would be reused by the real draw and lose depth or normals.
 */
export function prePassAttachments(
  layout: PrePassPipelineLayout,
  effect: Effect,
  material: Material | null | undefined,
): readonly number[] {
  return effect._multiTarget &&
    material?.isPrePassCapable &&
    !layout.excludedMaterials.includes(material)
    ? layout.multiAttachments
    : layout.defaultAttachments;
}

/**
 * True when a draw of this effect takes its world matrices from the per-frame instance buffer.
 * Thin instances keep those matrices in the geometry itself and need nothing special.
 */
export function usesInstanceBuffers(mesh: AbstractMesh, effect: Effect) {
  const attributes = (
    effect as Effect & {
      _pipelineContext?: {
        shaderProcessingContext?: { attributeNamesFromEffect?: string[] };
      } | null;
    }
  )._pipelineContext?.shaderProcessingContext?.attributeNamesFromEffect;
  return (
    !!attributes?.includes("world0") &&
    !mesh.geometry?.getVertexBuffers()?.["world0"]
  );
}

/** Instances with extra per-instance data have a vertex layout this module does not know. */
export function hasPlainInstances(scene: Scene, mesh: AbstractMesh) {
  return !scene.needsPreviousWorldMatrices && !mesh.instancedBuffers;
}

/** The layout of Mesh._updateInstancedBuffers: four vec4 rows interleaved in one instanced buffer. */
function createWorldBuffers(engine: WebGPUEngine) {
  const buffer = new Buffer(
    engine,
    new Float32Array(16),
    true,
    16,
    false,
    true,
  );
  const rows: Record<string, VertexBuffer> = {};
  for (let i = 0; i < 4; i++)
    rows[`world${i}`] = buffer.createVertexBuffer(`world${i}`, i * 4, 4);
  return { buffer, rows };
}

/** Whether this engine exposes everything an isolated warm-up needs. */
export function canPrewarmIsolated(engine: unknown): boolean {
  const e = engine as EngineInternals;
  const cache = e._cacheRenderPipeline;
  return (
    !!e._device &&
    !!e._emptyVertexBuffer &&
    !!e._alphaState &&
    !!e._depthCullingState &&
    typeof cache?.setMRT === "function" &&
    typeof cache.setMRTAttachments === "function" &&
    typeof cache.setBuffers === "function" &&
    typeof cache.setDepthBias === "function" &&
    typeof cache.setDepthBiasSlopeScale === "function"
  );
}

/**
 * Start asynchronous creation of the pipelines for these draws, into the pre-pass layout or (when
 * undefined) the entries' own single target. Returns one promise per pipeline that was not cached,
 * like createRenderPipelineAsync. Check canPrewarmIsolated first.
 */
export function createIsolatedPipelinesAsync(
  engine: WebGPUEngine,
  layout: PrePassPipelineLayout | undefined,
  entries: readonly IWebGPURenderPipelineAsyncCreationOptions[],
  ignoreDepthBias = false,
): Promise<GPURenderPipeline>[] {
  const internals = engine as unknown as Required<EngineInternals>;
  // Rebuilt per call: it is a few small arrays, and it can never outlive a device or cache reset.
  const cache = new internals._cacheRenderPipeline.constructor(
    internals._device,
    internals._emptyVertexBuffer,
  );
  // Babylon's method reads and writes `this`; every state object it writes is replaced here, and
  // everything else (device, capabilities) is read through to the real engine.
  const isolated = Object.create(engine, {
    _cacheRenderPipeline: { value: cache },
    _alphaState: { value: new internals._alphaState.constructor(false) },
    _alphaMode: { value: new Array(8).fill(-1) },
    _depthCullingState: {
      value: new internals._depthCullingState.constructor(cache),
    },
  }) as WebGPUEngine;
  // createRenderPipelineAsync always clears the override buffers, so supply them underneath it.
  let world: ReturnType<typeof createWorldBuffers> | undefined;
  let instanced = false;
  const setBuffers = cache.setBuffers.bind(cache);
  cache.setBuffers = (vertices, indices, overrides) =>
    setBuffers(vertices, indices, instanced ? world?.rows : overrides);
  const reverse = engine.useReverseDepthBuffer ? -1 : 1;
  const promises: Promise<GPURenderPipeline>[] = [];
  try {
    for (const entry of entries) {
      const material = entry.subMesh?.getMaterial() ?? entry.mesh.material;
      if (layout) {
        // setMRT enables every attachment, so the write mask always follows it.
        cache.setMRT(layout.textures, layout.textures.length);
        cache.setMRTAttachments(
          prePassAttachments(layout, entry.effect, material),
        );
      }
      // createRenderPipelineAsync has no depth bias option, and decals use one.
      // Shadow map passes call setState with zero zOffset/zOffsetUnits.
      cache.setDepthBiasSlopeScale(
        ignoreDepthBias ? 0 : (material?.zOffset ?? 0) * reverse,
      );
      cache.setDepthBias(
        ignoreDepthBias ? 0 : (material?.zOffsetUnits ?? 0) * reverse,
      );
      instanced = usesInstanceBuffers(entry.mesh, entry.effect);
      if (instanced) world ??= createWorldBuffers(engine);
      // Babylon restores the previous alpha mode before looking up the
      // pipeline. The cache shares its blend arrays, so restoring opaque
      // here would warm glass with blending disabled. Prime the private
      // state with the draw's mode before Babylon saves it.
      if (entry.alphaMode) isolated.setAlphaMode(entry.alphaMode, true);
      promises.push(...isolated.createRenderPipelineAsync(entry));
    }
  } finally {
    // Only the layout is needed, and the descriptor has been handed over by now.
    world?.buffer.dispose();
  }
  return promises;
}
