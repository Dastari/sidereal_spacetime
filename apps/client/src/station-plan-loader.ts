/**
 * One-time loader for published developer station plans (#876).
 * Published station plans are immutable per `(planId, planRevision)`, so each
 * revision is fetched once from the server via `publishedStationPlan`, parsed
 * and registered into `@sidereal/sim/station-structure` before drawing or walking.
 */
import type { DbConnection } from "@sidereal/net";
import {
  isDeveloperStationRevision,
  parseStationPlanBlueprint,
} from "@sidereal/sim/station-blueprint";
import {
  hasStationPlan,
  forgetPublishedStationPlan,
  registerPublishedStationPlan,
} from "@sidereal/sim/station-structure";

export interface StationPlanTarget {
  readonly planId: string;
  readonly planRevision: number;
}

export interface StationPlanFetcher {
  readonly isActive?: boolean;
  readonly procedures: {
    publishedStationPlan(args: {
      planId: string;
      planRevision: number;
    }): Promise<string>;
  };
}

const RETRY_BACKOFF_MS = 1_500;

interface PendingLoad {
  readonly promise: Promise<boolean>;
  readonly callbacks: Set<() => void>;
}

const inFlight = new Map<string, PendingLoad>();
const retryAfter = new Map<string, number>();
let totalFetches = 0;
const registered = new Set<string>();
let reader: StationPlanFetcher | undefined, character: string | undefined;
export function stationReader(
  connection: StationPlanFetcher | undefined,
  id: string | undefined,
) {
  if (reader === connection && character === id) return;
  reader = connection;
  character = id;
  inFlight.clear();
  retryAfter.clear();
  for (const key of registered) forgetPublishedStationPlan(key);
  registered.clear();
}

const planKey = (planId: string, planRevision: number) =>
  `${planId}@${planRevision}`;

/** Diagnostics for tests and live verification. */
export function stationPlanLoaderStats(): { readonly fetches: number } {
  return { fetches: totalFetches };
}

/** Clears transient backoff/counters (for tests). */
export function resetStationPlanLoaderForTest(): void {
  inFlight.clear();
  retryAfter.clear();
  totalFetches = 0;
}

/**
 * Ensures one published station plan revision is registered locally.
 * Shipped revisions and already-registered revisions resolve immediately with
 * zero RPC calls. Concurrent callers share a single RPC.
 */
export function ensurePublishedStationPlan(
  conn: StationPlanFetcher | null | undefined,
  planId: string,
  planRevision: number,
  onLoaded?: () => void,
  now: () => number = Date.now,
): Promise<boolean> {
  if (
    hasStationPlan(planId, planRevision) ||
    !isDeveloperStationRevision(planRevision)
  ) {
    return Promise.resolve(true);
  }
  if (!conn || conn.isActive === false) return Promise.resolve(false);
  const key = planKey(planId, planRevision);
  const existing = inFlight.get(key);
  if (existing) {
    if (onLoaded) existing.callbacks.add(onLoaded);
    return existing.promise;
  }
  const waitUntil = retryAfter.get(key) ?? 0;
  if (now() < waitUntil) return Promise.resolve(false);

  const callbacks = new Set<() => void>();
  if (onLoaded) callbacks.add(onLoaded);
  totalFetches += 1;

  const promise = conn.procedures
    .publishedStationPlan({ planId, planRevision })
    .then((canonical) => {
      if (inFlight.get(key)?.callbacks !== callbacks) return false;
      if (!canonical) {
        retryAfter.set(key, now() + RETRY_BACKOFF_MS);
        return false;
      }
      const plan = parseStationPlanBlueprint(canonical);
      registerPublishedStationPlan(plan, plan.baseRevision);
      registered.add(key);
      retryAfter.delete(key);
      for (const notify of callbacks) notify();
      return true;
    })
    .catch(() => {
      if (inFlight.get(key)?.callbacks === callbacks)
        retryAfter.set(key, now() + RETRY_BACKOFF_MS);
      return false;
    })
    .finally(() => {
      if (inFlight.get(key)?.callbacks === callbacks) inFlight.delete(key);
    });

  inFlight.set(key, { promise, callbacks });
  return promise;
}

/**
 * The station under somebody's feet. A revision that changes only its people goes live around them: until
 * the client has that plan they stay on the one they know, which has the same floors and walls.
 */
export const stationKept = <
  S extends StationPlanTarget & { readonly stationId: string },
>(
  now: S | undefined,
  before: S | undefined,
): S | undefined =>
  now &&
  before?.stationId === now.stationId &&
  !hasStationPlan(now.planId, now.planRevision) &&
  hasStationPlan(before.planId, before.planRevision)
    ? { ...now, planId: before.planId, planRevision: before.planRevision }
    : now;

/**
 * Fetches any missing published station plans among `stations`.
 * Returns `undefined` when every visible station plan is already registered
 * locally (zero RPCs), or a promise resolving to `true` once all missing plans
 * in this batch are loaded (`false` if any returned empty/errored and needs a
 * brief retry).
 */
export function syncVisibleStationPlans(
  conn: StationPlanFetcher | null | undefined,
  stations: Iterable<StationPlanTarget>,
  onLoaded: () => void,
  now: () => number = Date.now,
): Promise<boolean> | undefined {
  if (!conn || conn.isActive === false) return undefined;
  const seen = new Set<string>();
  const pending: Promise<boolean>[] = [];
  for (const station of stations) {
    if (
      !isDeveloperStationRevision(station.planRevision) ||
      hasStationPlan(station.planId, station.planRevision)
    ) {
      continue;
    }
    const key = planKey(station.planId, station.planRevision);
    if (seen.has(key)) continue;
    seen.add(key);
    pending.push(
      ensurePublishedStationPlan(
        conn,
        station.planId,
        station.planRevision,
        onLoaded,
        now,
      ),
    );
  }
  if (!pending.length) return undefined;
  return Promise.all(pending).then((results) => results.every(Boolean));
}

export type StationPlanConnection = DbConnection;
