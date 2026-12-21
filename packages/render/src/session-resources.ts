import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { redactEffectText } from "./effect-errors";

export const RESOURCE_COUNT_KEYS = [
  "meshes",
  "geometries",
  "materials",
  "multiMaterials",
  "textures",
  "internalTextures",
  "compiledEffects",
  "transformNodes",
  "lights",
  "shadowMaps",
  "cameras",
  "skeletons",
  "particleSystems",
  "animationGroups",
  "postProcesses",
  "effectLayers",
  "customRenderTargets",
  "morphTargetManagers",
  "renderObservers",
] as const;

export type ResourceCountKey = (typeof RESOURCE_COUNT_KEYS)[number];
export type ResourceCounts = Record<ResourceCountKey, number>;

export interface ViewTransitionSample {
  seq: number;
  from: string | null;
  to: string;
  atMs: number;
  counts: ResourceCounts;
  deltaFromPrevious: ResourceCounts;
  deltaFromBaseline: ResourceCounts;
}

export interface ViewTransitionStats {
  visits: number;
  lastAtMs: number;
  lastCounts: ResourceCounts;
  peakCounts: ResourceCounts;
  deltaSinceFirstVisit: ResourceCounts;
}

export interface SessionResourceSnapshot {
  enabled: boolean;
  startedAtMs: number;
  lastSampleAtMs: number;
  sampleCount: number;
  transitionCount: number;
  droppedTransitions: number;
  baseline: ResourceCounts;
  current: ResourceCounts;
  deltaFromBaseline: ResourceCounts;
  peaks: ResourceCounts;
  peakDeltaFromBaseline: ResourceCounts;
  lastTransitionDelta: ResourceCounts | null;
  views: Record<string, ViewTransitionStats>;
  recentTransitions: ViewTransitionSample[];
}

export interface SessionResourceTrackerOptions {
  /** Maximum transition samples kept in the bounded history ring. Defaults to 64. */
  maxHistory?: number;
  /** Maximum distinct view labels tracked in `views`. Defaults to 32. */
  maxViews?: number;
  /** Optional periodic background sampling interval (ms). 0 (default) attaches no per-frame observer. */
  sampleIntervalMs?: number;
  /** Clock source in milliseconds for deterministic tests. Defaults to performance.now(). */
  now?: () => number;
}

export interface SessionResourceTracker {
  readonly enabled: boolean;
  sample(): ResourceCounts | undefined;
  recordTransition(view: string): ViewTransitionSample | undefined;
  resetBaseline(): ResourceCounts | undefined;
  snapshot(): SessionResourceSnapshot;
  dispose(): void;
}

export const SESSION_TRACKING_QUERY_PARAM = "renderSessionTrack";
export const DEFAULT_MAX_TRANSITION_HISTORY = 64;
const MAX_ALLOWED_TRANSITION_HISTORY = 256;
export const DEFAULT_MAX_TRACKED_VIEWS = 32;
const MAX_ALLOWED_TRACKED_VIEWS = 64;
const MAX_VIEW_LABEL_LENGTH = 64;

const sceneTrackers = new WeakMap<Scene, SessionResourceTracker>();

function clampInt(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Parses opt-in `?renderSessionTrack=1` (or `true`) without throwing in non-browser runtimes. */
export function readSessionTrackingQuery(search?: string): boolean {
  const raw =
    search !== undefined
      ? search
      : typeof globalThis !== "undefined" &&
          "location" in globalThis &&
          typeof globalThis.location?.search === "string"
        ? globalThis.location.search
        : "";
  if (!raw) return false;
  try {
    const value = new URLSearchParams(raw).get(SESSION_TRACKING_QUERY_PARAM);
    if (!value) return false;
    const normalized = value.trim().toLowerCase();
    return normalized === "1" || normalized === "true" || normalized === "yes";
  } catch {
    return false;
  }
}

export function sanitizeViewLabel(view: string): string {
  const safe = redactEffectText(view, MAX_VIEW_LABEL_LENGTH);
  return safe || "transition";
}

function countActiveObservers(
  observers: readonly { _willBeUnregistered?: boolean }[] | undefined,
): number {
  if (!observers) return 0;
  let count = 0;
  for (let i = 0; i < observers.length; i++) {
    if (!observers[i]?._willBeUnregistered) count++;
  }
  return count;
}

/**
 * Reads real, deterministic Babylon `Scene` and `AbstractEngine` resource counts
 * with zero intermediate array allocations and zero GPU readbacks.
 */
export function readSceneResourceCounts(scene: Scene): ResourceCounts {
  const engine = scene.getEngine();
  let shadowMaps = 0;
  for (let i = 0; i < scene.lights.length; i++) {
    if (scene.lights[i]!.getShadowGenerator() !== null) shadowMaps++;
  }
  let compiledEffects = 0;
  const compiled = (
    engine as unknown as { _compiledEffects?: Record<string, unknown> }
  )._compiledEffects;
  if (compiled) {
    for (const key in compiled) {
      if (Object.prototype.hasOwnProperty.call(compiled, key))
        compiledEffects++;
    }
  }
  const internalTextures =
    typeof engine.getLoadedTexturesCache === "function"
      ? engine.getLoadedTexturesCache().length
      : 0;
  const renderObservers =
    countActiveObservers(scene.onBeforeRenderObservable?.observers) +
    countActiveObservers(scene.onAfterRenderObservable?.observers);

  return {
    meshes: scene.meshes.length,
    geometries: scene.geometries.length,
    materials: scene.materials.length,
    multiMaterials: scene.multiMaterials.length,
    textures: scene.textures.length,
    internalTextures,
    compiledEffects,
    transformNodes: scene.transformNodes.length,
    lights: scene.lights.length,
    shadowMaps,
    cameras: scene.cameras.length,
    skeletons: scene.skeletons.length,
    particleSystems: scene.particleSystems.length,
    animationGroups: scene.animationGroups.length,
    postProcesses: scene.postProcesses.length,
    effectLayers: scene.effectLayers?.length ?? 0,
    customRenderTargets: scene.customRenderTargets.length,
    morphTargetManagers: scene.morphTargetManagers.length,
    renderObservers,
  };
}

export function zeroResourceCounts(): ResourceCounts {
  return {
    meshes: 0,
    geometries: 0,
    materials: 0,
    multiMaterials: 0,
    textures: 0,
    internalTextures: 0,
    compiledEffects: 0,
    transformNodes: 0,
    lights: 0,
    shadowMaps: 0,
    cameras: 0,
    skeletons: 0,
    particleSystems: 0,
    animationGroups: 0,
    postProcesses: 0,
    effectLayers: 0,
    customRenderTargets: 0,
    morphTargetManagers: 0,
    renderObservers: 0,
  };
}

export function cloneResourceCounts(source: ResourceCounts): ResourceCounts {
  return { ...source };
}

export function diffResourceCounts(
  after: ResourceCounts,
  before: ResourceCounts,
): ResourceCounts {
  const out = zeroResourceCounts();
  for (let i = 0; i < RESOURCE_COUNT_KEYS.length; i++) {
    const key = RESOURCE_COUNT_KEYS[i]!;
    out[key] = after[key] - before[key];
  }
  return out;
}

function updatePeaksInPlace(
  peaks: ResourceCounts,
  sample: ResourceCounts,
): void {
  for (let i = 0; i < RESOURCE_COUNT_KEYS.length; i++) {
    const key = RESOURCE_COUNT_KEYS[i]!;
    if (sample[key] > peaks[key]) peaks[key] = sample[key];
  }
}

function sanitizeResourceCounts(input: unknown): ResourceCounts {
  const out = zeroResourceCounts();
  if (!input || typeof input !== "object") return out;
  const record = input as Record<string, unknown>;
  for (let i = 0; i < RESOURCE_COUNT_KEYS.length; i++) {
    const key = RESOURCE_COUNT_KEYS[i]!;
    const value = record[key];
    out[key] =
      typeof value === "number" && Number.isFinite(value)
        ? Math.trunc(value)
        : 0;
  }
  return out;
}

/** Whitelist-only defensive copy for diagnostics export (`sidereal.render-profile.v1`). */
export function sanitizeSessionResourceSnapshot(
  snapshot: SessionResourceSnapshot | undefined,
): SessionResourceSnapshot | undefined {
  if (!snapshot || typeof snapshot !== "object" || !snapshot.enabled)
    return undefined;
  const views: Record<string, ViewTransitionStats> = {};
  if (snapshot.views && typeof snapshot.views === "object") {
    let added = 0;
    for (const [label, stats] of Object.entries(snapshot.views)) {
      if (added >= MAX_ALLOWED_TRACKED_VIEWS) break;
      if (!stats || typeof stats !== "object") continue;
      views[sanitizeViewLabel(label)] = {
        visits:
          typeof stats.visits === "number" && Number.isFinite(stats.visits)
            ? Math.max(0, Math.floor(stats.visits))
            : 0,
        lastAtMs:
          typeof stats.lastAtMs === "number" && Number.isFinite(stats.lastAtMs)
            ? roundMs(stats.lastAtMs)
            : 0,
        lastCounts: sanitizeResourceCounts(stats.lastCounts),
        peakCounts: sanitizeResourceCounts(stats.peakCounts),
        deltaSinceFirstVisit: sanitizeResourceCounts(
          stats.deltaSinceFirstVisit,
        ),
      };
      added++;
    }
  }
  const recentTransitions: ViewTransitionSample[] = Array.isArray(
    snapshot.recentTransitions,
  )
    ? snapshot.recentTransitions
        .slice(0, MAX_ALLOWED_TRANSITION_HISTORY)
        .map((item) => ({
          seq:
            typeof item.seq === "number" && Number.isFinite(item.seq)
              ? Math.max(0, Math.floor(item.seq))
              : 0,
          from:
            typeof item.from === "string" ? sanitizeViewLabel(item.from) : null,
          to:
            typeof item.to === "string"
              ? sanitizeViewLabel(item.to)
              : "transition",
          atMs:
            typeof item.atMs === "number" && Number.isFinite(item.atMs)
              ? roundMs(item.atMs)
              : 0,
          counts: sanitizeResourceCounts(item.counts),
          deltaFromPrevious: sanitizeResourceCounts(item.deltaFromPrevious),
          deltaFromBaseline: sanitizeResourceCounts(item.deltaFromBaseline),
        }))
    : [];
  return {
    enabled: true,
    startedAtMs:
      typeof snapshot.startedAtMs === "number" &&
      Number.isFinite(snapshot.startedAtMs)
        ? roundMs(snapshot.startedAtMs)
        : 0,
    lastSampleAtMs:
      typeof snapshot.lastSampleAtMs === "number" &&
      Number.isFinite(snapshot.lastSampleAtMs)
        ? roundMs(snapshot.lastSampleAtMs)
        : 0,
    sampleCount:
      typeof snapshot.sampleCount === "number" &&
      Number.isFinite(snapshot.sampleCount)
        ? Math.max(0, Math.floor(snapshot.sampleCount))
        : 0,
    transitionCount:
      typeof snapshot.transitionCount === "number" &&
      Number.isFinite(snapshot.transitionCount)
        ? Math.max(0, Math.floor(snapshot.transitionCount))
        : 0,
    droppedTransitions:
      typeof snapshot.droppedTransitions === "number" &&
      Number.isFinite(snapshot.droppedTransitions)
        ? Math.max(0, Math.floor(snapshot.droppedTransitions))
        : 0,
    baseline: sanitizeResourceCounts(snapshot.baseline),
    current: sanitizeResourceCounts(snapshot.current),
    deltaFromBaseline: sanitizeResourceCounts(snapshot.deltaFromBaseline),
    peaks: sanitizeResourceCounts(snapshot.peaks),
    peakDeltaFromBaseline: sanitizeResourceCounts(
      snapshot.peakDeltaFromBaseline,
    ),
    lastTransitionDelta: snapshot.lastTransitionDelta
      ? sanitizeResourceCounts(snapshot.lastTransitionDelta)
      : null,
    views,
    recentTransitions,
  };
}

interface InternalViewStats {
  visits: number;
  lastAtMs: number;
  firstCounts: ResourceCounts;
  lastCounts: ResourceCounts;
  peakCounts: ResourceCounts;
}

/**
 * Opt-in long-session resource tracker for a Babylon `Scene`.
 *
 * By default attaches NO per-frame observer: samples are taken on initialization,
 * on recorded view transitions, and on explicit `sample()` calls. Optional
 * `sampleIntervalMs > 0` adds a lightweight throttled `onAfterRenderObservable`
 * hook for periodic background sampling.
 */
export function createSessionResourceTracker(
  scene: Scene,
  options: SessionResourceTrackerOptions = {},
): SessionResourceTracker {
  const maxHistory = clampInt(
    options.maxHistory,
    DEFAULT_MAX_TRANSITION_HISTORY,
    1,
    MAX_ALLOWED_TRANSITION_HISTORY,
  );
  const maxViews = clampInt(
    options.maxViews,
    DEFAULT_MAX_TRACKED_VIEWS,
    1,
    MAX_ALLOWED_TRACKED_VIEWS,
  );
  const sampleIntervalMs =
    typeof options.sampleIntervalMs === "number" &&
    Number.isFinite(options.sampleIntervalMs) &&
    options.sampleIntervalMs > 0
      ? Math.max(250, options.sampleIntervalMs)
      : 0;
  const now = options.now ?? (() => performance.now());

  let disposed = scene.isDisposed;
  let startedAtMs = roundMs(now());
  let lastSampleAtMs = startedAtMs;
  let baseline = disposed
    ? zeroResourceCounts()
    : readSceneResourceCounts(scene);
  let current = cloneResourceCounts(baseline);
  let peaks = cloneResourceCounts(baseline);
  let lastTransitionDelta: ResourceCounts | null = null;
  let sampleCount = disposed ? 0 : 1;
  let transitionCount = 0;
  let droppedTransitions = 0;
  let activeView: string | null = null;
  const views = new Map<string, InternalViewStats>();
  const recentTransitions: ViewTransitionSample[] = [];

  let frameObserver: Observer<Scene> | null = null;
  let disposeObserver: Observer<Scene> | null = null;

  const takeSample = (): ResourceCounts | undefined => {
    if (disposed || scene.isDisposed) return undefined;
    const atMs = roundMs(now());
    const counts = readSceneResourceCounts(scene);
    current = counts;
    lastSampleAtMs = atMs;
    sampleCount++;
    updatePeaksInPlace(peaks, counts);
    return counts;
  };

  if (!disposed) {
    if (sampleIntervalMs > 0) {
      frameObserver = scene.onAfterRenderObservable.add(() => {
        if (disposed || scene.isDisposed) return;
        if (now() - lastSampleAtMs >= sampleIntervalMs) takeSample();
      });
    }
    disposeObserver = scene.onDisposeObservable.addOnce(() => {
      tracker.dispose();
    });
  }

  const tracker: SessionResourceTracker = {
    get enabled() {
      return !disposed && !scene.isDisposed;
    },
    sample() {
      const counts = takeSample();
      return counts ? cloneResourceCounts(counts) : undefined;
    },
    recordTransition(rawView: string): ViewTransitionSample | undefined {
      if (disposed || scene.isDisposed) return undefined;
      const to = sanitizeViewLabel(rawView);
      const from = activeView;
      const previous = current;
      const counts = readSceneResourceCounts(scene);
      const atMs = roundMs(now());

      current = counts;
      lastSampleAtMs = atMs;
      sampleCount++;
      transitionCount++;
      updatePeaksInPlace(peaks, counts);

      const deltaFromPrevious = diffResourceCounts(counts, previous);
      const deltaFromBaseline = diffResourceCounts(counts, baseline);
      lastTransitionDelta = deltaFromPrevious;
      activeView = to;

      let viewStats = views.get(to);
      if (viewStats) {
        viewStats.visits++;
        viewStats.lastAtMs = atMs;
        viewStats.lastCounts = cloneResourceCounts(counts);
        updatePeaksInPlace(viewStats.peakCounts, counts);
      } else {
        if (views.size >= maxViews) {
          const oldest = views.keys().next().value;
          if (oldest !== undefined) views.delete(oldest);
        }
        viewStats = {
          visits: 1,
          lastAtMs: atMs,
          firstCounts: cloneResourceCounts(counts),
          lastCounts: cloneResourceCounts(counts),
          peakCounts: cloneResourceCounts(counts),
        };
        views.set(to, viewStats);
      }

      const entry: ViewTransitionSample = {
        seq: transitionCount,
        from,
        to,
        atMs,
        counts: cloneResourceCounts(counts),
        deltaFromPrevious,
        deltaFromBaseline,
      };
      if (recentTransitions.length >= maxHistory) {
        recentTransitions.shift();
        droppedTransitions++;
      }
      recentTransitions.push(entry);
      return {
        ...entry,
        counts: cloneResourceCounts(entry.counts),
        deltaFromPrevious: cloneResourceCounts(entry.deltaFromPrevious),
        deltaFromBaseline: cloneResourceCounts(entry.deltaFromBaseline),
      };
    },
    resetBaseline() {
      if (disposed || scene.isDisposed) return undefined;
      const atMs = roundMs(now());
      baseline = readSceneResourceCounts(scene);
      current = cloneResourceCounts(baseline);
      peaks = cloneResourceCounts(baseline);
      startedAtMs = atMs;
      lastSampleAtMs = atMs;
      sampleCount = 1;
      transitionCount = 0;
      droppedTransitions = 0;
      lastTransitionDelta = null;
      activeView = null;
      views.clear();
      recentTransitions.length = 0;
      return cloneResourceCounts(baseline);
    },
    snapshot(): SessionResourceSnapshot {
      const viewEntries: Record<string, ViewTransitionStats> = {};
      for (const [label, stats] of views) {
        viewEntries[label] = {
          visits: stats.visits,
          lastAtMs: stats.lastAtMs,
          lastCounts: cloneResourceCounts(stats.lastCounts),
          peakCounts: cloneResourceCounts(stats.peakCounts),
          deltaSinceFirstVisit: diffResourceCounts(
            stats.lastCounts,
            stats.firstCounts,
          ),
        };
      }
      return {
        enabled: !disposed && !scene.isDisposed,
        startedAtMs,
        lastSampleAtMs,
        sampleCount,
        transitionCount,
        droppedTransitions,
        baseline: cloneResourceCounts(baseline),
        current: cloneResourceCounts(current),
        deltaFromBaseline: diffResourceCounts(current, baseline),
        peaks: cloneResourceCounts(peaks),
        peakDeltaFromBaseline: diffResourceCounts(peaks, baseline),
        lastTransitionDelta: lastTransitionDelta
          ? cloneResourceCounts(lastTransitionDelta)
          : null,
        views: viewEntries,
        recentTransitions: recentTransitions.map((item) => ({
          ...item,
          counts: cloneResourceCounts(item.counts),
          deltaFromPrevious: cloneResourceCounts(item.deltaFromPrevious),
          deltaFromBaseline: cloneResourceCounts(item.deltaFromBaseline),
        })),
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (frameObserver) {
        scene.onAfterRenderObservable.remove(frameObserver);
        frameObserver = null;
      }
      if (disposeObserver) {
        scene.onDisposeObservable.remove(disposeObserver);
        disposeObserver = null;
      }
      if (sceneTrackers.get(scene) === tracker) {
        sceneTrackers.delete(scene);
      }
    },
  };

  if (!disposed) {
    registerSceneSessionTracker(scene, tracker);
  }
  return tracker;
}

/** Registers or replaces the active scene tracker in the O(1) WeakMap registry. */
export function registerSceneSessionTracker(
  scene: Scene,
  tracker: SessionResourceTracker,
): void {
  sceneTrackers.set(scene, tracker);
}

/** Returns the opt-in session tracker for a scene, or `undefined` when disabled. */
export function getSceneSessionTracker(
  scene: Scene,
): SessionResourceTracker | undefined {
  return sceneTrackers.get(scene);
}

/** Enables opt-in session tracking on an existing scene (returns existing tracker if already active). */
export function enableSceneSessionTracking(
  scene: Scene,
  options?: SessionResourceTrackerOptions,
): SessionResourceTracker {
  const existing = sceneTrackers.get(scene);
  if (existing?.enabled) return existing;
  return createSessionResourceTracker(scene, options);
}

/**
 * Low-overhead adjacent hook for renderer modules: a single WeakMap lookup
 * returning `undefined` with zero allocations when session tracking is not opted in.
 */
export function notifySceneViewTransition(
  scene: Scene | null | undefined,
  view: string,
): ViewTransitionSample | undefined {
  if (!scene) return undefined;
  const tracker = sceneTrackers.get(scene);
  if (!tracker || !tracker.enabled) return undefined;
  return tracker.recordTransition(view);
}

export interface RepeatedViewSwitchStep {
  view: string;
  apply: () => void | Promise<void>;
}

export interface RepeatedViewSwitchProbeOptions {
  warmupCycles?: number;
  measuredCycles: number;
  /** Optional per-key maximum allowed steady-state net growth after warmup. Defaults to 0 for every key. */
  tolerance?: Partial<Record<ResourceCountKey, number>>;
  /** Optional hook run after each transition (e.g. pumping a render frame or flushing timers). */
  afterTransition?: (
    step: RepeatedViewSwitchStep,
    cycle: number,
  ) => void | Promise<void>;
  /** Tracker options when creating a probe-owned tracker. */
  trackerOptions?: SessionResourceTrackerOptions;
}

export interface RepeatedViewSwitchReport {
  warmupCycles: number;
  measuredCycles: number;
  passed: boolean;
  leaks: Partial<Record<ResourceCountKey, number>>;
  viewLeaks: Record<string, Partial<Record<ResourceCountKey, number>>>;
  snapshot: SessionResourceSnapshot;
}

/**
 * Reusable repeated view-switch memory/resource stability harness.
 * Warms up one-time lazy caches, resets baseline, repeats the view-switch sequence
 * for `measuredCycles`, and reports any steady-state resource growth above tolerance.
 */
export async function runRepeatedViewSwitchProbe(
  scene: Scene,
  steps: readonly RepeatedViewSwitchStep[],
  options: RepeatedViewSwitchProbeOptions,
): Promise<RepeatedViewSwitchReport> {
  if (!steps.length) {
    throw new Error("runRepeatedViewSwitchProbe requires at least one step");
  }
  const warmupCycles = Math.max(0, Math.floor(options.warmupCycles ?? 1));
  const measuredCycles = Math.max(1, Math.floor(options.measuredCycles));
  const tolerance = options.tolerance ?? {};

  const existing = getSceneSessionTracker(scene);
  const tracker =
    existing && existing.enabled
      ? existing
      : createSessionResourceTracker(scene, options.trackerOptions);
  const owned = tracker !== existing;

  try {
    for (let cycle = 0; cycle < warmupCycles; cycle++) {
      for (const step of steps) {
        await step.apply();
        await options.afterTransition?.(step, cycle);
      }
    }
    tracker.resetBaseline();
    for (let cycle = 0; cycle < measuredCycles; cycle++) {
      for (const step of steps) {
        const expectedView = sanitizeViewLabel(step.view);
        const beforeCount = tracker.snapshot().transitionCount;
        await step.apply();
        await options.afterTransition?.(step, cycle);
        const afterSnap = tracker.snapshot();
        const last =
          afterSnap.recentTransitions[afterSnap.recentTransitions.length - 1];
        if (
          afterSnap.transitionCount === beforeCount ||
          last?.to !== expectedView
        ) {
          tracker.recordTransition(step.view);
        }
      }
    }
    const snapshot = tracker.snapshot();
    const leaks: Partial<Record<ResourceCountKey, number>> = {};
    for (const key of RESOURCE_COUNT_KEYS) {
      const limit = tolerance[key] ?? 0;
      if (snapshot.deltaFromBaseline[key] > limit) {
        leaks[key] = snapshot.deltaFromBaseline[key];
      }
    }
    const viewLeaks: Record<
      string,
      Partial<Record<ResourceCountKey, number>>
    > = {};
    for (const [view, stats] of Object.entries(snapshot.views)) {
      const perView: Partial<Record<ResourceCountKey, number>> = {};
      for (const key of RESOURCE_COUNT_KEYS) {
        const limit = tolerance[key] ?? 0;
        if (stats.deltaSinceFirstVisit[key] > limit) {
          perView[key] = stats.deltaSinceFirstVisit[key];
        }
      }
      if (Object.keys(perView).length > 0) viewLeaks[view] = perView;
    }
    const passed =
      Object.keys(leaks).length === 0 && Object.keys(viewLeaks).length === 0;
    return {
      warmupCycles,
      measuredCycles,
      passed,
      leaks,
      viewLeaks,
      snapshot,
    };
  } finally {
    if (owned) tracker.dispose();
  }
}
