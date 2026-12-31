import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { Scene } from "@babylonjs/core/scene";
import type { ShaderPriority } from "./shader-budget";
import {
  buildShadersAhead,
  framePassed,
  restoreMeshEffect,
} from "./mesh-readiness";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type {
  IWebGPURenderPipelineAsyncCreationOptions,
  WebGPUEngine,
} from "@babylonjs/core/Engines/webgpuEngine";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import type { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import type { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import type { Light } from "@babylonjs/core/Lights/light";
import type { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Material } from "@babylonjs/core/Materials/material";
import { Constants } from "@babylonjs/core/Engines/constants";
import { rigWorld } from "./shadow-transform-refresh";
import {
  canPrewarmIsolated,
  createIsolatedPipelinesAsync,
  hasPlainInstances,
  resolvePrePassLayout,
  usesInstanceBuffers,
  type PrePassPipelineLayout,
} from "./webgpu-pipeline-prewarm-mrt";

/** Device preference key for opt-in Babylon 9.40 WebGPU asynchronous pipeline creation. */
export const WEBGPU_ASYNC_PIPELINES_STORAGE_KEY =
  "sidereal.webgpu-async-pipelines.v1";

/** Categories of upcoming content warmed ahead of transitions. */
export type WebGPUPipelinePrewarmTag =
  | "first-view"
  | "jump"
  | "eva"
  | "ship-bank"
  | "planet-arrival"
  | "planet-lod"
  | "scene";

const TAG_PRIORITY: Record<WebGPUPipelinePrewarmTag, number> = {
  "first-view": 50,
  jump: 45,
  eva: 40,
  "ship-bank": 30,
  "planet-arrival": 25,
  "planet-lod": 15,
  scene: 10,
};

/** Steps between target checks while nothing is queued. */
const IDLE_TARGET_CHECK_STEPS = 15;

const ALL_TAGS: readonly WebGPUPipelinePrewarmTag[] = [
  "first-view",
  "jump",
  "eva",
  "ship-bank",
  "planet-arrival",
  "planet-lod",
  "scene",
];

/** Strict per-frame bounds so prewarming never stalls the main thread or floods the GPU queue. */
export interface WebGPUPipelinePrewarmBudget {
  /** Maximum queued meshes inspected in a single frame step. */
  maxMeshesPerFrame: number;
  /** Maximum new GPURenderPipeline async compilations started per frame. */
  maxPipelinesPerFrame: number;
  /** Soft main-thread CPU ceiling (ms) per frame step. */
  maxCpuMsPerFrame: number;
  /** Maximum concurrent unresolved GPURenderPipeline promises tracked by this prewarmer. */
  maxInFlight: number;
  /** Maximum deferred re-checks for a mesh whose shader effect is still compiling. */
  maxRetriesPerMesh: number;
  /** Maximum queue length to keep memory strictly bounded. */
  maxQueueSize: number;
}

export const DEFAULT_WEBGPU_PREWARM_BUDGET: Readonly<WebGPUPipelinePrewarmBudget> =
  Object.freeze({
    maxMeshesPerFrame: 8,
    maxPipelinesPerFrame: 4,
    maxCpuMsPerFrame: 2.0,
    maxInFlight: 8,
    maxRetriesPerMesh: 16,
    maxQueueSize: 1024,
  });

/** Bounded loading-cover budget: starts several pipelines in parallel without queueing seconds of GPU work. */
export const LOADING_WEBGPU_PREWARM_BUDGET: Readonly<WebGPUPipelinePrewarmBudget> =
  Object.freeze({
    maxMeshesPerFrame: 24,
    maxPipelinesPerFrame: 4,
    maxCpuMsPerFrame: 8.0,
    maxInFlight: 6,
    maxRetriesPerMesh: 16,
    maxQueueSize: 1024,
  });

type Store = Pick<Storage, "getItem"> & Partial<Pick<Storage, "setItem">>;

export interface WebGPUPipelinePreferences {
  /** Prewarm real WebGPU GPURenderPipelines in the background (safe default: true on WebGPU). */
  prewarmEnabled: boolean;
  /** Opt-in WebGPUEngine.asynchronousPipelineCreation (default: false because it omits draws while compiling). */
  asyncPipelineCreation: boolean;
}

export interface WebGPUPipelinePreferencesInput {
  prewarm?: boolean;
  asyncPipelineCreation?: boolean;
  storage?: Store;
  search?: string;
}

function parseBoolFlag(value: string | null): boolean | undefined {
  if (value === null) return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === "1" || normalized === "on" || normalized === "true")
    return true;
  if (normalized === "0" || normalized === "off" || normalized === "false")
    return false;
  return undefined;
}

/** Read opt-in device preference for WebGPU asynchronousPipelineCreation (defaults to false). */
export function readWebGPUAsyncPipelines(storage?: Store): boolean {
  try {
    return (
      parseBoolFlag(
        storage?.getItem(WEBGPU_ASYNC_PIPELINES_STORAGE_KEY) ?? null,
      ) === true
    );
  } catch {
    return false;
  }
}

/** Persist opt-in device preference for WebGPU asynchronousPipelineCreation. */
export function writeWebGPUAsyncPipelines(
  storage: Store | undefined,
  enabled: boolean,
): boolean {
  try {
    if (!storage?.setItem) return false;
    storage.setItem(WEBGPU_ASYNC_PIPELINES_STORAGE_KEY, enabled ? "1" : "0");
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve WebGPU pipeline preferences with safe defaults:
 * - prewarmEnabled defaults to true (never omits draws; caches GPURenderPipelines ahead of time).
 * - asyncPipelineCreation defaults to false (strictly opt-in; guarded until first-frame readiness).
 *
 * Precedence: URL query override (?webgpuAsyncPipelines=1|0, ?webgpuPrewarm=1|0) >
 * explicit WorldOptions > stored device preference > safe defaults.
 */
export function resolveWebGPUPipelinePreferences(
  input: WebGPUPipelinePreferencesInput = {},
): WebGPUPipelinePreferences {
  const query = input.search ? new URLSearchParams(input.search) : undefined;
  const queryAsync = query
    ? parseBoolFlag(query.get("webgpuAsyncPipelines"))
    : undefined;
  const queryPrewarm = query
    ? parseBoolFlag(query.get("webgpuPrewarm"))
    : undefined;
  return {
    prewarmEnabled: queryPrewarm ?? input.prewarm ?? true,
    asyncPipelineCreation:
      queryAsync ??
      input.asyncPipelineCreation ??
      readWebGPUAsyncPipelines(input.storage),
  };
}

export interface WebGPUPipelineTargetDescriptor {
  /** False while the camera's capture target or the pre-pass target is not yet allocated. */
  ready: boolean;
  /** True when the scene renders through the pre-pass renderer's multi-target (SSAO). */
  mrt: boolean;
  /** Attachment layout of that target, once it is allocated. */
  prepass?: PrePassPipelineLayout;
  /** True when draws render into an inverted-Y offscreen render target (reverses frontFace winding). */
  invertY: boolean;
  colorFormat?: GPUTextureFormat;
  depthStencilFormat?: GPUTextureFormat;
  sampleCount: number;
  signature: string;
}

export interface WebGPUPipelineTagStats {
  queued: number;
  warmed: number;
  created: number;
}

export interface WebGPUPipelinePrewarmSnapshot {
  supported: boolean;
  prewarmEnabled: boolean;
  asyncCreationRequested: boolean;
  asyncCreationActive: boolean;
  firstFrameReady: boolean;
  fallbackReason?: string;
  queued: number;
  inFlight: number;
  babylonPendingPipelines: number;
  meshesInspected: number;
  meshesWarmed: number;
  pipelinesCreated: number;
  pipelinesAlreadyCached: number;
  pipelinesFailed: number;
  /** Pipelines created for the multi-target pre-pass (SSAO); included in pipelinesCreated. */
  mrtPipelinesCreated: number;
  /** Steps that could not warm the pre-pass because this engine build lacks the needed internals. */
  skippedMrt: number;
  skippedInstanced: number;
  lastStepMs: number;
  totalStepMs: number;
  targetSignature?: string;
  byTag: Record<WebGPUPipelinePrewarmTag, WebGPUPipelineTagStats>;
}

export interface WebGPUPipelinePrewarmOptions extends WebGPUPipelinePreferencesInput {
  budget?: Partial<WebGPUPipelinePrewarmBudget>;
  now?: () => number;
  onFallback?: (reason: string) => void;
}

type WebGPUPipelineEngineLike = AbstractEngine &
  Pick<
    WebGPUEngine,
    "asynchronousPipelineCreation" | "createRenderPipelineAsync"
  > & {
    _colorFormat?: GPUTextureFormat;
    _depthTextureFormat?: GPUTextureFormat;
    _cacheRenderPipeline?: { numAwaitedPipelines?: number };
    currentSampleCount?: number;
  };

type HardwareTextureLike = {
  format?: GPUTextureFormat;
  originalFormat?: GPUTextureFormat;
};

type InternalTextureWithHardware = InternalTexture & {
  _hardwareTexture?: HardwareTextureLike | null;
};

type RenderTargetWrapperInternals = RenderTargetWrapper & {
  _depthStencilTexture?: InternalTextureWithHardware | null;
  _disableEngineYFlip?: boolean;
};

type PostProcessInternals = {
  _shareOutputWithPostProcess?: PostProcess;
  _forcedOutputTexture?: RenderTargetWrapper;
  _options?: number | { width?: number; height?: number };
  _textures?: {
    length: number;
    forEach(cb: (texture: RenderTargetWrapper) => void): void;
  };
  inputTexture?: RenderTargetWrapper | null;
  renderTargetSamplingMode?: number;
  samples: number;
  resize?(
    width: number,
    height: number,
    camera?: unknown,
    needMipMaps?: boolean,
    forceDepthStencil?: boolean,
  ): void;
};

type EffectInternals = Effect & {
  _pipelineContext?: {
    shaderProcessingContext?: {
      attributeNamesFromEffect?: string[];
    };
  } | null;
};

type MaterialInternals = Material & {
  _isReverseSide?: (overrideOrientation?: number | null) => boolean;
  _getEffectiveOrientation?: (mesh: AbstractMesh) => number;
  _glowModeEnabled?: boolean;
  _getDrawWrapper?: () => { effect?: Effect | null } | null;
  shadowDepthWrapper?: {
    getEffect(
      subMesh: SubMesh,
      shadowGenerator: ShadowGenerator,
      passId: number,
    ): { effect?: Effect | null } | null;
  } | null;
};

type MeshInternals = AbstractMesh & {
  sideOrientation?: number;
  _getDrawSideOrientation?: (material: Material, mesh: AbstractMesh) => number;
  _getWorldMatrixDeterminant?: () => number;
  _internalAbstractMeshDataInfo?: {
    _materialForRenderPass?: Record<number, MaterialInternals | undefined>;
  };
};

type ShadowGeneratorInternals = ShadowGenerator & {
  _filter?: number;
  isReady?(
    subMesh: SubMesh,
    useInstances: boolean,
    isTransparent: boolean,
  ): boolean;
  customAllowRendering?: (subMesh: SubMesh) => boolean;
};

type ThinEffectLayerInternals = {
  _emissiveTextureAndColor?: { texture?: unknown };
  _setEmissiveTextureAndColor?: (
    mesh: AbstractMesh,
    subMesh: SubMesh,
    material: Material,
  ) => void;
  _isSubMeshReady?: (
    subMesh: SubMesh,
    useInstances: boolean,
    emissiveTexture: unknown,
  ) => boolean;
  _useMeshMaterial?: (mesh: AbstractMesh) => boolean;
};

type ThinEffectLayerComposeInternals = ThinEffectLayerInternals & {
  _postProcesses?: PostProcess[];
  _mergeDrawWrapper?: Array<{ effect?: Effect | null } | null | undefined>;
  _options?: { alphaBlendingMode?: number };
};

type GlowLayerInternals = GlowLayer & {
  _thinEffectLayer?: ThinEffectLayerInternals;
};

function glowLayerComposeInternals(layer: GlowLayer) {
  return layer as unknown as {
    _postProcesses?: PostProcess[];
    _thinEffectLayer?: ThinEffectLayerComposeInternals;
  };
}

/** Feature-detect Babylon 9.40 WebGPUEngine pipeline APIs without importing WebGPU runtime code. */
export function isWebGPUPipelineEngine(
  engine: AbstractEngine | null | undefined,
): engine is WebGPUPipelineEngineLike {
  if (!engine || !engine.isWebGPU) return false;
  const candidate = engine as Partial<WebGPUPipelineEngineLike>;
  return typeof candidate.createRenderPipelineAsync === "function";
}

function isDepthStencilGPUFormat(
  format: GPUTextureFormat | undefined,
): format is GPUTextureFormat {
  return (
    typeof format === "string" &&
    (format.startsWith("depth") || format.startsWith("stencil"))
  );
}

function depthFormatFromBabylonConstant(
  format: number | undefined,
): GPUTextureFormat | undefined {
  switch (format) {
    case Constants.TEXTUREFORMAT_DEPTH16:
      return "depth16unorm";
    case Constants.TEXTUREFORMAT_DEPTH24:
      return "depth24plus";
    case Constants.TEXTUREFORMAT_DEPTH24_STENCIL8:
      return "depth24plus-stencil8";
    case Constants.TEXTUREFORMAT_DEPTH32_FLOAT:
      return "depth32float";
    case Constants.TEXTUREFORMAT_DEPTH32FLOAT_STENCIL8:
      return "depth32float-stencil8";
    case Constants.TEXTUREFORMAT_STENCIL8:
      return "stencil8";
    default:
      return undefined;
  }
}

/**
 * Actual depth-stencil attachment format. For MSAA targets Babylon overwrites
 * _hardwareTexture.format with the resolve texture format ("r32float"/"r16unorm") and keeps the
 * real one in texture.format and _hardwareTexture.originalFormat.
 */
function depthStencilAttachmentFormat(
  texture: InternalTextureWithHardware | null | undefined,
): GPUTextureFormat | undefined {
  const hardware = texture?._hardwareTexture;
  return (
    depthFormatFromBabylonConstant(texture?.format) ??
    [hardware?.originalFormat, hardware?.format].find(isDepthStencilGPUFormat)
  );
}

function colorFormatFromInternalTexture(
  texture: InternalTextureWithHardware | null | undefined,
): GPUTextureFormat | undefined {
  const hwFormat = texture?._hardwareTexture?.format;
  if (hwFormat) return hwFormat;
  if (!texture) return undefined;
  if (texture.type === Constants.TEXTURETYPE_HALF_FLOAT) return "rgba16float";
  if (texture.type === Constants.TEXTURETYPE_FLOAT) return "rgba32float";
  if (texture.format === Constants.TEXTUREFORMAT_BGRA)
    return texture._useSRGBBuffer ? "bgra8unorm-srgb" : "bgra8unorm";
  if (texture.format === Constants.TEXTUREFORMAT_RGBA)
    return texture._useSRGBBuffer ? "rgba8unorm-srgb" : "rgba8unorm";
  return undefined;
}

/** A colour copy with its own depth attachment. Never guess the format from the canvas. */
function resolveCopyTarget(
  texture: RenderTargetTexture,
): WebGPUPipelineTargetDescriptor | undefined {
  const rt = texture.renderTarget as RenderTargetWrapperInternals | null;
  if (!rt?.texture || rt.isMulti) return;
  const colorFormat = colorFormatFromInternalTexture(rt.texture);
  const depthStencilFormat = depthStencilAttachmentFormat(
    rt.depthStencilTexture,
  );
  if (!colorFormat || !depthStencilFormat) return;
  const sampleCount = rt.samples || 1,
    invertY = !rt._disableEngineYFlip;
  return {
    ready: true,
    mrt: false,
    invertY,
    colorFormat,
    depthStencilFormat,
    sampleCount,
    signature: `copy|${colorFormat}|${depthStencilFormat}|${sampleCount}|${invertY}`,
  };
}

function sameSingleTarget(
  a: WebGPUPipelineTargetDescriptor,
  b: WebGPUPipelineTargetDescriptor,
): boolean {
  return (
    !a.mrt &&
    !b.mrt &&
    a.ready &&
    b.ready &&
    a.colorFormat === b.colorFormat &&
    a.depthStencilFormat === b.depthStencilFormat &&
    a.sampleCount === b.sampleCount &&
    a.invertY === b.invertY
  );
}

/**
 * Allocate the active camera's first post-process render target (or update the pre-pass
 * renderer) without drawing a frame, so WebGPU pipelines can be prewarmed asynchronously
 * for the real attachment formats and sample count under the loading cover.
 */
export function ensureScenePassTarget(scene: Scene): boolean {
  if (scene.isDisposed) return false;
  const prepass = scene.prePassRenderer;
  if (prepass?.enabled) {
    prepass.update();
    return resolveScenePassTarget(scene).ready;
  }
  const camera = scene.activeCamera;
  const firstPass = camera?._postProcesses?.find(
    (pass): pass is PostProcess => !!pass,
  ) as unknown as PostProcessInternals | undefined;
  if (!firstPass) return resolveScenePassTarget(scene).ready;
  const owner = (firstPass._shareOutputWithPostProcess ??
    firstPass) as unknown as PostProcessInternals;
  if (
    !firstPass._forcedOutputTexture &&
    !owner.inputTexture?.texture &&
    typeof owner.resize === "function"
  ) {
    const engine = scene.getEngine();
    const rawW = engine.getRenderWidth(true);
    const rawH = engine.getRenderHeight(true);
    if (rawW > 0 && rawH > 0) {
      const opts = owner._options;
      let desiredWidth: number;
      let desiredHeight: number;
      if (typeof opts === "number") {
        desiredWidth = Math.max(1, (rawW * opts) | 0);
        desiredHeight = Math.max(1, (rawH * opts) | 0);
      } else {
        desiredWidth = Math.max(1, opts?.width || rawW);
        desiredHeight = Math.max(1, opts?.height || rawH);
      }
      const mode = owner.renderTargetSamplingMode ?? 2;
      const needMipMaps = mode !== 7 && mode !== 1 && mode !== 2;
      owner.resize(desiredWidth, desiredHeight, camera, needMipMaps, false);
      if (
        owner._textures &&
        typeof engine.updateRenderTargetTextureSampleCount === "function"
      ) {
        owner._textures.forEach((rt) => {
          if (rt.samples !== owner.samples) {
            engine.updateRenderTargetTextureSampleCount(rt, owner.samples);
          }
        });
      }
    }
  }
  return resolveScenePassTarget(scene).ready;
}

/**
 * Inspect the scene's actual main-pass render target (matching capture-diagnostics /
 * antialiasing-pipeline) so prewarmed pipelines use the exact color format, depth format,
 * MSAA sample count, and Y-flip front-face winding that runtime draws bind.
 */
export function resolveScenePassTarget(
  scene: Scene,
): WebGPUPipelineTargetDescriptor {
  const engine = scene.getEngine() as WebGPUPipelineEngineLike;
  const prepass = scene.prePassRenderer;
  if (prepass?.enabled && prepass.defaultRT?.enabled) {
    const rt = prepass.defaultRT.renderTarget as
      RenderTargetWrapperInternals | null | undefined;
    const sampleCount = rt?.samples || 1;
    const invertY = rt ? !rt._disableEngineYFlip : true;
    const layout = rt ? resolvePrePassLayout(scene) : undefined;
    const depthStencilFormat = depthStencilAttachmentFormat(
      rt?._depthStencilTexture,
    );
    return {
      ready: !!layout && !!depthStencilFormat,
      mrt: true,
      ...(layout
        ? { prepass: layout, colorFormat: layout.colorFormats[0] }
        : {}),
      depthStencilFormat,
      invertY,
      sampleCount,
      signature: `mrt|c:${layout?.colorFormats.join(",") ?? "pending"}|d:${depthStencilFormat ?? "none"}|s:${sampleCount}|y:${invertY ? 1 : 0}`,
    };
  }
  const firstPass = scene.activeCamera?._postProcesses.find(
    (pass): pass is PostProcess => !!pass,
  );
  if (firstPass) {
    const pass = firstPass as unknown as PostProcessInternals;
    const rt = (pass._shareOutputWithPostProcess?.inputTexture ??
      pass._forcedOutputTexture ??
      firstPass.inputTexture) as
      RenderTargetWrapperInternals | null | undefined;
    if (!rt?.texture) {
      return {
        ready: false,
        mrt: false,
        invertY: true,
        sampleCount: firstPass.samples || 1,
        signature: "pending-rt",
      };
    }
    const colorFormat = colorFormatFromInternalTexture(
      rt.texture as InternalTextureWithHardware,
    );
    const depthStencilFormat =
      depthStencilAttachmentFormat(rt._depthStencilTexture) ??
      engine._depthTextureFormat;
    const sampleCount = rt.samples || firstPass.samples || 1;
    const invertY = !rt._disableEngineYFlip;
    return {
      ready: true,
      mrt: false,
      invertY,
      colorFormat,
      depthStencilFormat,
      sampleCount,
      signature: `rt|c:${colorFormat ?? "default"}|d:${depthStencilFormat ?? "default"}|s:${sampleCount}|y:${invertY ? 1 : 0}`,
    };
  }
  const colorFormat = engine._colorFormat;
  const depthStencilFormat = engine._depthTextureFormat;
  const sampleCount = engine.currentSampleCount || 1;
  return {
    ready: true,
    mrt: false,
    invertY: false,
    colorFormat,
    depthStencilFormat,
    sampleCount,
    signature: `main|c:${colorFormat ?? "default"}|d:${depthStencilFormat ?? "default"}|s:${sampleCount}|y:0`,
  };
}

/** Babylon 9.40 ShadowGenerator filter constants (avoid runtime value import). */
const SHADOW_FILTER_PCF = 6;
const SHADOW_FILTER_PCSS = 7;

function collectShadowDepthTextures(
  scene: Scene,
  mesh: AbstractMesh,
  material: Material,
  lightsOverride?: readonly Light[],
): Record<string, InternalTexture> | undefined {
  if (!scene.shadowsEnabled || !mesh.receiveShadows) return undefined;
  const lights = lightsOverride ?? mesh.lightSources;
  if (!lights?.length) return undefined;
  const maxLights =
    (material as Material & { maxSimultaneousLights?: number })
      .maxSimultaneousLights ?? 4;
  let textures: Record<string, InternalTexture> | undefined;
  let lightIndex = 0;
  for (let i = 0; i < lights.length && lightIndex < maxLights; i++) {
    const light = lights[i];
    if (!light || !light.isEnabled()) continue;
    if (light.shadowEnabled) {
      const sg = light.getShadowGenerator() as ShadowGeneratorInternals | null;
      const filter = sg?._filter ?? sg?.filter;
      // Babylon's ShadowGenerator.bindShadowLight binds depthStencilTexture for PCF (6) and PCSS (7).
      if (
        sg &&
        (filter === SHADOW_FILTER_PCF || filter === SHADOW_FILTER_PCSS)
      ) {
        const shadowMap = sg.getShadowMapForRendering?.() ?? sg.getShadowMap();
        const depth = shadowMap?.depthStencilTexture;
        if (depth) {
          textures ??= {};
          textures[`shadowTexture${lightIndex}`] = depth;
        }
        if (filter === SHADOW_FILTER_PCSS) {
          const internal = shadowMap?.getInternalTexture?.();
          if (internal) {
            textures ??= {};
            textures[`depthTexture${lightIndex}`] = internal;
          }
        }
      }
    }
    lightIndex++;
  }
  return textures;
}

function collectFloatTextures(
  scene: Scene,
  mesh: AbstractMesh,
  material: Material | null | undefined,
  textures?: Record<string, InternalTexture>,
  includeMaterial = true,
): Record<string, InternalTexture> | undefined {
  const engine = scene.getEngine();
  if (engine.getCaps().textureFloatLinearFiltering) return textures;
  // Skinned meshes using float32 bone textures add a textureState bit on devices
  // without float32 linear filtering (including shadow, glow and main passes).
  if (
    mesh.useBones &&
    mesh.computeBonesUsingShaders &&
    mesh.skeleton?.isUsingTextureForMatrices &&
    typeof mesh.skeleton.getTransformMatrixTexture === "function"
  ) {
    let boneTex = mesh.skeleton.getTransformMatrixTexture(mesh);
    if (!boneTex && typeof mesh.skeleton.prepare === "function") {
      mesh.skeleton.prepare(true);
      boneTex = mesh.skeleton.getTransformMatrixTexture(mesh);
    }
    const internal = boneTex?.getInternalTexture();
    if (internal?.type === Constants.TEXTURETYPE_FLOAT) {
      textures ??= {};
      textures["boneSampler"] = internal;
    }
  }
  if (!includeMaterial || !material) return textures;
  if (material instanceof PBRMaterial) {
    for (const [sampler, texture] of [
      ["albedoSampler", material.albedoTexture],
      ["emissiveSampler", material.emissiveTexture],
      [
        "reflectivitySampler",
        material.metallicTexture ?? material.reflectivityTexture,
      ],
      ["bumpSampler", material.bumpTexture],
      ["ambientSampler", material.ambientTexture],
      ["opacitySampler", material.opacityTexture],
      ["microSurfaceSampler", material.microSurfaceTexture],
    ] as const) {
      const internal = texture?.getInternalTexture();
      if (internal?.type === Constants.TEXTURETYPE_FLOAT) {
        textures ??= {};
        textures[sampler] = internal;
      }
    }
  } else if (material instanceof StandardMaterial) {
    for (const [sampler, texture] of [
      ["diffuseSampler", material.diffuseTexture],
      ["emissiveSampler", material.emissiveTexture],
      ["specularSampler", material.specularTexture],
      ["bumpSampler", material.bumpTexture],
      ["ambientSampler", material.ambientTexture],
      ["opacitySampler", material.opacityTexture],
    ] as const) {
      const internal = texture?.getInternalTexture();
      if (internal?.type === Constants.TEXTURETYPE_FLOAT) {
        textures ??= {};
        textures[sampler] = internal;
      }
    }
  }
  return textures;
}

function resolveFrontFace(
  mesh: AbstractMesh,
  subMesh: SubMesh,
  material: Material,
  invertY: boolean,
): number {
  if (!mesh.isWorldMatrixFrozen) rigWorld(mesh);
  const renderingMesh = subMesh.getRenderingMesh() as MeshInternals;
  const sideOrientation =
    typeof renderingMesh._getDrawSideOrientation === "function"
      ? renderingMesh._getDrawSideOrientation(material, mesh)
      : (material.sideOrientation ?? renderingMesh.sideOrientation);
  const mat = material as MaterialInternals;
  const reverseSide =
    typeof mat._isReverseSide === "function"
      ? mat._isReverseSide(sideOrientation)
      : sideOrientation === Material.ClockWiseSideOrientation;
  return reverseSide ? (invertY ? 1 : 2) : invertY ? 2 : 1;
}

export type BuildMeshPipelineOptionsResult =
  | {
      status: "ready";
      entries: IWebGPURenderPipelineAsyncCreationOptions[];
      effectSignature: string;
      /** Drawn with a per-frame instance buffer: only the isolated path can describe it. */
      instanced: boolean;
    }
  | { status: "not-ready" }
  | {
      status: "skip";
      reason: "disposed" | "no-geometry" | "instanced" | "no-material";
    };

/**
 * Derive exact Babylon 9.40 IWebGPURenderPipelineAsyncCreationOptions entries for every submesh
 * of a mesh against a resolved scene pass target. Sources of hardware instances are skipped unless
 * the caller can describe their instance buffers (allowInstanced).
 */
export function buildMeshPipelineOptions(
  scene: Scene,
  mesh: AbstractMesh,
  target: WebGPUPipelineTargetDescriptor,
  allowInstanced = false,
  copyEffect?: Effect,
  lightsOverride?: readonly Light[],
  effectsOverride?: readonly (Effect | null | undefined)[],
  renderPassId?: number,
): BuildMeshPipelineOptionsResult {
  if (mesh.isDisposed() || scene.isDisposed)
    return { status: "skip", reason: "disposed" };
  if (mesh instanceof InstancedMesh)
    return { status: "skip", reason: "instanced" };
  const geometry = mesh.geometry;
  if (!geometry || mesh.getTotalVertices() <= 0 || !mesh.subMeshes?.length)
    return { status: "skip", reason: "no-geometry" };

  const engine = scene.getEngine();
  const passMaterial =
    renderPassId !== undefined &&
    typeof mesh.getMaterialForRenderPass === "function"
      ? mesh.getMaterialForRenderPass(renderPassId)
      : undefined;
  const prevPassId = engine.currentRenderPassId;
  if (passMaterial && renderPassId !== undefined) {
    engine.currentRenderPassId = renderPassId;
  }
  const entries: IWebGPURenderPipelineAsyncCreationOptions[] = [];
  const effectIds: string[] = [];
  let sawMaterial = false;
  let skippedInstancedOnly = false;
  let instanced = false;

  try {
    for (let i = 0; i < mesh.subMeshes.length; i++) {
      const subMesh = mesh.subMeshes[i]!;
      const material = passMaterial ?? subMesh.getMaterial();
      if (!material) continue;
      sawMaterial = true;
      const sharedStdMat =
        material instanceof PBRMaterial || material instanceof StandardMaterial;
      let effect = (effectsOverride?.[i] ??
        copyEffect ??
        subMesh.effect ??
        (passMaterial || !sharedStdMat
          ? material.getEffect()
          : null)) as EffectInternals | null;
      if (
        passMaterial &&
        (!effect || !effect.isReady() || !effect._pipelineContext)
      ) {
        const hasHwInst =
          !!engine.getCaps().instancedArrays &&
          (mesh.hasThinInstances ||
            (hasPlainInstances(scene, mesh) &&
              ((mesh as { instances?: AbstractMesh[] }).instances?.length ??
                0) > 0));
        material.isReadyForSubMesh(mesh, subMesh, hasHwInst);
        effect = (subMesh.effect ??
          material.getEffect()) as EffectInternals | null;
      }
      if (!effect || !effect.isReady() || !effect._pipelineContext) {
        return { status: "not-ready" };
      }
      // WebGPUEngine.createRenderPipelineAsync does not bind the world0..3 override buffers of
      // hardware instances; thin instances keep them in the geometry and are fully supported.
      if (usesInstanceBuffers(mesh, effect)) {
        if (!allowInstanced || !hasPlainInstances(scene, mesh)) {
          skippedInstancedOnly = true;
          continue;
        }
        instanced = true;
      }

      const transparent = material.needAlphaBlendingForMesh(mesh);
      const alphaMode = transparent
        ? material.alphaMode
        : Constants.ALPHA_DISABLE;
      const depthWrite = transparent
        ? !!material.forceDepthWrite
        : !material.disableDepthWrite;
      const depthTest = engine.getDepthBuffer();
      const depthCompare =
        material.depthFunction !== 0
          ? material.depthFunction
          : engine.useReverseDepthBuffer
            ? Constants.GEQUAL
            : Constants.LEQUAL;
      const cullEnabled = material.backFaceCulling;
      const cullBack = scene._mirroredCameraPosition
        ? !material.cullBackFaces
        : material.cullBackFaces;
      const cullFace = (cullBack ?? true) ? 1 : 2;
      const frontFace = resolveFrontFace(
        mesh,
        subMesh,
        material,
        target.invertY,
      );
      const writeMask = material.disableColorWrite ? 0 : 0xf;
      const stencilEnabled = !!material.stencil?.enabled;
      const fillMode = material.fillMode;
      const textures = collectFloatTextures(
        scene,
        mesh,
        material,
        collectShadowDepthTextures(scene, mesh, material, lightsOverride),
      );

      if (transparent && material.needDepthPrePass) {
        entries.push({
          effect,
          mesh,
          subMesh,
          fillMode,
          sampleCount: target.sampleCount,
          ...(target.colorFormat ? { colorFormat: target.colorFormat } : {}),
          ...(target.depthStencilFormat
            ? { depthStencilFormat: target.depthStencilFormat }
            : {}),
          alphaMode: Constants.ALPHA_DISABLE,
          depthWrite: true,
          depthTest,
          depthCompare,
          cullEnabled,
          cullFace,
          frontFace,
          writeMask: 0,
          stencilEnabled,
          ...(textures ? { textures } : {}),
        });
      }

      entries.push({
        effect,
        mesh,
        subMesh,
        fillMode,
        sampleCount: target.sampleCount,
        ...(target.colorFormat ? { colorFormat: target.colorFormat } : {}),
        ...(target.depthStencilFormat
          ? { depthStencilFormat: target.depthStencilFormat }
          : {}),
        alphaMode,
        depthWrite,
        depthTest,
        depthCompare,
        cullEnabled,
        cullFace,
        frontFace,
        writeMask,
        stencilEnabled,
        ...(textures ? { textures } : {}),
      });
      effectIds.push(
        `${i}:${effect.uniqueId}:${alphaMode}:${depthWrite ? 1 : 0}:${frontFace}:${textures ? Object.keys(textures).join(",") : ""}`,
      );
    }
  } finally {
    if (passMaterial && renderPassId !== undefined) {
      engine.currentRenderPassId = prevPassId;
    }
  }

  if (!sawMaterial) return { status: "skip", reason: "no-material" };
  if (entries.length === 0 && skippedInstancedOnly)
    return { status: "skip", reason: "instanced" };
  if (entries.length === 0) return { status: "skip", reason: "no-material" };

  return {
    status: "ready",
    entries,
    effectSignature: effectIds.join(";"),
    instanced,
  };
}

/**
 * Derive exact Babylon 9.40 pipeline options for a shadow-caster mesh in a ShadowGenerator pass.
 */
export function buildShadowPipelineOptions(
  scene: Scene,
  mesh: AbstractMesh,
  generator: ShadowGenerator,
  allowInstanced = false,
): {
  result: BuildMeshPipelineOptionsResult;
  target?: WebGPUPipelineTargetDescriptor;
} {
  if (mesh.isDisposed() || scene.isDisposed)
    return { result: { status: "skip", reason: "disposed" } };
  if (mesh instanceof InstancedMesh)
    return { result: { status: "skip", reason: "instanced" } };
  const geometry = mesh.geometry;
  if (!geometry || mesh.getTotalVertices() <= 0 || !mesh.subMeshes?.length)
    return { result: { status: "skip", reason: "no-geometry" } };

  const sg = generator as ShadowGeneratorInternals;
  const shadowMap = sg.getShadowMapForRendering?.() ?? sg.getShadowMap();
  if (!shadowMap || typeof sg.isReady !== "function")
    return { result: { status: "skip", reason: "no-material" } };
  const target = resolveCopyTarget(shadowMap);
  if (!target) return { result: { status: "skip", reason: "no-material" } };

  const engine = scene.getEngine();
  const prevPassId = engine.currentRenderPassId;
  const entries: IWebGPURenderPipelineAsyncCreationOptions[] = [];
  const effectIds: string[] = [];
  let sawMaterial = false;
  let skippedInstancedOnly = false;
  let instanced = false;

  engine.currentRenderPassId = shadowMap.renderPassId;
  try {
    if (!mesh.isWorldMatrixFrozen) rigWorld(mesh);
    const useRHS = scene.useRightHandedSystem;
    const detNeg =
      typeof (mesh as MeshInternals)._getWorldMatrixDeterminant === "function"
        ? (mesh as MeshInternals)._getWorldMatrixDeterminant!() < 0
        : false;
    const filter = sg._filter ?? sg.filter;
    const writeMask = filter === SHADOW_FILTER_PCF ? 0 : 0xf;
    const depthCompare = engine.useReverseDepthBuffer
      ? Constants.GEQUAL
      : Constants.LEQUAL;

    for (let i = 0; i < mesh.subMeshes.length; i++) {
      const subMesh = mesh.subMeshes[i]!;
      const material = subMesh.getMaterial() as MaterialInternals | null;
      if (!material || subMesh.verticesCount === 0) continue;
      if (sg.customAllowRendering && !sg.customAllowRendering(subMesh))
        continue;
      sawMaterial = true;
      const renderingMesh = subMesh.getRenderingMesh() as MeshInternals;
      const hasHwInst =
        !!engine.getCaps().instancedArrays &&
        (renderingMesh.hasThinInstances ||
          (hasPlainInstances(scene, renderingMesh) &&
            (renderingMesh as { instances?: AbstractMesh[] }).instances
              ?.length! > 0));
      const isTransparent = material.needAlphaBlendingForMesh(renderingMesh);
      if (!sg.isReady(subMesh, hasHwInst, isTransparent)) {
        return { result: { status: "not-ready" }, target };
      }
      const drawWrapper =
        material.shadowDepthWrapper?.getEffect(
          subMesh,
          generator,
          shadowMap.renderPassId,
        ) ?? subMesh._getDrawWrapper();
      const effect = drawWrapper?.effect as EffectInternals | null | undefined;
      if (!effect || !effect.isReady() || !effect._pipelineContext) {
        return { result: { status: "not-ready" }, target };
      }
      if (usesInstanceBuffers(mesh, effect)) {
        if (!allowInstanced || !hasPlainInstances(scene, mesh)) {
          skippedInstancedOnly = true;
          continue;
        }
        instanced = true;
      }

      let sideOrientation =
        typeof material._getEffectiveOrientation === "function"
          ? material._getEffectiveOrientation(renderingMesh)
          : (material.sideOrientation ?? renderingMesh.sideOrientation ?? 1);
      if ((detNeg && !useRHS) || (!detNeg && useRHS)) {
        sideOrientation = sideOrientation === 0 ? 1 : 0;
      }
      const forceBack = !!generator.forceBackFacesOnly;
      const reverseSide = forceBack ? true : sideOrientation === 0;
      const frontFace = reverseSide
        ? target.invertY
          ? 1
          : 2
        : target.invertY
          ? 2
          : 1;
      const cullEnabled = forceBack ? true : material.backFaceCulling;
      const cullFace = (material.cullBackFaces ?? true) ? 1 : 2;
      const textures = collectFloatTextures(
        scene,
        mesh,
        material,
        undefined,
        false,
      );

      entries.push({
        effect,
        mesh,
        subMesh,
        fillMode: material.fillMode,
        sampleCount: target.sampleCount,
        ...(target.colorFormat ? { colorFormat: target.colorFormat } : {}),
        ...(target.depthStencilFormat
          ? { depthStencilFormat: target.depthStencilFormat }
          : {}),
        alphaMode: Constants.ALPHA_DISABLE,
        depthWrite: true,
        depthTest: true,
        depthCompare,
        cullEnabled,
        cullFace,
        frontFace,
        writeMask,
        stencilEnabled: false,
        ...(textures ? { textures } : {}),
      });
      effectIds.push(
        `sm:${i}:${effect.uniqueId}:${writeMask}:${frontFace}:${cullEnabled ? 1 : 0}:${textures ? Object.keys(textures).join(",") : ""}`,
      );
    }
  } finally {
    engine.currentRenderPassId = prevPassId;
  }

  if (!sawMaterial)
    return { result: { status: "skip", reason: "no-material" }, target };
  if (entries.length === 0 && skippedInstancedOnly)
    return { result: { status: "skip", reason: "instanced" }, target };
  if (entries.length === 0)
    return { result: { status: "skip", reason: "no-material" }, target };

  return {
    target,
    result: {
      status: "ready",
      entries,
      effectSignature: effectIds.join(";"),
      instanced,
    },
  };
}

/**
 * Derive exact Babylon 9.40 pipeline options for a mesh rendered by an active GlowLayer.
 */
export function buildGlowPipelineOptions(
  scene: Scene,
  mesh: AbstractMesh,
  layer: GlowLayer,
  allowInstanced = false,
  hiddenSample = false,
): {
  result: BuildMeshPipelineOptionsResult;
  target?: WebGPUPipelineTargetDescriptor;
} {
  if (
    mesh.isDisposed() ||
    scene.isDisposed ||
    (!hiddenSample && !layer.isEnabled)
  )
    return { result: { status: "skip", reason: "disposed" } };
  if (mesh instanceof InstancedMesh)
    return { result: { status: "skip", reason: "instanced" } };
  const geometry = mesh.geometry;
  if (!geometry || mesh.getTotalVertices() <= 0 || !mesh.subMeshes?.length)
    return { result: { status: "skip", reason: "no-geometry" } };
  if (!hiddenSample && !layer.hasMesh(mesh))
    return { result: { status: "skip", reason: "no-material" } };

  const mainTexture = layer.mainTexture;
  const thin = (layer as GlowLayerInternals)._thinEffectLayer;
  if (!mainTexture || !thin?._isSubMeshReady)
    return { result: { status: "skip", reason: "no-material" } };
  const target = resolveCopyTarget(mainTexture);
  if (!target) return { result: { status: "skip", reason: "no-material" } };

  const engine = scene.getEngine();
  const prevPassId = engine.currentRenderPassId;
  const entries: IWebGPURenderPipelineAsyncCreationOptions[] = [];
  const effectIds: string[] = [];
  let sawMaterial = false;
  let skippedInstancedOnly = false;
  let instanced = false;

  engine.currentRenderPassId = mainTexture.renderPassId;
  try {
    if (!mesh.isWorldMatrixFrozen) rigWorld(mesh);
    const detNeg =
      typeof (mesh as MeshInternals)._getWorldMatrixDeterminant === "function"
        ? (mesh as MeshInternals)._getWorldMatrixDeterminant!() < 0
        : false;
    const depthTest = engine.getDepthBuffer();

    for (let i = 0; i < mesh.subMeshes.length; i++) {
      const subMesh = mesh.subMeshes[i]!;
      const material = subMesh.getMaterial() as MaterialInternals | null;
      if (!material) continue;
      sawMaterial = true;
      const renderingMesh = subMesh.getRenderingMesh() as MeshInternals;
      const hasHwInst =
        renderingMesh.hasThinInstances ||
        (hasPlainInstances(scene, renderingMesh) &&
          (renderingMesh as { instances?: AbstractMesh[] }).instances?.length! >
            0);
      const useOwnMaterial = !!thin._useMeshMaterial?.(renderingMesh);
      thin._setEmissiveTextureAndColor?.(renderingMesh, subMesh, material);
      const emissiveTex = thin._emissiveTextureAndColor?.texture ?? null;
      if (!thin._isSubMeshReady(subMesh, hasHwInst, emissiveTex)) {
        return { result: { status: "not-ready" }, target };
      }

      const renderingMaterial =
        renderingMesh._internalAbstractMeshDataInfo?._materialForRenderPass?.[
          mainTexture.renderPassId
        ];
      const drawWrapper =
        subMesh._getDrawWrapper() ?? renderingMaterial?._getDrawWrapper?.();
      const effect = (
        useOwnMaterial
          ? (drawWrapper?.effect ?? subMesh.effect ?? material.getEffect())
          : drawWrapper?.effect
      ) as EffectInternals | null | undefined;
      if (!effect || !effect.isReady() || !effect._pipelineContext) {
        return { result: { status: "not-ready" }, target };
      }
      if (usesInstanceBuffers(mesh, effect)) {
        if (!allowInstanced || !hasPlainInstances(scene, mesh)) {
          skippedInstancedOnly = true;
          continue;
        }
        instanced = true;
      }

      const transparent = material.needAlphaBlendingForMesh(renderingMesh);
      const alphaMode = transparent
        ? material.alphaMode
        : Constants.ALPHA_DISABLE;
      const depthWrite = transparent
        ? !!material.forceDepthWrite
        : !material.disableDepthWrite;
      const depthCompare =
        material.depthFunction !== 0
          ? material.depthFunction
          : engine.useReverseDepthBuffer
            ? Constants.GEQUAL
            : Constants.LEQUAL;
      let sideOrientation =
        typeof material._getEffectiveOrientation === "function"
          ? material._getEffectiveOrientation(renderingMesh)
          : (material.sideOrientation ?? renderingMesh.sideOrientation ?? 1);
      if (detNeg) {
        sideOrientation =
          sideOrientation === Material.ClockWiseSideOrientation
            ? Material.CounterClockWiseSideOrientation
            : Material.ClockWiseSideOrientation;
      }
      const reverse = sideOrientation === Material.ClockWiseSideOrientation;
      const frontFace = reverse
        ? target.invertY
          ? 1
          : 2
        : target.invertY
          ? 2
          : 1;
      const cullEnabled = material.backFaceCulling;
      const cullFace = (material.cullBackFaces ?? true) ? 1 : 2;
      const writeMask = material.disableColorWrite ? 0 : 0xf;
      const stencilEnabled = !!material.stencil?.enabled;
      let extraTextures = useOwnMaterial
        ? collectShadowDepthTextures(scene, mesh, material)
        : undefined;
      if (!useOwnMaterial && !engine.getCaps().textureFloatLinearFiltering) {
        const addFloat = (sampler: string, tex: unknown) => {
          const internal = (
            tex as { getInternalTexture?: () => InternalTexture | null } | null
          )?.getInternalTexture?.();
          if (internal?.type === Constants.TEXTURETYPE_FLOAT) {
            extraTextures ??= {};
            extraTextures[sampler] = internal;
          }
        };
        addFloat("emissiveSampler", emissiveTex);
        addFloat("diffuseSampler", material.getAlphaTestTexture());
        addFloat(
          "opacitySampler",
          (material as { opacityTexture?: unknown }).opacityTexture,
        );
      }
      const textures = collectFloatTextures(
        scene,
        mesh,
        material,
        extraTextures,
        useOwnMaterial,
      );

      if (transparent && material.needDepthPrePass) {
        entries.push({
          effect,
          mesh,
          subMesh,
          fillMode: material.fillMode,
          sampleCount: target.sampleCount,
          ...(target.colorFormat ? { colorFormat: target.colorFormat } : {}),
          ...(target.depthStencilFormat
            ? { depthStencilFormat: target.depthStencilFormat }
            : {}),
          alphaMode: Constants.ALPHA_DISABLE,
          depthWrite: true,
          depthTest,
          depthCompare,
          cullEnabled,
          cullFace,
          frontFace,
          writeMask: 0,
          stencilEnabled,
          ...(textures ? { textures } : {}),
        });
      }

      entries.push({
        effect,
        mesh,
        subMesh,
        fillMode: material.fillMode,
        sampleCount: target.sampleCount,
        ...(target.colorFormat ? { colorFormat: target.colorFormat } : {}),
        ...(target.depthStencilFormat
          ? { depthStencilFormat: target.depthStencilFormat }
          : {}),
        alphaMode,
        depthWrite,
        depthTest,
        depthCompare,
        cullEnabled,
        cullFace,
        frontFace,
        writeMask,
        stencilEnabled,
        ...(textures ? { textures } : {}),
      });
      effectIds.push(
        `gl:${i}:${effect.uniqueId}:${alphaMode}:${depthWrite ? 1 : 0}:${frontFace}:${textures ? Object.keys(textures).join(",") : ""}`,
      );
    }
  } finally {
    engine.currentRenderPassId = prevPassId;
  }

  if (!sawMaterial)
    return { result: { status: "skip", reason: "no-material" }, target };
  if (entries.length === 0 && skippedInstancedOnly)
    return { result: { status: "skip", reason: "instanced" }, target };
  if (entries.length === 0)
    return { result: { status: "skip", reason: "no-material" }, target };

  return {
    target,
    result: {
      status: "ready",
      entries,
      effectSignature: effectIds.join(";"),
      instanced,
    },
  };
}

// An offscreen picture, shadow map, glow layer, or alternate lighting variant can need
// its own pipeline for the same mesh. Keep each pass's queue/warm tracking independent.
type ExtraPass =
  | {
      kind: "copy";
      texture: RenderTargetTexture;
      queued: Set<AbstractMesh>;
      warmed: WeakMap<AbstractMesh, string>;
      settled: WeakMap<AbstractMesh, string>;
      settledEpoch: number;
    }
  | {
      kind: "shadow";
      generator: ShadowGenerator;
      queued: Set<AbstractMesh>;
      warmed: WeakMap<AbstractMesh, string>;
      settled: WeakMap<AbstractMesh, string>;
      settledEpoch: number;
    }
  | {
      kind: "glow";
      layer: GlowLayer;
      queued: Set<AbstractMesh>;
      warmed: WeakMap<AbstractMesh, string>;
      settled: WeakMap<AbstractMesh, string>;
      settledEpoch: number;
    }
  | {
      kind: "arrival";
      generator?: ShadowGenerator;
      queued: Set<AbstractMesh>;
      warmed: WeakMap<AbstractMesh, string>;
      settled: WeakMap<AbstractMesh, string>;
      settledEpoch: number;
    }
  | {
      kind: "variant";
      lights: readonly Light[];
      effects: readonly (Effect | null | undefined)[];
      queued: Set<AbstractMesh>;
      warmed: WeakMap<AbstractMesh, string>;
      settled: WeakMap<AbstractMesh, string>;
      settledEpoch: number;
    };

interface QueueEntry {
  /** The one-submesh copy can have a different image processing shader. */
  copyEffect?: Effect;
  pass?: ExtraPass;
  mesh: AbstractMesh;
  tag: WebGPUPipelinePrewarmTag;
  priority: number;
  seq: number;
  attempts: number;
}

export interface WebGPUPipelineTagPending {
  queued: number;
  inFlight: number;
  total: number;
  names: string[];
}

export interface WebGPUPipelinePrewarmController {
  readonly supported: boolean;
  enqueue(
    meshes: AbstractMesh | readonly AbstractMesh[],
    tag: WebGPUPipelinePrewarmTag,
    texture?: RenderTargetTexture,
    copyEffect?: Effect,
  ): number;
  enqueueRoot(
    root: TransformNode | undefined,
    tag: WebGPUPipelinePrewarmTag,
    filter?: (mesh: AbstractMesh) => boolean,
  ): number;
  /** Enqueue all enabled first-view meshes across main, shadow, glow and transmission passes. */
  enqueueFirstView(tag?: WebGPUPipelinePrewarmTag): number;
  /** Enqueue meshes against every active shadow generator pass on the scene. */
  enqueueShadowCasters(
    meshes: AbstractMesh | readonly AbstractMesh[],
    tag: WebGPUPipelinePrewarmTag,
    onlyListed?: boolean,
  ): number;
  /** The local landing folds the body and its shadow along the vertical axis. */
  enqueueArrival(meshes: readonly AbstractMesh[]): number;
  /** Enqueue a mesh with an alternate light list and compiled effects (e.g. outside-light crew). */
  enqueueOutsideVariant(
    mesh: AbstractMesh,
    tag: WebGPUPipelinePrewarmTag,
    effects: readonly (Effect | null | undefined)[],
    lights: readonly Light[],
  ): number;
  /** Check if every eligible mesh has ready WebGPU pipelines for `texture`, enqueuing misses asynchronously. */
  ensureTargetReady(
    meshes: readonly AbstractMesh[],
    texture: RenderTargetTexture,
    tag?: WebGPUPipelinePrewarmTag,
  ): boolean;
  /** Check if every eligible mesh has ready WebGPU pipelines for the main scene pass, enqueuing misses asynchronously. */
  ensureMeshReady(
    meshes: readonly AbstractMesh[],
    tag?: WebGPUPipelinePrewarmTag,
  ): boolean;
  /** At the chair the flight bank is needed before the EVA exterior. */
  preferHelm(near: boolean): void;
  /** Step bounded background prewarming after the first frame is ready. */
  step(budgetOverride?: Partial<WebGPUPipelinePrewarmBudget>): number;
  /** Step bounded async prewarming under the loading cover (before first-frame release). */
  stepLoading(budgetOverride?: Partial<WebGPUPipelinePrewarmBudget>): number;
  /** Inspect remaining queued and in-flight work for a specific tag (for loading progress and gating). */
  pendingForTag(tag: WebGPUPipelinePrewarmTag): WebGPUPipelineTagPending;
  markFirstFrameReady(): void;
  /** Return to loading-cover mode when re-arming for a new vessel or character behind a cover. */
  rearmFirstFrame(): void;
  setSuspended(suspended: boolean): void;
  setAsyncPipelineCreation(enabled: boolean, persist?: boolean): void;
  setPrewarmEnabled(enabled: boolean): void;
  invalidateTarget(): void;
  fallback(reason: string): void;
  targetSignature(): string | undefined;
  targetRevision(): number;
  snapshot(): WebGPUPipelinePrewarmSnapshot;
  dispose(): void;
}

const scenePrewarmers = new WeakMap<Scene, WebGPUPipelinePrewarmController>();

/** Prepare a hidden group on either backend. Enqueue each mesh into the WebGPU
 * pipeline prewarmer as soon as its material effect is ready, rather than waiting
 * for every mesh in the batch to finish first. */
export async function prepareDrawsAhead(
  scene: Scene,
  meshes: readonly AbstractMesh[],
  current: () => boolean,
  tag: WebGPUPipelinePrewarmTag = "scene",
  priority: ShaderPriority = "next",
) {
  await buildShadersAhead(
    meshes,
    () => framePassed(scene),
    current,
    false,
    false,
    priority,
    (mesh) => {
      if (current()) enqueueWebGPUPipelinePrewarm(scene, mesh, tag);
    },
  );
}

/**
 * Prewarm a standalone WebGPU draw pipeline asynchronously (for layers or overlays
 * drawn outside the normal scene mesh pass). Returns `undefined` while the loading
 * cover is still active (`!firstFrameReady`) so callers can retry on the first
 * post-open frame without extending load time. Safe no-op (`[]`) on WebGL2,
 * NullEngine, or when WebGPU pipeline prewarming is disabled on the scene.
 */
export function prewarmDrawPipeline(
  scene: Scene,
  entry: IWebGPURenderPipelineAsyncCreationOptions,
): Promise<GPURenderPipeline>[] | undefined {
  const engine = scene.getEngine();
  if (!isWebGPUPipelineEngine(engine) || !canPrewarmIsolated(engine)) return [];
  const prewarmer = scenePrewarmers.get(scene);
  if (prewarmer) {
    const snap = prewarmer.snapshot();
    if (!snap.prewarmEnabled) return [];
    if (!snap.firstFrameReady) return undefined;
  }
  return createIsolatedPipelinesAsync(
    engine as unknown as WebGPUEngine,
    undefined,
    [entry],
    true,
  );
}

/** Retrieve the WebGPU pipeline prewarmer attached to a scene, if any. */
export function getWebGPUPipelinePrewarm(
  scene: Scene | null | undefined,
): WebGPUPipelinePrewarmController | undefined {
  return scene ? scenePrewarmers.get(scene) : undefined;
}

/**
 * Enqueue one or more meshes for bounded WebGPU render-pipeline prewarming on the scene.
 * Safe no-op on WebGL2, NullEngine, or scenes without an active prewarmer.
 */
export function enqueueWebGPUPipelinePrewarm(
  scene: Scene | null | undefined,
  meshes: AbstractMesh | readonly AbstractMesh[],
  tag: WebGPUPipelinePrewarmTag,
  texture?: RenderTargetTexture,
): number {
  return scene
    ? (scenePrewarmers.get(scene)?.enqueue(meshes, tag, texture) ?? 0)
    : 0;
}

/**
 * Enqueue all eligible child meshes beneath a root node for bounded WebGPU prewarming.
 * Safe no-op on WebGL2, NullEngine, or scenes without an active prewarmer.
 */
export function enqueueWebGPUPipelinePrewarmRoot(
  scene: Scene | null | undefined,
  root: TransformNode | undefined,
  tag: WebGPUPipelinePrewarmTag,
  filter?: (mesh: AbstractMesh) => boolean,
): number {
  return scene
    ? (scenePrewarmers.get(scene)?.enqueueRoot(root, tag, filter) ?? 0)
    : 0;
}

function emptyTagStats(): Record<
  WebGPUPipelinePrewarmTag,
  WebGPUPipelineTagStats
> {
  return {
    "first-view": { queued: 0, warmed: 0, created: 0 },
    jump: { queued: 0, warmed: 0, created: 0 },
    eva: { queued: 0, warmed: 0, created: 0 },
    "ship-bank": { queued: 0, warmed: 0, created: 0 },
    "planet-arrival": { queued: 0, warmed: 0, created: 0 },
    "planet-lod": { queued: 0, warmed: 0, created: 0 },
    scene: { queued: 0, warmed: 0, created: 0 },
  };
}

function emptyTagCounts(): Record<WebGPUPipelinePrewarmTag, number> {
  return {
    "first-view": 0,
    jump: 0,
    eva: 0,
    "ship-bank": 0,
    "planet-arrival": 0,
    "planet-lod": 0,
    scene: 0,
  };
}

/** Pure, side-effect-free check for whether Babylon's transmission opaque target is
 * active and consumed by at least one enabled, visible refractive material. Never calls
 * `opaqueTarget._shouldRender()`, which mutates ObjectRenderer's refresh counter. */
function isTransmissionTargetNeeded(
  scene: Scene,
  opaqueTarget: RenderTargetTexture,
): boolean {
  if (opaqueTarget.refreshRate === 0) return false;
  if (!opaqueTarget.renderTarget?.texture) return false;
  for (let i = 0; i < scene.meshes.length; i++) {
    const mesh = scene.meshes[i]!;
    if (!mesh.isEnabled() || !mesh.isVisible || mesh.visibility <= 0) continue;
    const mat = mesh.material;
    if (
      mat instanceof PBRMaterial &&
      mat.subSurface.isRefractionEnabled &&
      mat.subSurface.refractionTexture === opaqueTarget
    ) {
      return true;
    }
    const subs = mesh.subMeshes;
    if (subs && subs.length > 1) {
      for (let j = 0; j < subs.length; j++) {
        const subMat = subs[j]?.getMaterial();
        if (
          subMat instanceof PBRMaterial &&
          subMat.subSurface.isRefractionEnabled &&
          subMat.subSurface.refractionTexture === opaqueTarget
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Scene-owned controller for Babylon 9.40 WebGPU pipeline prewarming and opt-in
 * asynchronousPipelineCreation:
 * - Bounded per-frame prewarming via WebGPUEngine.createRenderPipelineAsync.
 * - Loading-cover async prewarming for main, shadow, glow and transmission passes.
 * - Opt-in asynchronousPipelineCreation stays OFF during initial startup / first-frame
 *   readiness, on WebGL2, while suspended, and automatically falls back to synchronous
 *   creation on any async pipeline error or WebGPU failure.
 * - Disposes cleanly without leaking listeners, timers, or engine flag mutations.
 */
export function createWebGPUPipelinePrewarm(
  scene: Scene,
  options: WebGPUPipelinePrewarmOptions = {},
): WebGPUPipelinePrewarmController {
  const engine = scene.getEngine();
  const webgpuEngine = isWebGPUPipelineEngine(engine) ? engine : undefined;
  const supported = !!webgpuEngine;
  const prefs = resolveWebGPUPipelinePreferences(options);
  const now = options.now ?? (() => performance.now());
  const baseBudget: WebGPUPipelinePrewarmBudget = {
    ...DEFAULT_WEBGPU_PREWARM_BUDGET,
    ...options.budget,
  };

  let disposed = false;
  let firstFrameReady = false;
  let suspended = false;
  let fallbackReason: string | undefined;
  let lastTargetSignature: string | undefined;
  let lastTarget: WebGPUPipelineTargetDescriptor | undefined;
  let targetInitialized = false;
  let targetRevision = 0;
  let seq = 0;
  let inFlight = 0;
  let meshesInspected = 0;
  let meshesWarmed = 0;
  let pipelinesCreated = 0;
  let pipelinesAlreadyCached = 0;
  let pipelinesFailed = 0;
  let mrtPipelinesCreated = 0;
  let skippedMrt = 0;
  let idleSteps = 0;
  let prePassSeen = false;
  let skippedInstanced = 0;
  let lastStepMs = 0;
  let totalStepMs = 0;

  let helmFirst = false;
  const priorityOf = (tag: WebGPUPipelinePrewarmTag) =>
    helmFirst && tag === "ship-bank" ? TAG_PRIORITY.eva + 1 : TAG_PRIORITY[tag];
  const queue: QueueEntry[] = [];
  const queuedMeshes = new Set<AbstractMesh>();
  const trackedMainMeshes = new Map<AbstractMesh, WebGPUPipelinePrewarmTag>();
  let warmed = new WeakMap<AbstractMesh, string>();
  let settled = new WeakMap<AbstractMesh, string>();
  let settleEpoch = 0;
  const warmedGlowBlur = new WeakSet<GlowLayer>();
  let warmedGlowMerge = new WeakMap<GlowLayer, string>();
  let pendingGlowLayerOps = 0;
  const NOT_READY_SUFFIX = "|not-ready";
  const byTag = emptyTagStats();
  const inFlightByTag = emptyTagCounts();
  interface InFlightItem {
    tag: WebGPUPipelinePrewarmTag;
    warmKey: string;
    mesh: AbstractMesh;
    pass?: ExtraPass;
  }
  const inFlightItems = new Set<InFlightItem>();
  const pendingByKey = new Map<string, number>();
  const failedKeys = new Set<string>();

  const syncAsyncFlag = () => {
    if (!webgpuEngine || webgpuEngine.isDisposed) return;
    const active =
      !disposed &&
      prefs.asyncPipelineCreation &&
      firstFrameReady &&
      !suspended &&
      !fallbackReason;
    if (webgpuEngine.asynchronousPipelineCreation !== active) {
      webgpuEngine.asynchronousPipelineCreation = active;
    }
  };

  // Always enforce the safe startup invariant immediately (never leave an unguarded flag on).
  syncAsyncFlag();

  const insertQueueEntry = (entry: QueueEntry) => {
    // Ascending priority, descending seq so queue.pop() yields highest priority FIFO in O(1).
    let idx = queue.length;
    while (idx > 0) {
      const prev = queue[idx - 1]!;
      if (
        prev.priority < entry.priority ||
        (prev.priority === entry.priority && prev.seq > entry.seq)
      ) {
        break;
      }
      idx--;
    }
    queue.splice(idx, 0, entry);
  };

  const copyPasses = new WeakMap<
    RenderTargetTexture,
    Extract<ExtraPass, { kind: "copy" }>
  >();
  const shadowPasses = new WeakMap<
    ShadowGenerator,
    Extract<ExtraPass, { kind: "shadow" }>
  >();
  const glowPasses = new WeakMap<
    GlowLayer,
    Extract<ExtraPass, { kind: "glow" }>
  >();
  const arrivalPass = (
    generator?: ShadowGenerator,
  ): Extract<ExtraPass, { kind: "arrival" }> => ({
    kind: "arrival",
    generator,
    queued: new Set(),
    warmed: new WeakMap(),
    settled: new WeakMap(),
    settledEpoch: settleEpoch,
  });
  const landing = arrivalPass();
  const landingShadows = new WeakMap<
    ShadowGenerator,
    ReturnType<typeof arrivalPass>
  >();
  const variantPass: Extract<ExtraPass, { kind: "variant" }> = {
    kind: "variant",
    lights: [],
    effects: [],
    queued: new Set(),
    warmed: new WeakMap(),
    settled: new WeakMap(),
    settledEpoch: 0,
  };

  const ensurePassEpoch = (pass: ExtraPass) => {
    if (pass.settledEpoch !== settleEpoch) {
      pass.settled = new WeakMap();
      pass.settledEpoch = settleEpoch;
    }
  };

  const getCopyPass = (texture: RenderTargetTexture) => {
    let pass = copyPasses.get(texture);
    if (!pass) {
      pass = {
        kind: "copy",
        texture,
        queued: new Set(),
        warmed: new WeakMap(),
        settled: new WeakMap(),
        settledEpoch: settleEpoch,
      };
      copyPasses.set(texture, pass);
    }
    ensurePassEpoch(pass);
    return pass;
  };
  const getShadowPass = (generator: ShadowGenerator) => {
    let pass = shadowPasses.get(generator);
    if (!pass) {
      pass = {
        kind: "shadow",
        generator,
        queued: new Set(),
        warmed: new WeakMap(),
        settled: new WeakMap(),
        settledEpoch: settleEpoch,
      };
      shadowPasses.set(generator, pass);
    }
    ensurePassEpoch(pass);
    return pass;
  };
  const getGlowPass = (layer: GlowLayer) => {
    let pass = glowPasses.get(layer);
    if (!pass) {
      pass = {
        kind: "glow",
        layer,
        queued: new Set(),
        warmed: new WeakMap(),
        settled: new WeakMap(),
        settledEpoch: settleEpoch,
      };
      glowPasses.set(layer, pass);
    }
    ensurePassEpoch(pass);
    return pass;
  };

  const matchesWarmedEffects = (
    mesh: AbstractMesh,
    prevKey: string | undefined,
    targetSignature: string,
  ): boolean => {
    if (!prevKey || !prevKey.startsWith(targetSignature + "|")) return false;
    const effectPart = prevKey.slice(targetSignature.length + 1);
    const subs = mesh.subMeshes;
    if (subs?.length) {
      for (let i = 0; i < subs.length; i++) {
        const sub = subs[i]!;
        const eff = sub.effect ?? sub.getMaterial()?.getEffect();
        if (eff && !effectPart.includes(`${i}:${eff.uniqueId}:`)) {
          return false;
        }
      }
    }
    return true;
  };

  const matchesGlowWarmedEffects = (
    mesh: AbstractMesh,
    layer: GlowLayer,
    prevKey: string | undefined,
  ): boolean => {
    if (!prevKey || !layer.mainTexture) return false;
    const target = resolveCopyTarget(layer.mainTexture);
    if (!target || !prevKey.startsWith(target.signature + "|")) return false;
    const effectPart = prevKey.slice(target.signature.length + 1);
    const thin = (layer as GlowLayerInternals)._thinEffectLayer;
    const useOwnMaterial = !!thin?._useMeshMaterial?.(mesh as MeshInternals);
    const subs = mesh.subMeshes;
    if (!subs?.length) return true;
    if (useOwnMaterial) {
      for (let i = 0; i < subs.length; i++) {
        const sub = subs[i]!;
        const eff = sub.effect ?? sub.getMaterial()?.getEffect();
        if (eff && !effectPart.includes(`${i}:${eff.uniqueId}:`)) {
          return false;
        }
      }
      return true;
    }
    const prevPassId = engine.currentRenderPassId;
    engine.currentRenderPassId = layer.mainTexture.renderPassId;
    try {
      for (let i = 0; i < subs.length; i++) {
        const sub = subs[i]!;
        const eff = sub._getDrawWrapper()?.effect;
        if (eff && !effectPart.includes(`${i}:${eff.uniqueId}:`)) {
          return false;
        }
      }
    } finally {
      engine.currentRenderPassId = prevPassId;
    }
    return true;
  };

  const promoteInFlight = (
    mesh: AbstractMesh,
    tag: WebGPUPipelinePrewarmTag,
    pass?: ExtraPass,
  ): boolean => {
    const incomingPriority = priorityOf(tag);
    let promoted = false;
    for (const item of inFlightItems) {
      if (
        item.mesh === mesh &&
        item.pass?.queued === pass?.queued &&
        incomingPriority > priorityOf(item.tag)
      ) {
        inFlightByTag[item.tag] = Math.max(0, inFlightByTag[item.tag] - 1);
        item.tag = tag;
        inFlightByTag[tag]++;
        promoted = true;
      }
    }
    return promoted;
  };

  const resolveCandidateMesh = (
    candidate: AbstractMesh,
  ): AbstractMesh | undefined => {
    const mesh =
      candidate instanceof InstancedMesh &&
      !candidate.isDisposed() &&
      canPrewarmIsolated(webgpuEngine)
        ? candidate.sourceMesh
        : candidate;
    if (
      mesh.isDisposed() ||
      mesh instanceof InstancedMesh ||
      mesh.getTotalVertices() <= 0
    ) {
      return undefined;
    }
    return mesh;
  };

  const hasReadyEffectOnMesh = (mesh: AbstractMesh): boolean => {
    const subs = mesh.subMeshes;
    if (!subs?.length) return false;
    for (let i = 0; i < subs.length; i++) {
      const sub = subs[i]!;
      const mat = sub.getMaterial();
      if (!mat) continue;
      const eff = sub.effect ?? mat.getEffect();
      if (!eff || !eff.isReady()) return false;
    }
    return true;
  };

  const isSettledForMain = (
    mesh: AbstractMesh,
    prevSettled: string | undefined,
    targetSignature: string,
  ): boolean => {
    if (!prevSettled) return false;
    if (prevSettled === targetSignature + NOT_READY_SUFFIX) {
      // A prior retry-exhaustion while shaders were still compiling only stays settled
      // while the mesh's shaders remain unready; once effects compile, allow prewarming.
      return !hasReadyEffectOnMesh(mesh);
    }
    return (
      prevSettled === targetSignature ||
      matchesWarmedEffects(mesh, prevSettled, targetSignature)
    );
  };

  const trackMainMesh = (mesh: AbstractMesh, tag: WebGPUPipelinePrewarmTag) => {
    if (
      trackedMainMeshes.size >= baseBudget.maxQueueSize &&
      !trackedMainMeshes.has(mesh)
    ) {
      for (const existing of trackedMainMeshes.keys()) {
        if (existing.isDisposed()) trackedMainMeshes.delete(existing);
      }
      if (trackedMainMeshes.size >= baseBudget.maxQueueSize) return;
    }
    const prev = trackedMainMeshes.get(mesh);
    if (!prev || priorityOf(tag) > priorityOf(prev)) {
      trackedMainMeshes.set(mesh, tag);
    }
  };

  const prewarmQuadPipeline = (
    name: string,
    effect: Effect,
    target: WebGPUPipelineTargetDescriptor,
    depthless: boolean,
    alphaMode: number,
    tag: WebGPUPipelinePrewarmTag,
  ): number => {
    if (!webgpuEngine || !canPrewarmIsolated(webgpuEngine)) return 0;
    const quad = new Mesh(name, scene);
    quad.setEnabled(false);
    let jobs: Promise<GPURenderPipeline>[] = [];
    try {
      quad.setVerticesBuffer(
        new VertexBuffer(
          webgpuEngine,
          [1, 1, -1, 1, -1, -1, 1, -1],
          VertexBuffer.PositionKind,
          false,
          false,
          2,
        ),
      );
      quad.setIndices([0, 1, 2, 0, 2, 3]);
      const isolated = depthless
        ? Object.create(webgpuEngine, {
            _depthTextureFormat: { value: undefined },
          })
        : webgpuEngine;
      jobs = createIsolatedPipelinesAsync(
        isolated as unknown as WebGPUEngine,
        depthless ? undefined : target.prepass,
        [
          {
            mesh: quad,
            effect,
            depthTest: false,
            depthWrite: depthless ? alphaMode === 0 : false,
            alphaMode,
            cullEnabled: false,
            frontFace: target.invertY ? 2 : 1,
            sampleCount: depthless ? 1 : target.sampleCount,
            ...(target.colorFormat ? { colorFormat: target.colorFormat } : {}),
            ...(!depthless && target.depthStencilFormat
              ? { depthStencilFormat: target.depthStencilFormat }
              : {}),
          },
        ],
        true,
      );
    } catch {
      return 0;
    } finally {
      quad.dispose();
    }
    if (!jobs.length) return 0;
    pipelinesCreated += jobs.length;
    if (!depthless && target.mrt) mrtPipelinesCreated += jobs.length;
    byTag[tag].created += jobs.length;
    inFlight += jobs.length;
    inFlightByTag[tag] += jobs.length;
    pendingGlowLayerOps += jobs.length;
    for (let i = 0; i < jobs.length; i++) {
      let settledOp = false;
      const done = () => {
        if (settledOp) return;
        settledOp = true;
        inFlight = Math.max(0, inFlight - 1);
        inFlightByTag[tag] = Math.max(0, inFlightByTag[tag] - 1);
        pendingGlowLayerOps = Math.max(0, pendingGlowLayerOps - 1);
      };
      jobs[i]!.then(done, () => {
        done();
        if (!disposed) pipelinesFailed++;
      });
    }
    return jobs.length;
  };

  const hasUnwarmedGlowLayer = (
    target: WebGPUPipelineTargetDescriptor,
  ): boolean => {
    const layers = scene.effectLayers;
    if (!layers?.length || !canPrewarmIsolated(webgpuEngine)) return false;
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i] as GlowLayer | undefined;
      if (!layer?.isEnabled || !layer.mainTexture) continue;
      if (!warmedGlowBlur.has(layer)) return true;
      if (warmedGlowMerge.get(layer) !== target.signature) return true;
    }
    return false;
  };

  const prewarmGlowLayers = (
    target: WebGPUPipelineTargetDescriptor,
    tag: WebGPUPipelinePrewarmTag,
  ): number => {
    const layers = scene.effectLayers;
    if (!layers?.length || !webgpuEngine || !canPrewarmIsolated(webgpuEngine))
      return 0;
    let started = 0;
    const blurFormat: GPUTextureFormat = webgpuEngine.getCaps()
      .textureHalfFloatRender
      ? "rgba16float"
      : "rgba8unorm";
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i] as GlowLayer | undefined;
      if (!layer?.isEnabled || !layer.mainTexture) continue;
      const internals = glowLayerComposeInternals(layer);
      const thin = internals._thinEffectLayer;
      if (!warmedGlowBlur.has(layer)) {
        const postProcesses = internals._postProcesses ?? thin?._postProcesses;
        const blur = postProcesses?.[0];
        if (blur && typeof blur.isReady === "function" && blur.isReady()) {
          const blurEffect = blur.getEffect?.();
          if (blurEffect?.isReady?.()) {
            started += prewarmQuadPipeline(
              "prewarm-glow-blur",
              blurEffect,
              {
                ready: true,
                mrt: false,
                invertY: true,
                colorFormat: blurFormat,
                sampleCount: 1,
                signature: "glow-blur",
              },
              true,
              0,
              tag,
            );
            warmedGlowBlur.add(layer);
          }
        }
      }
      if (warmedGlowMerge.get(layer) !== target.signature && thin) {
        if (typeof layer.isLayerReady === "function") {
          layer.isLayerReady();
        }
        const mergeEffect = thin._mergeDrawWrapper?.[0]?.effect;
        if (mergeEffect?.isReady?.()) {
          started += prewarmQuadPipeline(
            "prewarm-glow-merge",
            mergeEffect,
            target,
            false,
            thin._options?.alphaBlendingMode ?? Constants.ALPHA_ADD,
            tag,
          );
          warmedGlowMerge.set(layer, target.signature);
        }
      }
    }
    return started;
  };

  const enqueueExtraPassesForMesh = (
    mesh: AbstractMesh,
    tag: WebGPUPipelinePrewarmTag,
  ): number => {
    let added = 0;
    const layers = scene.effectLayers;
    if (layers?.length) {
      for (let i = 0; i < layers.length; i++) {
        const layer = layers[i] as GlowLayer | undefined;
        if (!layer?.isEnabled || !layer.mainTexture || !layer.hasMesh(mesh))
          continue;
        const pass = getGlowPass(layer);
        if (matchesGlowWarmedEffects(mesh, layer, pass.warmed.get(mesh))) {
          promoteInFlight(mesh, tag, pass);
          continue;
        }
        if (pass.warmed.has(mesh)) pass.settled.delete(mesh);
        if (enqueueOne(mesh, tag, pass)) added++;
      }
    }
    if (scene.shadowsEnabled && scene.lights?.length) {
      for (let i = 0; i < scene.lights.length; i++) {
        const light = scene.lights[i]!;
        if (!light.isEnabled() || !light.shadowEnabled) continue;
        const sg = light.getShadowGenerator() as ShadowGenerator | null;
        const casters = (sg?.getShadowMapForRendering?.() ?? sg?.getShadowMap())
          ?.renderList;
        if (!sg || !casters?.length || !casters.includes(mesh)) continue;
        const pass = getShadowPass(sg);
        if (pass.warmed.has(mesh)) {
          promoteInFlight(mesh, tag, pass);
          continue;
        }
        if (enqueueOne(mesh, tag, pass)) added++;
      }
    }
    return added;
  };

  const enqueueOne = (
    candidate: AbstractMesh,
    tag: WebGPUPipelinePrewarmTag,
    pass?: ExtraPass,
    copyEffect?: Effect,
  ): boolean => {
    if (!supported || disposed || !prefs.prewarmEnabled) return false;
    const mesh = resolveCandidateMesh(candidate);
    if (!mesh) return false;
    if (
      copyEffect &&
      (!pass || pass.kind !== "copy" || mesh.subMeshes?.length !== 1)
    )
      return false;
    if (!pass) trackMainMesh(mesh, tag);
    if (pass) ensurePassEpoch(pass);
    const queued = pass?.queued ?? queuedMeshes;
    if (queued.has(mesh)) {
      // Promote already-queued work when a higher-priority caller (e.g. first-view) needs it.
      const incomingPriority = priorityOf(tag);
      for (let i = 0; i < queue.length; i++) {
        const existing = queue[i]!;
        if (
          existing.mesh === mesh &&
          existing.pass?.queued === pass?.queued &&
          existing.copyEffect === copyEffect
        ) {
          if (incomingPriority > existing.priority) {
            queue.splice(i, 1);
            byTag[existing.tag].queued = Math.max(
              0,
              byTag[existing.tag].queued - 1,
            );
            existing.tag = tag;
            existing.priority = incomingPriority;
            byTag[tag].queued++;
            insertQueueEntry(existing);
            return true;
          }
          return false;
        }
      }
      return false;
    }
    if (queue.length >= baseBudget.maxQueueSize) return false;
    // Skip re-queueing meshes that already failed, skipped, or exhausted retries for this target/effect.
    if (!pass && lastTargetSignature) {
      if (isSettledForMain(mesh, settled.get(mesh), lastTargetSignature)) {
        return false;
      }
      // Skip re-queueing only if already warmed for the latest target signature AND
      // every subMesh still uses the same compiled effect (lighting or material changes
      // produce a new effect.uniqueId and must warm the new variant).
      if (matchesWarmedEffects(mesh, warmed.get(mesh), lastTargetSignature)) {
        promoteInFlight(mesh, tag, pass);
        return false;
      }
    } else if (pass) {
      const prevPassSettled = pass.settled.get(mesh);
      if (prevPassSettled) {
        if (prevPassSettled.endsWith(NOT_READY_SUFFIX)) {
          if (!hasReadyEffectOnMesh(mesh)) return false;
          pass.settled.delete(mesh);
        } else {
          return false;
        }
      }
    }
    if (promoteInFlight(mesh, tag, pass)) return false;
    queued.add(mesh);
    byTag[tag].queued++;
    insertQueueEntry({
      copyEffect,
      pass,
      mesh,
      tag,
      priority: priorityOf(tag),
      seq: ++seq,
      attempts: 0,
    });
    return true;
  };

  const fallback = (reason: string) => {
    if (disposed || fallbackReason) return;
    fallbackReason = reason;
    syncAsyncFlag();
    options.onFallback?.(reason);
  };

  const stepImpl = (
    budgetOverride: Partial<WebGPUPipelinePrewarmBudget> | undefined,
    allowBeforeFirstFrame: boolean,
  ): number => {
    lastStepMs = 0;
    if (
      !webgpuEngine ||
      disposed ||
      scene.isDisposed ||
      webgpuEngine.isDisposed ||
      !prefs.prewarmEnabled ||
      (!allowBeforeFirstFrame && !firstFrameReady) ||
      suspended
    ) {
      return 0;
    }
    // With nothing queued, still notice a changed target now and then: targetRevision() is what
    // makes the owners of hidden banks queue them again (SSAO or MSAA switched live).
    const initialIdle = queue.length === 0;
    const defaultSet = allowBeforeFirstFrame
      ? LOADING_WEBGPU_PREWARM_BUDGET
      : baseBudget;
    const budget: WebGPUPipelinePrewarmBudget = budgetOverride
      ? { ...defaultSet, ...budgetOverride }
      : defaultSet;
    if (!initialIdle && inFlight >= budget.maxInFlight) return 0;

    const target = resolveScenePassTarget(scene);
    if (!target.ready) return 0;
    const glowNeedsWarm = hasUnwarmedGlowLayer(target);
    if (
      !allowBeforeFirstFrame &&
      initialIdle &&
      !glowNeedsWarm &&
      target.signature === lastTargetSignature &&
      idleSteps++ % IDLE_TARGET_CHECK_STEPS !== 0
    ) {
      return 0;
    }
    lastTarget = target;
    if (target.signature !== lastTargetSignature) {
      const hadTarget = targetInitialized;
      targetInitialized = true;
      lastTargetSignature = target.signature;
      targetRevision++;
      settleEpoch++;
      warmed = new WeakMap<AbstractMesh, string>();
      settled = new WeakMap<AbstractMesh, string>();
      variantPass.warmed = new WeakMap<AbstractMesh, string>();
      variantPass.settled = new WeakMap<AbstractMesh, string>();
      variantPass.settledEpoch = settleEpoch;
      warmedGlowMerge = new WeakMap<GlowLayer, string>();
      if (hadTarget && trackedMainMeshes.size > 0) {
        for (const [tracked, trackedTag] of trackedMainMeshes) {
          if (tracked.isDisposed()) {
            trackedMainMeshes.delete(tracked);
            continue;
          }
          enqueueOne(tracked, trackedTag);
          enqueueExtraPassesForMesh(tracked, trackedTag);
        }
      }
    }
    prePassSeen ||= target.mrt;
    const glowStarted = glowNeedsWarm
      ? prewarmGlowLayers(
          target,
          allowBeforeFirstFrame ? "first-view" : "scene",
        )
      : 0;
    if (queue.length === 0) return glowStarted;
    const isolated = canPrewarmIsolated(webgpuEngine);
    // A single-target pipeline is never the one a pre-pass draw uses, so do not pretend.
    if (target.mrt && !isolated) {
      skippedMrt++;
      return glowStarted;
    }

    const stepStart = now();
    let inspected = 0;
    let startedPipelines = glowStarted;
    const deferred: QueueEntry[] = [];

    while (
      queue.length > 0 &&
      inspected < budget.maxMeshesPerFrame &&
      startedPipelines < budget.maxPipelinesPerFrame &&
      inFlight < budget.maxInFlight
    ) {
      if (inspected > 0 && now() - stepStart >= budget.maxCpuMsPerFrame) {
        break;
      }
      const entry = queue.pop()!;
      (entry.pass?.queued ?? queuedMeshes).delete(entry.mesh);
      byTag[entry.tag].queued = Math.max(0, byTag[entry.tag].queued - 1);

      if (entry.mesh.isDisposed() || entry.copyEffect?.isDisposed) continue;
      inspected++;
      meshesInspected++;
      const pass = entry.pass;
      let drawTarget: WebGPUPipelineTargetDescriptor | undefined;
      let built: BuildMeshPipelineOptionsResult;
      let ignoreDepthBias = false;
      if (pass) ensurePassEpoch(pass);
      const cache = pass?.warmed ?? warmed;
      const settledCache = pass?.settled ?? settled;

      if (pass?.kind === "shadow") {
        const res = buildShadowPipelineOptions(
          scene,
          entry.mesh,
          pass.generator,
          isolated,
        );
        drawTarget = res.target;
        built = res.result;
        ignoreDepthBias = true;
      } else if (pass?.kind === "glow") {
        const res = buildGlowPipelineOptions(
          scene,
          entry.mesh,
          pass.layer,
          isolated,
        );
        drawTarget = res.target;
        built = res.result;
      } else if (pass?.kind === "arrival") {
        // Ask Babylon for the same NONUNIFORMSCALING variant the landing
        // uses. Restore the walking pose and effects before yielding, even
        // if a texture is pending or compilation throws.
        const mesh = entry.mesh;
        const y = mesh.scaling.y;
        // Scene.isReady and the draw use the camera's material defines.
        // Pass zero can have a different light list on an EVA suit.
        const previous = engine.currentRenderPassId;
        const camera = scene.activeCamera;
        engine.currentRenderPassId =
          camera?.outputRenderTarget?.renderPassId ??
          camera?.renderPassId ??
          previous;
        try {
          mesh.scaling.y = y * 0.5;
          mesh.computeWorldMatrix(true);
          if (pass.generator) {
            const res = buildShadowPipelineOptions(
              scene,
              mesh,
              pass.generator,
              isolated,
            );
            drawTarget = res.target;
            built = res.result;
            ignoreDepthBias = true;
          } else {
            drawTarget = target;
            built = restoreMeshEffect(mesh)
              ? buildMeshPipelineOptions(scene, mesh, target, isolated)
              : { status: "not-ready" };
          }
        } finally {
          try {
            mesh.scaling.y = y;
            mesh.computeWorldMatrix(true);
            restoreMeshEffect(mesh);
          } finally {
            engine.currentRenderPassId = previous;
          }
        }
      } else if (pass?.kind === "variant") {
        drawTarget = target;
        built = buildMeshPipelineOptions(
          scene,
          entry.mesh,
          drawTarget,
          isolated,
          undefined,
          pass.lights,
          pass.effects,
        );
      } else {
        drawTarget = pass ? resolveCopyTarget(pass.texture) : target;
        if (!drawTarget) continue;
        const copyPassId =
          pass?.kind === "copy" ? pass.texture.renderPassId : undefined;
        const hasPassOverride =
          copyPassId !== undefined &&
          !!entry.mesh.getMaterialForRenderPass?.(copyPassId);
        const isMeshReady = () => {
          const usePlainInstances =
            isolated &&
            !entry.mesh.hasThinInstances &&
            !!webgpuEngine.getCaps().instancedArrays &&
            hasPlainInstances(scene, entry.mesh) &&
            ((entry.mesh as { instances?: AbstractMesh[] }).instances?.length ??
              0) > 0;
          if (!usePlainInstances) return entry.mesh.isReady(true);
          return (
            !entry.mesh.isDisposed() &&
            entry.mesh.subMeshes.every((sub) => {
              const mat = sub.getMaterial();
              return !mat || mat.isReadyForSubMesh(entry.mesh, sub, true);
            })
          );
        };
        // The pre-pass has its own shader variants. Hidden meshes keep the previous variant until
        // asked again, and warming that one would be useless, so refresh the effect first.
        built =
          !entry.copyEffect && !hasPassOverride && prePassSeen && !isMeshReady()
            ? { status: "not-ready" }
            : buildMeshPipelineOptions(
                scene,
                entry.mesh,
                drawTarget,
                isolated,
                entry.copyEffect,
                undefined,
                undefined,
                copyPassId,
              );
        if (
          built.status === "not-ready" &&
          !prePassSeen &&
          !entry.copyEffect &&
          !hasPassOverride
        ) {
          // Trigger bounded shader readiness once; never spin in a blocking loop.
          if (isMeshReady()) {
            built = buildMeshPipelineOptions(
              scene,
              entry.mesh,
              drawTarget,
              isolated,
              undefined,
              undefined,
              undefined,
              copyPassId,
            );
          }
        }
      }

      if (!drawTarget) continue;
      if (built.status === "not-ready") {
        if (entry.attempts < budget.maxRetriesPerMesh) {
          entry.attempts++;
          deferred.push(entry);
        } else {
          settledCache.set(entry.mesh, drawTarget.signature + NOT_READY_SUFFIX);
        }
        continue;
      }
      if (built.status === "skip") {
        if (built.reason === "instanced") skippedInstanced++;
        settledCache.set(entry.mesh, drawTarget.signature);
        continue;
      }

      const warmKey = `${drawTarget.signature}|${built.effectSignature}`;
      if (cache.get(entry.mesh) === warmKey || failedKeys.has(warmKey)) {
        if (failedKeys.has(warmKey)) settledCache.set(entry.mesh, warmKey);
        continue;
      }

      let promises: Promise<GPURenderPipeline>[];
      try {
        promises =
          drawTarget.mrt ||
          built.instanced ||
          ignoreDepthBias ||
          (isolated && built.entries.some((e) => e.alphaMode))
            ? createIsolatedPipelinesAsync(
                webgpuEngine as unknown as WebGPUEngine,
                drawTarget.prepass,
                built.entries,
                ignoreDepthBias,
              )
            : webgpuEngine.createRenderPipelineAsync(built.entries);
      } catch (error) {
        pipelinesFailed++;
        failedKeys.add(warmKey);
        settledCache.set(entry.mesh, warmKey);
        if (prefs.asyncPipelineCreation) {
          fallback(
            `WebGPU async pipeline prewarm threw: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        continue;
      }

      cache.set(entry.mesh, warmKey);
      meshesWarmed++;
      byTag[entry.tag].warmed++;

      if (promises.length === 0) {
        pipelinesAlreadyCached += built.entries.length;
      } else {
        if (built.entries.length > promises.length) {
          pipelinesAlreadyCached += built.entries.length - promises.length;
        }
        startedPipelines += promises.length;
        pipelinesCreated += promises.length;
        if (drawTarget.mrt) mrtPipelinesCreated += promises.length;
        byTag[entry.tag].created += promises.length;
        inFlight += promises.length;
        inFlightByTag[entry.tag] += promises.length;
        pendingByKey.set(
          warmKey,
          (pendingByKey.get(warmKey) ?? 0) + promises.length,
        );
        for (let p = 0; p < promises.length; p++) {
          const promise = promises[p]!;
          const targetMesh = entry.mesh;
          const flightItem: InFlightItem = {
            tag: entry.tag,
            warmKey,
            mesh: targetMesh,
            pass,
          };
          inFlightItems.add(flightItem);
          const finishKey = () => {
            if (!inFlightItems.delete(flightItem)) return;
            inFlight = Math.max(0, inFlight - 1);
            inFlightByTag[flightItem.tag] = Math.max(
              0,
              inFlightByTag[flightItem.tag] - 1,
            );
            const left = (pendingByKey.get(warmKey) ?? 1) - 1;
            if (left <= 0) pendingByKey.delete(warmKey);
            else pendingByKey.set(warmKey, left);
          };
          promise.then(
            () => {
              finishKey();
            },
            (error) => {
              finishKey();
              if (disposed) return;
              pipelinesFailed++;
              failedKeys.add(warmKey);
              settledCache.set(targetMesh, warmKey);
              if (cache.get(targetMesh) === warmKey) {
                cache.delete(targetMesh);
              }
              if (prefs.asyncPipelineCreation) {
                fallback(
                  `WebGPU async render pipeline failed: ${error instanceof Error ? error.message : String(error)}`,
                );
              }
            },
          );
        }
      }
    }

    // Re-enqueue deferred shader-compiling entries for a subsequent frame.
    for (let i = 0; i < deferred.length; i++) {
      const entry = deferred[i]!;
      if (
        !entry.mesh.isDisposed() &&
        !(entry.pass?.queued ?? queuedMeshes).has(entry.mesh) &&
        queue.length < baseBudget.maxQueueSize
      ) {
        (entry.pass?.queued ?? queuedMeshes).add(entry.mesh);
        byTag[entry.tag].queued++;
        entry.seq = ++seq;
        insertQueueEntry(entry);
      }
    }

    lastStepMs = Math.max(0, now() - stepStart);
    totalStepMs += lastStepMs;
    return startedPipelines;
  };

  const controller: WebGPUPipelinePrewarmController = {
    supported,

    enqueue(meshes, tag, texture, copyEffect) {
      if (!supported || disposed || !prefs.prewarmEnabled) return 0;
      const pass = texture ? getCopyPass(texture) : undefined;
      if (Array.isArray(meshes)) {
        if (copyEffect) return 0;
        let added = 0;
        for (let i = 0; i < meshes.length; i++) {
          const item = meshes[i]!;
          if (enqueueOne(item, tag, pass)) added++;
          if (!pass) {
            const resolved = resolveCandidateMesh(item);
            if (resolved) added += enqueueExtraPassesForMesh(resolved, tag);
          }
        }
        return added;
      }
      const single = meshes as AbstractMesh;
      let added = enqueueOne(single, tag, pass, copyEffect) ? 1 : 0;
      if (!pass && !copyEffect) {
        const resolved = resolveCandidateMesh(single);
        if (resolved) added += enqueueExtraPassesForMesh(resolved, tag);
      }
      return added;
    },

    enqueueRoot(root, tag, filter) {
      if (!supported || disposed || !prefs.prewarmEnabled || !root) return 0;
      if (root.isDisposed()) return 0;
      let added = 0;
      const children = root.getChildMeshes();
      for (let i = 0; i < children.length; i++) {
        const mesh = children[i]!;
        if (filter && !filter(mesh)) continue;
        if (enqueueOne(mesh, tag)) added++;
      }
      return added;
    },

    enqueueShadowCasters(meshes, tag, onlyListed = false) {
      if (
        !supported ||
        disposed ||
        !prefs.prewarmEnabled ||
        !scene.shadowsEnabled
      )
        return 0;
      const list = Array.isArray(meshes) ? meshes : [meshes as AbstractMesh];
      if (!list.length) return 0;
      let added = 0;
      for (let i = 0; i < scene.lights.length; i++) {
        const light = scene.lights[i]!;
        if (!light.isEnabled() || !light.shadowEnabled) continue;
        const sg = light.getShadowGenerator() as ShadowGenerator | null;
        if (!sg) continue;
        const listed = onlyListed
          ? new Set(
              (sg.getShadowMapForRendering?.() ?? sg.getShadowMap())
                ?.renderList ?? [],
            )
          : undefined;
        if (listed && listed.size === 0) continue;
        const pass = getShadowPass(sg);
        for (let j = 0; j < list.length; j++) {
          const mesh = list[j]!;
          if (listed && !listed.has(mesh)) continue;
          if (enqueueOne(mesh, tag, pass)) added++;
        }
      }
      return added;
    },

    enqueueArrival(meshes) {
      if (!supported || disposed || !prefs.prewarmEnabled) return 0;
      let added = 0;
      const mask = scene.activeCamera?.layerMask ?? 0x0fffffff;
      for (const mesh of meshes) {
        if (
          !mesh.isEnabled() ||
          !mesh.isVisible ||
          mesh.visibility <= 0 ||
          (mesh.metadata?.markPiece && !mesh.metadata?.markProbe) ||
          mesh.isWorldMatrixFrozen ||
          !mesh.isVerticesDataPresent("normal")
        )
          continue;
        if (mesh.layerMask & mask && enqueueOne(mesh, "first-view", landing))
          added++;
        if (!scene.shadowsEnabled) continue;
        for (const light of scene.lights) {
          if (!light.isEnabled() || !light.shadowEnabled) continue;
          const sg = light.getShadowGenerator() as ShadowGenerator | null;
          if (
            !sg ||
            !(
              sg.getShadowMapForRendering?.() ?? sg.getShadowMap()
            )?.renderList?.includes(mesh)
          )
            continue;
          let pass = landingShadows.get(sg);
          if (!pass) {
            pass = arrivalPass(sg);
            landingShadows.set(sg, pass);
          }
          if (enqueueOne(mesh, "first-view", pass)) added++;
        }
      }
      return added;
    },

    enqueueOutsideVariant(mesh, tag, effects, lights) {
      if (!supported || disposed || !prefs.prewarmEnabled) return 0;
      if (!effects.length || !effects.some((e) => e?.isReady())) return 0;
      ensurePassEpoch(variantPass);
      const pass: Extract<ExtraPass, { kind: "variant" }> = {
        kind: "variant",
        lights,
        effects,
        queued: variantPass.queued,
        warmed: variantPass.warmed,
        settled: variantPass.settled,
        settledEpoch: variantPass.settledEpoch,
      };
      return enqueueOne(mesh, tag, pass) ? 1 : 0;
    },

    enqueueFirstView(tag = "first-view") {
      if (!supported || disposed || !prefs.prewarmEnabled) return 0;
      let added = 0;
      const camMask = scene.activeCamera?.layerMask ?? 0x0fffffff;
      // 1. Main scene pass: all enabled, visible meshes in the active camera mask.
      for (let i = 0; i < scene.meshes.length; i++) {
        const mesh = scene.meshes[i]!;
        if (
          !mesh.isEnabled() ||
          !mesh.isVisible ||
          mesh.visibility <= 0 ||
          (mesh.metadata?.markPiece && !mesh.metadata?.markProbe) ||
          !(mesh.layerMask & camMask)
        )
          continue;
        if (enqueueOne(mesh, tag)) added++;
      }
      // 2. Shadow map passes for every active shadow-casting light.
      if (scene.shadowsEnabled) {
        for (let i = 0; i < scene.lights.length; i++) {
          const light = scene.lights[i]!;
          if (!light.isEnabled() || !light.shadowEnabled) continue;
          const sg = light.getShadowGenerator() as ShadowGenerator | null;
          const shadowMap =
            sg?.getShadowMapForRendering?.() ?? sg?.getShadowMap();
          const casters = shadowMap?.renderList;
          if (!sg || !casters?.length) continue;
          const pass = getShadowPass(sg);
          for (let j = 0; j < casters.length; j++) {
            const caster = casters[j]!;
            if (
              !caster.isEnabled() ||
              !caster.isVisible ||
              caster.visibility <= 0
            )
              continue;
            if (pass.warmed.has(caster)) {
              promoteInFlight(caster, tag, pass);
              continue;
            }
            if (enqueueOne(caster, tag, pass)) added++;
          }
        }
      }
      // 3. Glow layer passes for every enabled GlowLayer.
      for (let i = 0; i < scene.effectLayers.length; i++) {
        const layer = scene.effectLayers[i] as GlowLayer;
        if (!layer?.isEnabled || !layer.mainTexture) continue;
        const pass = getGlowPass(layer);
        for (let j = 0; j < scene.meshes.length; j++) {
          const mesh = scene.meshes[j]!;
          if (
            !mesh.isEnabled() ||
            !mesh.isVisible ||
            mesh.visibility <= 0 ||
            !layer.hasMesh(mesh)
          )
            continue;
          if (matchesGlowWarmedEffects(mesh, layer, pass.warmed.get(mesh))) {
            promoteInFlight(mesh, tag, pass);
            continue;
          }
          if (pass.warmed.has(mesh)) {
            // Re-warm when a glowing mesh's compiled effect changed (e.g. signal-light-bars
            // recompiling after lighting updates under the loading cover).
            pass.settled.delete(mesh);
          }
          if (enqueueOne(mesh, tag, pass)) added++;
        }
      }
      // 4. Transmission opaque helper pass, if active and needed by visible materials.
      // Pure eligibility check: never call opaqueTarget._shouldRender(), which mutates
      // Babylon's ObjectRenderer._currentRefreshId and transmission-lifecycle state.
      const helper = (
        scene as Scene & {
          _transmissionHelper?: {
            getOpaqueTarget?: () => RenderTargetTexture | null | undefined;
          };
        }
      )._transmissionHelper;
      const opaqueTarget = helper?.getOpaqueTarget?.();
      if (opaqueTarget && isTransmissionTargetNeeded(scene, opaqueTarget)) {
        const copyPass = getCopyPass(opaqueTarget);
        const list = opaqueTarget.renderList ?? scene.meshes;
        for (let i = 0; i < list.length; i++) {
          const mesh = list[i]!;
          if (!mesh.isEnabled() || !mesh.isVisible || mesh.visibility <= 0)
            continue;
          if (copyPass.warmed.has(mesh)) {
            promoteInFlight(mesh, tag, copyPass);
            continue;
          }
          if (enqueueOne(mesh, tag, copyPass)) added++;
        }
      }
      return added;
    },

    ensureTargetReady(meshes, texture, tag = "scene") {
      if (!supported || disposed || !prefs.prewarmEnabled) return true;
      const drawTarget = resolveCopyTarget(texture);
      if (!drawTarget) return true;
      const pass = getCopyPass(texture);
      const isolated = canPrewarmIsolated(webgpuEngine);
      const urgentTag: WebGPUPipelinePrewarmTag = firstFrameReady
        ? "eva"
        : "first-view";
      let allReady = true;
      for (let i = 0; i < meshes.length; i++) {
        const mesh = resolveCandidateMesh(meshes[i]!);
        if (!mesh) continue;
        if (pass.settled.has(mesh)) continue;
        const built = buildMeshPipelineOptions(
          scene,
          mesh,
          drawTarget,
          isolated,
          undefined,
          undefined,
          undefined,
          texture.renderPassId,
        );
        if (built.status === "skip") continue;
        if (built.status === "not-ready") {
          enqueueOne(mesh, tag === "scene" ? urgentTag : tag, pass);
          allReady = false;
          continue;
        }
        const warmKey = `${drawTarget.signature}|${built.effectSignature}`;
        if (failedKeys.has(warmKey)) continue;
        if (pass.warmed.get(mesh) === warmKey) {
          if (pendingByKey.has(warmKey)) allReady = false;
          continue;
        }
        // If this RTT has identical single-target formats/samples/invertY to the main pass
        // and the mesh has no pass-override material, reuse a settled main-pass pipeline.
        if (
          lastTarget &&
          sameSingleTarget(drawTarget, lastTarget) &&
          !mesh.getMaterialForRenderPass?.(texture.renderPassId)
        ) {
          const mainKey = `${lastTarget.signature}|${built.effectSignature}`;
          if (warmed.get(mesh) === mainKey && !pendingByKey.has(mainKey)) {
            pass.warmed.set(mesh, warmKey);
            continue;
          }
        }
        enqueueOne(mesh, tag === "scene" ? urgentTag : tag, pass);
        allReady = false;
      }
      return allReady;
    },

    ensureMeshReady(meshes, tag = "eva") {
      if (!supported || disposed || !prefs.prewarmEnabled) return true;
      const effectiveTag: WebGPUPipelinePrewarmTag =
        tag === "scene" ? "eva" : tag;
      const drawTarget = resolveScenePassTarget(scene);
      if (!drawTarget.ready) return false;
      const isolated = canPrewarmIsolated(webgpuEngine);
      if (drawTarget.mrt && !isolated) return true;
      let allReady = true;
      const layers = scene.effectLayers;
      for (let i = 0; i < meshes.length; i++) {
        const mesh = resolveCandidateMesh(meshes[i]!);
        if (!mesh) continue;
        const prevSettled = settled.get(mesh);
        const mainSkipped =
          prevSettled === drawTarget.signature ||
          (!!prevSettled &&
            !prevSettled.endsWith(NOT_READY_SUFFIX) &&
            matchesWarmedEffects(mesh, prevSettled, drawTarget.signature));
        if (!mainSkipped) {
          const built = buildMeshPipelineOptions(
            scene,
            mesh,
            drawTarget,
            isolated,
          );
          if (built.status === "not-ready") {
            enqueueOne(mesh, effectiveTag);
            allReady = false;
          } else if (built.status === "ready") {
            const warmKey = `${drawTarget.signature}|${built.effectSignature}`;
            if (!failedKeys.has(warmKey)) {
              if (warmed.get(mesh) === warmKey) {
                if (pendingByKey.has(warmKey)) {
                  promoteInFlight(mesh, effectiveTag);
                  allReady = false;
                }
              } else {
                enqueueOne(mesh, effectiveTag);
                allReady = false;
              }
            }
          }
        }
        if (layers?.length) {
          for (let j = 0; j < layers.length; j++) {
            const layer = layers[j] as GlowLayer | undefined;
            if (!layer?.isEnabled || !layer.mainTexture || !layer.hasMesh(mesh))
              continue;
            if (
              canPrewarmIsolated(webgpuEngine) &&
              (!warmedGlowBlur.has(layer) ||
                warmedGlowMerge.get(layer) !== drawTarget.signature ||
                pendingGlowLayerOps > 0)
            ) {
              prewarmGlowLayers(drawTarget, effectiveTag);
              if (
                !warmedGlowBlur.has(layer) ||
                warmedGlowMerge.get(layer) !== drawTarget.signature ||
                pendingGlowLayerOps > 0
              ) {
                allReady = false;
              }
            }
            const pass = getGlowPass(layer);
            const glowSettled = pass.settled.get(mesh);
            if (glowSettled && !glowSettled.endsWith(NOT_READY_SUFFIX))
              continue;
            const res = buildGlowPipelineOptions(scene, mesh, layer, isolated);
            if (res.result.status === "skip" || !res.target) continue;
            if (res.result.status === "not-ready") {
              enqueueOne(mesh, effectiveTag, pass);
              allReady = false;
              continue;
            }
            const glowKey = `${res.target.signature}|${res.result.effectSignature}`;
            if (failedKeys.has(glowKey)) continue;
            if (pass.warmed.get(mesh) === glowKey) {
              if (pendingByKey.has(glowKey)) {
                promoteInFlight(mesh, effectiveTag, pass);
                allReady = false;
              }
              continue;
            }
            enqueueOne(mesh, effectiveTag, pass);
            allReady = false;
          }
        }
        if (scene.shadowsEnabled && scene.lights?.length) {
          for (let j = 0; j < scene.lights.length; j++) {
            const light = scene.lights[j]!;
            if (!light.isEnabled() || !light.shadowEnabled) continue;
            const sg = light.getShadowGenerator() as ShadowGenerator | null;
            const casters = (
              sg?.getShadowMapForRendering?.() ?? sg?.getShadowMap()
            )?.renderList;
            if (!sg || !casters?.length || !casters.includes(mesh)) continue;
            const pass = getShadowPass(sg);
            const shadowSettled = pass.settled.get(mesh);
            if (shadowSettled && !shadowSettled.endsWith(NOT_READY_SUFFIX))
              continue;
            const res = buildShadowPipelineOptions(scene, mesh, sg, isolated);
            if (res.result.status === "skip" || !res.target) continue;
            if (res.result.status === "not-ready") {
              enqueueOne(mesh, effectiveTag, pass);
              allReady = false;
              continue;
            }
            const shadowKey = `${res.target.signature}|${res.result.effectSignature}`;
            if (failedKeys.has(shadowKey)) continue;
            if (pass.warmed.get(mesh) === shadowKey) {
              if (pendingByKey.has(shadowKey)) {
                promoteInFlight(mesh, effectiveTag, pass);
                allReady = false;
              }
              continue;
            }
            enqueueOne(mesh, effectiveTag, pass);
            allReady = false;
          }
        }
      }
      return allReady;
    },

    preferHelm(near) {
      if (near === helmFirst) return;
      helmFirst = near;
      // Both banks can already be queued when the player walks to a door.
      // Preserve age and retry counts, including within equal priorities.
      for (const item of queue) item.priority = priorityOf(item.tag);
      queue.sort((a, b) => a.priority - b.priority || b.seq - a.seq);
    },

    step(budgetOverride) {
      return stepImpl(budgetOverride, false);
    },

    stepLoading(budgetOverride) {
      return stepImpl(budgetOverride, true);
    },

    pendingForTag(tag): WebGPUPipelineTagPending {
      const names: string[] = [];
      for (let i = 0; i < queue.length && names.length < 16; i++) {
        const item = queue[i]!;
        if (item.tag === tag) names.push(item.mesh.name);
      }
      const queued = byTag[tag].queued;
      const active = inFlightByTag[tag];
      if (active > 0 && names.length < 16) names.push("pipelines");
      return { queued, inFlight: active, total: queued + active, names };
    },

    markFirstFrameReady() {
      if (disposed || firstFrameReady) return;
      firstFrameReady = true;
      syncAsyncFlag();
    },

    rearmFirstFrame() {
      if (disposed || !firstFrameReady) return;
      firstFrameReady = false;
      syncAsyncFlag();
    },

    setSuspended(next) {
      if (disposed || suspended === next) return;
      suspended = next;
      syncAsyncFlag();
    },

    setAsyncPipelineCreation(enabled, persist = true) {
      if (disposed) return;
      prefs.asyncPipelineCreation = enabled;
      if (enabled) fallbackReason = undefined;
      if (persist) writeWebGPUAsyncPipelines(options.storage, enabled);
      syncAsyncFlag();
    },

    setPrewarmEnabled(enabled) {
      if (disposed) return;
      prefs.prewarmEnabled = enabled;
      if (!enabled) {
        for (const entry of queue) entry.pass?.queued.delete(entry.mesh);
        queue.length = 0;
        queuedMeshes.clear();
        for (const tag of ALL_TAGS) byTag[tag].queued = 0;
      }
    },

    invalidateTarget() {
      lastTargetSignature = undefined;
      lastTarget = undefined;
      targetRevision++;
      settleEpoch++;
      warmed = new WeakMap<AbstractMesh, string>();
      settled = new WeakMap<AbstractMesh, string>();
      variantPass.warmed = new WeakMap<AbstractMesh, string>();
      variantPass.settled = new WeakMap<AbstractMesh, string>();
      variantPass.settledEpoch = settleEpoch;
      warmedGlowMerge = new WeakMap<GlowLayer, string>();
    },

    fallback,

    targetSignature: () => lastTargetSignature,
    targetRevision: () => targetRevision,

    snapshot(): WebGPUPipelinePrewarmSnapshot {
      const babylonPending =
        webgpuEngine && !webgpuEngine.isDisposed
          ? (webgpuEngine._cacheRenderPipeline?.numAwaitedPipelines ?? 0)
          : 0;
      return {
        supported,
        prewarmEnabled: supported && prefs.prewarmEnabled,
        asyncCreationRequested: prefs.asyncPipelineCreation,
        asyncCreationActive:
          !!webgpuEngine &&
          !webgpuEngine.isDisposed &&
          !!webgpuEngine.asynchronousPipelineCreation,
        firstFrameReady,
        ...(fallbackReason ? { fallbackReason } : {}),
        queued: queue.length,
        inFlight,
        babylonPendingPipelines: babylonPending,
        meshesInspected,
        meshesWarmed,
        pipelinesCreated,
        pipelinesAlreadyCached,
        pipelinesFailed,
        mrtPipelinesCreated,
        skippedMrt,
        skippedInstanced,
        lastStepMs,
        totalStepMs,
        ...(lastTargetSignature
          ? { targetSignature: lastTargetSignature }
          : {}),
        byTag: {
          "first-view": { ...byTag["first-view"] },
          jump: { ...byTag.jump },
          eva: { ...byTag.eva },
          "ship-bank": { ...byTag["ship-bank"] },
          "planet-arrival": { ...byTag["planet-arrival"] },
          "planet-lod": { ...byTag["planet-lod"] },
          scene: { ...byTag.scene },
        },
      };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      queue.length = 0;
      queuedMeshes.clear();
      trackedMainMeshes.clear();
      landing.queued.clear();
      variantPass.queued.clear();
      inFlightItems.clear();
      pendingByKey.clear();
      failedKeys.clear();
      for (const tag of ALL_TAGS) {
        byTag[tag].queued = 0;
        inFlightByTag[tag] = 0;
      }
      if (webgpuEngine && !webgpuEngine.isDisposed) {
        webgpuEngine.asynchronousPipelineCreation = false;
      }
      if (scenePrewarmers.get(scene) === controller) {
        scenePrewarmers.delete(scene);
      }
    },
  };

  scenePrewarmers.set(scene, controller);
  return controller;
}
