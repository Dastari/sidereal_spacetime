/**
 * Coordinates background preparation work on a scene during the first playable
 * minute and while a station exterior is actively assembling on the main thread.
 *
 * `station-docking`, `planet-shadow-preparation`, and `ship-wounds`/`paint-ahead`
 * share a single 1 ms per-frame budget during the first minute after the loading
 * cover opens, and pause while a station exterior is being built after entry.
 */
import type { Scene } from "@babylonjs/core/scene";

/** Duration after the loading cover lifts during which background prep is tightly capped. */
export const FIRST_MINUTE_MS = 60_000;
/** Shared per-frame budget (ms) across docking, planet shadows and ship wounds in the first minute. */
export const FIRST_MINUTE_BUDGET_MS = 1.0;

interface SceneBudgetState {
  /** Monotonic timestamp (`performance.now()`) when the loading cover lifted, or undefined if not opened yet. */
  openedAt?: number;
  /** Number of live (post-entry, non-hidden) stations actively building/uploading right now. */
  buildingStations: number;
  /** Last frame id that performed station interior room building or detailing. */
  roomWorkFrame: number;
  /** Last frame id that spent background budget. */
  frame: number;
  /** Milliseconds spent in `frame` by background prep callers. */
  spentMs: number;
}

const states = new WeakMap<Scene, SceneBudgetState>();

function stateOf(scene: Scene): SceneBudgetState {
  let s = states.get(scene);
  if (!s) {
    s = { buildingStations: 0, roomWorkFrame: -1, frame: -1, spentMs: 0 };
    states.set(scene, s);
  }
  return s;
}

/** Called once when the loading cover opens and live gameplay begins. */
export function markSceneOpened(scene: Scene, nowMs = performance.now()) {
  const s = stateOf(scene);
  if (s.openedAt === undefined) s.openedAt = nowMs;
}

/** Records how many live stations are currently building or uploading after entry. */
export function setStationBuildingCount(scene: Scene, count: number) {
  stateOf(scene).buildingStations = Math.max(0, count);
}

/** True while any live station exterior is actively building or uploading after entry. */
export function isStationBuilding(scene: Scene): boolean {
  return stateOf(scene).buildingStations > 0;
}

/** Records that station interior room building or detailing ran in the current frame. */
export function markStationRoomBuilding(scene: Scene) {
  stateOf(scene).roomWorkFrame = scene.getFrameId();
}

/** True on frames where station interior room building or detailing is active. */
export function isStationRoomBuilding(scene: Scene): boolean {
  const s = states.get(scene);
  return !!s && s.roomWorkFrame === scene.getFrameId();
}

/** True while either station exterior assembly or interior room building is active. */
export function isStationWorkActive(scene: Scene): boolean {
  return isStationBuilding(scene) || isStationRoomBuilding(scene);
}

/** True during the first playable minute after `markSceneOpened`. */
export function isFirstMinute(
  scene: Scene,
  nowMs = performance.now(),
): boolean {
  const opened = stateOf(scene).openedAt;
  return opened !== undefined && nowMs - opened < FIRST_MINUTE_MS;
}

function resetFrameIfNeeded(scene: Scene, s: SceneBudgetState) {
  const frame = scene.getFrameId();
  if (s.frame !== frame) {
    s.frame = frame;
    s.spentMs = 0;
  }
}

/**
 * Remaining background prep budget (ms) for the current frame.
 * Returns `Infinity` outside the first minute (or when `markSceneOpened` was never called),
 * `0` while a station is actively building or once the 1 ms budget is spent.
 */
export function backgroundPrepRemainingMs(
  scene: Scene,
  nowMs = performance.now(),
): number {
  const s = stateOf(scene);
  if (s.buildingStations > 0) return 0;
  if (!isFirstMinute(scene, nowMs)) return Infinity;
  resetFrameIfNeeded(scene, s);
  return Math.max(0, FIRST_MINUTE_BUDGET_MS - s.spentMs);
}

/** Charges elapsed milliseconds to the shared first-minute background prep budget. */
export function chargeBackgroundPrep(
  scene: Scene,
  startedMs: number,
  nowMs = performance.now(),
) {
  const s = stateOf(scene);
  resetFrameIfNeeded(scene, s);
  s.spentMs += Math.max(0, nowMs - startedMs);
}
