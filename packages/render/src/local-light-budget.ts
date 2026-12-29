/** Local presentation policy. Sun/fill/planet lights are not candidates here. */
export const LOCAL_LIGHT_LIMITS = [0, 4, 8, 16, 32, "all"] as const;
export type LocalLightLimit = (typeof LOCAL_LIGHT_LIMITS)[number];
export const LOCAL_LIGHT_DEFAULT: LocalLightLimit = "all";
export const LOCAL_LIGHT_STORAGE_KEY = "sidereal.local-light-budget.v1";
export type LightBudgetPoint = Readonly<{ x: number; y: number; z: number }>;
export type LocalLightDecision = Readonly<{
  enabled: boolean;
  shadowEnabled: boolean;
}>;
export type LocalLightCandidate = {
  /** Stable placed-object UUID + fixture/socket ID, never an array index. */
  id: string;
  /** Position and focus must use the SAME current renderer or ship-local frame. */
  position: LightBudgetPoint;
  range: number;
  /** 0 normally; up to 4 for explicit task/selection relevance, not material type. */
  priority?: number;
  /** Desired power/receiver/cutaway/parent/debug eligibility, BEFORE this budget. */
  eligible: boolean;
  /** A partition-occluded room light cannot stay on without its shadow. */
  requiresShadow: boolean;
  shadowEligible: boolean;
};
export type ManagedLocalLight = LocalLightCandidate & {
  /** Presentation-only sink. Guard disposed lights; never write gameplay state. */
  apply: (decision: LocalLightDecision) => void;
};
export type LocalLightBudgetFrame = {
  focus: LightBudgetPoint;
  /** Separate local shadow budget; omitted preserves authored shadow capacity. */
  maxShadowLights?: number;
};
export type LocalLightSelection = {
  decisions: ReadonlyMap<string, LocalLightDecision>;
  selectedIds: ReadonlySet<string>;
  eligibleLights: number;
  enabledLights: number;
  enabledShadowLights: number;
};
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
const OFF: LocalLightDecision = Object.freeze({
  enabled: false,
  shadowEnabled: false,
});
const ON_NO_SHADOW: LocalLightDecision = Object.freeze({
  enabled: true,
  shadowEnabled: false,
});
const ON_SHADOW: LocalLightDecision = Object.freeze({
  enabled: true,
  shadowEnabled: true,
});
const EMPTY_PREVIOUS: ReadonlySet<string> = new Set();
const finitePoint = (p: LightBudgetPoint) =>
  Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);

export function normalizeLocalLightLimit(
  value: unknown,
  fallback: LocalLightLimit = LOCAL_LIGHT_DEFAULT,
): LocalLightLimit {
  for (let i = 0; i < LOCAL_LIGHT_LIMITS.length; i++)
    if (LOCAL_LIGHT_LIMITS[i] === value) return value as LocalLightLimit;
  return fallback;
}

type RankedEntry = { candidate: LocalLightCandidate; score: number };
const compareRanked = (a: RankedEntry, b: RankedEntry) =>
  b.score - a.score || (a.candidate.id < b.candidate.id ? -1 : 1);

function selectLocalLightsInto(
  candidates: readonly LocalLightCandidate[],
  frame: LocalLightBudgetFrame,
  limit: LocalLightLimit,
  previous: ReadonlySet<string>,
  decisions: Map<string, LocalLightDecision>,
  selectedIds: Set<string>,
  ranked: RankedEntry[],
  rankedPool: RankedEntry[],
): {
  eligibleLights: number;
  enabledLights: number;
  enabledShadowLights: number;
} {
  decisions.clear();
  selectedIds.clear();
  ranked.length = 0;
  const hasFiniteFocus = finitePoint(frame.focus);
  const fx = frame.focus.x;
  const fy = frame.focus.y;
  const fz = frame.focus.z;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (!c.id || decisions.has(c.id))
      throw new Error("Local lights need unique stable IDs");
    decisions.set(c.id, OFF);
    if (
      hasFiniteFocus &&
      c.eligible &&
      finitePoint(c.position) &&
      Number.isFinite(c.range) &&
      c.range > 0 &&
      (!c.requiresShadow || c.shadowEligible)
    ) {
      const distance = Math.hypot(
        c.position.x - fx,
        c.position.y - fy,
        c.position.z - fz,
      );
      const priority = Number.isFinite(c.priority)
        ? Math.min(4, Math.max(0, c.priority!))
        : 0;
      const score =
        ((1 + priority) / (1 + distance / c.range)) *
        (previous.has(c.id) ? 1.15 : 1);
      const idx = ranked.length;
      let slot = rankedPool[idx];
      if (!slot) {
        slot = { candidate: c, score };
        rankedPool[idx] = slot;
      } else {
        slot.candidate = c;
        slot.score = score;
      }
      ranked.push(slot);
    }
  }
  ranked.sort(compareRanked);
  const lightCap = limit === "all" ? Infinity : limit;
  const shadowCap =
    frame.maxShadowLights === undefined
      ? Infinity
      : Number.isFinite(frame.maxShadowLights)
        ? Math.max(0, Math.floor(frame.maxShadowLights))
        : 0;
  let enabledShadowLights = 0;
  for (let i = 0; i < ranked.length; i++) {
    const c = ranked[i].candidate;
    if (selectedIds.size >= lightCap) break;
    if (c.requiresShadow && enabledShadowLights >= shadowCap) continue;
    const shadowEnabled = c.requiresShadow;
    decisions.set(c.id, shadowEnabled ? ON_SHADOW : ON_NO_SHADOW);
    selectedIds.add(c.id);
    if (shadowEnabled) enabledShadowLights++;
  }
  return {
    eligibleLights: ranked.length,
    enabledLights: selectedIds.size,
    enabledShadowLights,
  };
}

/** Deterministic greedy allocation with 15% incumbent score hysteresis.
 * A challenger must be materially more relevant, so doorway/camera jitter does
 * not alternate two fixtures every frame. No timers or simulation clock needed.
 */
export function selectLocalLights(
  candidates: readonly LocalLightCandidate[],
  frame: LocalLightBudgetFrame,
  limit: LocalLightLimit,
  previous: ReadonlySet<string> = EMPTY_PREVIOUS,
): LocalLightSelection {
  const decisions = new Map<string, LocalLightDecision>();
  const selectedIds = new Set<string>();
  const ranked: RankedEntry[] = [];
  const counts = selectLocalLightsInto(
    candidates,
    frame,
    limit,
    previous,
    decisions,
    selectedIds,
    ranked,
    [],
  );
  return {
    decisions,
    selectedIds,
    eligibleLights: counts.eligibleLights,
    enabledLights: counts.enabledLights,
    enabledShadowLights: counts.enabledShadowLights,
  };
}

/** Settings and lifecycle wrapper. The caller composes eligibility explicitly;
 * reading last frame's light.isEnabled() as eligibility would latch suppression.
 * update applies the final decision each frame, including unchanged selections,
 * so normal presentation recomputation cannot accidentally override the cap.
 */
export function createLocalLightBudget(storage?: Storage) {
  if (!storage)
    try {
      storage = globalThis.localStorage;
    } catch {
      /* denied storage: keep a session-only preference */
    }
  let limit: LocalLightLimit = LOCAL_LIGHT_DEFAULT;
  try {
    limit = normalizeLocalLightLimit(
      JSON.parse(storage?.getItem(LOCAL_LIGHT_STORAGE_KEY) ?? "null"),
    );
  } catch {
    /* restricted/corrupt storage */
  }
  let previous = new Set<string>();
  let nextSelected = new Set<string>();
  const decisions = new Map<string, LocalLightDecision>();
  const ranked: RankedEntry[] = [];
  const rankedPool: RankedEntry[] = [];
  let managed = new Map<string, ManagedLocalLight>();
  let incoming = new Map<string, ManagedLocalLight>();
  const savedFocus = { x: 0, y: 0, z: 0 };
  const savedFrame: { focus: LightBudgetPoint; maxShadowLights?: number } = {
    focus: savedFocus,
    maxShadowLights: undefined,
  };
  let hasLastFrame = false;
  let disposed = false;
  const selection: {
    decisions: ReadonlyMap<string, LocalLightDecision>;
    selectedIds: ReadonlySet<string>;
    eligibleLights: number;
    enabledLights: number;
    enabledShadowLights: number;
  } = {
    decisions,
    selectedIds: previous,
    eligibleLights: 0,
    enabledLights: 0,
    enabledShadowLights: 0,
  };
  function update(
    candidates: readonly ManagedLocalLight[],
    frame: LocalLightBudgetFrame,
  ): LocalLightSelection {
    if (disposed) return selection;
    // Validate all IDs before changing any sink or lifecycle state.
    const counts = selectLocalLightsInto(
      candidates,
      frame,
      limit,
      previous,
      decisions,
      nextSelected,
      ranked,
      rankedPool,
    );
    incoming.clear();
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      incoming.set(c.id, c);
    }
    for (const [id, old] of managed) {
      const replacement = incoming.get(id);
      if (!replacement || replacement.apply !== old.apply) old.apply(OFF);
    }
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      c.apply(decisions.get(c.id)!);
    }
    const prevManaged = managed;
    managed = incoming;
    incoming = prevManaged;
    incoming.clear();
    // Copy the focus so caller-owned mutable vectors cannot change a setting replay.
    // Babylon Vector3 exposes coordinates through prototype getters.
    savedFocus.x = frame.focus.x;
    savedFocus.y = frame.focus.y;
    savedFocus.z = frame.focus.z;
    savedFrame.maxShadowLights = frame.maxShadowLights;
    hasLastFrame = true;
    const prevSelected = previous;
    previous = nextSelected;
    nextSelected = prevSelected;
    selection.selectedIds = previous;
    selection.eligibleLights = counts.eligibleLights;
    selection.enabledLights = counts.enabledLights;
    selection.enabledShadowLights = counts.enabledShadowLights;
    return selection;
  }
  function setLimit(value: unknown, save = true) {
    if (disposed) return limit;
    limit = normalizeLocalLightLimit(value, limit);
    try {
      if (save)
        storage?.setItem(LOCAL_LIGHT_STORAGE_KEY, JSON.stringify(limit));
    } catch {
      /* session-only preference */
    }
    if (hasLastFrame) update([...managed.values()], savedFrame);
    return limit;
  }
  return {
    snapshot: () => ({
      limit,
      eligibleLights: selection.eligibleLights,
      enabledLights: selection.enabledLights,
      enabledShadowLights: selection.enabledShadowLights,
    }),
    update,
    setLimit,
    reset: () => setLimit(LOCAL_LIGHT_DEFAULT),
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const c of managed.values()) c.apply(OFF);
      managed.clear();
      incoming.clear();
      previous.clear();
      nextSelected.clear();
      decisions.clear();
      ranked.length = 0;
      rankedPool.length = 0;
      hasLastFrame = false;
      selection.selectedIds = previous;
      selection.eligibleLights = 0;
      selection.enabledLights = 0;
      selection.enabledShadowLights = 0;
    },
  };
}
