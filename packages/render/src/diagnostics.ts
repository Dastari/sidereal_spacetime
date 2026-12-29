import { frameWork } from "./interface-work";
import type { FlightMetrics } from "./flight-motion";
import { createFrameCapture, type CaptureControls } from "./frame-capture";
export type { CaptureControls };
export type { GapWork, ObserveGap } from "./update-work";
import {
  createEffectErrorTracker,
  getSceneEffectErrorTracker,
  redactEffectName,
  redactEffectText,
  sanitizeEffectErrorSnapshot,
  type EffectErrorLanguage,
  type EffectErrorRecord,
  type EffectErrorSnapshot,
  type EffectErrorStage,
  type EffectErrorTracker,
  type EffectErrorTrackerOptions,
} from "./effect-errors";
export {
  createEffectErrorTracker,
  getSceneEffectErrorTracker,
  redactEffectName,
  redactEffectText,
  sanitizeEffectErrorSnapshot,
  type EffectErrorLanguage,
  type EffectErrorRecord,
  type EffectErrorSnapshot,
  type EffectErrorStage,
  type EffectErrorTracker,
  type EffectErrorTrackerOptions,
};
import {
  createSessionResourceTracker,
  diffResourceCounts,
  enableSceneSessionTracking,
  getSceneSessionTracker,
  notifySceneViewTransition,
  readSceneResourceCounts,
  readSessionTrackingQuery,
  RESOURCE_COUNT_KEYS,
  runRepeatedViewSwitchProbe,
  sanitizeSessionResourceSnapshot,
  SESSION_TRACKING_QUERY_PARAM,
  type RepeatedViewSwitchProbeOptions,
  type RepeatedViewSwitchReport,
  type RepeatedViewSwitchStep,
  type ResourceCountKey,
  type ResourceCounts,
  type SessionResourceSnapshot,
  type SessionResourceTracker,
  type SessionResourceTrackerOptions,
  type ViewTransitionSample,
  type ViewTransitionStats,
} from "./session-resources";
export {
  createSessionResourceTracker,
  diffResourceCounts,
  enableSceneSessionTracking,
  getSceneSessionTracker,
  notifySceneViewTransition,
  readSceneResourceCounts,
  readSessionTrackingQuery,
  RESOURCE_COUNT_KEYS,
  runRepeatedViewSwitchProbe,
  sanitizeSessionResourceSnapshot,
  SESSION_TRACKING_QUERY_PARAM,
  type RepeatedViewSwitchProbeOptions,
  type RepeatedViewSwitchReport,
  type RepeatedViewSwitchStep,
  type ResourceCountKey,
  type ResourceCounts,
  type SessionResourceSnapshot,
  type SessionResourceTracker,
  type SessionResourceTrackerOptions,
  type ViewTransitionSample,
  type ViewTransitionStats,
};
import type { Scene } from "@babylonjs/core/scene";
import {
  readSceneCapture,
  type CaptureDiagnostics,
} from "./capture-diagnostics";
import { meshesByRole, type MeshRoleCounts } from "./mesh-roles";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { FrameErrors } from "./frame-guard";

export interface RenderDiagnosticsOptions {
  effectErrors?: EffectErrorTrackerOptions;
  /** Opt-in long-session resource tracking across view transitions. Defaults to `?renderSessionTrack=1` query check (false otherwise). */
  sessionTracking?: boolean | SessionResourceTrackerOptions;
  /** Optional URL search string override for deterministic query parsing in tests. */
  querySearch?: string;
}

export type RenderDiagnostics = {
  pipelineHistory?: readonly import("./visible-pipelines").PipelineCreation[];
  sceneKind?: "world" | "world-preview" | "training";
  planetBuild?: { lastBuildMs?: number; pendingBuilds: number };
  renderBackend?: import("./render-backend").RenderBackend;
  snapshotRendering?: { enabled: boolean; armed: boolean; reason: string };
  sceneCapture?: CaptureDiagnostics;
  meshesByRole?: MeshRoleCounts;
  debugOverlays?: import("./debug-overlays").DebugOverlaySnapshot;
  localLightBudget?: {
    limit: import("./local-light-budget").LocalLightLimit;
    eligibleLights: number;
    enabledLights: number;
    enabledShadowLights: number;
  };
  debugFeatures?: import("./debug-features").DebugFeatures;
  antialiasing?: import("./antialiasing-settings").AntialiasingSnapshot;
  renderQuality?: import("./render-quality").RenderQuality;
  effectErrors?: EffectErrorSnapshot;
  /** Pictures that were not finished, since the page was loaded. */
  frameErrors?: FrameErrors;
  sessionResources?: SessionResourceSnapshot;
  fps: number;
  frameMs: number;
  renderCpuMs: number;
  frameCpuMs?: number;
  updateCpuMs?: number;
  gpuFrameMs?: number;
  webgpuFramesInFlight?: number;
  transparentMeshes?: number;
  allocatedShadowMaps?: number;
  environmentTexturePresent?: boolean;
  cameraPostProcesses?: string[];
  customRenderTargets?: number;
  cameraRadius?: number;
  cameraElevationDegrees?: number;
  drawCalls: number;
  activeMeshes: number;
  totalMeshes: number;
  activeIndices: number;
  materials: number;
  textures: number;
  lights: number;
  shadowMaps: number;
  renderWidth: number;
  renderHeight: number;
  hardwareScale: number;
};

/** On-demand presentation counters; never reads or writes authoritative state. */
export function createRenderDiagnostics(
  scene: Scene,
  options?: RenderDiagnosticsOptions,
) {
  let instrument: SceneInstrumentation | undefined;
  let snapshot: RenderDiagnostics | undefined;
  let sampledAt = -Infinity;
  let afterFrame: Observer<Scene> | null = null;
  const engine = scene.getEngine();
  let frameCpuMs: number | undefined, updateCpuMs: number | undefined;
  const gpu = engine as typeof engine & {
    maxFramesInFlight?: number;
    captureGPUFrameTime?: (enabled: boolean) => void;
    getGPUFrameTimeCounter?: () => { current: number; lastSecAverage: number };
  };
  let gpuCapture = false;
  let open = false;
  const effectErrors = createEffectErrorTracker(scene, options?.effectErrors);
  let ownedSessionTracker: SessionResourceTracker | undefined;
  const activeSessionTracker = () => {
    if (ownedSessionTracker?.enabled) return ownedSessionTracker;
    const external = getSceneSessionTracker(scene);
    return external?.enabled ? external : undefined;
  };
  const enableSessionTracking = (
    trackerOptions?: SessionResourceTrackerOptions,
  ): SessionResourceTracker => {
    if (ownedSessionTracker?.enabled) return ownedSessionTracker;
    ownedSessionTracker?.dispose();
    ownedSessionTracker = createSessionResourceTracker(scene, trackerOptions);
    return ownedSessionTracker;
  };
  const disableSessionTracking = () => {
    ownedSessionTracker?.dispose();
    ownedSessionTracker = undefined;
  };
  if (options?.sessionTracking === true) {
    enableSessionTracking();
  } else if (
    options?.sessionTracking &&
    typeof options.sessionTracking === "object"
  ) {
    enableSessionTracking(options.sessionTracking);
  } else if (
    options?.sessionTracking === undefined &&
    readSessionTrackingQuery(options?.querySearch)
  ) {
    enableSessionTracking();
  }
  const capture = createFrameCapture(
    scene,
    () => {
      if (!open && !frameWork.has(scene)) stop();
    },
    {
      effectErrors: () => effectErrors.snapshot(),
      frameErrors: () => tools.frameErrors?.(),
      sessionResources: () => activeSessionTracker()?.snapshot(),
    },
  );
  function stop() {
    scene.onAfterRenderObservable.remove(afterFrame);
    afterFrame = null;
    instrument?.dispose();
    instrument = undefined;
    snapshot = undefined;
    sampledAt = -Infinity;
    if (gpuCapture) {
      gpu.captureGPUFrameTime?.(false);
      gpuCapture = false;
    }
  }
  function sampleCompletedFrame() {
    if (!instrument) return;
    const now = performance.now();
    if (!snapshot || now - sampledAt >= 500) {
      sampledAt = now;
      const fps = engine.getFps();
      const gpuCounter = gpuCapture
        ? gpu.getGPUFrameTimeCounter?.()
        : undefined;
      const gpuNs = gpuCounter
        ? gpuCounter.lastSecAverage || gpuCounter.current
        : 0;
      const camera = scene.activeCamera;
      const orbit = camera as typeof camera & {
        radius?: number;
        beta?: number;
      };
      const session = activeSessionTracker()?.snapshot();
      snapshot = {
        fps,
        frameCpuMs,
        updateCpuMs,
        webgpuFramesInFlight: engine.isWebGPU
          ? gpu.maxFramesInFlight
          : undefined,
        gpuFrameMs: gpuNs > 0 ? gpuNs / 1e6 : undefined,
        frameMs: fps > 0 ? 1000 / fps : 0,
        // CPU scene submission includes render targets and UI observers. This
        // is not GPU duration; GPU timers are not uniformly supported.
        renderCpuMs:
          instrument.frameTimeCounter.lastSecAverage ||
          instrument.frameTimeCounter.current,
        drawCalls: instrument.drawCallsCounter.current,
        activeMeshes: scene.getActiveMeshes().length,
        totalMeshes: scene.meshes.length,
        meshesByRole: meshesByRole(scene),
        activeIndices: scene.getActiveIndices(),
        materials: scene.materials.length,
        textures: scene.textures.length,
        lights: scene.lightsEnabled
          ? scene.lights.filter((light) => light.isEnabled()).length
          : 0,
        // Eligible maps, not passes rendered this frame: cached maps may skip
        // refresh. Babylon's scheduling gate does not check lightsEnabled.
        shadowMaps: scene.shadowsEnabled
          ? scene.lights.filter(
              (light) =>
                light.isEnabled() &&
                light.shadowEnabled &&
                light.getShadowGenerator() !== null,
            ).length
          : 0,
        allocatedShadowMaps: scene.lights.filter(
          (light) => light.getShadowGenerator() !== null,
        ).length,
        // Attached/allocated presentation state, not proof these passes ran.
        // Babylon exposes its attached chain through _postProcesses; no public
        // equivalent exists in the pinned version. Null slots are detached.
        environmentTexturePresent: !!scene.environmentTexture,
        cameraPostProcesses:
          camera?._postProcesses
            .filter((pass) => pass !== null)
            .map((pass) => pass.name) ?? [],
        sceneCapture: readSceneCapture(scene),
        customRenderTargets: scene.customRenderTargets.length,
        cameraRadius:
          typeof orbit?.radius === "number" ? orbit.radius : undefined,
        cameraElevationDegrees:
          typeof orbit?.beta === "number"
            ? ((Math.PI / 2 - orbit.beta) * 180) / Math.PI
            : undefined,
        transparentMeshes: Array.from(
          { length: scene.getActiveMeshes().length },
          (_, i) => scene.getActiveMeshes().data[i],
        ).filter((mesh) => mesh?.material?.needAlphaBlendingForMesh(mesh))
          .length,
        renderWidth: engine.getRenderWidth(),
        renderHeight: engine.getRenderHeight(),
        hardwareScale: engine.getHardwareScalingLevel(),
        effectErrors: effectErrors.snapshot(),
        frameErrors: tools.frameErrors?.(),
        ...(session ? { sessionResources: session } : {}),
      };
    }
  }
  const tools = {
    /** The game's own loop knows them. */
    frameErrors: undefined as (() => FrameErrors | undefined) | undefined,
    latest: () => snapshot,
    effectErrors: () => effectErrors.snapshot(),
    sessionResources: () => activeSessionTracker()?.snapshot(),
    enableSessionTracking,
    disableSessionTracking,
    recordViewTransition: (view: string) =>
      activeSessionTracker()?.recordTransition(view),
    get capturing() {
      return capture.active;
    },
    controls(snapshot: () => RenderDiagnostics | undefined): CaptureControls {
      return {
        remainingMs: capture.remainingMs,
        json: capture.json,
        download: capture.download,
        start: (observe) => {
          if (instrument) capture.start(instrument, snapshot, observe);
        },
      };
    },
    recordFrameCpu(
      totalMs: number,
      updateMs: number,
      start?: number,
      renderMs?: number,
      flight?: FlightMetrics,
    ) {
      if (start !== undefined && renderMs !== undefined)
        capture.record(start, totalMs, updateMs, renderMs, flight);
      if (instrument && !open && !capture.active && !frameWork.has(scene))
        stop();
      frameCpuMs =
        frameCpuMs === undefined ? totalMs : frameCpuMs * 0.9 + totalMs * 0.1;
      updateCpuMs =
        updateCpuMs === undefined
          ? updateMs
          : updateCpuMs * 0.9 + updateMs * 0.1;
    },
    read(enabled: boolean): RenderDiagnostics | undefined {
      open = enabled && !scene.isDisposed;
      if (!open) {
        if (!capture.active && !frameWork.has(scene)) stop();
        return undefined;
      }
      if (!instrument) {
        if (
          engine.getCaps().timerQuery &&
          typeof gpu.captureGPUFrameTime === "function" &&
          typeof gpu.getGPUFrameTimeCounter === "function"
        ) {
          gpu.captureGPUFrameTime(true);
          gpuCapture = true;
        }
        instrument = new SceneInstrumentation(scene);
        instrument.captureFrameTime = true;
        // HUD painting happens before drawing, after Babylon resets counters.
        // Sample only after a complete frame, following instrumentation's own
        // observer, so the overlay never reports reset or accumulated counters.
        afterFrame = scene.onAfterRenderObservable.add(sampleCompletedFrame);
      }
      return snapshot;
    },
    dispose() {
      capture.dispose();
      stop();
      effectErrors.dispose();
      disableSessionTracking();
    },
  };
  return tools;
}
