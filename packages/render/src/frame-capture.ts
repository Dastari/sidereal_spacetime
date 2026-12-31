import { recordPipelineMisses } from "./visible-pipelines";
import { updateWork, watchUpdates, type ObserveGap } from "./update-work";
import type { FlightMetrics } from "./flight-motion";
import type { Scene } from "@babylonjs/core/scene";
import type { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import { Tools } from "@babylonjs/core/Misc/tools";
import type { RenderDiagnostics } from "./diagnostics";
import {
  sanitizeEffectErrorSnapshot,
  type EffectErrorSnapshot,
} from "./effect-errors";
import {
  sanitizeSessionResourceSnapshot,
  type SessionResourceSnapshot,
} from "./session-resources";
import type { FrameErrors } from "./frame-guard";
import {
  interfaceWork,
  materialScanWork,
  type InterfaceWork,
} from "./interface-work";
import {
  readVisibleWork,
  watchRenderPasses,
  type VisibleWork,
} from "./render-passes";
import { measureComputer, watchFrameParts } from "./frame-parts";

export const CAPTURE_MS = 10000;
export interface CaptureControls {
  remainingMs(): number;
  start(observe?: ObserveGap): void;
  json(): string | undefined;
  download(): void;
}
const heapMB = () => {
  const { memory } = performance as Performance & {
    memory?: { usedJSHeapSize: number };
  };
  return memory && memory.usedJSHeapSize / 1e6;
};
const round = (v: number) => Math.round(v * 100) / 100;
// Keep a short sample before installing the timers around engine methods.
// The normal frame loop already has all three values. No polling or scene reads.
const HISTORY = 120;
function frameHistory() {
  const starts = new Float64Array(HISTORY),
    cpu = new Float64Array(HISTORY),
    update = new Float64Array(HISTORY);
  let count = 0;
  return {
    add(start: number, cpuMs: number, updateMs: number) {
      const at = count++ % HISTORY;
      starts[at] = start;
      cpu[at] = cpuMs;
      update[at] = updateMs;
    },
    take(now: number) {
      const times: number[] = [],
        costs: number[] = [],
        updates: number[] = [];
      for (let i = Math.max(0, count - HISTORY); i < count; i++) {
        const at = i % HISTORY;
        if (now - starts[at] > 2000) continue;
        times.push(starts[at]);
        costs.push(cpu[at]);
        updates.push(update[at]);
      }
      count = 0;
      if (times.length < 2) return null;
      const span = times[times.length - 1] - times[0];
      if (span <= 0) return null;
      const intervals = times.slice(1).map((t, i) => t - times[i]);
      return {
        frames: times.length,
        fps: round((1000 * (times.length - 1)) / span),
        intervalMs: stats(intervals),
        betweenFramesMs: stats(
          intervals.map((dt, i) => Math.max(0, dt - costs[i])),
        ),
        cpuMs: stats(costs),
        updateMs: stats(updates),
      };
    },
  };
}
// One short dependency chain per occupied second, outside the measured frame.
// A scheduling pause can skew a single sample. Compare the trend with CPU time.
function measureProbe() {
  const start = performance.now();
  let value = 0;
  for (let i = 1; i <= 32768; i++) value = Math.sqrt(value + i);
  return value > 0 ? performance.now() - start : undefined;
}

type Frame = Record<string, number | undefined> & { atMs: number };
function stats(values: number[]) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const percentile = (p: number) =>
    round(sorted[Math.ceil(sorted.length * p) - 1]);
  return {
    samples: sorted.length,
    mean: round(sorted.reduce((a, b) => a + b, 0) / sorted.length),
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
    max: percentile(1),
  };
}
export function summarizeFrames(frames: Frame[]) {
  const metrics = Object.fromEntries(
    Object.keys(frames[0] ?? {})
      .filter((k) => k !== "atMs")
      .map((k) => [k, stats(frames.map((f) => f[k] ?? NaN))]),
  );
  const timeline = Array.from({ length: 10 }, (_, s) => {
    const bucket = frames.filter((f) => Math.floor(f.atMs / 1000) === s);
    const mean = (k: string) =>
      stats(bucket.map((f) => f[k] ?? NaN))?.mean ?? null;
    return {
      second: s + 1,
      frames: bucket.length,
      frameMs: mean("intervalMs"),
      cpuMs: mean("cpuMs"),
      gpuMs: mean("gpuMs"),
      updateMs: mean("updateMs"),
      renderMs: mean("renderMs"),
      meshEvaluationMs: mean("meshEvaluationMs"),
      targetsMs: mean("targetsMs"),
      animationMs: mean("animationMs"),
      drawMs: mean("drawMs"),
      betweenFramesMs: mean("betweenFramesMs"),
      probeMs: mean("probeMs"),
      activeMeshes: mean("activeMeshes"),
      indices: mean("indices"),
      draws: mean("draws"),
      interfaceMs: mean("interfaceMs"),
      interfaceSentKB: mean("interfaceSentKB"),
      heapMB: mean("heapMB"),
      flightHolds: bucket.filter((f) => f.flightHeld === 1).length,
    };
  });
  const worst = frames
    .filter((f) => f.intervalMs !== undefined)
    .sort((a, b) => b.intervalMs! - a.intervalMs!)
    .slice(0, 5)
    .map((f) =>
      Object.fromEntries(
        Object.entries(f).map(([k, v]) => [
          k,
          v === undefined ? null : round(v),
        ]),
      ),
    );
  return {
    frames: frames.length,
    fps: round((frames.length * 1000) / CAPTURE_MS),
    over50ms: frames.filter((f) => (f.intervalMs ?? 0) > 50).length,
    // End to end: the work of this frame belongs to the gap that ends
    // with it. The existing intervalMs is measured start to start.
    longFrames: frames.filter((f) => (f.completionGapMs ?? 0) > 50).slice(-20),
    metrics,
    timeline,
    worst,
  };
}

// Deliberately whitelist settings. The live planet, overlay and scene objects
// can include identifiers, URLs and errors outside the diagnostics schema.
export function captureSettings(d: RenderDiagnostics | undefined) {
  if (!d) return null;
  return {
    scene: d.sceneKind,
    backend: d.renderBackend,
    quality: d.renderQuality,
    features: d.debugFeatures,
    antialiasing: d.antialiasing && {
      requested: d.antialiasing.requested,
      mode: d.antialiasing.effective.mode,
      samples: d.antialiasing.effective.samples,
      renderScale: d.antialiasing.effective.renderScale,
      fxaa: d.antialiasing.effective.fxaa,
      pending: d.antialiasing.pending,
    },
    resolution: [d.renderWidth, d.renderHeight],
    hardwareScale: d.hardwareScale,
    localLights: d.localLightBudget,
    shadowMaps: d.shadowMaps,
    allocatedShadowMaps: d.allocatedShadowMaps,
    lights: d.lights,
    meshesByRole: d.meshesByRole,
    totalMeshes: d.totalMeshes,
    activeMeshes: d.activeMeshes,
    transparentMeshes: d.transparentMeshes,
    materials: d.materials,
    textures: d.textures,
    postProcesses: d.cameraPostProcesses,
    sceneCapture: d.sceneCapture,
    customRenderTargets: d.customRenderTargets,
    environmentTexture: d.environmentTexturePresent,
    cameraRadius: d.cameraRadius,
    elevationDeg: d.cameraElevationDegrees,
    snapshotRendering: d.snapshotRendering,
    planetBuild: {
      lastBuildMs: d.planetBuild?.lastBuildMs,
      pending: d.planetBuild?.pendingBuilds,
    },
    effectErrors: sanitizeEffectErrorSnapshot(d.effectErrors),
    sessionResources: sanitizeSessionResourceSnapshot(d.sessionResources),
  };
}

export interface FrameCaptureExtras {
  effectErrors?: () => EffectErrorSnapshot;
  frameErrors?: () => FrameErrors | undefined;
  sessionResources?: () => SessionResourceSnapshot | undefined;
}

/** Completed frames only. No scene readback, uploads or synthetic movement. */
export function createFrameCapture(
  scene: Scene,
  finish: () => void,
  extras?: FrameCaptureExtras,
) {
  const engine = scene.getEngine();
  const history = frameHistory();
  let beforeCapture: ReturnType<typeof history.take> = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let report: string | undefined;
  let endPipelines: ReturnType<typeof recordPipelineMisses>;
  let begin = 0;
  let frames: Frame[] = [];
  let instrument: SceneInstrumentation | undefined;
  let before: ReturnType<typeof captureSettings> = null;
  let read: (() => RenderDiagnostics | undefined) | undefined;
  let previous: number | undefined;
  let previousEnd: number | undefined;
  let shaders = 0,
    textures = 0,
    lastPipelines = 0;
  // Babylon counts both synchronous misses and completed async builds
  // across WebGPU engines on this page. Avoid loading WebGPU on WebGL.
  const pipelineCount = () =>
    (
      engine as unknown as {
        _cacheRenderPipeline?: { constructor: { NumCacheMiss?: number } };
      }
    )._cacheRenderPipeline?.constructor.NumCacheMiss;
  const shader = () => {
    shaders++;
  };
  const texture = () => {
    textures++;
  };
  const gpu = engine as typeof engine & {
    getGPUFrameTimeCounter?: () => { count: number; current: number };
  };
  let gpuCount = 0;
  let drawn: InterfaceWork | undefined;
  /** What the interface did since the last frame. The mean of the paints is
   * the share of frames with one. */
  const interfaceSince = () => {
    const now = interfaceWork.get(scene)?.(),
      last = drawn;
    drawn = now;
    if (!now || !last) return {};
    const since = (k: Exclude<keyof InterfaceWork, "causes">) =>
      (now[k] ?? 0) - (last[k] ?? 0);
    return {
      interfaceMs: since("paintMs"),
      interfacePaints: since("repaints"),
      interfaceMarkPaints: since("markPaints"),
      interfacePartPaints: since("pieces"),
      interfaceSentKB: since("uploadedBytes") / 1000,
    };
  };
  let causesBefore: ReadonlyMap<string, number> | undefined;
  /** What the interface painted for during the recording, the most frequent first. */
  const interfaceCauses = () =>
    Object.fromEntries(
      [...(interfaceWork.get(scene)?.().causes ?? [])]
        .map(
          ([cause, n]) => [cause, n - (causesBefore?.get(cause) ?? 0)] as const,
        )
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1]),
    );
  let passes: ReturnType<typeof watchRenderPasses> | undefined;
  let updates: ReturnType<typeof watchUpdates> | undefined;
  let parts: ReturnType<typeof watchFrameParts> | undefined;
  let computer: ReturnType<typeof measureComputer> | undefined;
  let lastProbeSecond = -1;
  let work: VisibleWork | undefined;
  let hidden = false;
  const visibility = () => {
    hidden ||= document.hidden;
  };
  const stop = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    endPipelines?.();
    endPipelines = undefined;
    timer = undefined;
    engine.onBeforeShaderCompilationObservable.removeCallback(shader);
    materialScanWork.delete(scene);
    updates?.stop();
    updateWork.delete(scene);
    updates = undefined;
    scene.onNewTextureAddedObservable.removeCallback(texture);
    parts?.stop();
    passes?.stop();
    parts = passes = undefined;
    if (typeof document !== "undefined")
      document.removeEventListener("visibilitychange", visibility);
    if (instrument) {
      instrument.captureActiveMeshesEvaluationTime = false;
      instrument.captureRenderTargetsRenderTime = false;
      instrument.captureAnimationsTime = false;
      instrument.captureRenderTime = false;
    }
    instrument = undefined;
    read = undefined;
    frames = [];
  };
  function complete() {
    const named = parts?.stop(),
      seen = passes?.stop();
    parts = passes = undefined;
    try {
      const info = (
        engine as typeof engine & {
          getInfo?: () => {
            vendor: string;
            renderer: string;
            version: string;
          };
        }
      ).getInfo?.();
      const endDiagnostics = read?.();
      const effectErrors = sanitizeEffectErrorSnapshot(
        extras?.effectErrors?.() ?? endDiagnostics?.effectErrors,
      );
      const sessionResources = sanitizeSessionResourceSnapshot(
        extras?.sessionResources?.() ?? endDiagnostics?.sessionResources,
      );
      const scans = materialScanWork.get(scene);
      const synchronousPipelines = endPipelines?.();
      endPipelines = undefined;
      report = JSON.stringify({
        schema: "sidereal.render-profile.v1",
        durationMs: CAPTURE_MS,
        hiddenDuringCapture: hidden,
        renderer: info
          ? {
              vendor: info.vendor,
              renderer: info.renderer,
              version: info.version,
            }
          : null,
        timerQuery: !!engine.getCaps().timerQuery,
        gpuTiming: frames.some((f) => f.gpuMs !== undefined)
          ? "asynchronous"
          : "unavailable",
        devicePixelRatio: globalThis.devicePixelRatio ?? 1,
        ...summarizeFrames(frames),
        synchronousPipelines,
        beforeCapture,
        passes: seen,
        frameParts: named,
        materialScans: scans && {
          ...scans,
          reasons: Object.fromEntries(
            Object.entries(scans.reasons).sort((a, b) => b[1] - a[1]),
          ),
        },
        interfaceCauses: interfaceCauses(),
        // The same sum before and after: a busy computer shows here, not in the counts.
        computer: { before: computer, after: measureComputer() },
        visibleAtStart: work,
        visibleAtEnd: readVisibleWork(scene),
        start: before,
        end: captureSettings(endDiagnostics),
        ...(effectErrors ? { effectErrors } : {}),
        // Without private words from the start (`frame-guard.ts`).
        frameErrors: extras?.frameErrors?.(),
        ...(sessionResources ? { sessionResources } : {}),
      });
    } finally {
      stop();
      finish();
    }
  }
  return {
    get active() {
      return timer !== undefined;
    },
    start(
      i: SceneInstrumentation,
      snapshot: () => RenderDiagnostics | undefined,
      observe?: ObserveGap,
    ) {
      if (timer !== undefined || scene.isDisposed) return;
      beforeCapture = history.take(performance.now());
      report = undefined;
      previous = previousEnd = undefined;
      shaders = textures = 0;
      lastPipelines = pipelineCount() ?? 0;
      engine.onBeforeShaderCompilationObservable.add(shader);
      scene.onNewTextureAddedObservable.add(texture);
      instrument = i;
      read = snapshot;
      before = captureSettings(snapshot());
      work = readVisibleWork(scene);
      computer = measureComputer();
      lastProbeSecond = -1;
      measureProbe(); // Warm the loop before the first sample.
      passes = watchRenderPasses(scene);
      materialScanWork.set(scene, {
        steady: 0,
        rescans: 0,
        hiddenAudits: 0,
        shortDraws: 0,
        keptDraws: 0,
        boundDraws: 0,
        reasons: {},
      });
      parts = watchFrameParts(scene);
      updates = watchUpdates(scene, observe);
      updateWork.set(scene, updates);
      hidden = false;
      if (typeof document !== "undefined") {
        visibility();
        document.addEventListener("visibilitychange", visibility);
      }
      i.captureActiveMeshesEvaluationTime = true;
      i.captureRenderTargetsRenderTime = true;
      i.captureAnimationsTime = true;
      i.captureRenderTime = true;
      gpuCount = gpu.getGPUFrameTimeCounter?.().count ?? 0;
      drawn = interfaceWork.get(scene)?.();
      causesBefore = new Map(drawn?.causes);
      begin = performance.now();
      endPipelines = recordPipelineMisses(scene, begin, CAPTURE_MS);
      timer = setTimeout(complete, CAPTURE_MS);
    },
    remainingMs: () =>
      timer === undefined
        ? 0
        : Math.max(1, CAPTURE_MS - (performance.now() - begin)),
    json: () => report,
    download: () => {
      if (report)
        Tools.Download(
          new Blob([report], { type: "application/json" }),
          "sidereal-performance.json",
        );
    },
    record(
      start: number,
      cpuMs: number,
      updateMs: number,
      renderMs: number,
      flight?: FlightMetrics,
    ) {
      const i = instrument;
      if (!i) {
        history.add(start, cpuMs, updateMs);
        return;
      }
      if (start < begin || start - begin >= CAPTURE_MS) return;
      const counter = gpu.getGPUFrameTimeCounter?.();
      const gpuMs =
        counter && counter.count > gpuCount && counter.current > 0
          ? counter.current / 1e6
          : undefined;
      gpuCount = counter?.count ?? gpuCount;
      const pipelines = pipelineCount();
      const second = Math.floor((start - begin) / 1000);
      frames.push({
        probeMs: second !== lastProbeSecond ? measureProbe() : undefined,
        completionGapMs:
          previousEnd === undefined ? undefined : start + cpuMs - previousEnd,
        shaderCompilations: shaders,
        texturesAdded: textures,
        webgpuPipelinesBuilt:
          pipelines === undefined ? undefined : pipelines - lastPipelines,
        atMs: start - begin,
        intervalMs: previous === undefined ? undefined : start - previous,
        betweenFramesMs:
          previousEnd === undefined
            ? undefined
            : Math.max(0, start - previousEnd),
        cpuMs,
        updateMs,
        renderMs,
        gpuMs,
        meshEvaluationMs: i.activeMeshesEvaluationTimeCounter.current,
        targetsMs: i.renderTargetsRenderTimeCounter.current,
        animationMs: i.animationsTimeCounter.current,
        drawMs: i.renderTimeCounter.current,
        draws: i.drawCallsCounter.current,
        activeMeshes: scene.getActiveMeshes().length,
        indices: scene.getActiveIndices(),
        ...updates?.take(start, previousEnd),
        ...interfaceSince(),
        // A drop of it in a slow frame is the browser clearing memory.
        heapMB: heapMB(),
        flightAgeMs: flight?.ageMs,
        flightBufferMs: flight?.bufferMs,
        flightTargetMs: flight?.targetMs,
        flightHeld: flight && Number(flight.held),
      });
      lastProbeSecond = second;
      parts?.frame();
      shaders = textures = 0;
      lastPipelines = pipelines ?? 0;
      previous = start;
      previousEnd = start + cpuMs;
    },
    dispose: stop,
  };
}
