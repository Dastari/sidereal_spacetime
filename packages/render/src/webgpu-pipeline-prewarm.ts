import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { Scene } from "@babylonjs/core/scene";
import type { ShaderPriority } from "./shader-budget";
import { buildShadersAhead, framePassed } from "./mesh-readiness";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type {
  IWebGPURenderPipelineAsyncCreationOptions,
  WebGPUEngine,
} from "@babylonjs/core/Engines/webgpuEngine";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import type { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import type { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Material } from "@babylonjs/core/Materials/material";
import { Constants } from "@babylonjs/core/Engines/constants";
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
  "eva" | "ship-bank" | "planet-arrival" | "planet-lod" | "scene";

const TAG_PRIORITY: Record<WebGPUPipelinePrewarmTag, number> = {
  eva: 40,
  "ship-bank": 30,
  "planet-arrival": 25,
  "planet-lod": 15,
  scene: 10,
};

/** Steps between target checks while nothing is queued. */
const IDLE_TARGET_CHECK_STEPS = 15;

const ALL_TAGS: readonly WebGPUPipelinePrewarmTag[] = [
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
    maxMeshesPerFrame: 4,
    maxPipelinesPerFrame: 2,
    maxCpuMsPerFrame: 2.0,
    maxInFlight: 6,
    maxRetriesPerMesh: 3,
    maxQueueSize: 512,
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
};

type MeshInternals = AbstractMesh & {
  sideOrientation?: number;
  _getDrawSideOrientation?: (material: Material, mesh: AbstractMesh) => number;
};

type ShadowGeneratorInternals = ShadowGenerator & {
  _filter?: number;
};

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

function collectShadowDepthTextures(
  scene: Scene,
  mesh: AbstractMesh,
  material: Material,
): Record<string, InternalTexture> | undefined {
  if (!scene.shadowsEnabled || !mesh.receiveShadows) return undefined;
  const lights = mesh.lightSources;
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
      // Babylon's ShadowGenerator.bindShadowLight binds depthStencilTexture for PCF (5) and PCSS (6).
      if (sg && (filter === 5 || filter === 6)) {
        const shadowMap = sg.getShadowMapForRendering?.() ?? sg.getShadowMap();
        const depth = shadowMap?.depthStencilTexture;
        if (depth) {
          textures ??= {};
          textures[`shadowTexture${lightIndex}`] = depth;
        }
        if (filter === 6) {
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

function resolveFrontFace(
  mesh: AbstractMesh,
  subMesh: SubMesh,
  material: Material,
  invertY: boolean,
): number {
  mesh.computeWorldMatrix(true);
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
): BuildMeshPipelineOptionsResult {
  if (mesh.isDisposed() || scene.isDisposed)
    return { status: "skip", reason: "disposed" };
  if (mesh instanceof InstancedMesh)
    return { status: "skip", reason: "instanced" };
  const geometry = mesh.geometry;
  if (!geometry || mesh.getTotalVertices() <= 0 || !mesh.subMeshes?.length)
    return { status: "skip", reason: "no-geometry" };

  const engine = scene.getEngine();
  const entries: IWebGPURenderPipelineAsyncCreationOptions[] = [];
  const effectIds: string[] = [];
  let sawMaterial = false;
  let skippedInstancedOnly = false;
  let instanced = false;

  for (let i = 0; i < mesh.subMeshes.length; i++) {
    const subMesh = mesh.subMeshes[i]!;
    const material = subMesh.getMaterial();
    if (!material) continue;
    sawMaterial = true;
    const effect = (copyEffect ??
      subMesh.effect ??
      material.getEffect()) as EffectInternals | null;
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
    const frontFace = resolveFrontFace(mesh, subMesh, material, target.invertY);
    const writeMask = material.disableColorWrite ? 0 : 0xf;
    const stencilEnabled = !!material.stencil?.enabled;
    const fillMode = material.fillMode;
    let textures = collectShadowDepthTextures(scene, mesh, material);
    // The helm batches bind float32 palettes. Without float32 filtering
    // Babylon gives each bound palette a bit alongside the shadow map in
    // the pipeline key. Use the sampler names from PBRBaseMaterial.bind.
    if (
      mesh.metadata?.helmBatch &&
      material instanceof PBRMaterial &&
      !engine.getCaps().textureFloatLinearFiltering
    ) {
      for (const [sampler, texture] of [
        ["albedoSampler", material.albedoTexture],
        ["emissiveSampler", material.emissiveTexture],
        [
          "reflectivitySampler",
          material.metallicTexture ?? material.reflectivityTexture,
        ],
      ] as const) {
        const internal = texture?.getInternalTexture();
        if (internal?.type === Constants.TEXTURETYPE_FLOAT) {
          textures ??= {};
          textures[sampler] = internal;
        }
      }
    }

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

// An offscreen picture can need the same mesh and shader as the camera,
// with different colour, depth or sample settings. Keep their queue entries independent.
interface ExtraPass {
  texture: RenderTargetTexture;
  queued: Set<AbstractMesh>;
  warmed: WeakMap<AbstractMesh, string>;
}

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
  /** At the chair the flight bank is needed before the EVA exterior. */
  preferHelm(near: boolean): void;
  step(budgetOverride?: Partial<WebGPUPipelinePrewarmBudget>): number;
  markFirstFrameReady(): void;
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

/** Prepare a hidden group on either backend. Wait for its real material
 * effects before spending the WebGPU queue's limited retries on them. */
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
  );
  if (current()) enqueueWebGPUPipelinePrewarm(scene, meshes, tag);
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
    eva: { queued: 0, warmed: 0, created: 0 },
    "ship-bank": { queued: 0, warmed: 0, created: 0 },
    "planet-arrival": { queued: 0, warmed: 0, created: 0 },
    "planet-lod": { queued: 0, warmed: 0, created: 0 },
    scene: { queued: 0, warmed: 0, created: 0 },
  };
}

/**
 * Scene-owned controller for Babylon 9.40 WebGPU pipeline prewarming and opt-in
 * asynchronousPipelineCreation:
 * - Bounded per-frame prewarming via WebGPUEngine.createRenderPipelineAsync.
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
  let warmed = new WeakMap<AbstractMesh, string>();
  const byTag = emptyTagStats();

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

  const passes = new WeakMap<RenderTargetTexture, ExtraPass>();
  const enqueueOne = (
    candidate: AbstractMesh,
    tag: WebGPUPipelinePrewarmTag,
    pass?: ExtraPass,
    copyEffect?: Effect,
  ): boolean => {
    if (!supported || disposed || !prefs.prewarmEnabled) return false;
    // Hardware instances are drawn by their source mesh, so that is what gets warmed (once).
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
      return false;
    }
    if (copyEffect && (!pass || mesh.subMeshes?.length !== 1)) return false;
    const queued = pass?.queued ?? queuedMeshes;
    if (queued.has(mesh)) return false;
    if (queue.length >= baseBudget.maxQueueSize) return false;
    // Skip re-queueing if already warmed for the latest known target signature.
    if (
      !pass &&
      lastTargetSignature &&
      warmed.get(mesh)?.startsWith(lastTargetSignature + "|")
    ) {
      return false;
    }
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

  const controller: WebGPUPipelinePrewarmController = {
    supported,

    enqueue(meshes, tag, texture, copyEffect) {
      if (!supported || disposed || !prefs.prewarmEnabled) return 0;
      let pass = texture && passes.get(texture);
      if (texture && !pass) {
        pass = { texture, queued: new Set(), warmed: new WeakMap() };
        passes.set(texture, pass);
      }
      if (Array.isArray(meshes)) {
        if (copyEffect) return 0;
        let added = 0;
        for (let i = 0; i < meshes.length; i++) {
          if (enqueueOne(meshes[i]!, tag, pass)) added++;
        }
        return added;
      }
      return enqueueOne(meshes as AbstractMesh, tag, pass, copyEffect) ? 1 : 0;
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

    preferHelm(near) {
      if (near === helmFirst) return;
      helmFirst = near;
      // Both banks can already be queued when the player walks to a door.
      // Preserve age and retry counts, including within equal priorities.
      for (const item of queue) item.priority = priorityOf(item.tag);
      queue.sort((a, b) => a.priority - b.priority || b.seq - a.seq);
    },

    step(budgetOverride) {
      lastStepMs = 0;
      if (
        !webgpuEngine ||
        disposed ||
        scene.isDisposed ||
        webgpuEngine.isDisposed ||
        !prefs.prewarmEnabled ||
        !firstFrameReady ||
        suspended
      ) {
        return 0;
      }
      // With nothing queued, still notice a changed target now and then: targetRevision() is what
      // makes the owners of hidden banks queue them again (SSAO or MSAA switched live).
      const idle = queue.length === 0;
      if (idle && idleSteps++ % IDLE_TARGET_CHECK_STEPS !== 0) return 0;
      const budget: WebGPUPipelinePrewarmBudget = budgetOverride
        ? { ...baseBudget, ...budgetOverride }
        : baseBudget;
      if (!idle && inFlight >= budget.maxInFlight) return 0;

      const target = resolveScenePassTarget(scene);
      if (!target.ready) return 0;
      if (target.signature !== lastTargetSignature) {
        lastTargetSignature = target.signature;
        targetRevision++;
        warmed = new WeakMap<AbstractMesh, string>();
      }
      prePassSeen ||= target.mrt;
      if (idle) return 0;
      const isolated = canPrewarmIsolated(webgpuEngine);
      // A single-target pipeline is never the one a pre-pass draw uses, so do not pretend.
      if (target.mrt && !isolated) {
        skippedMrt++;
        return 0;
      }

      const stepStart = now();
      let inspected = 0;
      let startedPipelines = 0;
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
        const drawTarget = pass ? resolveCopyTarget(pass.texture) : target;
        if (!drawTarget) continue;
        const cache = pass?.warmed ?? warmed;

        // The pre-pass has its own shader variants. Hidden meshes keep the previous variant until
        // asked again, and warming that one would be useless, so refresh the effect first.
        let built: BuildMeshPipelineOptionsResult =
          !entry.copyEffect && prePassSeen && !entry.mesh.isReady(true)
            ? { status: "not-ready" }
            : buildMeshPipelineOptions(
                scene,
                entry.mesh,
                drawTarget,
                isolated,
                entry.copyEffect,
              );
        if (built.status === "not-ready" && !prePassSeen && !entry.copyEffect) {
          // Trigger bounded shader readiness once; never spin in a blocking loop.
          if (entry.mesh.isReady(true)) {
            built = buildMeshPipelineOptions(
              scene,
              entry.mesh,
              drawTarget,
              isolated,
            );
          }
        }
        if (built.status === "not-ready") {
          if (entry.attempts < budget.maxRetriesPerMesh) {
            entry.attempts++;
            deferred.push(entry);
          }
          continue;
        }
        if (built.status === "skip") {
          if (built.reason === "instanced") skippedInstanced++;
          continue;
        }

        const warmKey = `${drawTarget.signature}|${built.effectSignature}`;
        if (cache.get(entry.mesh) === warmKey) continue;

        let promises: Promise<GPURenderPipeline>[];
        try {
          promises =
            drawTarget.mrt ||
            built.instanced ||
            (isolated && built.entries.some((entry) => entry.alphaMode))
              ? createIsolatedPipelinesAsync(
                  webgpuEngine as unknown as WebGPUEngine,
                  drawTarget.prepass,
                  built.entries,
                )
              : webgpuEngine.createRenderPipelineAsync(built.entries);
        } catch (error) {
          pipelinesFailed++;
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
          for (let p = 0; p < promises.length; p++) {
            const promise = promises[p]!;
            const targetMesh = entry.mesh;
            promise.then(
              () => {
                inFlight = Math.max(0, inFlight - 1);
              },
              (error) => {
                inFlight = Math.max(0, inFlight - 1);
                if (disposed) return;
                pipelinesFailed++;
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
    },

    markFirstFrameReady() {
      if (disposed || firstFrameReady) return;
      firstFrameReady = true;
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
      targetRevision++;
      warmed = new WeakMap<AbstractMesh, string>();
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
      for (const tag of ALL_TAGS) byTag[tag].queued = 0;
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
