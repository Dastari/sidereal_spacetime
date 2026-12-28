import type { Scene } from "@babylonjs/core/scene";
import { createActiveSetRevision } from "./active-set-revision";

export interface FlightActiveSetMetrics {
  attempts: number;
  freezes: number;
  invalidations: number;
  skippedCooldown: number;
  lastCaptureMs: number;
}

const MAX_COOLDOWN_FRAMES = 16;

/** Scene-wide cache is admitted only after stable, fully ready seated Flight.
 * Mesh internals stay live; a changed graph/view/transform discards the list.
 * Dynamic scenes that invalidate on consecutive frames back off full-scene
 * revision scans with a bounded exponential frame cooldown (up to 16 frames). */
export function createFlightActiveSet(scene: Scene) {
  let stationX: number | undefined, stationY: number | undefined;
  let eligible = false,
    disposed = false,
    frozen = false,
    pending = false,
    stable = 0,
    previous = -1,
    generation = 0,
    invalidated = false,
    invalidatedLastFrame = false,
    consecutiveInvalidations = 0,
    cooldownRemaining = 0,
    attempts = 0,
    freezes = 0,
    invalidations = 0,
    skippedCooldown = 0,
    lastCaptureMs = 0;

  const resetFreeze = () => {
    generation++;
    stable = 0;
    if (frozen || pending) scene.unfreezeActiveMeshes();
    frozen = false;
    pending = false;
  };
  const invalidate = () => {
    invalidations++;
    invalidated = true;
    consecutiveInvalidations = 0;
    cooldownRemaining = 0;
    resetFreeze();
  };
  /** Beams and particles change their geometry in every frame of a fight. That
   * drops the list, but does not call for a look at the whole scene at once. */
  const revision = createActiveSetRevision(() => {
    if (!frozen && !pending) return;
    invalidations++;
    resetFreeze();
  });
  const release = () => {
    invalidated = invalidatedLastFrame = false;
    if (frozen || pending) invalidations++;
    consecutiveInvalidations = 0;
    cooldownRemaining = 0;
    resetFreeze();
    if (previous !== -1) {
      revision.dispose();
      previous = -1;
    }
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (
      !eligible ||
      scene.activeCameras?.length ||
      !scene.activeCamera ||
      scene.getEngine().snapshotRendering
    ) {
      release();
      return;
    }
    // An explicit change unfreezes the list immediately. Probe the first
    // change, but while effects keep resetting stability there is nothing
    // to freeze. Resume on the very first frame without another change.
    const repeated = invalidated && invalidatedLastFrame;
    invalidatedLastFrame = invalidated;
    invalidated = false;
    if (repeated) {
      skippedCooldown++;
      return;
    }
    if (!frozen && !pending && cooldownRemaining > 0) {
      cooldownRemaining--;
      skippedCooldown++;
      return;
    }
    const start = performance.now();
    const current = revision.capture(scene);
    lastCaptureMs = performance.now() - start;
    attempts++;
    if (current !== previous) {
      if (previous !== -1) {
        invalidations++;
        consecutiveInvalidations++;
        if (consecutiveInvalidations >= 2) {
          cooldownRemaining = Math.min(
            MAX_COOLDOWN_FRAMES,
            1 << Math.min(consecutiveInvalidations - 2, 4),
          );
        } else {
          cooldownRemaining = 0;
        }
      }
      resetFreeze();
      previous = current;
      return;
    }
    consecutiveInvalidations = 0;
    cooldownRemaining = 0;
    if (frozen || pending || ++stable < 3 || !scene.isReady(true)) return;
    const token = ++generation;
    pending = true;
    scene.freezeActiveMeshes(
      true,
      () => {
        if (disposed || token !== generation || !eligible) {
          scene.unfreezeActiveMeshes();
          return;
        }
        pending = false;
        frozen = true;
        freezes++;
      },
      () => {
        if (token === generation) {
          pending = false;
          stable = 0;
        }
      },
      false,
    );
  });
  return {
    prepare(
      settledSeatedFlight: boolean,
      stationOrigin?: { x: number; y: number },
    ) {
      // Stations move with respect to the ship-centred scene. During departure
      // every world matrix under the station changes, so the list cannot freeze.
      const passing =
        stationOrigin &&
        (stationOrigin.x !== stationX || stationOrigin.y !== stationY);
      stationX = stationOrigin?.x;
      stationY = stationOrigin?.y;
      eligible = settledSeatedFlight && !passing;
      if (!eligible) release();
      scene.onBeforeRenderObservable.makeObserverBottomPriority(observer);
    },
    invalidate,
    snapshot: () => ({ frozen, pending }),
    metrics: (): FlightActiveSetMetrics => ({
      attempts,
      freezes,
      invalidations,
      skippedCooldown,
      lastCaptureMs,
    }),
    dispose() {
      if (disposed) return;
      disposed = true;
      resetFreeze();
      scene.onBeforeRenderObservable.remove(observer);
      revision.dispose();
    },
  };
}
