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
import {
  createKeptDraws,
  type KeptDraws,
  type Lamp,
  mainPassId,
  type ShortWay,
  simpleLamp,
} from "./kept-draws";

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
  dispose(): void;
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
type Pass = {
  readonly effect?: { _pipelineContext?: { uniformBuffer?: unknown } } | null;
  readonly drawContext?: FastDrawCtx;
  readonly materialContext?: FastMatCtx;
  readonly _forceRebindOnNextCall?: boolean;
};
type Shadows = object & {
  readonly _numCascades?: number;
  readonly useContactHardeningShadow?: boolean;
};
type Reflection = {
  getReflectionTextureMatrix?: () => { updateFlag: number };
  level?: number;
  sphericalPolynomial?: unknown;
  irradianceTexture?: unknown;
  getSize?: () => { width: number };
} | null;
type Curves = { _dirty?: boolean } & Record<string, number>;
type Grade = {
  exposure: number;
  contrast: number;
  vignetteEnabled: boolean;
  ditheringEnabled: boolean;
  colorCurvesEnabled: boolean;
  colorGradingEnabled: boolean;
  whiteBalanceEnabled: boolean;
  colorCurves?: Curves | null;
};
type Rgb = { r: number; g: number; b: number };
/** What Babylon keeps for itself of a lit paint. The colours and numbers from `ambientColor` on are one kind's,
 * those from `_ambientColor` on the other's. */
type InnerPaint = {
  _forceGLSL?: boolean;
  _useUBO?: boolean;
  _uniformBuffer?: {
    _noUBO?: boolean;
    bindToEffect(effect: unknown, name: string): void;
  };
  _needToBindSceneUbo?: boolean;
  _vertexPullingMetadata?: unknown;
  _materialContext?: FastMatCtx;
  _activeEffect?: unknown;
  _disableLighting?: boolean;
  _maxSimultaneousLights?: number;
  _reflectionTexture?: Reflection;
  _imageProcessingConfiguration?: Grade;
  _onBindObservable?: { hasObservers(): boolean };
  subSurface?: {
    _isRefractionEnabled?: boolean;
    _isTranslucencyEnabled?: boolean;
    _isScatteringEnabled?: boolean;
  };
  pluginManager?: { _plugins?: unknown[] };
  _getTexturesVersion(): number;
  _afterBind(m: Mesh, e: unknown, s: SubMesh): void;
  ambientColor: Rgb;
  diffuseColor: Rgb;
  specularColor: Rgb;
  emissiveColor: Rgb;
  specularPower: number;
  roughness: number;
  _ambientColor: Rgb;
  _albedoColor: Rgb;
  _reflectivityColor: Rgb;
  _emissiveColor: Rgb;
  _metallic?: number | null;
  _roughness?: number | null;
  _microSurface: number;
  _directIntensity: number;
  _emissiveIntensity: number;
  _environmentIntensity: number;
  _specularIntensity: number;
  _alphaCutOff: number;
};

/** Values that are looked at once in a picture. The version counts up when one of them is another now. It is NaN,
 * which equals nothing, while they cannot be trusted. */
class Looked {
  version = NaN;
  private static last = 0;
  private at = -1;
  private next = 0;
  private same = false;
  private readonly values: unknown[] = [];
  /** Is it time to look again? */
  due(picture: number) {
    if (this.at === picture) return false;
    this.at = picture;
    this.next = 0;
    this.same = this.version > 0;
    return true;
  }
  put(value: unknown) {
    const i = this.next++;
    if (this.values[i] === value) return;
    this.values[i] = value;
    this.same = false;
  }
  putColour(value: Rgb) {
    this.put(value.r);
    this.put(value.g);
    this.put(value.b);
  }
  done(trusted: boolean) {
    if (!trusted) this.version = NaN;
    else if (!this.same) this.version = ++Looked.last;
    return this.version;
  }
}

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
  /** All numbers of the paint, its plugins among them. */
  readonly look: Looked;
};

/** What the numbers of a draw that the graphics card has were made from. */
type SlotStamp = {
  readonly effect: unknown;
  readonly ubo: FastUbo;
  readonly view: number;
  readonly paint: number;
  readonly updateId: number;
  readonly lightCount: number;
  readonly receiveShadows: boolean;
  readonly fog: boolean;
  /** -1 until Babylon has given the draw its place. */
  slot: number;
  slotBuf: unknown;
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
    Array.isArray(u._slotGeneration) &&
    u._bufferData instanceof Float32Array &&
    typeof u._dataGeneration === "number" &&
    typeof u._checkNewFrame === "function" &&
    typeof u.bindUniformBuffer === "function" &&
    typeof u._updateOwnerKeyed === "function" &&
    u._uniformLocations &&
    u._buffer
  );
}

function inspectPlugins(material: LitPaint): LivePlugins | null {
  const plugins =
    (
      material.pluginManager as {
        _plugins?: {
          getClassName(): string;
          registerForExtraEvents?: boolean;
          bindForSubMesh?: unknown;
        }[];
      }
    )?._plugins ?? [];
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
      if (bendsLight(p as InnerPaint["subSurface"])) return null;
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
  return { cb, pc, pp, len: plugins.length, look: new Looked() };
}
const specular = (sub: SubMesh) =>
  !!(sub.materialDefines as { SPECULARTERM?: boolean } | null)?.SPECULARTERM;
const bendsLight = (under: InnerPaint["subSurface"]) =>
  !!(
    under?._isRefractionEnabled ||
    under?._isTranslucencyEnabled ||
    under?._isScatteringEnabled
  );
const cut = (by: Scene | Material) =>
  !!(
    by.clipPlane ||
    by.clipPlane2 ||
    by.clipPlane3 ||
    by.clipPlane4 ||
    by.clipPlane5 ||
    by.clipPlane6
  );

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

const CURVES = ["global", "highlights", "midtones", "shadows"].flatMap((part) =>
  ["Hue", "Density", "Saturation", "Exposure"].map((of) => `_${part}${of}`),
);

/** WebGPU builds the block of a lit paint with forceNoUniformBuffer=true, so Babylon's !ubo.useUbo branch
 * writes all its numbers into the effect's leftOver UBO again and binds all lamps again on every frozen draw.
 * Each draw context owns a slot of that UBO on the graphics card. It is used again whenever every number of the
 * paint, the scene, the camera, the plugins and the lamps is unchanged. */
function createWebGpuFrozenBinder(scene: Scene) {
  const engine = scene.getEngine() as unknown as {
    isWebGPU?: boolean;
    frameId: number;
    currentRenderPassId: number;
    _snapshotRendering?: { record?: boolean };
    _useOwnerKeyedUniformBufferSlots?: boolean;
    onContextLostObservable?: Observable<unknown>;
    onContextRestoredObservable?: Observable<unknown>;
  };
  const enabled = isBabylon940WebGpuFastPathSupported(engine);
  const wrappedMats = new Map<LitPaint, LivePlugins>();
  const wrappedUbos = new Map<
    FastUbo,
    {
      orig: FastUbo["_updateOwnerKeyed"];
      dispose: FastUbo["dispose"];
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

  const unwrapUbo = (ubo: FastUbo) => {
    const { orig, dispose, skip } = wrappedUbos.get(ubo)!;
    ubo._updateOwnerKeyed = orig;
    ubo.dispose = dispose;
    skip.owner = null;
    skip.uploadShadow = false;
    wrappedUbos.delete(ubo);
  };
  const invalidate = () => {
    slotCache = new WeakMap();
  };
  const resetOnContext = () => {
    invalidate();
    shadowSnaps = new WeakMap();
    for (const ubo of [...wrappedUbos.keys()]) unwrapUbo(ubo);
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
    const { _updateOwnerKeyed: orig, dispose } = ubo;
    const skip = { owner: null as object | null, gen: -1, uploadShadow: false };
    entry = { orig, dispose, skip };
    wrappedUbos.set(ubo, entry);
    // It goes with its shader, and is not to be held here.
    ubo.dispose = function (this: FastUbo) {
      unwrapUbo(ubo);
      dispose.call(this);
    };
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

  const putReflection = (look: Looked, refl: Reflection | undefined) => {
    look.put(refl);
    if (!refl) return;
    look.put(refl.sphericalPolynomial);
    look.put(refl.irradianceTexture);
    look.put(refl.getReflectionTextureMatrix?.().updateFlag);
    look.put(refl.level);
    look.put(refl.getSize?.().width);
  };

  /** What all draws of this view share. */
  const view = new Looked();
  let mainPass = 0;
  const lookAtView = () => {
    if (!view.due(scene.getRenderId())) return;
    mainPass = mainPassId(scene);
    if (
      !scene.activeCamera ||
      engine._snapshotRendering?.record ||
      sendsMotion(scene) ||
      scene.useOrderIndependentTransparency ||
      cut(scene)
    ) {
      view.done(false);
      return;
    }
    view.put(!!scene._mirroredCameraPosition);
    view.put(scene.iblIntensity);
    view.put(scene.environmentIntensity);
    view.putColour(scene.ambientColor);
    view.put(materialFlagsMask());
    view.put(scene.fogEnabled ? scene.fogMode : 0);
    view.put(scene.fogDensity);
    view.put(scene.fogStart);
    view.put(scene.fogEnd);
    view.putColour(scene.fogColor);
    putReflection(view, scene.environmentTexture as unknown as Reflection);
    view.done(true);
  };

  /** Many paints share one grading of the colours. */
  const grades = new WeakMap<Grade, Looked>();
  const gradeVersion = (grade: Grade) => {
    let look = grades.get(grade);
    if (!look) grades.set(grade, (look = new Looked()));
    if (!look.due(scene.getRenderId())) return look.version;
    const curves = grade.colorCurvesEnabled ? grade.colorCurves : null;
    look.put(grade.exposure);
    look.put(grade.contrast);
    look.put(curves);
    if (curves) for (const name of CURVES) look.put(curves[name]);
    return look.done(
      !curves?._dirty &&
        !grade.vignetteEnabled &&
        !grade.ditheringEnabled &&
        !grade.colorGradingEnabled &&
        !grade.whiteBalanceEnabled,
    );
  };

  /** A texture that is still loading or was exchanged, and a colour that was written in place, tell their paint
   * nothing: only the whole way sends them. */
  const paintVersion = (
    mat: LitPaint,
    paint: InnerPaint,
    { cb, pc, pp, len, look }: LivePlugins,
  ) => {
    if (!look.due(scene.getRenderId())) return look.version;
    const grade = paint._imageProcessingConfiguration;
    if (
      !grade ||
      paint._vertexPullingMetadata ||
      paint._onBindObservable?.hasObservers() ||
      (paint.pluginManager?._plugins?.length ?? 0) !== len ||
      bendsLight(paint.subSurface) ||
      cut(mat)
    )
      return look.done(false);
    for (const texture of mat.getActiveTextures())
      if (!texture.isReady()) return look.done(false);
    look.put(paint._getTexturesVersion());
    look.put(gradeVersion(grade));
    putReflection(look, paint._reflectionTexture);
    for (const value of mat.textureRepetitionHexTilingParams) look.put(value);
    look.put(mat.alpha);
    if (mat instanceof PBRBaseMaterial) {
      look.putColour(paint._ambientColor);
      look.putColour(paint._albedoColor);
      look.putColour(paint._reflectivityColor);
      look.putColour(paint._emissiveColor);
      look.put(paint._metallic);
      look.put(paint._roughness);
      look.put(paint._microSurface);
      look.put(paint._directIntensity);
      look.put(paint._emissiveIntensity);
      look.put(paint._environmentIntensity);
      look.put(paint._specularIntensity);
      look.put(paint._alphaCutOff);
    } else {
      look.putColour(paint.ambientColor);
      look.putColour(paint.diffuseColor);
      look.putColour(paint.specularColor);
      look.putColour(paint.emissiveColor);
      look.put(paint.specularPower);
      look.put(paint.roughness);
      look.put(mat.alphaCutOff);
    }
    if (cb) {
      const { state, supply, darkRooms, low, unlit, display } = cb.controls;
      look.put(state);
      look.put(supply);
      look.put(darkRooms);
      look.put(unlit);
      look.put(display);
      for (let i = 0; i < 3; i++) {
        look.put(low?.[i]);
        look.put(cb.warm[i]);
        look.put(cb.cool[i]);
      }
    }
    const coat = pc?.finish;
    if (coat) {
      look.put(coat.floor);
      look.put(coat.wall);
      look.put(coat.wear);
    }
    const pattern = pp?.getPattern?.();
    look.put(pattern);
    if (pattern)
      for (let i = 0; i < 3; i++) {
        look.put(pattern.a[i]);
        look.put(pattern.b[i]);
      }
    return look.done(true);
  };

  const lampCount = (mesh: AbstractMesh, paint: InnerPaint) =>
    scene.lightsEnabled && !paint._disableLighting
      ? Math.min(mesh.lightSources.length, paint._maxSimultaneousLights ?? 4)
      : 0;
  const shadowsOf = (lamp: Lamp) =>
    (lamp.getShadowGenerator(scene.activeCamera) ??
      lamp.getShadowGenerator()) as Shadows | null;
  const plainShadows = (lamp: Lamp, shadows: Shadows) =>
    !lamp.needCube?.() &&
    shadows._numCascades === undefined &&
    !shadows.useContactHardeningShadow;

  /** Notes what the numbers of a draw were made from, right after it was bound the whole way. */
  const record = (
    mat: LitPaint,
    paint: InnerPaint,
    plugins: LivePlugins,
    mesh: AbstractMesh,
    subMesh: SubMesh,
  ) => {
    lookAtView();
    const pass = subMesh._drawWrapper as unknown as Pass,
      { drawContext: dc, materialContext: mc, effect } = pass,
      defines = subMesh.materialDefines as Record<string, unknown> | null,
      ubo = effect?._pipelineContext?.uniformBuffer;
    if (!dc) return;
    slotCache.delete(dc);
    if (
      !mc ||
      !defines ||
      !mat.isFrozen ||
      !isValidLeftOver(ubo) ||
      mc !== paint._materialContext ||
      engine.currentRenderPassId !== mainPass ||
      // The shader of the draw has numbers of its own.
      defines.SURFACE_MARKS ||
      defines.OBJECTSPACE_NORMALMAP ||
      defines.NUM_MORPH_INFLUENCERS ||
      defines.NUM_BONE_INFLUENCERS ||
      defines.BAKED_VERTEX_ANIMATION_TEXTURE ||
      defines.LOGARITHMICDEPTH ||
      // The only one that reads how near and how far the camera sees, which trembles in flight.
      defines.PREPASS_NORMALIZED_VIEW_DEPTH ||
      defines.CLUSTLIGHT_BATCH
    )
      return;
    const paintNow = paintVersion(mat, paint, plugins),
      lightCount = lampCount(mesh, paint),
      receiveShadows = !!(mesh.receiveShadows && scene.shadowsEnabled);
    if (!(view.version > 0 && paintNow > 0)) return;
    if (receiveShadows) {
      const offset = scene.floatingOriginOffset;
      for (let i = 0; i < lightCount && i < LIGHT_MATS.length; i++) {
        const lamp = mesh.lightSources[i] as unknown as Lamp;
        if (!lamp.shadowEnabled) continue;
        const shadows = shadowsOf(lamp),
          off = ubo._uniformLocations[LIGHT_MATS[i]!];
        if (!shadows || !plainShadows(lamp, shadows) || off === undefined)
          continue;
        let snap = shadowSnaps.get(shadows);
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
          shadowSnaps.set(shadows, snap);
        }
        snap.renderId = scene.getRenderId();
        snap.lightBuf = lamp._uniformBuffer?.getBuffer() ?? null;
        snap.shadowTexId = mc.textures[SHADOW_TEXS[i]!]?.uniqueId ?? -1;
        snap.fx = offset.x;
        snap.fy = offset.y;
        snap.fz = offset.z;
        for (let k = 0; k < 16; k++) snap.matrix[k] = ubo._bufferData[off + k]!;
      }
    }
    const slot = ubo._slotByOwner.get(dc) ?? -1;
    // Babylon's _updateOwnerKeyed diverts a second changed flush in the same engine frame to a temporary slot,
    // leaving the owned one with the first draw's bytes. Without a stamp the next frame refreshes it.
    if (slot >= 0 && ubo._slotFrameId[slot] === engine.frameId) return;
    slotCache.set(dc, {
      effect,
      ubo,
      view: view.version,
      paint: paintNow,
      updateId: mc.updateId,
      lightCount,
      receiveShadows,
      fog: mesh.applyFog,
      slot,
      slotBuf: slot >= 0 ? ubo._buffers[slot]?.[0] : null,
    });
  };

  /** What the last look at a draw found, for what follows at once. */
  const found = {
    dc: null as unknown as FastDrawCtx,
    ubo: null as unknown as FastUbo,
    slot: 0,
    lightCount: 0,
    uploadShadow: false,
  };
  /** May a draw go out with the numbers the graphics card has from the last one? Finds the lamps' shadows that
   * have to be sent again on the way, so whoever hears yes must draw. */
  const check = (
    mat: LitPaint,
    paint: InnerPaint,
    plugins: LivePlugins,
    mesh: AbstractMesh,
    subMesh: SubMesh,
  ): boolean => {
    lookAtView();
    const pass = subMesh._drawWrapper as unknown as Pass,
      { drawContext: dc, materialContext: mc } = pass;
    if (
      !mat.isFrozen ||
      !dc ||
      !mc ||
      mc !== paint._materialContext ||
      mc.isDirty ||
      mc.forceBindGroupCreation ||
      pass._forceRebindOnNextCall ||
      engine.currentRenderPassId !== mainPass
    )
      return false;
    const rec = slotCache.get(dc);
    if (
      !rec ||
      rec.effect !== pass.effect ||
      rec.view !== view.version ||
      rec.paint !== paintVersion(mat, paint, plugins) ||
      rec.updateId !== mc.updateId ||
      rec.fog !== mesh.applyFog
    )
      return false;
    const { ubo } = rec,
      slot = ubo._slotByOwner.get(dc),
      held = slot === undefined ? undefined : ubo._buffers[slot];
    if (slot === undefined || !held?.[0] || !held[1]) return false;
    if (rec.slot === -1) {
      rec.slot = slot;
      rec.slotBuf = held[0];
    }
    const lights = mesh.lightSources as unknown as readonly Lamp[],
      lightCount = lampCount(mesh, paint),
      receiveShadows = !!(mesh.receiveShadows && scene.shadowsEnabled);
    if (
      rec.slot !== slot ||
      rec.slotBuf !== held[0] ||
      rec.lightCount !== lightCount ||
      rec.receiveShadows !== receiveShadows ||
      lightCount > LIGHT_UBOS.length
    )
      return false;
    let uploadShadow = false;
    for (let i = 0; i < lightCount; i++) {
      const lamp = lights[i]!;
      if (!simpleLamp(lamp)) return false;
      const shadows =
        receiveShadows && lamp.shadowEnabled ? shadowsOf(lamp) : null;
      if (!shadows) continue;
      const offset = scene.floatingOriginOffset,
        snap = shadowSnaps.get(shadows),
        off = ubo._uniformLocations[LIGHT_MATS[i]!];
      if (
        !snap ||
        off === undefined ||
        !plainShadows(lamp, shadows) ||
        snap.renderId !== scene.getRenderId() ||
        snap.fx !== offset.x ||
        snap.fy !== offset.y ||
        snap.fz !== offset.z ||
        lamp._renderId !== snap.renderId ||
        lamp._lastUseSpecular !== specular(subMesh) ||
        !snap.lightBuf ||
        mc.textures[SHADOW_TEXS[i]!]?.uniqueId !== snap.shadowTexId
      )
        return false;
      const has = held[1];
      let same = true;
      for (let k = 0; same && k < 16; k++)
        same = has[off + k] === snap.matrix[k];
      if (same) continue;
      if (ubo._slotFrameId[slot] === engine.frameId) return false;
      has.set(snap.matrix, off);
      uploadShadow = true;
    }
    found.dc = dc;
    found.ubo = ubo;
    found.slot = slot;
    found.lightCount = lightCount;
    found.uploadShadow = uploadShadow;
    return true;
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
    const paint = material as unknown as InnerPaint;
    if (
      material.bindForSubMesh !== stockBind ||
      paint._forceGLSL ||
      !paint._useUBO ||
      !paint._uniformBuffer?._noUBO ||
      paint._vertexPullingMetadata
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
      const whole = () => {
        const ubo = subMesh.effect?._pipelineContext as
            { uniformBuffer?: unknown } | undefined,
          wrapped = wrappedUbos.get(ubo?.uniformBuffer as FastUbo);
        if (wrapped) {
          wrapped.skip.owner = null;
          wrapped.skip.uploadShadow = false;
        }
        stockBind.call(this, world, mesh, subMesh);
        record(this, paint, plugins, mesh, subMesh);
      };
      if (!check(this, paint, plugins, mesh, subMesh)) return whole();
      const { dc, ubo, lightCount, uploadShadow } = found,
        effect = subMesh.effect,
        lights = mesh.lightSources as unknown as readonly Lamp[],
        renderId = scene.getRenderId(),
        withSpecular = specular(subMesh),
        genBefore = ubo._dataGeneration;
      paint._activeEffect = effect;
      mesh.getMeshUniformBuffer().bindToEffect(effect as never, "Mesh");
      mesh.transferToEffect(world);
      paint._uniformBuffer!.bindToEffect(effect, "Material");
      paint._needToBindSceneUbo = true;
      for (let i = 0; i < lightCount; i++) {
        const lamp = lights[i]!;
        if (
          lamp._renderId === renderId &&
          lamp._lastUseSpecular === withSpecular
        ) {
          const name = LIGHT_UBOS[i]!,
            buffer = lamp._uniformBuffer.getBuffer();
          if (dc.buffers[name] !== buffer) dc.setBuffer(name, buffer);
        } else lamp._bindLight(i, scene, effect, withSpecular, false);
      }
      if (ubo._dataGeneration !== genBefore) return whole();
      paint._afterBind(mesh, effect, subMesh);
      // None of its numbers were written. The next piece of this paint must not count on them.
      scene.resetCachedMaterial();
      const skip = ensureWrappedUbo(ubo);
      skip.owner = dc;
      skip.gen = ubo._dataGeneration;
      skip.uploadShadow = uploadShadow;
      last = dc;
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
          material as unknown as InnerPaint,
          plugins,
          mesh,
          sub,
        )
      );
    },
    use() {
      const { ubo, slot, uploadShadow } = found;
      ubo._checkNewFrame();
      ubo._slotFrameId[slot] = ubo._currentFrameId;
      if (!uploadShadow) return;
      const [buffer, has] = ubo._buffers[slot]!;
      ubo._engine.updateUniformBuffer(buffer, has!);
      ubo._slotGeneration[slot] = -1;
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
    invalidate,
    watch: kept?.watch,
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
        webGpuFastBind.watch?.(sub);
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
