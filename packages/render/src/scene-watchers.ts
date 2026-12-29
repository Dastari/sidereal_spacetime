import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { Scene } from "@babylonjs/core/scene";

/**
 * One shared answer to "who is watching this frame?" across crew posing,
 * off-screen machinery deferral, and the covered-station sun shadow guard.
 *
 * Covers the active main camera(s) of THIS picture (recomputed fresh both
 * before animations and after camera.update()), plus registered secondary
 * watchers: live world-screen camera feeds, monitors/watched station rooms,
 * the inspect picture (target-view), and mirror/reflection render targets.
 */
export interface SceneWatcher {
  /** Fast check whether this watcher currently renders or observes anything. */
  active(): boolean;
  /** True when the world-space sphere (or optional owner node) is seen by this watcher.
   * When omitted, an active watcher is treated conservatively as watching everything. */
  watchesPoint?(
    worldPos: Vector3,
    radiusM: number,
    root?: TransformNode,
  ): boolean;
  /** True when this watcher can view sunlit receivers and must keep sun shadows active. */
  watchesAllShadows?: boolean;
}

type CachedCameraFrustum = {
  planes: Plane[];
  pos: Vector3;
};

type SceneWatcherState = {
  watchers: Set<SceneWatcher>;
  frameId: number;
  phase: number;
  builtFrameId: number;
  builtPhase: number;
  cameras: CachedCameraFrustum[];
  count: number;
  vp: Matrix;
  /** Reusable world-pos scratch for callers without allocating. */
  scratchPos: Vector3;
};

const sceneStates = new WeakMap<Scene, SceneWatcherState>();

function createPlanes(): Plane[] {
  return [
    new Plane(0, 0, 0, 0),
    new Plane(0, 0, 0, 0),
    new Plane(0, 0, 0, 0),
    new Plane(0, 0, 0, 0),
    new Plane(0, 0, 0, 0),
    new Plane(0, 0, 0, 0),
  ];
}

function getState(scene: Scene): SceneWatcherState {
  let state = sceneStates.get(scene);
  if (state) return state;
  state = {
    watchers: new Set(),
    frameId: -1,
    phase: 0,
    builtFrameId: -1,
    builtPhase: -1,
    cameras: [],
    count: 0,
    vp: new Matrix(),
    scratchPos: new Vector3(),
  };
  sceneStates.set(scene, state);
  const bumpPhase = () => {
    state!.phase++;
  };
  // Advance phase as the VERY FIRST observer before animations AND after
  // camera.update() (onBeforeRender) so frustums are never reused across a
  // camera.update() step regardless of observer registration order.
  const preAnim = scene.onBeforeAnimationsObservable.add(
    bumpPhase,
    undefined,
    true,
  );
  const preRender = scene.onBeforeRenderObservable.add(
    bumpPhase,
    undefined,
    true,
  );
  scene.onDisposeObservable.addOnce(() => {
    scene.onBeforeAnimationsObservable.remove(preAnim);
    scene.onBeforeRenderObservable.remove(preRender);
    state!.watchers.clear();
    sceneStates.delete(scene);
  });
  return state;
}

/** Register an extra camera/screen/inspect watcher on `scene`. Returns an unregister callback. */
export function registerSceneWatcher(
  scene: Scene,
  watcher: SceneWatcher,
): () => void {
  const state = getState(scene);
  state.watchers.add(watcher);
  return () => {
    state.watchers.delete(watcher);
  };
}

/** Force-invalidate cached camera frustums for the current frame (e.g. after programmatic camera jump). */
export function invalidateSceneWatchers(scene: Scene): void {
  const state = sceneStates.get(scene);
  if (state) state.phase++;
}

function ensureFreshFrustums(scene: Scene): SceneWatcherState {
  const state = getState(scene);
  const frameId = scene.getFrameId();
  if (state.builtFrameId === frameId && state.builtPhase === state.phase)
    return state;
  state.builtFrameId = frameId;
  state.builtPhase = state.phase;
  state.count = 0;
  const active =
    scene.activeCameras && scene.activeCameras.length > 0
      ? scene.activeCameras
      : scene.activeCamera
        ? [scene.activeCamera]
        : [];
  const halfZRange = scene.getEngine().isNDCHalfZRange;
  for (let i = 0; i < active.length; i++) {
    const cam = active[i];
    if (!cam) continue;
    let slot = state.cameras[state.count];
    if (!slot) {
      slot = { planes: createPlanes(), pos: new Vector3() };
      state.cameras.push(slot);
    }
    // getViewMatrix(false) checks _isSynchronizedViewMatrix() so direct
    // alpha/beta/radius/target/position/rotation writes and post-camera.update()
    // changes recompute immediately without triggering spurious _hasMoved /
    // onViewMatrixChangedObservable dirtying while the camera stands still.
    cam.getViewMatrix(false).multiplyToRef(cam.getProjectionMatrix(), state.vp);
    Frustum.GetPlanesToRef(state.vp, slot.planes, halfZRange);
    slot.pos.copyFrom(cam.globalPosition);
    state.count++;
  }
  return state;
}

function isExternalRenderTarget(
  rt: RenderTargetTexture,
  ignoreTarget?: RenderTargetTexture | null,
): boolean {
  if (rt === ignoreTarget) return false;
  const name = rt.name;
  return (
    name.includes("mirror") ||
    name.includes("reflection") ||
    name.startsWith("camera-feed:") ||
    name === "target-view"
  );
}

/**
 * True when any secondary camera, live world-screen feed, inspect target-view,
 * monitor, or mirror/reflection RTT is currently active in `scene`.
 */
export function sceneHasExternalWatchers(
  scene: Scene,
  ignoreTarget?: RenderTargetTexture | null,
): boolean {
  if (scene.activeCameras && scene.activeCameras.length > 1) return true;
  const state = sceneStates.get(scene);
  if (state) {
    for (const watcher of state.watchers) {
      if (watcher.watchesAllShadows !== false && watcher.active()) return true;
    }
  }
  const rts = scene.customRenderTargets;
  for (let i = 0; i < rts.length; i++) {
    const rt = rts[i];
    if (rt && isExternalRenderTarget(rt, ignoreTarget)) return true;
  }
  return false;
}

/**
 * Fast sphere-vs-active-camera-frustums test using THIS frame's fresh camera
 * matrices. Returns true if no active camera exists or any active camera sees
 * the sphere `(cx, cy, cz, radiusM)`.
 */
export function sceneSphereInAnyFrustum(
  scene: Scene,
  cx: number,
  cy: number,
  cz: number,
  radiusM: number,
): boolean {
  const state = ensureFreshFrustums(scene);
  if (state.count === 0) return true;
  for (let c = 0; c < state.count; c++) {
    const planes = state.cameras[c]!.planes;
    let inside = true;
    for (let i = 0; i < 6; i++) {
      const p = planes[i]!;
      if (
        p.normal.x * cx + p.normal.y * cy + p.normal.z * cz + p.d <=
        -radiusM
      ) {
        inside = false;
        break;
      }
    }
    if (inside) return true;
  }
  return false;
}

/**
 * Returns `Infinity` when neither any active main camera nor any registered
 * watcher / mirror / reflection RTT can see the sphere `(worldPos, radiusM)`;
 * returns `0` when watched by an external watcher (screen/feed/inspect/mirror)
 * or when no camera exists; otherwise returns the nearest main-camera distance
 * in metres.
 */
export function sceneWatchDistance(
  scene: Scene,
  worldPos: Vector3,
  radiusM: number,
  root?: TransformNode,
): number {
  const state = ensureFreshFrustums(scene);
  if (state.count === 0) return 0;
  for (const watcher of state.watchers) {
    if (!watcher.active()) continue;
    if (!watcher.watchesPoint || watcher.watchesPoint(worldPos, radiusM, root))
      return 0;
  }
  const rts = scene.customRenderTargets;
  for (let i = 0; i < rts.length; i++) {
    const rt = rts[i];
    if (rt && (rt.name.includes("mirror") || rt.name.includes("reflection")))
      return 0;
  }
  const cx = worldPos.x;
  const cy = worldPos.y;
  const cz = worldPos.z;
  let nearestSq = Infinity;
  for (let c = 0; c < state.count; c++) {
    const cam = state.cameras[c]!;
    const planes = cam.planes;
    let inside = true;
    for (let i = 0; i < 6; i++) {
      const p = planes[i]!;
      if (
        p.normal.x * cx + p.normal.y * cy + p.normal.z * cz + p.d <=
        -radiusM
      ) {
        inside = false;
        break;
      }
    }
    if (inside) {
      const dx = cx - cam.pos.x;
      const dy = cy - cam.pos.y;
      const dz = cz - cam.pos.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < nearestSq) nearestSq = dSq;
    }
  }
  return nearestSq === Infinity ? Infinity : Math.sqrt(nearestSq);
}

/** Convenience test: true when any camera or external watcher sees `(worldPos, radiusM)`. */
export function isWatchedInScene(
  scene: Scene,
  worldPos: Vector3,
  radiusM: number,
  root?: TransformNode,
): boolean {
  return sceneWatchDistance(scene, worldPos, radiusM, root) < Infinity;
}
