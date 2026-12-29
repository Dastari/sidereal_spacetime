import { createTemporalInstanceAttributes } from "./temporal-instance-attributes";
import { createTemporalBonePalette } from "./temporal-bone-palette";
import { createTemporalSkinHistory } from "./temporal-skin-history";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Scene } from "@babylonjs/core/scene";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Material } from "@babylonjs/core/Materials/material";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import type { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import { PassPostProcess } from "@babylonjs/core/PostProcesses/passPostProcess";
import { FxaaPostProcess } from "@babylonjs/core/PostProcesses/fxaaPostProcess";
import { TAARenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/taaRenderingPipeline";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import {
  ANTIALIASING_DEFAULTS,
  ANTIALIASING_STORAGE_KEY,
  antialiasingPassOrder,
  directFxaaScenes,
  normalizeAntialiasing,
  resolveAntialiasing,
  type AntialiasingPlan,
  type AntialiasingSettings,
  type AntialiasingSnapshot,
} from "./antialiasing-settings";

import { worldResolution } from "./world-resolution";

type Store = Pick<Storage, "getItem" | "setItem">;
interface Bundle {
  first: PostProcess[];
  last: PostProcess[];
  plan: AntialiasingPlan;
  /** The last pass scales the world to the screen. */
  scales?: boolean;
  /** Smooths and scales in one pass, while there is no other effect between the two. */
  direct?: PostProcess;
  directOnly?: PostProcess[];
  bypassed?: boolean;
  taa?: TAARenderingPipeline;
  dispose(): void;
}
type WebGLContextLike = {
  getContextAttributes?: () => { antialias?: boolean } | null;
};
type EngineInternals = {
  _gl?: WebGLContextLike;
  getCreationOptions?: () => { antialias?: boolean } | undefined;
  snapshotRendering?: boolean;
};
type PipelineManagerInternals = {
  _renderPipelines?: Record<
    string,
    { cameras?: readonly (Camera | null | undefined)[] } | undefined
  >;
};
function samePlan(
  a: AntialiasingPlan | undefined,
  b: AntialiasingPlan | undefined,
): boolean {
  return (
    !!a &&
    !!b &&
    a.mode === b.mode &&
    a.samples === b.samples &&
    a.renderScale === b.renderScale &&
    a.fxaa === b.fxaa &&
    a.reason === b.reason
  );
}
function isOwnedPass(pass: PostProcess, bundle: Bundle | undefined): boolean {
  if (!bundle) return false;
  if (bundle.direct === pass) return true;
  for (let i = 0; i < bundle.first.length; i++) {
    if (bundle.first[i] === pass) return true;
  }
  for (let i = 0; i < bundle.last.length; i++) {
    if (bundle.last[i] === pass) return true;
  }
  return false;
}
function isBundleReady(bundle: Bundle): boolean {
  if (bundle.direct && !bundle.direct.isReady()) return false;
  for (let i = 0; i < bundle.first.length; i++) {
    if (!bundle.first[i]!.isReady()) return false;
  }
  for (let i = 0; i < bundle.last.length; i++) {
    if (!bundle.last[i]!.isReady()) return false;
  }
  return true;
}
function isSingleSampleDirectContext(engine: AbstractEngine): boolean {
  if (engine.isWebGPU) return false;
  const internals = engine as unknown as EngineInternals;
  if (internals.snapshotRendering) return false;
  const hwScale = engine.getHardwareScalingLevel();
  if (!Number.isFinite(hwScale) || hwScale <= 0) return false;
  const creationAA = internals.getCreationOptions?.()?.antialias;
  if (creationAA === true) return false;
  const gl = internals._gl;
  if (gl) {
    const attrs = gl.getContextAttributes?.();
    return !!attrs && attrs.antialias === false;
  }
  // Headless / NullEngine without a WebGL context only confirms single-sample
  // when creation options explicitly opted out of hardware AA.
  return creationAA === false;
}
function hasForeignRenderPipeline(
  scene: Scene,
  camera: Camera,
  ownedTaa?: TAARenderingPipeline,
): boolean {
  const manager = (
    scene as unknown as {
      _postProcessRenderPipelineManager?: PipelineManagerInternals;
    }
  )._postProcessRenderPipelineManager;
  const pipelines = manager?._renderPipelines;
  if (!pipelines) return false;
  for (const key in pipelines) {
    const pipeline = pipelines[key];
    if (!pipeline || pipeline === (ownedTaa as unknown)) continue;
    const cameras = pipeline.cameras;
    if (!cameras) return true;
    for (let i = 0; i < cameras.length; i++) {
      if (cameras[i] === camera) return true;
    }
  }
  return false;
}
/** Zero-allocation fast path: true when camera._postProcesses already matches
 *  [...first, ...uniqueForeignPasses, ...last] with no null holes. */
function isOrderSatisfied(
  passes: readonly (PostProcess | null)[],
  first: readonly PostProcess[],
  last: readonly PostProcess[],
): boolean {
  const n = passes.length;
  const fn = first.length;
  const ln = last.length;
  if (n < fn + ln) return false;
  for (let i = 0; i < fn; i++) {
    if (passes[i] !== first[i]) return false;
  }
  const lastStart = n - ln;
  for (let i = 0; i < ln; i++) {
    if (passes[lastStart + i] !== last[i]) return false;
  }
  for (let i = fn; i < lastStart; i++) {
    const pass = passes[i];
    if (pass === null) return false;
    for (let k = 0; k < fn; k++) {
      if (first[k] === pass) return false;
    }
    for (let k = 0; k < ln; k++) {
      if (last[k] === pass) return false;
    }
    for (let j = fn; j < i; j++) {
      if (passes[j] === pass) return false;
    }
  }
  return true;
}
/** Babylon9.25's public pipeline dispose omits its effect wrapper/material plugins. */
function disposeTemporal(pipeline: TAARenderingPipeline) {
  pipeline.isEnabled = false;
  const wrapper = (
    pipeline as unknown as { _taaThinPostProcess: { dispose(): void } }
  )._taaThinPostProcess;
  pipeline.dispose();
  wrapper.dispose();
}
const whole = new Viewport(0, 0, 1, 1);
const nothing: PostProcess[] = [];
interface AntialiasingOptions {
  storage?: Store;
  temporalResetIntegrated?: boolean;
  initialMode?: string | null;
  initial?: AntialiasingSettings;
}

function preferences(options: AntialiasingOptions) {
  let storage = options.storage;
  if (!storage)
    try {
      storage = globalThis.localStorage;
    } catch {
      /* blocked device storage */
    }
  let requested = { ...ANTIALIASING_DEFAULTS };
  try {
    requested = normalizeAntialiasing(
      JSON.parse(storage?.getItem(ANTIALIASING_STORAGE_KEY) ?? "null"),
    );
  } catch {
    /* corrupt preference */
  }
  // A comparison link changes the initial request without writing the device preference.
  requested = normalizeAntialiasing(
    { mode: options.initialMode },
    options.initial ?? requested,
  );
  return {
    storage,
    requested,
    temporalResetIntegrated: options.temporalResetIntegrated === true,
  };
}

/** Compile the WebGPU camera pass during asset loading. Otherwise the first
 * ready meshes can build temporary canvas pipelines with the opposite winding
 * and sample count. TAA installs material plugins and needs the loaded scene. */
export function prepareWorldAntialiasing(
  scene: Scene,
  camera: Camera,
  options: AntialiasingOptions,
) {
  if (!scene.getEngine().isWebGPU)
    return () => createAntialiasing(scene, camera, options);
  const settings = preferences(options);
  if (settings.requested.mode === "taa")
    return () => install(scene, camera, settings);
  const prepared = install(scene, camera, settings);
  // A failed asset load can dispose the scene before the world takes ownership.
  scene.onDisposeObservable.addOnce(prepared.dispose);
  return () => prepared;
}

export function createAntialiasing(
  scene: Scene,
  camera: Camera,
  options: AntialiasingOptions = {},
) {
  return install(scene, camera, preferences(options));
}

function install(
  scene: Scene,
  camera: Camera,
  {
    storage,
    requested,
    temporalResetIntegrated,
  }: ReturnType<typeof preferences>,
) {
  const engine = scene.getEngine();
  const resolution = worldResolution(engine);
  const instanceAttributes = engine.isWebGPU
    ? createTemporalInstanceAttributes(scene)
    : undefined;
  const skinHistory = createTemporalSkinHistory();
  const bonePalettes = createTemporalBonePalette(scene);
  let bonePaletteStatus = { changed: false, pending: false, qualified: 0 };
  let bonePaletteActive = false;
  let skinHistoryDirty = false;
  let skinHistoryReset = false;
  let temporalResetPending = false;
  const preparedSkeletons = new Set<number>();
  const skinSamples: { id: string; values: Float32Array }[] = [];
  let active: Bundle | undefined,
    pending: Bundle | undefined,
    disposed = false,
    waitingFrames = 0,
    bypassCaptureFailed = false,
    error: string | undefined;
  const capabilities = () => {
    const caps = engine.getCaps(),
      size = resolution?.world;
    return {
      maxSamples: caps.maxMSAASamples,
      maxTextureSize: Math.min(caps.maxTextureSize, caps.maxRenderTextureSize),
      width: size?.width ?? engine.getRenderWidth(),
      height: size?.height ?? engine.getRenderHeight(),
      temporalReprojection: !!(
        caps.texelFetch &&
        caps.drawBuffersExtension &&
        caps.textureHalfFloatRender &&
        caps.textureHalfFloatLinearFiltering
      ),
      temporalResetIntegrated,
    };
  };
  /** The engine only tells the size of the world once a pass scales it. */
  function show() {
    if (resolution) resolution.live = !!active?.scales;
  }
  function detach(bundle: Bundle) {
    if (bundle.direct) camera.detachPostProcess(bundle.direct);
    for (let i = 0; i < bundle.first.length; i++)
      camera.detachPostProcess(bundle.first[i]!);
    for (let i = 0; i < bundle.last.length; i++)
      camera.detachPostProcess(bundle.last[i]!);
  }
  function canBypassOffCapture(plan: AntialiasingPlan): boolean {
    if (
      resolution?.split ||
      plan.mode !== "off" ||
      plan.renderScale !== 1 ||
      plan.samples !== 1 ||
      plan.fxaa
    )
      return false;
    if (!isSingleSampleDirectContext(engine)) return false;
    const prepass = scene.prePassRenderer;
    if (prepass?.enabled || prepass?.defaultRT?.enabled) return false;
    if (hasForeignRenderPipeline(scene, camera, active?.taa ?? pending?.taa))
      return false;
    if (camera.outputRenderTarget || camera.customRenderTargets.length > 0)
      return false;
    if (camera.isRigCamera || camera._rigCameras.length > 0) return false;
    const activeCameras = scene.activeCameras;
    if (activeCameras && activeCameras.length > 0) {
      if (activeCameras.length !== 1 || activeCameras[0] !== camera)
        return false;
    } else if (scene.activeCamera !== camera) {
      return false;
    }
    const passes = camera._postProcesses;
    for (let i = 0; i < passes.length; i++) {
      const pass = passes[i];
      if (!pass) continue;
      if (isOwnedPass(pass, active) || isOwnedPass(pass, pending)) continue;
      return false;
    }
    return true;
  }
  function makeBypassBundle(plan: AntialiasingPlan): Bundle {
    return {
      first: [],
      last: [],
      plan,
      bypassed: true,
      dispose() {},
    };
  }
  /** Everything after this pass, the interface, is drawn at the size of the screen. */
  function toScreen(name: string) {
    const pass = new PassPostProcess(
      name,
      1,
      null,
      Texture.BILINEAR_SAMPLINGMODE,
      engine,
    );
    if (resolution)
      pass.onBeforeRenderObservable.add(() => {
        resolution.toScreen();
        engine.setViewport(whole);
      });
    return pass;
  }
  function makeCaptureBundle(plan: AntialiasingPlan): Bundle {
    // The first offscreen target owns MSAA coverage. A single-sample target also
    // makes Off real when the underlying context has hardware AA or foreign passes.
    const scales = !!resolution?.split;
    if (scales && plan.mode === "off") {
      const only = toScreen("sidereal-aa-scale");
      return {
        first: [],
        last: [only],
        plan,
        scales,
        dispose: () => only.dispose(camera),
      };
    }
    const capture = new PassPostProcess(
      "sidereal-aa-scene",
      plan.renderScale,
      null,
      Texture.BILINEAR_SAMPLINGMODE,
      engine,
    );
    capture.samples = plan.samples;
    const last: PostProcess[] = plan.fxaa
      ? [
          new FxaaPostProcess(
            "sidereal-aa-fxaa",
            1,
            null,
            Texture.BILINEAR_SAMPLINGMODE,
            engine,
          ),
        ]
      : [];
    if (plan.renderScale > 1 || scales)
      last.push(
        toScreen(scales ? "sidereal-aa-scale" : "sidereal-aa-downsample"),
      );
    const direct =
      scales && last.length === 1 && plan.renderScale === 1
        ? toScreen("sidereal-aa-scene-scale")
        : undefined;
    if (direct) direct.samples = plan.samples;
    return {
      first: [capture],
      last,
      plan,
      scales,
      ...(direct ? { direct, directOnly: [direct] } : {}),
      dispose() {
        direct?.dispose(camera);
        capture.dispose(camera);
        for (let i = 0; i < last.length; i++) last[i]!.dispose(camera);
      },
    };
  }
  function make(plan: AntialiasingPlan): Bundle {
    if (plan.mode === "taa") {
      const before = new Set(camera._postProcesses);
      const taa = new TAARenderingPipeline("sidereal-temporal-aa", scene, [
        camera,
      ]);
      taa.reprojectHistory = true;
      // Babylon registers its jitter factory globally; scope new material
      // assignment to this scene so inventory/portrait preview scenes stay neutral.
      const manager = (
        taa as unknown as {
          _taaThinPostProcess: {
            _taaMaterialManager?: {
              _getPlugin(material: Material): unknown;
            };
          };
        }
      )._taaThinPostProcess._taaMaterialManager;
      if (manager) {
        const getPlugin = manager._getPlugin.bind(manager);
        manager._getPlugin = (material) =>
          material.getScene() === scene ? getPlugin(material) : null;
      }
      taa.clampHistory = true;
      taa.disableOnCameraMove = true;
      taa.samples = 8;
      if (!taa.reprojectHistory) {
        disposeTemporal(taa);
        return make(
          resolveAntialiasing({ mode: "fxaa", samples: 4 }, capabilities()),
        );
      }
      const first = camera._postProcesses.filter(
        (p): p is PostProcess => !!p && !before.has(p),
      );
      taa.isEnabled = false;
      const last = resolution?.split ? [toScreen("sidereal-aa-scale")] : [];
      return {
        first,
        last,
        plan,
        scales: last.length > 0,
        taa,
        dispose() {
          for (const pass of last) pass.dispose(camera);
          disposeTemporal(taa);
        },
      };
    }
    if (canBypassOffCapture(plan)) return makeBypassBundle(plan);
    return makeCaptureBundle(plan);
  }
  function reconcile() {
    if (disposed) return;
    const plan = resolveAntialiasing(requested, capabilities());
    const now = pending ?? active;
    if (samePlan(plan, now?.plan) && !!now?.scales === !!resolution?.split)
      return;
    pending?.dispose();
    pending = undefined;
    // Never keep two TAA material plugin owners alive.
    if (active?.taa) {
      detach(active);
      active.dispose();
      active = undefined;
      show();
    }
    pending = make(plan);
    waitingFrames = 0;
    bypassCaptureFailed = false;
    error = undefined;
  }
  function promotePending(countWaitingFrame: boolean) {
    if (!pending) return;
    if (pending.bypassed && !canBypassOffCapture(pending.plan)) {
      pending.dispose();
      pending = makeCaptureBundle(pending.plan);
      waitingFrames = 0;
    } else if (
      !pending.bypassed &&
      pending.plan.mode === "off" &&
      canBypassOffCapture(pending.plan)
    ) {
      pending.dispose();
      pending = makeBypassBundle(pending.plan);
      waitingFrames = 0;
    }
    if (isBundleReady(pending)) {
      if (active) {
        detach(active);
        active.dispose();
      }
      active = pending;
      pending = undefined;
      waitingFrames = 0;
      bypassCaptureFailed = false;
      if (active.taa) active.taa.isEnabled = true;
      show();
    } else if (countWaitingFrame && ++waitingFrames > 300) {
      if (
        active?.bypassed &&
        !pending.bypassed &&
        samePlan(pending.plan, active.plan)
      ) {
        bypassCaptureFailed = true;
      }
      pending.dispose();
      pending = undefined;
      error =
        "Antialiasing shaders did not become ready; previous rendering retained.";
    }
  }
  function recheckOffBypass() {
    if (!active || active.plan.mode !== "off") return;
    const eligible = canBypassOffCapture(active.plan);
    if (active.bypassed) {
      if (eligible) {
        bypassCaptureFailed = false;
        if (
          pending &&
          !pending.bypassed &&
          samePlan(pending.plan, active.plan)
        ) {
          pending.dispose();
          pending = undefined;
          waitingFrames = 0;
        }
        return;
      }
      if (!pending && !bypassCaptureFailed) {
        pending = makeCaptureBundle(active.plan);
        waitingFrames = 0;
        error = undefined;
      }
      if (
        pending &&
        !pending.bypassed &&
        samePlan(pending.plan, active.plan) &&
        isBundleReady(pending)
      ) {
        active.dispose();
        active = pending;
        pending = undefined;
        waitingFrames = 0;
        bypassCaptureFailed = false;
        show();
      }
    } else if (eligible && !pending) {
      detach(active);
      active.dispose();
      active = makeBypassBundle(active.plan);
      bypassCaptureFailed = false;
      show();
    }
  }
  function order() {
    if (!active) return;
    const passes = camera._postProcesses,
      bundle = active;
    let { first, last } = bundle;
    if (
      bundle.direct &&
      !passes.some((pass) => pass && !isOwnedPass(pass, bundle))
    ) {
      first = nothing;
      last = bundle.directOnly!;
    }
    // The first camera pass owns depth. Plain FXAA can take the scene
    // directly. Keep the capture if an effect needs to run before FXAA.
    if (
      bundle.plan.mode === "fxaa" &&
      directFxaaScenes.has(scene) &&
      !scene.prePassRenderer?.enabled &&
      !passes.some((pass) => pass && !isOwnedPass(pass, bundle))
    )
      first = nothing;
    // A removed first pass would otherwise look like a foreign middle pass.
    if (
      (first === bundle.first || !passes.includes(bundle.first[0]!)) &&
      isOrderSatisfied(passes, first, last)
    )
      return;
    const current: PostProcess[] = [];
    for (let i = 0; i < passes.length; i++) {
      const pass = passes[i];
      if (pass !== null) current.push(pass);
    }
    const desired = antialiasingPassOrder(
      current.filter(
        (pass) =>
          first.includes(pass) ||
          last.includes(pass) ||
          !isOwnedPass(pass, bundle),
      ),
      first,
      last,
    );
    for (let i = 0; i < current.length; i++)
      camera.detachPostProcess(current[i]!);
    for (let i = 0; i < desired.length; i++)
      camera.attachPostProcess(desired[i]!, i);
    // Babylon detach leaves null slots. Reuse slots and discard only the empty
    // tail so repeated preference/selection changes do not grow the scan list.
    while (passes.length > 0 && passes[passes.length - 1] === null)
      passes.pop();
  }
  const frame = scene.onBeforeRenderObservable.add(() => {
    promotePending(true);
    recheckOffBypass();
    order();
  });
  // Other scene observers may attach selection/display effects after ours.
  // Enforce bypass eligibility and final order immediately before camera rendering.
  const cameraFrame = scene.onBeforeCameraRenderObservable.add(
    (renderingCamera) => {
      if (renderingCamera !== camera) return;
      const taaActive = !!active?.taa;
      if (taaActive || bonePaletteActive) {
        bonePaletteStatus = bonePalettes.update(taaActive);
        bonePaletteActive = taaActive;
        if (bonePaletteStatus.changed) resetHistory();
      }
      if (taaActive) {
        preparedSkeletons.clear();
        skinSamples.length = 0;
        const meshes = scene.meshes;
        for (let i = 0; i < meshes.length; i++) {
          const mesh = meshes[i]!;
          const skeleton = mesh.skeleton;
          if (
            !skeleton?.isUsingTextureForMatrices ||
            !mesh.isEnabled() ||
            !mesh.isVisible ||
            mesh.visibility <= 0
          )
            continue;
          if (
            skeleton.needInitialSkinMatrix &&
            !preparedSkeletons.has(skeleton.uniqueId)
          ) {
            skeleton.prepare(true);
            preparedSkeletons.add(skeleton.uniqueId);
          }
          skinSamples.push({
            id:
              skeleton.uniqueId +
              (skeleton.needInitialSkinMatrix ? ":" + mesh.uniqueId : ""),
            values: skeleton.getTransformMatrices(mesh),
          });
        }
        skinHistoryDirty = true;
        skinHistoryReset = skinHistory.sample(skinSamples);
        skinSamples.length = 0;
        if (skinHistoryReset) resetHistory();
      } else if (skinHistoryDirty) {
        skinHistory.clear();
        skinHistoryDirty = false;
        skinHistoryReset = false;
      }
      if (temporalResetPending && active?.taa) {
        // One history invalidation at the render boundary, without toggling
        // material defines or pipeline attachments during animated skin frames.
        (
          active.taa as unknown as { _taaThinPostProcess: { _reset(): void } }
        )._taaThinPostProcess._reset();
      }
      temporalResetPending = false;
      recheckOffBypass();
      order();
    },
  );
  const drawn = scene.onAfterCameraRenderObservable.add(() =>
    resolution?.toWorld(),
  );
  const resize = engine.onResizeObservable.add(() => {
    reconcile();
    resetHistory();
  });
  function resetHistory() {
    if (disposed || !active?.taa) return;
    temporalResetPending = true;
  }
  function set(patch: Partial<AntialiasingSettings>) {
    if (disposed) return;
    requested = normalizeAntialiasing(patch, requested);
    try {
      storage?.setItem(ANTIALIASING_STORAGE_KEY, JSON.stringify(requested));
    } catch {
      /* session preference remains */
    }
    reconcile();
  }
  reconcile();
  let cachedSnapshot: AntialiasingSnapshot | undefined;
  let snapRequested: AntialiasingSettings | undefined;
  let snapActive: Bundle | undefined;
  let snapPending = false;
  let snapError: string | undefined;
  let snapPalettePending = false;
  let snapPaletteQualified = 0;
  let snapSkinReset = false;
  return {
    /** With a wave attached the combined scale pass splits back into capture
     * and scale. The camera's current pass list may still show the shortcut. */
    waveTargets() {
      return {
        capture: active?.first.at(-1),
        beforeFinalPass: !!active?.last.length,
      };
    },
    snapshot(): AntialiasingSnapshot {
      const hasPending = !!pending;
      if (
        cachedSnapshot &&
        snapRequested === requested &&
        snapActive === active &&
        snapPending === hasPending &&
        snapError === error &&
        snapPalettePending === bonePaletteStatus.pending &&
        snapPaletteQualified === bonePaletteStatus.qualified &&
        snapSkinReset === skinHistoryReset
      )
        return cachedSnapshot;
      snapRequested = requested;
      snapActive = active;
      snapPending = hasPending;
      snapError = error;
      snapPalettePending = bonePaletteStatus.pending;
      snapPaletteQualified = bonePaletteStatus.qualified;
      snapSkinReset = skinHistoryReset;
      cachedSnapshot = {
        requested: { ...requested },
        temporalBonePalettes: {
          pending: bonePaletteStatus.pending,
          qualified: bonePaletteStatus.qualified,
        },
        effective: active
          ? {
              ...active.plan,
              ...(skinHistoryReset
                ? {
                    reason:
                      "TAA history reset while visible character skin changes; per-bone motion vectors are unavailable.",
                  }
                : {}),
            }
          : {
              mode: "off",
              samples: 1,
              renderScale: 1,
              fxaa: false,
            },
        pending: hasPending,
        ...(error ? { error } : {}),
      };
      return cachedSnapshot;
    },
    set,
    reset: () => set({ ...ANTIALIASING_DEFAULTS }),
    resetHistory,
    /** Advance pending AA bundle promotion and pass order without notifying scene render observers
     * (used during held WebGPU loading ticks before the first real draw). */
    stepPending() {
      if (disposed) return;
      promotePending(true);
      recheckOffBypass();
      order();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.onBeforeRenderObservable.remove(frame);
      scene.onBeforeCameraRenderObservable.remove(cameraFrame);
      engine.onResizeObservable.remove(resize);
      scene.onAfterCameraRenderObservable.remove(drawn);
      bonePalettes.dispose();
      instanceAttributes?.dispose();
      pending?.dispose();
      active?.dispose();
      pending = active = undefined;
    },
  };
}
