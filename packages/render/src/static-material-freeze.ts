import { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Observable } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { Material } from "@babylonjs/core/Materials/material";
import { Constants } from "@babylonjs/core/Engines/constants";
import { MaterialFlags } from "@babylonjs/core/Materials/materialFlags";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { DrawWrapper } from "@babylonjs/core/Materials/drawWrapper";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { PBRBaseMaterial } from "@babylonjs/core/Materials/PBR/pbrBaseMaterial";
import type { Light } from "@babylonjs/core/Lights/light";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { materialScanWork } from "./interface-work";
import { createKeptDraws, type KeptDraws, type ShortWay } from "./kept-draws";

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
const stockStdBind = StandardMaterial.prototype.bindForSubMesh;
/** The paints whose numbers the short way knows. */
type LitPaint = PBRBaseMaterial | StandardMaterial;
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
  // Their pictures and colours are given when the plugin is made and stay.
  "SurfacePlugin",
  "FreightPaint",
  "HullPlacementPaint",
  // It sends its pictures to a piece that shows marks only, and those go the whole way below.
  "SurfaceMarks",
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
  _slotGeneration: number[];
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
  _markOwnerSlotUsed(owner: object): void;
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
  _getTexturesVersion(): number;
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
  /** Counts up when one of its textures or of its own numbers is another now. NaN while a texture loads. */
  version: number;
  versionAt: number;
  textures: number;
  readonly own: number[];
};

type SlotStamp = {
  version: number;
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

const NO_PLUGINS: LivePlugins = {
  cb: null,
  pc: null,
  pp: null,
  len: 0,
  version: NaN,
  versionAt: -1,
  textures: -1,
  own: [],
};
function inspectPlugins(material: LitPaint): LivePlugins | null {
  const plugins = (
    material.pluginManager as {
      _plugins?: {
        getClassName(): string;
        registerForExtraEvents?: boolean;
        bindForSubMesh?: unknown;
      }[];
    }
  )?._plugins;
  if (!plugins?.length) return { ...NO_PLUGINS, own: [] };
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
  return { ...NO_PLUGINS, own: [], cb, pc, pp, len: plugins.length };
}

/** Babylon's pre-pass adds colours to a draw, which its attachments and shader carry. Only for the way a thing
 * moved does it send numbers of each mesh with the paint. */
function sendsMotion(scene: Scene): boolean {
  const pre = scene.prePassRenderer;
  return (
    !!pre?.enabled &&
    (pre.getIndex(Constants.PREPASS_VELOCITY_TEXTURE_TYPE) !== -1 ||
      pre.getIndex(Constants.PREPASS_VELOCITY_LINEAR_TEXTURE_TYPE) !== -1)
  );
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

type Own = { r: number; g: number; b: number } | number | null | undefined;
/** The numbers of a paint that can be written in place, or without a word to it. */
const STANDARD_OWN = [
    ...["diffuseColor", "specularColor", "emissiveColor", "ambientColor"],
    ...["alpha", "alphaCutOff", "specularPower", "roughness"],
  ],
  PBR_OWN = [
    ...["_albedoColor", "_reflectivityColor", "_emissiveColor"],
    ...["_ambientColor", "alpha", "_alphaCutOff", "_metallic", "_roughness"],
    ...["_directIntensity", "_emissiveIntensity", "_environmentIntensity"],
    ...["_specularIntensity", "_microSurface"],
  ];
const YES = 1,
  STALE = 2,
  NO = 3;
/** WebGPU builds PBRMaterial._uniformBuffer with forceNoUniformBuffer=true, so
 * Babylon's !ubo.useUbo branch re-writes all material uniforms into the effect's
 * leftOver UBO and re-binds all lights on every frozen draw. Reuse each
 * drawContext's owned leftOver GPU slot and cached Light UBO bindings whenever
 * every material, scene, camera, plugin and light input is unchanged. */
function createWebGpuFrozenBinder(scene: Scene) {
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
  const wrappedMats = new Map<LitPaint, LivePlugins>();
  const wrappedUbos = new Map<
    FastUbo,
    {
      orig: FastUbo["_updateOwnerKeyed"];
      skip: { owner: object | null; gen: number; uploadShadow: boolean };
    }
  >();
  let slotCache = new WeakMap<FastDrawCtx, SlotStamp>();
  let kept: KeptDraws | undefined, last: object | undefined;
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
            // It no longer holds what was written last.
            this._slotGeneration[idx] = -1;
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

  /** A texture that is still loading or was exchanged, and a colour that was written in place, tell their paint
   * nothing. They are looked at once in a picture, and only the whole way sends them. */
  let another = 0;
  const versionOf = (mat: LitPaint, plugins: LivePlugins) => {
    const id = scene.getRenderId();
    if (plugins.versionAt === id) return plugins.version;
    plugins.versionAt = id;
    for (const texture of mat.getActiveTextures())
      if (!texture.isReady()) return (plugins.version = NaN);
    const textures = (mat as unknown as PbrMatInternal)._getTexturesVersion(),
      names = mat instanceof PBRBaseMaterial ? PBR_OWN : STANDARD_OWN,
      own = plugins.own;
    let same = plugins.textures === textures && plugins.version > 0,
      at = 0;
    plugins.textures = textures;
    const put = (value: number) => {
      if (own[at] !== value) same = false;
      own[at++] = value;
    };
    for (const name of names) {
      const value = (mat as unknown as Record<string, Own>)[name];
      if (value && typeof value === "object") {
        put(value.r);
        put(value.g);
        put(value.b);
      } else put(value ?? -1);
    }
    return same ? plugins.version : (plugins.version = ++another);
  };

  const writeStamp = (
    rec: SlotStamp,
    slotIdx: number,
    mat: LitPaint,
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
    rec.version = versionOf(mat, plugins);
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
    mat: LitPaint,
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
      rec.version !== versionOf(mat, plugins) ||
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

  /** What the last look at a draw found, for what follows at once. */
  const found = {
    dc: null as unknown as FastDrawCtx,
    ubo: null as unknown as FastUbo,
    slot: null as unknown as [unknown, Float32Array | undefined],
    lightCount: 0,
    renderId: 0,
    useSpecular: false,
    uploadShadow: false,
  };
  /** May a draw go out with the numbers the graphics card has from the last one? Finds the lamps' shadows that
   * have to be sent again on the way, so whoever hears yes must draw. */
  const check = (
    mat: LitPaint,
    matAny: PbrMatInternal,
    plugins: LivePlugins,
    mesh: AbstractMesh,
    subMesh: SubMesh,
  ): typeof YES | typeof NO | typeof STALE => {
    const defines = subMesh.materialDefines as Record<string, unknown> | null;
    const effect = subMesh.effect as {
      _pipelineContext?: { uniformBuffer?: unknown };
    } | null;
    const uboRaw = effect?._pipelineContext?.uniformBuffer;
    const camera = scene.activeCamera;
    const ip = matAny._imageProcessingConfiguration;
    if (
      !mat.isFrozen ||
      !defines ||
      !effect ||
      !camera ||
      engine._snapshotRendering?.record ||
      engine.currentRenderPassId !== mainPassId() ||
      defines.SURFACE_MARKS ||
      sendsMotion(scene) ||
      scene.useOrderIndependentTransparency ||
      matAny._vertexPullingMetadata ||
      matAny._onBindObservable?.hasObservers() ||
      scene.clipPlane ||
      scene.clipPlane2 ||
      scene.clipPlane3 ||
      scene.clipPlane4 ||
      scene.clipPlane5 ||
      scene.clipPlane6 ||
      mat.clipPlane ||
      mat.clipPlane2 ||
      mat.clipPlane3 ||
      mat.clipPlane4 ||
      mat.clipPlane5 ||
      mat.clipPlane6 ||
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
      return NO;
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
      return STALE;
    }
    const slotIdx = uboRaw._slotByOwner.get(dc);
    const rec = slotCache.get(dc);
    const slotPair = slotIdx !== undefined ? uboRaw._buffers[slotIdx] : null;
    if (!rec || slotIdx === undefined || !slotPair?.[0] || !slotPair[1]) {
      return STALE;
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
        mat,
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
      return STALE;
    }

    const renderId = scene.getRenderId();
    const useSpecular = !!defines.SPECULARTERM;
    const slotShadow = slotPair[1];
    const offset = scene.floatingOriginOffset;
    found.uploadShadow = false;
    for (let i = 0; i < lightCount; i++) {
      const light = lights[i] as unknown as FastLight;
      if (
        !light._uniformBuffer?.useUbo ||
        light.projectionTexture ||
        light.iesProfileTexture ||
        light.getTypeID() > 3
      ) {
        return STALE;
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
          return STALE;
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
          return STALE;
        }
        const off = uboRaw._uniformLocations[LIGHT_MATS[i]];
        if (typeof off !== "number") {
          return STALE;
        }
        let diff = false;
        for (let k = 0; k < 16; k++)
          if (slotShadow[off + k] !== snap.matrix[k]) {
            diff = true;
            break;
          }
        if (diff) {
          if (uboRaw._slotFrameId[slotIdx] === engine.frameId) {
            return STALE;
          }
          for (let k = 0; k < 16; k++) slotShadow[off + k] = snap.matrix[k];
          found.uploadShadow = true;
        }
      }
    }

    found.dc = dc;
    found.ubo = uboRaw;
    found.slot = slotPair;
    found.lightCount = lightCount;
    found.renderId = renderId;
    found.useSpecular = useSpecular;
    return YES;
  };

  const attach = (material: Material) => {
    if (
      !enabled ||
      !(
        material instanceof PBRBaseMaterial ||
        material instanceof StandardMaterial
      )
    )
      return;
    const stockBind =
      material instanceof PBRBaseMaterial ? stockPbrBind : stockStdBind;
    if (wrappedMats.has(material)) return;
    // Colours by angle have numbers of their own.
    if (
      material instanceof StandardMaterial &&
      (material.diffuseFresnelParameters ||
        material.opacityFresnelParameters ||
        material.reflectionFresnelParameters ||
        material.refractionFresnelParameters ||
        material.emissiveFresnelParameters)
    )
      return;
    const matAny = material as unknown as PbrMatInternal;
    if (
      material.bindForSubMesh !== stockBind ||
      matAny._forceGLSL ||
      !matAny._useUBO ||
      !matAny._uniformBuffer?._noUBO ||
      matAny._vertexPullingMetadata
    )
      return;
    const plugins = inspectPlugins(material);
    if (!plugins) return;
    wrappedMats.set(material, plugins);

    material.bindForSubMesh = function fastBindForSubMesh(
      this: LitPaint,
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
        stockBind.call(this, world, mesh, subMesh);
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
            version: NaN,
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

      const answer = check(this, matAny, plugins, mesh, subMesh);
      if (answer !== YES) {
        fallback(answer === STALE);
        return;
      }
      const { dc, ubo, lightCount, renderId, useSpecular, uploadShadow } =
          found,
        lights = mesh.lightSources;
      const genBefore = ubo._dataGeneration;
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
      if (ubo._dataGeneration !== genBefore) {
        fallback(true);
        return;
      }
      matAny._afterBind(mesh, effect, subMesh);
      // None of its numbers were written. The next piece of this paint must not count on them.
      scene.resetCachedMaterial();
      const skip = ensureWrappedUbo(ubo);
      skip.owner = dc;
      skip.gen = ubo._dataGeneration;
      skip.uploadShadow = uploadShadow;
      last = dc;
      kept?.watch(subMesh);
      const counts = materialScanWork.get(scene);
      if (counts) counts.shortDraws++;
    };
  };

  const short: ShortWay = {
    taken() {
      const taken = last;
      last = undefined;
      return taken;
    },
    still(material, mesh, sub) {
      const plugins = wrappedMats.get(material as LitPaint);
      return (
        !!plugins &&
        check(
          material as LitPaint,
          material as unknown as PbrMatInternal,
          plugins,
          mesh,
          sub,
        ) === YES
      );
    },
    use() {
      const { ubo, dc, slot, uploadShadow } = found;
      ubo._markOwnerSlotUsed(dc);
      if (!uploadShadow) return;
      ubo._engine.updateUniformBuffer(slot[0], slot[1]!);
      ubo._slotGeneration[ubo._slotByOwner.get(dc)!] = -1;
    },
  };
  if (enabled) kept = createKeptDraws(scene, short);

  const detach = (material: Material) => {
    if (wrappedMats.delete(material as LitPaint))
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
      kept?.dispose();
      if (obsLost) engine.onContextLostObservable?.remove(obsLost);
      if (obsRestored) engine.onContextRestoredObservable?.remove(obsRestored);
      for (const m of wrappedMats.keys())
        delete (m as { bindForSubMesh?: unknown }).bindForSubMesh;
      wrappedMats.clear();
      resetOnContext();
    },
  };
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

/** Every mesh of the scene is looked at once in so many pictures, and at least so many of them in each. */
const ROUND = 8,
  LEAST = 64;
type Checked = DrawWrapper & { _paintChecked?: number };

/** Lets the paints of still things rest: Babylon then neither asks for their shaders nor writes their numbers
 * again. A paint that anything animated, switchable or unknown shares stays awake. Geometry is untouched.
 *
 * No list is kept of who uses a paint. Each draw of a resting one asks its own few questions, and a use whose
 * shader has to be looked at again (other lamps, a piece that came back) does so alone, while all others rest
 * on. Only what is not drawn has to be searched for, a part of the scene in each picture. */
export function createStaticMaterialFreeze(scene: Scene) {
  type Paint = {
    readonly material: Material;
    /** Its uses rest. */
    resting: boolean;
    /** The picture it was drawn in last. */
    seen: number;
    /** A use that was last looked at before this picture is looked at again. */
    since: number;
    detach(): void;
  };
  const always = !!scene.getEngine()._features?.needToAlwaysBindUniformBuffers;
  const webGpuFastBind = createWebGpuFrozenBinder(scene);
  let paints = new WeakMap<Material, Paint>();
  const attached = new Set<Paint>();
  /** Paints with a use that may change them, by the last whole round and by the one under way. */
  let live = new Set<Material>(),
    found = new Set<Material>(),
    at = Infinity,
    looked = false,
    disposed = false,
    woken = 0;
  const added: AbstractMesh[] = [];

  const count = (reason: string) => {
    woken++;
    const reasons = materialScanWork.get(scene)?.reasons;
    if (reasons) reasons[reason] = (reasons[reason] ?? 0) + 1;
  };
  const wake = (paint: Paint, reason: string) => {
    if (!paint.resting) return;
    paint.resting = false;
    paint.material.checkReadyOnlyOnce = false;
    count(reason);
  };
  const keepAwake = (material: Material) => {
    live.add(material);
    found.add(material);
    const paint = paints.get(material);
    if (paint) wake(paint, "liveUse");
  };
  const look = (mesh: AbstractMesh) => {
    if (isStaticMaterialUse(mesh) || !mesh.subMeshes) return;
    for (const sub of mesh.subMeshes) {
      const material = sub.getMaterial();
      if (material && !restsAlways(material)) keepAwake(material);
    }
  };
  const lookRound = () => {
    for (const mesh of added) if (!mesh.isDisposed()) look(mesh);
    added.length = 0;
    const meshes = scene.meshes;
    // Downwards: a mesh that leaves the list moves the others down, so none is passed over.
    at = Math.min(at, meshes.length);
    const end = looked
      ? Math.max(0, at - Math.max(LEAST, Math.ceil(meshes.length / ROUND)))
      : 0;
    while (at > end) look(meshes[--at]!);
    if (at > 0) return;
    [live, found] = [found, live];
    found.clear();
    at = Infinity;
    looked = true;
    const counts = materialScanWork.get(scene);
    if (counts) counts.hiddenAudits++;
  };

  /** Babylon's WebGL2 draws of one resting paint after another skip its lamps. Where they differ, the paint
   * must count as another one, but its numbers stay as they are. */
  const bindOtherLamps = (material: Material) => {
    const bind = material.bindForSubMesh;
    let last: Light[] = [];
    material.bindForSubMesh = function (world, mesh, sub) {
      if (this.isFrozen && scene.lightsEnabled) {
        const lit = this as Material & {
          maxSimultaneousLights?: number;
          disableLighting?: boolean;
        };
        const lights = mesh.lightSources;
        const used = lit.disableLighting
          ? 0
          : effectiveLightCount(lights.length, lit.maxSimultaneousLights);
        if (
          scene.getCachedMaterial() === this &&
          !samePrefix(last, lights, used)
        )
          scene.resetCachedMaterial();
        last.length = used;
        for (let i = 0; i < used; i++) last[i] = lights[i]!;
      }
      bind.call(this, world, mesh, sub);
    };
    return () => {
      last = [];
      material.bindForSubMesh = bind;
    };
  };

  const attach = (material: Material): Paint => {
    const ask = material.isReadyForSubMesh;
    const paint: Paint = {
      material,
      resting: false,
      seen: 0,
      since: 0,
      detach() {
        unbind?.();
        webGpuFastBind.detach(material);
        material.isReadyForSubMesh = ask;
      },
    };
    const unbind = always ? undefined : bindOtherLamps(material);
    webGpuFastBind.attach(material);
    material.isReadyForSubMesh = function (mesh, sub, useInstances) {
      const frame = scene.getFrameId();
      if (paint.resting) {
        if (paint.seen !== frame) {
          // Values may have changed while nothing of it was drawn.
          if (paint.seen < frame - 1) paint.since = frame;
          paint.seen = frame;
          if (!material.isFrozen) wake(paint, "lostFreeze");
          else if (
            material.metadata?.mutableMaterial ||
            material.animations?.length
          )
            wake(paint, "mutable");
        }
        // The owner of instances stands for them here; they are looked at by themselves.
        if (
          paint.resting &&
          !isStaticMaterialUse(mesh) &&
          !(mesh as Mesh).hasInstances &&
          !restsAlways(material)
        )
          keepAwake(material);
      }
      const pass = sub._drawWrapper as Checked;
      if (paint.resting) {
        const defines = pass.defines,
          dirty = !!defines && typeof defines !== "string" && defines.isDirty;
        if (dirty || !((pass._paintChecked ?? -1) >= paint.since)) {
          // This use alone gets its shader state and all its numbers again.
          pass._wasPreviouslyReady = false;
          pass._forceRebindOnNextCall = true;
          const counts = materialScanWork.get(scene);
          if (counts) counts.rescans++;
        } else if (
          pass.effect &&
          pass._wasPreviouslyReady &&
          pass._wasPreviouslyUsingInstances === useInstances
        )
          return true;
      }
      if (!ask.call(this, mesh, sub, useInstances)) return false;
      pass._paintChecked = frame;
      return true;
    };
    paints.set(material, paint);
    attached.add(paint);
    return paint;
  };

  /** After a picture: may the paint of something drawn in it rest from now on? */
  const consider = (material: Material, sub: SubMesh, frame: number) => {
    if (
      live.has(material) ||
      !(
        material instanceof StandardMaterial ||
        material instanceof PBRBaseMaterial
      ) ||
      material.metadata?.mutableMaterial ||
      material.animations?.length ||
      !sub._drawWrappers.some(
        (pass) =>
          pass?.defines &&
          typeof pass.defines !== "string" &&
          pass.effect?.isReady(),
      ) ||
      hasAnimatedTexture(material)
    )
      return;
    const paint = paints.get(material) ?? attach(material);
    paint.seen = paint.since = frame;
    paint.resting = true;
    material.checkReadyOnlyOnce = true;
  };

  let values: readonly unknown[] = [];
  const sameValues = () => {
    const ambient = scene.ambientColor,
      now = [
        scene.lightsEnabled,
        scene.shadowsEnabled,
        scene.texturesEnabled,
        scene.environmentIntensity,
        scene.environmentTexture,
        ambient.r,
        ambient.g,
        ambient.b,
      ],
      same = now.every((value, i) => Object.is(value, values[i]));
    values = now;
    return same;
  };
  const invalidate = () => {
    webGpuFastBind.invalidate();
    for (const paint of attached) wake(paint, "asked");
    // The originals of instances can be outside the scene's list. Babylon marks only the instances then,
    // but the shaders are held by the originals.
    const originals = new Set<Mesh>();
    for (const mesh of scene.meshes)
      if (mesh.isAnInstance) originals.add((mesh as InstancedMesh).sourceMesh);
    for (const mesh of originals)
      for (const sub of mesh.subMeshes ?? [])
        for (const pass of sub._drawWrappers) {
          if (!pass) continue;
          if (pass.defines && typeof pass.defines !== "string")
            pass.defines.markAllAsDirty();
          pass._wasPreviouslyReady = false;
          pass._forceRebindOnNextCall = true;
        }
  };

  const newMesh = scene.onNewMeshAddedObservable.add((mesh) =>
    added.push(mesh),
  );
  const oldMaterial = scene.onMaterialRemovedObservable.add((material) => {
    live.delete(material);
    found.delete(material);
    const paint = paints.get(material);
    if (!paint) return;
    wake(paint, "removed");
    paint.detach();
    attached.delete(paint);
    paints.delete(material);
  });
  const before = scene.onBeforeRenderObservable.add(() => {
    if (!sameValues()) invalidate();
    lookRound();
  });
  const after = scene.onAfterRenderObservable.add(() => {
    const frame = scene.getFrameId(),
      active = scene.getActiveMeshes();
    for (let i = 0; i < active.length; i++) {
      const mesh = active.data[i]!,
        subs = mesh.subMeshes;
      if (!subs) continue;
      let still: boolean | undefined;
      for (const sub of subs) {
        const material = sub.getMaterial();
        if (!material || material.isFrozen) continue;
        still ??= isStaticMaterialUse(mesh);
        if (!still && !restsAlways(material)) continue;
        consider(
          material,
          mesh.isAnInstance
            ? ((mesh as InstancedMesh).sourceMesh.subMeshes[sub._id] ?? sub)
            : sub,
          frame,
        );
      }
    }
    const counts = materialScanWork.get(scene);
    if (counts && !woken) counts.steady++;
    woken = 0;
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
      for (const paint of attached) paint.detach();
      webGpuFastBind.dispose();
      scene.onBeforeRenderObservable.remove(before);
      scene.onAfterRenderObservable.remove(after);
      scene.onNewMeshAddedObservable.remove(newMesh);
      scene.onMaterialRemovedObservable.remove(oldMaterial);
      attached.clear();
      paints = new WeakMap();
      live.clear();
      found.clear();
      added.length = 0;
      if (owners.get(scene) === owner) owners.delete(scene);
    },
  };
}
