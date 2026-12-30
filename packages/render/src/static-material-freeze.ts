import { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Node } from "@babylonjs/core/node";
import type { Observable, Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { MaterialFlags } from "@babylonjs/core/Materials/materialFlags";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { DrawWrapper } from "@babylonjs/core/Materials/drawWrapper";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { PBRBaseMaterial } from "@babylonjs/core/Materials/PBR/pbrBaseMaterial";
import type { Light } from "@babylonjs/core/Lights/light";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { MaterialUseScan } from "./draw-mesh-candidates";
import { pbrLightRevision } from "./pbr-light-budget";
import { materialScanWork } from "./interface-work";

const staticRoles = new Set([
  "hull",
  "roof",
  "floor",
  "wall",
  "cargo",
  "equipment",
  "remote",
]);
export function isStaticMaterialUse(mesh: AbstractMesh) {
  const meta = mesh.metadata;
  if (!meta || meta.mutableMaterial) return false;
  const role = meta.role;
  return (
    (staticRoles.has(role) ||
      (role === "proxy" && meta.staticMaterial === true)) &&
    !mesh.skeleton &&
    !mesh.morphTargetManager &&
    !mesh.bakedVertexAnimationManager &&
    !mesh.animations.length
  );
}
/** `metadata.rests` on a material: its values never change once it is made, so
 * it may rest whatever it is laid on. Not for paint with a clock of its own. */
export function restsAlways(material: Material | null | undefined) {
  return material?.metadata?.rests === true;
}
const owners = new WeakMap<Scene, { invalidate(): void }>();
/** Call before a control changes material plugins or authored material state. */
export function invalidateStaticMaterials(scene: Scene) {
  owners.get(scene)?.invalidate();
}

function samePrefix(
  saved: readonly Light[],
  current: readonly Light[],
  count: number,
): boolean {
  if (saved.length !== count) return false;
  for (let i = 0; i < count; i++) if (saved[i] !== current[i]) return false;
  return true;
}

function effectiveLightCount(length: number, cap: number | undefined): number {
  const end = cap ?? 4;
  if (end >= length) return length;
  if (end > 0) return Math.trunc(end);
  if (end < 0) return Math.max(0, length + Math.trunc(end));
  return 0;
}

const stockStdTextures = StandardMaterial.prototype.getActiveTextures;
const stockPbrTextures = PBRBaseMaterial.prototype.getActiveTextures;
const stockPbrBind = PBRBaseMaterial.prototype.bindForSubMesh;
const stockPluginBind = MaterialPluginBase.prototype.bindForSubMesh;

/** Exact Babylon version whose WebGPU leftOver UBO and PBRBaseMaterial bind
 * internals the frozen-material fast path is verified against. */
export const WEBGPU_FROZEN_PBR_BABYLON_VERSION = "9.40.0";

const LIGHT_UBOS = Array.from({ length: 8 }, (_, i) => `Light${i}`);
const LIGHT_MATS = Array.from({ length: 8 }, (_, i) => `lightMatrix${i}`);
const SHADOW_TEXS = Array.from({ length: 8 }, (_, i) => `shadowTexture${i}`);
const SAFE_STATIC_PLUGINS = new Set([
  "PBRClearCoatConfiguration",
  "PBRAnisotropicConfiguration",
  "PBRBRDFConfiguration",
  "PBRSheenConfiguration",
  "PBRIridescenceConfiguration",
  "DetailMapConfiguration",
  "ShipLamps",
  "ShipFinishes",
  "ShipSkin",
  "Surface",
]);

/** URL switch (?frozenBinds=0) to compare WebGPU frozen-bind fast path off vs on. */
export function frozenBindsEnabled(
  search: string | undefined = globalThis.location?.search,
): boolean {
  return !search || new URLSearchParams(search).get("frozenBinds") !== "0";
}

/** Verifies Babylon's version and patched internal methods match our expectations.
 * Tested loudly so a Babylon upgrade cannot silently break the fast path. */
export function verifyBabylon940FrozenBindContract(
  version: string = AbstractEngine.Version,
): boolean {
  if (version !== WEBGPU_FROZEN_PBR_BABYLON_VERSION) return false;
  const uboFn = (
    UniformBuffer.prototype as unknown as { _updateOwnerKeyed?: unknown }
  )._updateOwnerKeyed;
  const bindFn = PBRBaseMaterial.prototype.bindForSubMesh;
  const afterFn = (Material.prototype as unknown as { _afterBind?: unknown })
    ._afterBind;
  if (
    typeof uboFn !== "function" ||
    typeof bindFn !== "function" ||
    typeof afterFn !== "function"
  )
    return false;
  const uboSrc = Function.prototype.toString.call(uboFn);
  const bindSrc = Function.prototype.toString.call(bindFn);
  const afterSrc = Function.prototype.toString.call(afterFn);
  return (
    uboSrc.includes("_slotByOwner") &&
    uboSrc.includes("_slotFrameId") &&
    uboSrc.includes("_dataGeneration") &&
    uboSrc.includes("_buffersEqual") &&
    bindSrc.includes(".useUbo") &&
    bindSrc.includes(".isFrozen") &&
    bindSrc.includes("._forceRebindOnNextCall") &&
    bindSrc.includes("._afterBind") &&
    afterSrc.includes("._needToBindSceneUbo") &&
    afterSrc.includes("._cachedMaterial")
  );
}

export function isBabylon940WebGpuFastPathSupported(
  engine: unknown,
  version: string = AbstractEngine.Version,
  search: string | undefined = globalThis.location?.search,
): boolean {
  const eng = engine as {
    isWebGPU?: boolean;
    _useOwnerKeyedUniformBufferSlots?: boolean;
  } | null;
  return (
    frozenBindsEnabled(search) &&
    !!eng?.isWebGPU &&
    eng._useOwnerKeyedUniformBufferSlots === true &&
    verifyBabylon940FrozenBindContract(version)
  );
}

type FastUbo = {
  _noUBO: boolean;
  _trackUBOsInFrame: boolean;
  _buffer: unknown;
  _bufferIndex: number;
  _buffers: [unknown, Float32Array | undefined][];
  _bufferData: Float32Array;
  _slotByOwner: WeakMap<object, number>;
  _slotFrameId: number[];
  _currentFrameId: number;
  _dataGeneration: number;
  _needSync: boolean;
  _createBufferOnWrite: boolean;
  _bufferUpdatedLastFrame: boolean;
  _uniformLocations: Record<string, number | undefined>;
  _engine: {
    frameId: number;
    updateUniformBuffer(b: unknown, d: Float32Array): void;
  };
  bindUniformBuffer(): void;
  _checkNewFrame(): void;
  _updateOwnerKeyed(owner: object): void;
};
type FastDrawCtx = {
  buffers: Record<string, unknown>;
  setBuffer(n: string, b: unknown): void;
};
type FastMatCtx = {
  isDirty: boolean;
  forceBindGroupCreation: boolean;
  updateId: number;
  textures: Record<string, { uniqueId: number } | undefined>;
};
type FastLight = {
  shadowEnabled: boolean;
  getTypeID(): number;
  getShadowGenerator(cam?: unknown): unknown;
  needCube?: () => boolean;
  _renderId?: number;
  _lastUseSpecular?: boolean;
  _uniformBuffer?: { useUbo?: boolean; getBuffer(): unknown };
  projectionTexture?: unknown;
  iesProfileTexture?: unknown;
  _bindLight(i: number, s: Scene, e: unknown, spec: boolean, sh: boolean): void;
};
type PbrMatInternal = {
  _forceGLSL?: boolean;
  _useUBO?: boolean;
  _uniformBuffer?: { _noUBO?: boolean };
  _vertexPullingMetadata?: unknown;
  _materialContext?: FastMatCtx;
  _activeEffect?: unknown;
  _needToBindSceneUbo?: boolean;
  _disableLighting?: boolean;
  _maxSimultaneousLights?: number;
  _reflectionTexture?: {
    getReflectionTextureMatrix?: () => { updateFlag: number };
    level?: number;
    sphericalPolynomial?: unknown;
    irradianceTexture?: unknown;
    getSize?: () => { width: number };
  } | null;
  _imageProcessingConfiguration?: {
    exposure: number;
    contrast: number;
    vignetteEnabled: boolean;
    ditheringEnabled: boolean;
    colorCurvesEnabled: boolean;
    colorGradingEnabled: boolean;
    whiteBalanceEnabled: boolean;
    colorCurves?: {
      _dirty?: boolean;
      _globalHue: number;
      _globalDensity: number;
      _globalSaturation: number;
      _globalExposure: number;
      _highlightsHue: number;
      _highlightsDensity: number;
      _highlightsSaturation: number;
      _highlightsExposure: number;
      _midtonesHue: number;
      _midtonesDensity: number;
      _midtonesSaturation: number;
      _midtonesExposure: number;
      _shadowsHue: number;
      _shadowsDensity: number;
      _shadowsSaturation: number;
      _shadowsExposure: number;
    } | null;
  };
  _onBindObservable?: { hasObservers(): boolean };
  subSurface?: {
    _isRefractionEnabled?: boolean;
    _isTranslucencyEnabled?: boolean;
    _isScatteringEnabled?: boolean;
  };
  pluginManager?: { _plugins?: unknown[] };
  _afterBind(m: Mesh, e: unknown, s: SubMesh): void;
};
type LivePlugins = {
  cb: {
    controls: {
      state?: string;
      supply?: number;
      darkRooms?: number;
      low?: readonly number[];
      unlit?: number;
      display?: number;
    };
    warm: readonly number[];
    cool: readonly number[];
  } | null;
  pc: { finish?: { floor: number; wall: number; wear: number } } | null;
  pp: {
    getPattern?(): { a: readonly number[]; b: readonly number[] } | undefined;
  } | null;
  len: number;
};

type SlotStamp = {
  slotIdx: number;
  effect: unknown;
  ubo: FastUbo;
  slotBuf: unknown;
  refl: PbrMatInternal["_reflectionTexture"] | null;
  reflPoly: unknown;
  reflIrr: unknown;
  pat: { a: readonly number[]; b: readonly number[] } | null;
  ctrlState: string | undefined;
  cc: NonNullable<
    NonNullable<PbrMatInternal["_imageProcessingConfiguration"]>["colorCurves"]
  > | null;
  fastEpoch: number;
  passId: number;
  mcUpdateId: number;
  camMinZ: number;
  camMaxZ: number;
  mirrored: boolean;
  ibl: number;
  env: number;
  ambR: number;
  ambG: number;
  ambB: number;
  hex0: number;
  hex1: number;
  hex2: number;
  hex3: number;
  flags: number;
  reflFlag: number;
  reflLevel: number;
  reflW: number;
  fogOn: boolean;
  fogMode: number;
  fogDensity: number;
  fogStart: number;
  fogEnd: number;
  fogR: number;
  fogG: number;
  fogB: number;
  exposure: number;
  contrast: number;
  cc0: number;
  cc1: number;
  cc2: number;
  cc3: number;
  cc4: number;
  cc5: number;
  cc6: number;
  cc7: number;
  cc8: number;
  cc9: number;
  cc10: number;
  cc11: number;
  cc12: number;
  cc13: number;
  cc14: number;
  cc15: number;
  lightCount: number;
  receiveShadows: boolean;
  cbSupply: number;
  cbDark: number;
  cbLow0: number;
  cbLow1: number;
  cbLow2: number;
  cbUnlit: number;
  cbDisplay: number;
  cbW0: number;
  cbW1: number;
  cbW2: number;
  cbC0: number;
  cbC1: number;
  cbC2: number;
  pcFloor: number;
  pcWall: number;
  pcWear: number;
  patA0: number;
  patA1: number;
  patA2: number;
  patB0: number;
  patB1: number;
  patB2: number;
};

function isValidLeftOver(ubo: unknown): ubo is FastUbo {
  const u = ubo as Partial<FastUbo> | null | undefined;
  return !!(
    u &&
    u._noUBO === false &&
    u._trackUBOsInFrame === true &&
    u._slotByOwner instanceof WeakMap &&
    Array.isArray(u._buffers) &&
    Array.isArray(u._slotFrameId) &&
    u._bufferData instanceof Float32Array &&
    typeof u._dataGeneration === "number" &&
    typeof u._checkNewFrame === "function" &&
    typeof u.bindUniformBuffer === "function" &&
    typeof u._updateOwnerKeyed === "function" &&
    u._uniformLocations &&
    u._buffer
  );
}

function inspectPbrPlugins(material: PBRBaseMaterial): LivePlugins | null {
  const plugins = (
    material.pluginManager as {
      _plugins?: {
        getClassName(): string;
        registerForExtraEvents?: boolean;
        bindForSubMesh?: unknown;
      }[];
    }
  )?._plugins;
  if (!plugins?.length) return { cb: null, pc: null, pp: null, len: 0 };
  let cb: LivePlugins["cb"] = null,
    pc: LivePlugins["pc"] = null,
    pp: LivePlugins["pp"] = null;
  for (const p of plugins) {
    const name = p.getClassName();
    if (
      (p.bindForSubMesh === stockPluginBind && !p.registerForExtraEvents) ||
      SAFE_STATIC_PLUGINS.has(name) ||
      name === "SeePlayer"
    ) {
      if (p.registerForExtraEvents) return null;
    } else if (name === "PBRSubSurfaceConfiguration") {
      const ss = p as unknown as {
        _isRefractionEnabled?: boolean;
        _isTranslucencyEnabled?: boolean;
        _isScatteringEnabled?: boolean;
      };
      if (
        ss._isRefractionEnabled ||
        ss._isTranslucencyEnabled ||
        ss._isScatteringEnabled
      )
        return null;
    } else if (name === "CabinBounce") {
      if (cb) return null;
      cb = p as unknown as LivePlugins["cb"];
    } else if (name === "PanelCoating") {
      if (pc) return null;
      pc = p as unknown as LivePlugins["pc"];
    } else if (name === "PatternPaint") {
      if (pp) return null;
      pp = p as unknown as LivePlugins["pp"];
    } else return null;
  }
  return { cb, pc, pp, len: plugins.length };
}

function materialFlagsMask(): number {
  return (
    (MaterialFlags.DiffuseTextureEnabled ? 1 : 0) |
    (MaterialFlags.AmbientTextureEnabled ? 2 : 0) |
    (MaterialFlags.OpacityTextureEnabled ? 4 : 0) |
    (MaterialFlags.ReflectionTextureEnabled ? 8 : 0) |
    (MaterialFlags.EmissiveTextureEnabled ? 16 : 0) |
    (MaterialFlags.SpecularTextureEnabled ? 32 : 0) |
    (MaterialFlags.BumpTextureEnabled ? 64 : 0) |
    (MaterialFlags.LightmapTextureEnabled ? 128 : 0) |
    (MaterialFlags.BaseWeightTextureEnabled ? 256 : 0) |
    (MaterialFlags.BaseDiffuseRoughnessTextureEnabled ? 512 : 0)
  );
}

/** WebGPU builds PBRMaterial._uniformBuffer with forceNoUniformBuffer=true, so
 * Babylon's !ubo.useUbo branch re-writes all material uniforms into the effect's
 * leftOver UBO and re-binds all lights on every frozen draw. Reuse each
 * drawContext's owned leftOver GPU slot and cached Light UBO bindings whenever
 * every material, scene, camera, plugin and light input is unchanged. */
function createWebGpuFrozenPbrBinder(scene: Scene) {
  const engine = scene.getEngine() as unknown as {
    isWebGPU?: boolean;
    frameId: number;
    currentRenderPassId: number;
    _useOwnerKeyedUniformBufferSlots?: boolean;
    _snapshotRendering?: { record?: boolean };
    onContextLostObservable?: Observable<unknown>;
    onContextRestoredObservable?: Observable<unknown>;
  };
  const enabled = isBabylon940WebGpuFastPathSupported(engine);
  const wrappedMats = new Set<PBRBaseMaterial>();
  const wrappedUbos = new Map<
    FastUbo,
    {
      orig: FastUbo["_updateOwnerKeyed"];
      skip: { owner: object | null; gen: number; uploadShadow: boolean };
    }
  >();
  let slotCache = new WeakMap<FastDrawCtx, SlotStamp>();
  let shadowSnaps = new WeakMap<
    object,
    {
      renderId: number;
      lightBuf: unknown;
      shadowTexId: number;
      fx: number;
      fy: number;
      fz: number;
      matrix: Float32Array;
    }
  >();
  let fastEpoch = 0;
  let flagsRenderId = -1;
  let cachedFlags = 0;
  const frameMaterialFlags = () => {
    const rid = scene.getRenderId();
    if (rid !== flagsRenderId) {
      flagsRenderId = rid;
      cachedFlags = materialFlagsMask();
    }
    return cachedFlags;
  };

  const resetOnContext = () => {
    fastEpoch++;
    slotCache = new WeakMap();
    shadowSnaps = new WeakMap();
    for (const [ubo, e] of wrappedUbos) {
      ubo._updateOwnerKeyed = e.orig;
      e.skip.owner = null;
      e.skip.uploadShadow = false;
    }
    wrappedUbos.clear();
  };
  const obsLost = enabled
    ? engine.onContextLostObservable?.add(resetOnContext)
    : undefined;
  const obsRestored = enabled
    ? engine.onContextRestoredObservable?.add(resetOnContext)
    : undefined;

  const ensureWrappedUbo = (ubo: FastUbo) => {
    let entry = wrappedUbos.get(ubo);
    if (entry) return entry.skip;
    const orig = ubo._updateOwnerKeyed;
    const skip = { owner: null as object | null, gen: -1, uploadShadow: false };
    entry = { orig, skip };
    wrappedUbos.set(ubo, entry);
    ubo._updateOwnerKeyed = function (this: FastUbo, owner: object) {
      if (owner && skip.owner === owner && skip.gen === this._dataGeneration) {
        skip.owner = null;
        const upload = skip.uploadShadow;
        skip.uploadShadow = false;
        const idx = this._slotByOwner.get(owner);
        if (idx !== undefined && this._buffer && this._buffers[idx]) {
          this._checkNewFrame();
          const slotBuf = this._buffers[idx][0];
          const shadow = this._buffers[idx][1];
          this._bufferIndex = idx;
          this._buffer = slotBuf;
          this.bindUniformBuffer();
          if (upload && shadow) {
            this._bufferUpdatedLastFrame = true;
            this._engine.updateUniformBuffer(slotBuf, shadow);
          }
          this._slotFrameId[idx] = this._currentFrameId;
          this._needSync = false;
          this._createBufferOnWrite = false;
          return;
        }
      }
      skip.owner = null;
      skip.uploadShadow = false;
      orig.call(this, owner);
    };
    return skip;
  };

  const mainPassId = () => {
    const cam = scene.activeCamera;
    const fn = (
      scene as unknown as { _getCameraRenderPassId?: (c: unknown) => number }
    )._getCameraRenderPassId;
    return cam && typeof fn === "function" ? fn.call(scene, cam) : 0;
  };

  const writeStamp = (
    rec: SlotStamp,
    slotIdx: number,
    mat: PBRBaseMaterial,
    matAny: PbrMatInternal,
    mesh: AbstractMesh,
    effect: unknown,
    ubo: FastUbo,
    slotBuf: unknown,
    mc: FastMatCtx,
    lightCount: number,
    receiveShadows: boolean,
    plugins: LivePlugins,
  ) => {
    const cam = scene.activeCamera!;
    const refl =
      matAny._reflectionTexture ??
      (scene.environmentTexture as PbrMatInternal["_reflectionTexture"]) ??
      null;
    const hex = mat.textureRepetitionHexTilingParams;
    const fogOn = !!(scene.fogEnabled && mesh.applyFog && scene.fogMode !== 0);
    const ip = matAny._imageProcessingConfiguration!;
    const cc = ip.colorCurvesEnabled ? (ip.colorCurves ?? null) : null;
    const cb = plugins.cb,
      ctrl = cb?.controls,
      low = ctrl?.low,
      pc = plugins.pc?.finish,
      pat = plugins.pp?.getPattern?.() ?? null;
    rec.slotIdx = slotIdx;
    rec.effect = effect;
    rec.ubo = ubo;
    rec.slotBuf = slotBuf;
    rec.refl = refl;
    rec.reflPoly = refl?.sphericalPolynomial ?? null;
    rec.reflIrr = refl?.irradianceTexture ?? null;
    rec.pat = pat;
    rec.ctrlState = ctrl?.state;
    rec.cc = cc;
    rec.fastEpoch = fastEpoch;
    rec.passId = engine.currentRenderPassId;
    rec.mcUpdateId = mc.updateId;
    rec.camMinZ = cam.minZ;
    rec.camMaxZ = cam.maxZ;
    rec.mirrored = !!scene._mirroredCameraPosition;
    rec.ibl = scene.iblIntensity;
    rec.env = scene.environmentIntensity;
    rec.ambR = scene.ambientColor.r;
    rec.ambG = scene.ambientColor.g;
    rec.ambB = scene.ambientColor.b;
    rec.hex0 = hex[0];
    rec.hex1 = hex[1];
    rec.hex2 = hex[2];
    rec.hex3 = hex[3];
    rec.flags = frameMaterialFlags();
    rec.reflFlag = refl?.getReflectionTextureMatrix
      ? refl.getReflectionTextureMatrix().updateFlag
      : -1;
    rec.reflLevel = refl?.level ?? 0;
    rec.reflW = refl?.getSize ? refl.getSize().width : 0;
    rec.fogOn = fogOn;
    if (fogOn) {
      rec.fogMode = scene.fogMode;
      rec.fogDensity = scene.fogDensity;
      rec.fogStart = scene.fogStart;
      rec.fogEnd = scene.fogEnd;
      rec.fogR = scene.fogColor.r;
      rec.fogG = scene.fogColor.g;
      rec.fogB = scene.fogColor.b;
    }
    rec.exposure = ip.exposure;
    rec.contrast = ip.contrast;
    if (cc) {
      rec.cc0 = cc._globalHue;
      rec.cc1 = cc._globalDensity;
      rec.cc2 = cc._globalSaturation;
      rec.cc3 = cc._globalExposure;
      rec.cc4 = cc._highlightsHue;
      rec.cc5 = cc._highlightsDensity;
      rec.cc6 = cc._highlightsSaturation;
      rec.cc7 = cc._highlightsExposure;
      rec.cc8 = cc._midtonesHue;
      rec.cc9 = cc._midtonesDensity;
      rec.cc10 = cc._midtonesSaturation;
      rec.cc11 = cc._midtonesExposure;
      rec.cc12 = cc._shadowsHue;
      rec.cc13 = cc._shadowsDensity;
      rec.cc14 = cc._shadowsSaturation;
      rec.cc15 = cc._shadowsExposure;
    }
    rec.lightCount = lightCount;
    rec.receiveShadows = receiveShadows;
    if (cb) {
      rec.cbSupply = ctrl?.supply ?? NaN;
      rec.cbDark = ctrl?.darkRooms ?? NaN;
      rec.cbLow0 = low?.[0] ?? NaN;
      rec.cbLow1 = low?.[1] ?? NaN;
      rec.cbLow2 = low?.[2] ?? NaN;
      rec.cbUnlit = ctrl?.unlit ?? NaN;
      rec.cbDisplay = ctrl?.display ?? NaN;
      rec.cbW0 = cb.warm[0];
      rec.cbW1 = cb.warm[1];
      rec.cbW2 = cb.warm[2];
      rec.cbC0 = cb.cool[0];
      rec.cbC1 = cb.cool[1];
      rec.cbC2 = cb.cool[2];
    }
    if (pc) {
      rec.pcFloor = pc.floor;
      rec.pcWall = pc.wall;
      rec.pcWear = pc.wear;
    }
    if (pat) {
      rec.patA0 = pat.a[0];
      rec.patA1 = pat.a[1];
      rec.patA2 = pat.a[2];
      rec.patB0 = pat.b[0];
      rec.patB1 = pat.b[1];
      rec.patB2 = pat.b[2];
    }
  };

  const matchesStamp = (
    rec: SlotStamp,
    mat: PBRBaseMaterial,
    matAny: PbrMatInternal,
    mesh: AbstractMesh,
    effect: unknown,
    ubo: FastUbo,
    slotBuf: unknown,
    mc: FastMatCtx,
    lightCount: number,
    receiveShadows: boolean,
    plugins: LivePlugins,
  ): boolean => {
    const cam = scene.activeCamera!;
    const refl =
      matAny._reflectionTexture ??
      (scene.environmentTexture as PbrMatInternal["_reflectionTexture"]) ??
      null;
    const hex = mat.textureRepetitionHexTilingParams;
    const fogOn = !!(scene.fogEnabled && mesh.applyFog && scene.fogMode !== 0);
    const ip = matAny._imageProcessingConfiguration!;
    const cc = ip.colorCurvesEnabled ? (ip.colorCurves ?? null) : null;
    if (
      rec.effect !== effect ||
      rec.ubo !== ubo ||
      rec.slotBuf !== slotBuf ||
      rec.fastEpoch !== fastEpoch ||
      rec.passId !== engine.currentRenderPassId ||
      rec.mcUpdateId !== mc.updateId ||
      rec.lightCount !== lightCount ||
      rec.receiveShadows !== receiveShadows ||
      rec.fogOn !== fogOn ||
      rec.cc !== cc ||
      rec.refl !== refl ||
      rec.flags !== frameMaterialFlags() ||
      rec.mirrored !== !!scene._mirroredCameraPosition ||
      rec.camMinZ !== cam.minZ ||
      rec.camMaxZ !== cam.maxZ ||
      rec.ibl !== scene.iblIntensity ||
      rec.env !== scene.environmentIntensity ||
      rec.ambR !== scene.ambientColor.r ||
      rec.ambG !== scene.ambientColor.g ||
      rec.ambB !== scene.ambientColor.b ||
      rec.hex0 !== hex[0] ||
      rec.hex1 !== hex[1] ||
      rec.hex2 !== hex[2] ||
      rec.hex3 !== hex[3] ||
      rec.exposure !== ip.exposure ||
      rec.contrast !== ip.contrast
    )
      return false;
    if (refl) {
      if (
        rec.reflPoly !== (refl.sphericalPolynomial ?? null) ||
        rec.reflIrr !== (refl.irradianceTexture ?? null) ||
        rec.reflFlag !==
          (refl.getReflectionTextureMatrix
            ? refl.getReflectionTextureMatrix().updateFlag
            : -1) ||
        rec.reflLevel !== (refl.level ?? 0) ||
        rec.reflW !== (refl.getSize ? refl.getSize().width : 0)
      )
        return false;
    }
    if (fogOn) {
      if (
        rec.fogMode !== scene.fogMode ||
        rec.fogDensity !== scene.fogDensity ||
        rec.fogStart !== scene.fogStart ||
        rec.fogEnd !== scene.fogEnd ||
        rec.fogR !== scene.fogColor.r ||
        rec.fogG !== scene.fogColor.g ||
        rec.fogB !== scene.fogColor.b
      )
        return false;
    }
    if (cc) {
      if (
        rec.cc0 !== cc._globalHue ||
        rec.cc1 !== cc._globalDensity ||
        rec.cc2 !== cc._globalSaturation ||
        rec.cc3 !== cc._globalExposure ||
        rec.cc4 !== cc._highlightsHue ||
        rec.cc5 !== cc._highlightsDensity ||
        rec.cc6 !== cc._highlightsSaturation ||
        rec.cc7 !== cc._highlightsExposure ||
        rec.cc8 !== cc._midtonesHue ||
        rec.cc9 !== cc._midtonesDensity ||
        rec.cc10 !== cc._midtonesSaturation ||
        rec.cc11 !== cc._midtonesExposure ||
        rec.cc12 !== cc._shadowsHue ||
        rec.cc13 !== cc._shadowsDensity ||
        rec.cc14 !== cc._shadowsSaturation ||
        rec.cc15 !== cc._shadowsExposure
      )
        return false;
    }
    const cb = plugins.cb;
    if (cb) {
      const ctrl = cb.controls,
        low = ctrl?.low;
      if (
        rec.ctrlState !== ctrl?.state ||
        !Object.is(rec.cbSupply, ctrl?.supply ?? NaN) ||
        !Object.is(rec.cbDark, ctrl?.darkRooms ?? NaN) ||
        !Object.is(rec.cbLow0, low?.[0] ?? NaN) ||
        !Object.is(rec.cbLow1, low?.[1] ?? NaN) ||
        !Object.is(rec.cbLow2, low?.[2] ?? NaN) ||
        !Object.is(rec.cbUnlit, ctrl?.unlit ?? NaN) ||
        !Object.is(rec.cbDisplay, ctrl?.display ?? NaN) ||
        rec.cbW0 !== cb.warm[0] ||
        rec.cbW1 !== cb.warm[1] ||
        rec.cbW2 !== cb.warm[2] ||
        rec.cbC0 !== cb.cool[0] ||
        rec.cbC1 !== cb.cool[1] ||
        rec.cbC2 !== cb.cool[2]
      )
        return false;
    }
    const pc = plugins.pc?.finish;
    if (pc) {
      if (
        rec.pcFloor !== pc.floor ||
        rec.pcWall !== pc.wall ||
        rec.pcWear !== pc.wear
      )
        return false;
    }
    const pat = plugins.pp?.getPattern?.() ?? null;
    if (rec.pat !== pat) return false;
    if (pat) {
      if (
        rec.patA0 !== pat.a[0] ||
        rec.patA1 !== pat.a[1] ||
        rec.patA2 !== pat.a[2] ||
        rec.patB0 !== pat.b[0] ||
        rec.patB1 !== pat.b[1] ||
        rec.patB2 !== pat.b[2]
      )
        return false;
    }
    return true;
  };

  const attach = (material: Material) => {
    if (!enabled || !(material instanceof PBRBaseMaterial)) return;
    if (wrappedMats.has(material)) return;
    const matAny = material as unknown as PbrMatInternal;
    if (
      material.bindForSubMesh !== stockPbrBind ||
      matAny._forceGLSL ||
      !matAny._useUBO ||
      !matAny._uniformBuffer?._noUBO ||
      matAny._vertexPullingMetadata
    )
      return;
    const plugins = inspectPbrPlugins(material);
    if (!plugins) return;
    wrappedMats.add(material);

    material.bindForSubMesh = function fastBindForSubMesh(
      this: PBRBaseMaterial,
      world,
      mesh,
      subMesh,
    ) {
      const defines = subMesh.materialDefines as Record<string, unknown> | null;
      const effect = subMesh.effect as {
        _pipelineContext?: { uniformBuffer?: unknown };
      } | null;
      const uboRaw = effect?._pipelineContext?.uniformBuffer;

      const fallback = (record: boolean) => {
        const wrapped = wrappedUbos.get(uboRaw as FastUbo);
        if (wrapped) {
          wrapped.skip.owner = null;
          wrapped.skip.uploadShadow = false;
        }
        if (!record) {
          const prevDc = (
            subMesh._drawWrapper as unknown as { drawContext?: FastDrawCtx }
          )?.drawContext;
          if (prevDc) slotCache.delete(prevDc);
        }
        stockPbrBind.call(this, world, mesh, subMesh);
        if (!record || !defines || !effect || !isValidLeftOver(uboRaw)) return;
        const dw = subMesh._drawWrapper as unknown as {
          drawContext?: FastDrawCtx;
          materialContext?: FastMatCtx;
        };
        const dc = dw?.drawContext,
          mc = dw?.materialContext,
          cam = scene.activeCamera;
        if (!dc || !mc || mc !== matAny._materialContext || !cam) return;
        const renderId = scene.getRenderId();
        const receiveShadows = !!(mesh.receiveShadows && scene.shadowsEnabled);
        const lights = mesh.lightSources;
        const lightCount =
          scene.lightsEnabled && !matAny._disableLighting
            ? Math.min(lights.length, matAny._maxSimultaneousLights ?? 4)
            : 0;
        if (receiveShadows) {
          const offset = scene.floatingOriginOffset;
          for (let i = 0; i < lightCount && i < LIGHT_MATS.length; i++) {
            const light = lights[i] as unknown as FastLight;
            if (!light.shadowEnabled || light.needCube?.()) continue;
            const sg = (light.getShadowGenerator(cam) ??
              light.getShadowGenerator()) as
              | (object & {
                  _numCascades?: number;
                  useContactHardeningShadow?: boolean;
                })
              | null;
            if (
              !sg ||
              sg._numCascades !== undefined ||
              sg.useContactHardeningShadow
            )
              continue;
            const off = uboRaw._uniformLocations[LIGHT_MATS[i]];
            if (typeof off !== "number") continue;
            let snap = shadowSnaps.get(sg);
            if (!snap) {
              snap = {
                renderId: -1,
                lightBuf: null,
                shadowTexId: -1,
                fx: 0,
                fy: 0,
                fz: 0,
                matrix: new Float32Array(16),
              };
              shadowSnaps.set(sg, snap);
            }
            snap.renderId = renderId;
            snap.lightBuf = light._uniformBuffer?.getBuffer() ?? null;
            snap.shadowTexId = mc.textures[SHADOW_TEXS[i]]?.uniqueId ?? -1;
            snap.fx = offset.x;
            snap.fy = offset.y;
            snap.fz = offset.z;
            for (let k = 0; k < 16; k++)
              snap.matrix[k] = uboRaw._bufferData[off + k];
          }
        }
        const idx = uboRaw._slotByOwner.get(dc) ?? -1;
        if (idx >= 0 && uboRaw._slotFrameId[idx] === engine.frameId) {
          // Babylon's _updateOwnerKeyed diverts a second changed flush in the
          // same engine frame to a temporary slot, leaving owned slot `idx`
          // with the first draw's bytes. Discard the cached stamp so the next
          // frame runs stock bind and refreshes the owned slot.
          slotCache.delete(dc);
          return;
        }
        const slotBuf = idx >= 0 ? uboRaw._buffers[idx]?.[0] : null;
        let rec = slotCache.get(dc);
        if (!rec) {
          rec = {
            slotIdx: idx,
            effect: null,
            ubo: uboRaw,
            slotBuf: null,
            refl: null,
            reflPoly: null,
            reflIrr: null,
            pat: null,
            ctrlState: undefined,
            cc: null,
            fastEpoch: 0,
            passId: 0,
            mcUpdateId: 0,
            camMinZ: 0,
            camMaxZ: 0,
            mirrored: false,
            ibl: 0,
            env: 0,
            ambR: 0,
            ambG: 0,
            ambB: 0,
            hex0: 0,
            hex1: 0,
            hex2: 0,
            hex3: 0,
            flags: 0,
            reflFlag: -1,
            reflLevel: 0,
            reflW: 0,
            fogOn: false,
            fogMode: 0,
            fogDensity: 0,
            fogStart: 0,
            fogEnd: 0,
            fogR: 0,
            fogG: 0,
            fogB: 0,
            exposure: 0,
            contrast: 0,
            cc0: 0,
            cc1: 0,
            cc2: 0,
            cc3: 0,
            cc4: 0,
            cc5: 0,
            cc6: 0,
            cc7: 0,
            cc8: 0,
            cc9: 0,
            cc10: 0,
            cc11: 0,
            cc12: 0,
            cc13: 0,
            cc14: 0,
            cc15: 0,
            lightCount: 0,
            receiveShadows: false,
            cbSupply: NaN,
            cbDark: NaN,
            cbLow0: NaN,
            cbLow1: NaN,
            cbLow2: NaN,
            cbUnlit: NaN,
            cbDisplay: NaN,
            cbW0: 0,
            cbW1: 0,
            cbW2: 0,
            cbC0: 0,
            cbC1: 0,
            cbC2: 0,
            pcFloor: 0,
            pcWall: 0,
            pcWear: 0,
            patA0: 0,
            patA1: 0,
            patA2: 0,
            patB0: 0,
            patB1: 0,
            patB2: 0,
          };
          slotCache.set(dc, rec);
        }
        writeStamp(
          rec,
          idx,
          this,
          matAny,
          mesh,
          effect,
          uboRaw,
          slotBuf,
          mc,
          lightCount,
          receiveShadows,
          plugins,
        );
      };

      const camera = scene.activeCamera;
      const ip = matAny._imageProcessingConfiguration;
      if (
        !this.isFrozen ||
        !defines ||
        !effect ||
        !camera ||
        engine._snapshotRendering?.record ||
        engine.currentRenderPassId !== mainPassId() ||
        scene.prePassRenderer?.enabled ||
        scene.useOrderIndependentTransparency ||
        matAny._vertexPullingMetadata ||
        matAny._onBindObservable?.hasObservers() ||
        scene.clipPlane ||
        scene.clipPlane2 ||
        scene.clipPlane3 ||
        scene.clipPlane4 ||
        scene.clipPlane5 ||
        scene.clipPlane6 ||
        this.clipPlane ||
        this.clipPlane2 ||
        this.clipPlane3 ||
        this.clipPlane4 ||
        this.clipPlane5 ||
        this.clipPlane6 ||
        defines.OBJECTSPACE_NORMALMAP ||
        defines.NUM_MORPH_INFLUENCERS ||
        defines.BAKED_VERTEX_ANIMATION_TEXTURE ||
        defines.LOGARITHMICDEPTH ||
        defines.CLUSTLIGHT_BATCH ||
        (mesh.useBones && mesh.computeBonesUsingShaders && mesh.skeleton) ||
        matAny.subSurface?._isRefractionEnabled ||
        matAny.subSurface?._isTranslucencyEnabled ||
        matAny.subSurface?._isScatteringEnabled ||
        (matAny.pluginManager?._plugins?.length ?? 0) !== plugins.len ||
        !ip ||
        ip.vignetteEnabled ||
        ip.ditheringEnabled ||
        ip.colorGradingEnabled ||
        ip.whiteBalanceEnabled
      ) {
        fallback(false);
        return;
      }

      const dw = subMesh._drawWrapper as unknown as {
        _forceRebindOnNextCall?: boolean;
        drawContext?: FastDrawCtx;
        materialContext?: FastMatCtx;
      };
      const dc = dw?.drawContext,
        mc = dw?.materialContext;
      if (
        dw._forceRebindOnNextCall ||
        (ip.colorCurvesEnabled && ip.colorCurves?._dirty) ||
        !dc ||
        !mc ||
        mc !== matAny._materialContext ||
        mc.isDirty ||
        mc.forceBindGroupCreation ||
        !isValidLeftOver(uboRaw)
      ) {
        fallback(true);
        return;
      }
      const slotIdx = uboRaw._slotByOwner.get(dc);
      const rec = slotCache.get(dc);
      const slotPair = slotIdx !== undefined ? uboRaw._buffers[slotIdx] : null;
      if (!rec || slotIdx === undefined || !slotPair?.[0] || !slotPair[1]) {
        fallback(true);
        return;
      }
      if (rec.slotIdx === -1) {
        rec.slotIdx = slotIdx;
        rec.slotBuf = slotPair[0];
      }
      const lights = mesh.lightSources;
      const lightCount =
        scene.lightsEnabled && !matAny._disableLighting
          ? Math.min(lights.length, matAny._maxSimultaneousLights ?? 4)
          : 0;
      const receiveShadows = !!(mesh.receiveShadows && scene.shadowsEnabled);
      if (
        rec.slotIdx !== slotIdx ||
        lightCount > LIGHT_UBOS.length ||
        !matchesStamp(
          rec,
          this,
          matAny,
          mesh,
          effect,
          uboRaw,
          slotPair[0],
          mc,
          lightCount,
          receiveShadows,
          plugins,
        )
      ) {
        fallback(true);
        return;
      }

      const renderId = scene.getRenderId();
      const useSpecular = !!defines.SPECULARTERM;
      const slotShadow = slotPair[1];
      const offset = scene.floatingOriginOffset;
      let uploadShadow = false;
      for (let i = 0; i < lightCount; i++) {
        const light = lights[i] as unknown as FastLight;
        if (
          !light._uniformBuffer?.useUbo ||
          light.projectionTexture ||
          light.iesProfileTexture ||
          light.getTypeID() > 3
        ) {
          fallback(true);
          return;
        }
        const sg =
          receiveShadows && light.shadowEnabled
            ? ((light.getShadowGenerator(camera) ??
                light.getShadowGenerator()) as
                | (object & {
                    _numCascades?: number;
                    useContactHardeningShadow?: boolean;
                  })
                | null)
            : null;
        if (sg) {
          if (
            light.needCube?.() ||
            sg._numCascades !== undefined ||
            sg.useContactHardeningShadow
          ) {
            fallback(true);
            return;
          }
          const snap = shadowSnaps.get(sg);
          if (
            !snap ||
            snap.renderId !== renderId ||
            snap.fx !== offset.x ||
            snap.fy !== offset.y ||
            snap.fz !== offset.z ||
            light._renderId !== renderId ||
            light._lastUseSpecular !== useSpecular ||
            !snap.lightBuf ||
            mc.textures[SHADOW_TEXS[i]]?.uniqueId !== snap.shadowTexId
          ) {
            fallback(true);
            return;
          }
          const off = uboRaw._uniformLocations[LIGHT_MATS[i]];
          if (typeof off !== "number") {
            fallback(true);
            return;
          }
          let diff = false;
          for (let k = 0; k < 16; k++)
            if (slotShadow[off + k] !== snap.matrix[k]) {
              diff = true;
              break;
            }
          if (diff) {
            if (uboRaw._slotFrameId[slotIdx] === engine.frameId) {
              fallback(true);
              return;
            }
            for (let k = 0; k < 16; k++) slotShadow[off + k] = snap.matrix[k];
            uploadShadow = true;
          }
        }
      }

      const genBefore = uboRaw._dataGeneration;
      matAny._activeEffect = effect;
      mesh.getMeshUniformBuffer().bindToEffect(effect as never, "Mesh");
      mesh.transferToEffect(world);
      this._uniformBuffer.bindToEffect(effect as never, "Material");
      matAny._needToBindSceneUbo = true;
      for (let i = 0; i < lightCount; i++) {
        const light = lights[i] as unknown as FastLight;
        if (
          light._renderId === renderId &&
          light._lastUseSpecular === useSpecular
        ) {
          const buf = light._uniformBuffer?.getBuffer();
          const name = LIGHT_UBOS[i];
          if (dc.buffers[name] !== buf) {
            if (!buf) {
              fallback(true);
              return;
            }
            dc.setBuffer(name, buf);
          }
        } else {
          light._bindLight(i, scene, effect, useSpecular, false);
        }
      }
      if (uboRaw._dataGeneration !== genBefore) {
        fallback(true);
        return;
      }
      matAny._afterBind(mesh, effect, subMesh);
      const skip = ensureWrappedUbo(uboRaw);
      skip.owner = dc;
      skip.gen = uboRaw._dataGeneration;
      skip.uploadShadow = uploadShadow;
    };
  };

  const detach = (material: Material) => {
    if (material instanceof PBRBaseMaterial && wrappedMats.delete(material))
      delete (material as { bindForSubMesh?: unknown }).bindForSubMesh;
  };

  return {
    enabled,
    attach,
    detach,
    invalidate: () => {
      fastEpoch++;
    },
    dispose: () => {
      if (obsLost) engine.onContextLostObservable?.remove(obsLost);
      if (obsRestored) engine.onContextRestoredObservable?.remove(obsRestored);
      for (const m of wrappedMats)
        delete (m as { bindForSubMesh?: unknown }).bindForSubMesh;
      wrappedMats.clear();
      resetOnContext();
    },
  };
}

/** Babylon's stock freeze and unfreeze each call markDirty(false), which walks
 * every submesh of the scene. Do the same pass once for the whole group. Check
 * the actual material and context of each render pass, including hidden uses. */
function setFrozen(scene: Scene, changes: Set<Material>, frozen: boolean) {
  if (!changes.size) return;
  const method = frozen ? "freeze" : "unfreeze";
  for (const material of changes) {
    if (
      changes.size === 1 ||
      material[method] !== Material.prototype[method] ||
      material.markDirty !== Material.prototype.markDirty ||
      material.getScene() !== scene
    ) {
      changes.delete(material);
      material[method]();
    }
  }
  if (!changes.size) return;
  for (const mesh of scene.meshes) {
    if (!mesh.subMeshes) continue;
    for (const sub of mesh.subMeshes) {
      const wrappers = sub._drawWrappers;
      for (let pass = 0; pass < wrappers.length; pass++) {
        const wrapper = wrappers[pass];
        if (!wrapper) continue;
        const material = sub.getMaterial(true, pass);
        if (
          material &&
          changes.has(material) &&
          material._materialContext === wrapper.materialContext
        ) {
          wrapper._wasPreviouslyReady = false;
          wrapper._wasPreviouslyUsingInstances = null;
          wrapper._forceRebindOnNextCall = false;
        }
      }
    }
  }
  for (const material of changes) material.checkReadyOnlyOnce = frozen;
  changes.clear();
}
function isAnimatedTex(tex: unknown): boolean {
  if (!tex || typeof tex !== "object") return false;
  const t = tex as { animations?: unknown[]; getClassName?: () => string };
  return (
    (Array.isArray(t.animations) && t.animations.length > 0) ||
    t.getClassName?.() === "VideoTexture"
  );
}
function hasAnimatedTexture(
  material: StandardMaterial | PBRBaseMaterial,
): boolean {
  if (
    material instanceof PBRBaseMaterial &&
    material.getActiveTextures === stockPbrTextures
  ) {
    const p = material as PBRBaseMaterial & Record<string, unknown>;
    return (
      isAnimatedTex(p._albedoTexture) ||
      isAnimatedTex(p._ambientTexture) ||
      isAnimatedTex(p._opacityTexture) ||
      isAnimatedTex(p._reflectionTexture) ||
      isAnimatedTex(p._emissiveTexture) ||
      isAnimatedTex(p._reflectivityTexture) ||
      isAnimatedTex(p._metallicTexture) ||
      isAnimatedTex(p._microSurfaceTexture) ||
      isAnimatedTex(p._bumpTexture) ||
      isAnimatedTex(p._lightmapTexture) ||
      isAnimatedTex(p._refractionTexture)
    );
  }
  if (
    material instanceof StandardMaterial &&
    material.getActiveTextures === stockStdTextures
  ) {
    return (
      isAnimatedTex(material.diffuseTexture) ||
      isAnimatedTex(material.ambientTexture) ||
      isAnimatedTex(material.opacityTexture) ||
      isAnimatedTex(material.reflectionTexture) ||
      isAnimatedTex(material.emissiveTexture) ||
      isAnimatedTex(material.specularTexture) ||
      isAnimatedTex(material.bumpTexture) ||
      isAnimatedTex(material.lightmapTexture) ||
      isAnimatedTex(material.refractionTexture)
    );
  }
  const textures = material.getActiveTextures();
  for (let i = 0; i < textures.length; i++) {
    if (isAnimatedTex(textures[i])) return true;
  }
  return false;
}

const HIDDEN_EVERY = 8;

/** Freeze only fully compiled static material uses. A material shared with any
 * animated, switchable or unclassified use remains live. Geometry is untouched. */
export function createStaticMaterialFreeze(
  scene: Scene,
  skipUndrawn: () => boolean = () => true,
  materialUses: () => readonly AbstractMesh[] = () => scene.meshes,
  materialUseScan?: (hidden: boolean) => MaterialUseScan | undefined,
) {
  type FreezeEntry = {
    material: Material;
    supported: boolean;
    epoch: number;
    eligible: boolean;
    ready: boolean;
    used: boolean;
    dirty: boolean;
    owned: boolean;
    disableLighting: boolean;
    maxLights: number | undefined;
    bindings: Set<SubMesh>;
    hasLights: boolean;
    hasFrameLights: boolean;
    multiLight: boolean;
    lights: Light[];
    lightMeshes: Set<Mesh>;
    guardedMeshes: Map<Mesh, Observer<Mesh>>;
    boundRenderId: number;
    boundCount: number;
    boundLights: Light[];
  };
  type SteadyVisibleUse = {
    mesh: AbstractMesh;
    parent: Node | null;
    isInst: boolean;
    layerMask: number;
    subCount: number;
    meshMat: Material | null;
    isMultiMat: boolean;
    firstMat: Material | null;
    mutable: unknown;
    role: unknown;
    staticMat: unknown;
    lightCount: number;
    lights: Light[];
  };
  const alwaysBindsUniformBuffers =
    !!scene.getEngine()._features?.needToAlwaysBindUniformBuffers;
  const webGpuFastBind = createWebGpuFrozenPbrBinder(scene);
  const entries = new Map<Material, FreezeEntry>();
  const entryList: FreezeEntry[] = [];
  const parentEnabled = new Map<unknown, boolean>();
  let epoch = 0,
    disposed = false;
  let sceneGraphDirty = true;
  let steadyValid = false;
  let steadySkipHidden = true;
  let steadyPbrRev = -1;
  let steadyMeshLen = -1;
  let steadyMatLen = -1;
  let steadyLightLen = -1;
  const steadyVisible: SteadyVisibleUse[] = [];
  let steadyVisibleCount = 0;
  const steadyDisabledParents: Node[] = [];
  const steadyStandaloneHidden: AbstractMesh[] = [];
  const isolateLive =
    new URLSearchParams(globalThis.location?.search).get("steadyMaterials") !==
    "0";
  const markGraphDirty = () => {
    sceneGraphDirty = true;
    steadyValid = false;
  };
  const obsNewMesh = scene.onNewMeshAddedObservable.add(markGraphDirty);
  const obsRemMesh = scene.onMeshRemovedObservable.add(markGraphDirty);
  const obsNewMat = scene.onNewMaterialAddedObservable.add(markGraphDirty);
  const obsRemMat = scene.onMaterialRemovedObservable.add(markGraphDirty);
  const obsNewLight = scene.onNewLightAddedObservable.add(markGraphDirty);
  const obsRemLight = scene.onLightRemovedObservable.add(markGraphDirty);
  const clearLightGuards = (entry: FreezeEntry) => {
    if (!entry.guardedMeshes.size) return;
    for (const [mesh, obs] of entry.guardedMeshes)
      if (!mesh.isDisposed()) mesh.onBeforeBindObservable.remove(obs);
    entry.guardedMeshes.clear();
    entry.boundRenderId = -1;
    entry.boundCount = -1;
    entry.boundLights.length = 0;
  };
  const syncLightGuards = (entry: FreezeEntry) => {
    if (
      alwaysBindsUniformBuffers ||
      !entry.eligible ||
      !entry.used ||
      !entry.multiLight ||
      entry.disableLighting
    ) {
      clearLightGuards(entry);
      return;
    }
    for (const [mesh, obs] of entry.guardedMeshes) {
      if (mesh.isDisposed() || !entry.lightMeshes.has(mesh)) {
        if (!mesh.isDisposed()) mesh.onBeforeBindObservable.remove(obs);
        entry.guardedMeshes.delete(mesh);
      }
    }
    const material = entry.material;
    for (const mesh of entry.lightMeshes) {
      if (entry.guardedMeshes.has(mesh) || mesh.isDisposed()) continue;
      // On WebGL2, adjacent draws of one frozen material with the same effect
      // skip BindLights when scene._cachedMaterial stays set. Resetting the
      // cached material only on an actual light-list switch forces BindLights
      // without setting _forceRebindOnNextCall, so the material UBO stays
      // frozen and untouched.
      const obs = mesh.onBeforeBindObservable.add((boundMesh) => {
        if (!material.isFrozen || !scene.lightsEnabled || entry.disableLighting)
          return;
        const currentLights = boundMesh.lightSources;
        const count = effectiveLightCount(
          currentLights.length,
          entry.maxLights,
        );
        const renderId = scene.getRenderId();
        if (
          scene.getCachedMaterial() === material &&
          (entry.boundRenderId !== renderId ||
            entry.boundCount !== count ||
            !samePrefix(entry.boundLights, currentLights, count))
        ) {
          scene.resetCachedMaterial();
        }
        entry.boundRenderId = renderId;
        entry.boundCount = count;
        entry.boundLights.length = count;
        for (let i = 0; i < count; i++) entry.boundLights[i] = currentLights[i];
      });
      entry.guardedMeshes.set(mesh, obs);
    }
  };
  const captureSteadyHidden = () => {
    steadyDisabledParents.length = 0;
    steadyStandaloneHidden.length = 0;
    const seenDisabled = new Set<Node>();
    const all = scene.meshes;
    for (let i = 0; i < all.length; i++) {
      const m = all[i];
      if (m.layerMask !== 0 && m.isVisible && m.visibility > 0 && m.isEnabled())
        continue;
      let disabledAncestor: Node | null = null;
      for (let p = m.parent; p; p = p.parent) {
        if (!p.isEnabled(false)) disabledAncestor = p;
      }
      if (disabledAncestor) {
        if (!seenDisabled.has(disabledAncestor)) {
          seenDisabled.add(disabledAncestor);
          steadyDisabledParents.push(disabledAncestor);
        }
      } else {
        steadyStandaloneHidden.push(m);
      }
    }
  };
  let steadyLastParent: Node | null = null;
  let steadyLastParentEn = true;
  const isSteadyParentEnabled = (p: Node | null): boolean => {
    if (!p) return true;
    if (p === steadyLastParent) return steadyLastParentEn;
    let cached = parentEnabled.get(p);
    if (cached === undefined) {
      cached = p.isEnabled();
      parentEnabled.set(p, cached);
    }
    steadyLastParent = p;
    steadyLastParentEn = cached;
    return cached;
  };
  // Fixed reason names only. The first failed guard accounts for one rescan.
  const steadyMiss = (skipHidden: boolean, pbrRev: number) => {
    if (sceneGraphDirty) return "sceneGraph";
    if (!steadyValid) return "noSnapshot";
    if (pendingFreeze.length > 0) return "pendingFreeze";
    if (skipHidden !== steadySkipHidden) return "hiddenPolicy";
    if (pbrRev !== steadyPbrRev) return "lightRevision";
    if (scene.meshes.length !== steadyMeshLen) return "meshCount";
    if (scene.materials.length !== steadyMatLen) return "materialCount";
    if (scene.lights.length !== steadyLightLen) return "lightCount";
    for (let i = 0; i < steadyDisabledParents.length; i++) {
      const p = steadyDisabledParents[i];
      if (p.isDisposed() || p.isEnabled(false)) return "hiddenParent";
    }
    if (parentEnabled.size > 0) parentEnabled.clear();
    steadyLastParent = null;
    steadyLastParentEn = true;
    for (let i = 0; i < steadyStandaloneHidden.length; i++) {
      const m = steadyStandaloneHidden[i];
      if (
        m.isDisposed() ||
        (m.layerMask !== 0 &&
          m.isVisible &&
          m.visibility > 0 &&
          m.isEnabled(false) &&
          isSteadyParentEnabled(m.parent))
      )
        return "hiddenMesh";
    }
    for (let i = 0; i < steadyVisibleCount; i++) {
      const s = steadyVisible[i];
      const m = s.mesh;
      const meta = m.metadata;
      if (
        m.isDisposed() ||
        m.parent !== s.parent ||
        m.layerMask !== s.layerMask ||
        !m.isVisible ||
        m.visibility <= 0 ||
        !m.isEnabled(false) ||
        !isSteadyParentEnabled(s.parent) ||
        (meta ? meta.mutableMaterial : undefined) !== s.mutable ||
        (meta ? meta.role : undefined) !== s.role ||
        (meta ? meta.staticMaterial : undefined) !== s.staticMat
      )
        return "visibleMesh";
      const subs = m.subMeshes;
      const subCount = subs ? subs.length : 0;
      if (subCount !== s.subCount) return "subMeshCount";
      if (subCount > 0) {
        if (m.material !== s.meshMat || s.isMultiMat || !s.meshMat) {
          if (subs[0].getMaterial() !== s.firstMat) return "material";
        }
      }
      const lights = m.lightSources;
      if (
        lights.length !== s.lightCount ||
        !samePrefix(s.lights, lights, s.lightCount)
      )
        return "lightList";
      const isInst = s.isInst;
      for (let si = 0; si < subCount; si++) {
        const sub = subs[si];
        const binding = isInst
          ? ((m as InstancedMesh).sourceMesh.subMeshes[sub._id] ?? sub)
          : sub;
        const wrappers = binding._drawWrappers;
        for (let w = 0; w < wrappers.length; w++) {
          const wrapper = wrappers[w];
          if (
            wrapper?.defines &&
            typeof wrapper.defines !== "string" &&
            wrapper.defines.isDirty
          ) {
            if (!isolateLive) return "dirtyShader";
            // A live shader can change on every draw. Its material cannot
            // freeze, so rechecking all other materials would change nothing.
            const mat = sub.getMaterial();
            if (mat && entries.get(mat)?.eligible === false) continue;
            // A pass waiting off camera already spent a frame unfrozen.
            // Keep the forced first bind armed until Babylon draws it.
            // All instances of the same source visit the same wrapper.
            // An earlier instance may already have advanced it this frame.
            const last = waiting.get(wrapper);
            if (
              (last === epoch - 1 || last === epoch) &&
              !wrapper._wasPreviouslyReady &&
              wrapper._forceRebindOnNextCall
            ) {
              waiting.set(wrapper, epoch);
              continue;
            }
            return isInst ? "dirtyInstanceShader" : "dirtyShader";
          }
        }
      }
    }
    for (let i = 0; i < entryList.length; i++) {
      const e = entryList[i];
      const mat = e.material;
      if (e.owned) {
        if (
          !mat.isFrozen ||
          mat.metadata?.mutableMaterial ||
          mat.animations?.length
        )
          return "lostFreeze";
      } else if (e.eligible && e.used && e.ready && !e.dirty) {
        return "readyToFreeze";
      } else if (mat.metadata?.rests === true && !mat.isFrozen) {
        return "restingMaterial";
      }
    }
    return undefined;
  };
  const pendingFreeze: FreezeEntry[] = [];
  /** Materials that a hidden, live use keeps from freezing. Such uses are many and hardly ever change, so
   * they are looked at in every eighth frame and when the scene has another number of meshes. A use in
   * view is asked in every frame. */
  const vetoed = new Set<Material>();
  let meshesThen = -1;
  const changes = new Set<Material>();
  /** Passes of a use that still wait for their shader state, and the picture that last found them so. */
  const waiting = new WeakMap<DrawWrapper, number>();
  let sceneValuesInit = false;
  let prevLightsEnabled = false;
  let prevShadowsEnabled = false;
  let prevTexturesEnabled = false;
  let prevEnvIntensity = NaN;
  let prevEnvTexture: unknown = undefined;
  let prevAmbientR = NaN;
  let prevAmbientG = NaN;
  let prevAmbientB = NaN;
  const invalidate = () => {
    markGraphDirty();
    webGpuFastBind.invalidate();
    for (const entry of entryList) {
      clearLightGuards(entry);
      if (entry.owned) {
        webGpuFastBind.detach(entry.material);
        changes.add(entry.material);
        entry.owned = false;
      }
    }
    setFrozen(scene, changes, false);
    for (const entry of entryList) {
      // AssetContainer prototypes can be outside scene.meshes. Babylon's global
      // material dirty scan then visits instances, but their effects live here.
      for (const binding of entry.bindings)
        for (const wrapper of binding._drawWrappers)
          if (wrapper) {
            if (wrapper.defines && typeof wrapper.defines !== "string")
              wrapper.defines.markAllAsDirty();
            wrapper._wasPreviouslyReady = false;
            wrapper._forceRebindOnNextCall = true;
          }
    }
  };
  const before = scene.onBeforeRenderObservable.add(() => {
    epoch++;
    const lightsEnabled = scene.lightsEnabled;
    const shadowsEnabled = scene.shadowsEnabled;
    const texturesEnabled = scene.texturesEnabled;
    const envIntensity = scene.environmentIntensity;
    const envTexture = scene.environmentTexture;
    const ambientR = scene.ambientColor.r;
    const ambientG = scene.ambientColor.g;
    const ambientB = scene.ambientColor.b;
    if (
      !sceneValuesInit ||
      !Object.is(lightsEnabled, prevLightsEnabled) ||
      !Object.is(shadowsEnabled, prevShadowsEnabled) ||
      !Object.is(texturesEnabled, prevTexturesEnabled) ||
      !Object.is(envIntensity, prevEnvIntensity) ||
      !Object.is(envTexture, prevEnvTexture) ||
      !Object.is(ambientR, prevAmbientR) ||
      !Object.is(ambientG, prevAmbientG) ||
      !Object.is(ambientB, prevAmbientB)
    ) {
      invalidate();
      sceneValuesInit = true;
      prevLightsEnabled = lightsEnabled;
      prevShadowsEnabled = shadowsEnabled;
      prevTexturesEnabled = texturesEnabled;
      prevEnvIntensity = envIntensity;
      prevEnvTexture = envTexture;
      prevAmbientR = ambientR;
      prevAmbientG = ambientG;
      prevAmbientB = ambientB;
    }
    const hiddenToo =
      epoch % HIDDEN_EVERY === 1 || meshesThen !== scene.meshes.length;
    meshesThen = scene.meshes.length;
    const skipHidden = skipUndrawn();
    const pbrRev = pbrLightRevision(scene);
    const counts = materialScanWork.get(scene);
    if (hiddenToo) {
      if (counts) counts.hiddenAudits++;
    } else {
      const miss = materialUseScan
        ? steadyMiss(skipHidden, pbrRev)
        : "scanDisabled";
      if (!miss) {
        if (counts) counts.steady++;
        return;
      }
      if (counts) {
        counts.rescans++;
        counts.reasons[miss] = (counts.reasons[miss] ?? 0) + 1;
      }
    }
    const scan = materialUseScan?.(hiddenToo);
    if (hiddenToo) vetoed.clear();
    const uses = scan ? scan.meshes : materialUses();
    const useCount = scan ? scan.length : uses.length;
    const recordSteady = !!scan;
    if (recordSteady) steadyVisibleCount = 0;
    if (!scan && parentEnabled.size > 0) parentEnabled.clear();
    let lastParent: unknown = null;
    let lastParentEnabled = true;
    for (let m = 0; m < useCount; m++) {
      const mesh = uses[m];
      let eligible: boolean;
      let visible: boolean;
      if (scan) {
        eligible = scan.eligible[m];
        visible = scan.visible[m];
      } else {
        eligible = isStaticMaterialUse(mesh);
        visible = false;
        if (mesh.isVisible && mesh.visibility > 0 && mesh.isEnabled(false)) {
          const parent = mesh.parent;
          if (!parent) {
            visible = true;
          } else if (parent === lastParent) {
            visible = lastParentEnabled;
          } else {
            let cached = parentEnabled.get(parent);
            if (cached === undefined) {
              cached = parent.isEnabled();
              parentEnabled.set(parent, cached);
            }
            lastParent = parent;
            lastParentEnabled = cached;
            visible = cached;
          }
        }
      }
      // Static hidden banks have no binding to prepare. Keep exceptional hidden
      // uses in the veto scan: their animation can mutate a shared material.
      if (eligible && !visible && skipHidden) continue;
      const subMeshes = mesh.subMeshes;
      if (!subMeshes || !subMeshes.length) continue;
      if (scan && !visible) {
        for (let s = 0; s < subMeshes.length; s++) {
          const material = subMeshes[s].getMaterial();
          if (material && !restsAlways(material)) vetoed.add(material);
        }
        continue;
      }
      const isInstance =
        mesh.constructor !== Mesh && mesh instanceof InstancedMesh;
      if (recordSteady && visible) {
        const lights = mesh.lightSources;
        const lightCount = lights.length;
        const meshMat = mesh.material;
        const isMultiMat = meshMat instanceof MultiMaterial;
        const firstMat = subMeshes[0].getMaterial();
        let slot = steadyVisible[steadyVisibleCount];
        if (!slot) {
          slot = {
            mesh,
            parent: mesh.parent,
            isInst: isInstance,
            layerMask: mesh.layerMask,
            subCount: subMeshes.length,
            meshMat,
            isMultiMat,
            firstMat,
            mutable: mesh.metadata?.mutableMaterial,
            role: mesh.metadata?.role,
            staticMat: mesh.metadata?.staticMaterial,
            lightCount,
            lights: lights.slice(),
          };
          steadyVisible[steadyVisibleCount] = slot;
        } else {
          const meta = mesh.metadata;
          slot.mesh = mesh;
          slot.parent = mesh.parent;
          slot.isInst = isInstance;
          slot.layerMask = mesh.layerMask;
          slot.subCount = subMeshes.length;
          slot.meshMat = meshMat;
          slot.isMultiMat = isMultiMat;
          slot.firstMat = firstMat;
          slot.mutable = meta ? meta.mutableMaterial : undefined;
          slot.role = meta ? meta.role : undefined;
          slot.staticMat = meta ? meta.staticMaterial : undefined;
          slot.lightCount = lightCount;
          slot.lights.length = lightCount;
          for (let li = 0; li < lightCount; li++) slot.lights[li] = lights[li];
        }
        steadyVisibleCount++;
      }
      for (let s = 0; s < subMeshes.length; s++) {
        const sub = subMeshes[s];
        const material = sub.getMaterial();
        if (!material) continue;
        const still = eligible || restsAlways(material);
        let entry = entries.get(material);
        if (!entry) {
          entry = {
            material,
            supported:
              material instanceof StandardMaterial ||
              material instanceof PBRBaseMaterial,
            epoch: 0,
            eligible: true,
            ready: true,
            used: false,
            dirty: false,
            owned: false,
            disableLighting: false,
            maxLights: undefined,
            bindings: new Set(),
            hasLights: false,
            hasFrameLights: false,
            multiLight: false,
            lights: [],
            lightMeshes: new Set(),
            guardedMeshes: new Map(),
            boundRenderId: -1,
            boundCount: -1,
            boundLights: [],
          };
          entries.set(material, entry);
          entryList.push(entry);
        }
        if (entry.epoch !== epoch) {
          entry.epoch = epoch;
          entry.ready = false;
          entry.used = false;
          entry.dirty = false;
          entry.multiLight = false;
          if (entry.bindings.size > 0) entry.bindings.clear();
          if (entry.lightMeshes.size > 0) entry.lightMeshes.clear();
          entry.hasFrameLights = false;
          let elig =
            still &&
            entry.supported &&
            !material.animations?.length &&
            !material.metadata?.mutableMaterial;
          if (elig && !(entry.owned && material.isFrozen)) {
            elig = !hasAnimatedTexture(
              material as StandardMaterial | PBRBaseMaterial,
            );
          }
          entry.eligible = elig;
          if (elig) {
            const lit = material as Material & {
              maxSimultaneousLights?: number;
              disableLighting?: boolean;
            };
            entry.disableLighting = !!lit.disableLighting;
            entry.maxLights = entry.disableLighting
              ? 0
              : lit.maxSimultaneousLights;
          }
        } else if (!still) {
          entry.eligible = false;
        }
        const binding = isInstance
          ? (mesh.sourceMesh.subMeshes[sub._id] ?? sub)
          : sub;
        if (isInstance) entry.bindings.add(binding);
        if (!entry.eligible) continue;
        if (visible) {
          const currentLights = mesh.lightSources;
          const count =
            lightsEnabled && !entry.disableLighting
              ? effectiveLightCount(currentLights.length, entry.maxLights)
              : 0;
          const boundMesh = isInstance
            ? mesh.sourceMesh
            : mesh instanceof Mesh
              ? mesh
              : undefined;
          if (!entry.hasFrameLights) {
            entry.hasFrameLights = true;
            if (!alwaysBindsUniformBuffers && boundMesh)
              entry.lightMeshes.add(boundMesh);
            // On WebGL2, if a single shared use's light list changes without
            // dirtying defines, release the previous cached light UBO once.
            if (
              !entry.hasLights ||
              !samePrefix(entry.lights, currentLights, count)
            ) {
              if (
                !alwaysBindsUniformBuffers &&
                entry.owned &&
                entry.hasLights
              ) {
                changes.add(material);
                entry.owned = false;
              }
              entry.lights.length = count;
              for (let i = 0; i < count; i++)
                entry.lights[i] = currentLights[i];
              entry.hasLights = true;
            }
          } else {
            if (!alwaysBindsUniformBuffers && boundMesh)
              entry.lightMeshes.add(boundMesh);
            if (!samePrefix(entry.lights, currentLights, count)) {
              entry.multiLight = true;
            }
          }
          entry.used = true;
          // A new/off-screen copy has no ready draw wrapper yet. Babylon still
          // compiles that first use while the shared material is frozen.
          if (!entry.ready) entry.ready = !!binding.effect?.isReady();
          const wrappers = binding._drawWrappers;
          for (let w = 0; w < wrappers.length; w++) {
            const wrapper = wrappers[w];
            if (
              !wrapper?.defines ||
              typeof wrapper.defines === "string" ||
              !wrapper.defines.isDirty
            )
              continue;
            const found = waiting.get(wrapper);
            // Instances share the passes of their owner.
            if (found === epoch) continue;
            waiting.set(wrapper, epoch);
            // One picture with the paint awake puts every drawn use right. Who
            // still waits was not in it: a door outside the picture. It must
            // not keep all others awake, and does its own work when it is drawn.
            if (found === epoch - 1) {
              wrapper._wasPreviouslyReady = false;
              wrapper._forceRebindOnNextCall = true;
            } else entry.dirty = true;
          }
        }
      }
    }
    pendingFreeze.length = 0;
    let write = 0;
    for (let i = 0; i < entryList.length; i++) {
      const entry = entryList[i];
      const material = entry.material;
      if (vetoed.has(material)) entry.eligible = false;
      if (entry.owned && !material.isFrozen) {
        webGpuFastBind.detach(material);
        entry.owned = false;
      }
      if (
        entry.owned &&
        (entry.epoch !== epoch ||
          !entry.eligible ||
          !entry.ready ||
          entry.dirty)
      ) {
        webGpuFastBind.detach(material);
        changes.add(material);
        entry.owned = false;
      }
      if (entry.epoch !== epoch) {
        clearLightGuards(entry);
        entry.lights.length = 0;
        entries.delete(material);
      } else {
        syncLightGuards(entry);
        entryList[write++] = entry;
        if (
          entry.eligible &&
          entry.used &&
          entry.ready &&
          !entry.owned &&
          (!material.isFrozen || changes.has(material)) &&
          !entry.dirty
        ) {
          pendingFreeze.push(entry);
        }
      }
    }
    entryList.length = write;
    const hadUnfreezes = changes.size > 0;
    setFrozen(scene, changes, false);
    if (recordSteady && !hadUnfreezes && pendingFreeze.length === 0) {
      if (hiddenToo || sceneGraphDirty || !steadyValid) captureSteadyHidden();
      sceneGraphDirty = false;
      steadySkipHidden = skipHidden;
      steadyPbrRev = pbrRev;
      steadyMeshLen = scene.meshes.length;
      steadyMatLen = scene.materials.length;
      steadyLightLen = scene.lights.length;
      steadyValid = true;
    } else {
      steadyValid = false;
    }
  });
  const after = scene.onAfterRenderObservable.add(() => {
    for (let i = 0; i < pendingFreeze.length; i++) {
      const entry = pendingFreeze[i];
      const material = entry.material;
      if (
        entry.eligible &&
        entry.used &&
        entry.ready &&
        !entry.owned &&
        !material.isFrozen &&
        // Dirty uses need one normal frame to rebuild their shader state first.
        !entry.dirty
      ) {
        changes.add(material);
        entry.owned = true;
      }
    }
    for (const material of changes) webGpuFastBind.attach(material);
    setFrozen(scene, changes, true);
    pendingFreeze.length = 0;
  });
  const owner = { invalidate };
  owners.set(scene, owner);
  return {
    prepare() {
      scene.onBeforeRenderObservable.makeObserverBottomPriority(before);
    },
    invalidate,
    dispose() {
      if (disposed) return;
      disposed = true;
      invalidate();
      webGpuFastBind.dispose();
      scene.onBeforeRenderObservable.remove(before);
      scene.onAfterRenderObservable.remove(after);
      scene.onNewMeshAddedObservable.remove(obsNewMesh);
      scene.onMeshRemovedObservable.remove(obsRemMesh);
      scene.onNewMaterialAddedObservable.remove(obsNewMat);
      scene.onMaterialRemovedObservable.remove(obsRemMat);
      scene.onNewLightAddedObservable.remove(obsNewLight);
      scene.onLightRemovedObservable.remove(obsRemLight);
      for (let i = 0; i < entryList.length; i++) {
        clearLightGuards(entryList[i]);
        entryList[i].lights.length = 0;
      }
      entryList.length = 0;
      entries.clear();
      parentEnabled.clear();
      steadyVisibleCount = 0;
      steadyVisible.length = 0;
      steadyDisabledParents.length = 0;
      steadyStandaloneHidden.length = 0;
      if (owners.get(scene) === owner) owners.delete(scene);
    },
  };
}
