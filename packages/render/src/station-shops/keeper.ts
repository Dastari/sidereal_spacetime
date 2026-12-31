/**
 * The person behind a shop's counter (#490): the crew body in work clothes, put
 * in one standing pose and baked, so that a shop's staff cost two draws and
 * no animation. For a player close by, `wake` gives the same person a body that
 * moves (#877).
 */
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { CrewAppearance } from "../crew/appearance";
import type { VoxelCrewUse } from "../crew/crew-use";
import {
  type NpcLook,
  shopFigureLook,
} from "@sidereal/content/station-shop-keepers";
import { createVoxelCrewVisual } from "../crew/voxel-crew";
import { createVoxelCrewOutfit } from "../crew/voxel-crew-outfit";
import { prepareShopPaints } from "./prepare";
import {
  extractMaterialPaint,
  type LivingBody,
  livingBodyAsync,
} from "../station-people/body";
import { wearClothesAsync } from "../station-people/worn-clothes";
import {
  disposeOutfitCacheFor,
  outfitCacheFor,
  packFloat32,
  packIndices,
  stillBodyKey,
  type StaticMeshDataCache,
  type StillBodyCacheEntry,
  type StillPartCache,
} from "../station-people/outfit-cache";
import {
  buildStillPartCache,
  cloneStillMergeJob,
  mergeStillPartsCore,
  type RawFacePlateInput,
  type RawPartInput,
  type StillMergeJobInput,
} from "../station-people/body-merge-core";
import {
  chargePeopleBudget,
  peopleBudgetRemainingMs,
  waitPeopleTurn,
} from "../station-people/people-budget";
import {
  createMainThreadSimplify,
  disposePeopleWorkerFor,
  peopleWorkerFor,
} from "../station-people/people-worker-client";
import {
  createCompactMesh,
  pointsOf,
  replacePoints,
} from "../compact-geometry";
import { canReadPackedLight } from "../packed-light";
import {
  addFarVersion,
  attachFarForJoining,
  attachPrebuiltFarVersion,
  makeFarForJoining,
  plainerVersion,
} from "../screen-detail";
import { framePassed } from "../mesh-readiness";
import { getWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { bake, dress, type Finishes, painted, still } from "./bake";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { type FacePicture, paintedFace } from "./painted-face";

type Look = CrewAppearance & Pick<NpcLook, "wear"> & { figure?: true };
type QueueKind = "visible" | "prewarm";
type BuildOutcome = "done" | "dropped" | "requeue" | "requeue-back";

/** A dressed body has 9,000 triangles and stands 80 dots high on the screen. */
const FAR_TRIANGLES = 2400;
/** The crew body looks to -Z, a customer stands at +Z. */
const FACING = Matrix.RotationY(Math.PI);
/** The finish of the goods is partly metal. Measured beside a face with a skin of its own (#766). */
const FACE_LIGHTER = 1.22;
/** Max visible-tab wait for a base crew or outfit file inside the slot. */
const FILE_WAIT_MS: Record<QueueKind, number> = {
  visible: 10_000,
  prewarm: 5_000,
};
const textureOf = (mesh: Mesh) =>
  mesh.material instanceof PBRMaterial ? mesh.material.albedoTexture : null;
const isTabHidden = () => typeof document !== "undefined" && !!document.hidden;

/** Reference count of active `createShopKeepers` instances per scene so leaving
 * a station terminates the worker and empties the cache once all keepers dispose. */
const activeKeepers = new WeakMap<Scene, number>();
const sceneCleanups = new WeakMap<Scene, Set<() => void>>();

function onSceneDispose(scene: Scene, fn: () => void): () => void {
  let set = sceneCleanups.get(scene);
  if (!set) {
    set = new Set();
    sceneCleanups.set(scene, set);
    scene.onDisposeObservable.addOnce(() => {
      const all = sceneCleanups.get(scene);
      sceneCleanups.delete(scene);
      if (all) for (const run of [...all]) run();
    });
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
  };
}

export function createShopKeepers(scene: Scene, finishes: Finishes) {
  let disposed = false,
    preparing = false;
  activeKeepers.set(scene, (activeKeepers.get(scene) ?? 0) + 1);

  // Single-slot hide/dispose/timeout wake notifier (zero polling timers).
  const wakeListeners = new Set<() => void>();
  let resumeHidden: (() => void) | undefined;
  const wakeActive = () => {
    for (const fn of [...wakeListeners]) fn();
  };
  const bindWake = (fn: () => void) => {
    wakeListeners.add(fn);
    return () => {
      wakeListeners.delete(fn);
    };
  };
  const onVisibility = () => {
    if (disposed || scene.isDisposed) return;
    if (isTabHidden()) {
      peopleWorkerFor(scene)?.cancelPending();
      wakeActive();
    } else {
      const resume = resumeHidden;
      resumeHidden = undefined;
      resume?.();
    }
  };
  const cleanupVisibility = () => {
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibility);
    }
    wakeActive();
    wakeListeners.clear();
    const resume = resumeHidden;
    resumeHidden = undefined;
    resume?.();
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
  }
  const offSceneDispose = onSceneDispose(scene, () => {
    cleanupVisibility();
    for (const item of line.splice(0)) item.drop();
  });
  function waitVisible(): Promise<void> {
    if (disposed || scene.isDisposed || !isTabHidden())
      return Promise.resolve();
    return new Promise<void>((resolve) => {
      resumeHidden = resolve;
    });
  }

  /** Arms a visible-tab-only file timeout inside the slot (one constant, one place). */
  function armFileTimer(kind: QueueKind, onTimeout: () => void): () => void {
    if (scene.getFrameId() <= 0 || isTabHidden()) return () => {};
    const timer = setTimeout(onTimeout, FILE_WAIT_MS[kind]);
    return () => clearTimeout(timer);
  }

  /**
   * Bounds waiting on the base crew GLB (`createVoxelCrewVisual`) inside the
   * slot so a file that never answers cannot hold the only slot forever.
   */
  function awaitCrewVisual(
    stage: TransformNode,
    mannequin: boolean,
    kind: QueueKind,
    stopEarly: () => boolean,
    fileState?: { timedOut: boolean },
  ): Promise<Awaited<ReturnType<typeof createVoxelCrewVisual>> | undefined> {
    const isStopped = () =>
      disposed || scene.isDisposed || isTabHidden() || stopEarly();
    if (isStopped()) return Promise.resolve(undefined);
    const loading = createVoxelCrewVisual(scene, stage, undefined, {
      shared: true,
      mannequin,
    });
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (
        crew: Awaited<ReturnType<typeof createVoxelCrewVisual>> | undefined,
      ) => {
        if (settled) return;
        settled = true;
        stopTimer();
        offWake();
        resolve(crew);
      };
      const offWake = bindWake(() => {
        if (isStopped()) finish(undefined);
      });
      const stopTimer = armFileTimer(kind, () => {
        if (fileState) fileState.timedOut = true;
        finish(undefined);
      });
      loading.then(
        (crew) => {
          if (settled || isStopped()) {
            if (!scene.isDisposed) crew.dispose();
            finish(undefined);
            return;
          }
          finish(crew);
        },
        (error) => {
          if (settled) return;
          settled = true;
          stopTimer();
          offWake();
          reject(error);
        },
      );
    });
  }

  /** Keeps every child mesh of `stage` on layerMask 0 across all async waits. */
  async function withStageHidden<T>(
    stage: TransformNode,
    work: () => Promise<T>,
  ): Promise<T> {
    const hide = scene.onBeforeActiveMeshesEvaluationObservable.add(() => {
      if (stage.isDisposed()) return;
      for (const mesh of stage.getChildMeshes(false)) mesh.layerMask = 0;
    });
    try {
      return await work();
    } finally {
      if (!scene.isDisposed) {
        scene.onBeforeActiveMeshesEvaluationObservable.remove(hide);
      }
    }
  }

  /**
   * Clothes load and the pose settles while the scene draws.
   * Returns `true` when settled (or 1800-frame garment timeout), `false` if
   * stopped early by disposal, hidden tab, `!wanted()`, or yielding to visible.
   */
  function dressed(
    done: () => boolean,
    standing = false,
    stopEarly: () => boolean = () => false,
    kind?: QueueKind,
    fileState?: { timedOut: boolean },
  ): Promise<boolean> {
    if (disposed || scene.isDisposed || isTabHidden() || stopEarly())
      return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let steady = 0,
        waited = 0;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        stopTimer?.();
        offWake();
        if (!scene.isDisposed) {
          scene.onAfterRenderObservable.remove(watch);
          scene.onDisposeObservable.remove(gone);
        }
        resolve(ok);
      };
      const checkStop = () => {
        if (disposed || scene.isDisposed || isTabHidden() || stopEarly())
          finish(false);
      };
      const watch = scene.onAfterRenderObservable.add(() => {
        if (disposed || scene.isDisposed || isTabHidden() || stopEarly())
          return finish(false);
        steady = done() ? steady + 1 : 0;
        // Clothes that never arrive must not hold the shop up for ever.
        if (steady >= 3 || ++waited > 1800) finish(true);
      });
      const gone = scene.onDisposeObservable.addOnce(() => finish(false));
      const offWake = bindWake(checkStop);
      const stopTimer = kind
        ? armFileTimer(kind, () => {
            if (fileState) fileState.timedOut = true;
            finish(false);
          })
        : undefined;
      // The mannequin has already sampled idle. WebGPU can spend many
      // loading ticks preparing the view without drawing the scene once.
      // Use those ticks for standing people only. Once the scene draws,
      // leave fitting and its timeout to the normal observer above.
      if (standing && scene.getFrameId() === 0) {
        const check = () => {
          if (settled || scene.isDisposed || scene.getFrameId() !== 0) return;
          if (disposed || isTabHidden() || stopEarly()) finish(false);
          else if (done()) finish(true);
          else void framePassed(scene).then(check);
        };
        void framePassed(scene).then(check);
      }
    });
  }

  /** The faces of a body as part of what is baked from it. */
  function facesOf(body: readonly Mesh[], picture?: FacePicture) {
    const [first, ...rest] = body.filter(textureOf).map((mesh) => {
      const data = still(mesh);
      return painted(
        mesh,
        picture ? paintedFace(data, picture, FACE_LIGHTER) : data,
        mesh.computeWorldMatrix(true).multiply(FACING),
      ).part;
    });
    return first && rest.length ? first.merge(rest, true) : first;
  }

  function liveBodyMeshes(root: TransformNode): Mesh[] {
    const enabledUnderRoot = (mesh: Mesh) => {
      for (
        let node: {
          parent: unknown;
          isEnabled(checkAncestors?: boolean): boolean;
        } | null = mesh;
        node && node !== root;
        node = node.parent as typeof node
      ) {
        if (!node.isEnabled(false)) return false;
      }
      return true;
    };
    return root
      .getChildMeshes(false)
      .filter(
        (m): m is Mesh =>
          m instanceof Mesh &&
          !m.isDisposed() &&
          m.isVisible &&
          enabledUnderRoot(m) &&
          m.getTotalVertices() > 0,
      );
  }

  // Single-slot queue with two priorities: visible people always go before
  // prewarm. At most one person is built at a time, from the first file to the
  // finished picture; the slot is never released across file or worker waits.
  interface QueueItem {
    kind: QueueKind;
    priority: number;
    order: number;
    wanted: () => boolean;
    run: () => Promise<BuildOutcome>;
    drop: () => void;
  }
  interface InFlightStill {
    readonly promise: Promise<StillBodyCacheEntry | undefined>;
    readonly visibleWanted: (() => boolean)[];
    readonly prewarmWanted: (() => boolean)[];
    item?: QueueItem;
    requeues: number;
    fileTimeouts: number;
    hasVisibleWaiter(): boolean;
    anyWanted(): boolean;
  }
  const line: QueueItem[] = [];
  const inFlightStill = new Map<string, InFlightStill>();
  let busy = false;
  let seq = 0;

  const hasQueuedVisible = () =>
    !disposed && line.some((item) => item.kind === "visible" && item.wanted());

  function pickNext(): QueueItem | undefined {
    while (line.length) {
      let bestIdx = -1;
      for (let i = 0; i < line.length; i++) {
        const item = line[i]!;
        if (disposed || !item.wanted()) continue;
        if (bestIdx < 0) {
          bestIdx = i;
          continue;
        }
        const best = line[bestIdx]!;
        if (item.kind !== best.kind) {
          if (item.kind === "visible") bestIdx = i;
        } else if (
          item.priority < best.priority ||
          (item.priority === best.priority && item.order < best.order)
        ) {
          bestIdx = i;
        }
      }
      if (bestIdx < 0) {
        for (const item of line.splice(0)) item.drop();
        return undefined;
      }
      const [picked] = line.splice(bestIdx, 1);
      return picked;
    }
    return undefined;
  }

  async function serve() {
    if (busy) return;
    busy = true;
    try {
      while (!disposed && !scene.isDisposed) {
        if (isTabHidden()) {
          await waitVisible();
          if (disposed || scene.isDisposed) break;
        }
        const next = pickNext();
        if (!next) break;
        let outcome: BuildOutcome;
        try {
          outcome = await next.run();
        } catch (error) {
          console.warn("shopkeeper unavailable", error);
          outcome = "dropped";
        }
        if (
          (outcome === "requeue" || outcome === "requeue-back") &&
          !disposed &&
          !scene.isDisposed &&
          next.wanted()
        ) {
          if (outcome === "requeue-back")
            next.priority = Number.MAX_SAFE_INTEGER;
          next.order = seq++;
          line.push(next);
        } else if (outcome !== "done") {
          next.drop();
        }
        if (line.length && !disposed && !scene.isDisposed && !isTabHidden()) {
          await waitPeopleTurn(
            scene,
            () => disposed || isTabHidden(),
            true,
            bindWake,
          );
        }
      }
    } finally {
      busy = false;
      if (disposed || scene.isDisposed) {
        for (const item of line.splice(0)) item.drop();
      }
    }
  }

  function enqueue(item: QueueItem) {
    line.push(item);
    void serve();
  }

  /** Runs a visible-priority task inside the single slot with automatic hide/requeue handling. */
  function runVisible<T>(
    priority: number,
    wanted: (() => boolean) | undefined,
    work: (
      stillWanted: () => boolean,
      done: (value: T | undefined) => void,
    ) => Promise<BuildOutcome>,
  ): Promise<T | undefined> {
    const stillWanted = () =>
      !disposed && !scene.isDisposed && (!wanted || wanted());
    if (!stillWanted()) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      let resolved = false;
      const done = (value: T | undefined) => {
        if (resolved) return;
        resolved = true;
        resolve(value);
      };
      enqueue({
        kind: "visible",
        priority,
        order: seq++,
        wanted: stillWanted,
        run: () =>
          stillWanted() ? work(stillWanted, done) : Promise.resolve("dropped"),
        drop: () => done(undefined),
      });
    });
  }

  /** The crew body with these clothes on, kept hidden on layerMask 0 throughout all awaits. */
  async function fit(
    stage: TransformNode,
    look: Look,
    mannequin: boolean,
    seat: VoxelCrewUse | undefined,
    asleep: boolean,
    stopEarly: () => boolean,
    kind: QueueKind,
    fileState?: { timedOut: boolean },
  ) {
    const isStopped = () =>
      disposed || scene.isDisposed || isTabHidden() || stopEarly();
    const crew = await awaitCrewVisual(
      stage,
      mannequin,
      kind,
      stopEarly,
      fileState,
    );
    if (!crew) return undefined;
    // Clothing takes several pictures. Use that time and the first moving
    // person's actual skeleton, without waiting to switch poses.
    if (
      !mannequin &&
      !preparing &&
      crew.skeleton &&
      !disposed &&
      !scene.isDisposed
    ) {
      preparing = true;
      void prepareShopPaints(
        scene,
        finishes,
        () => !disposed && !stage.isDisposed(),
        crew.skeleton,
      );
    }
    const outfit = createVoxelCrewOutfit(scene, crew, { skipPrewarm: true });
    const leave = () => {
      outfit.dispose();
      // A scene that went away took the body and its clothes with it.
      if (scene.isDisposed) return;
      crew.dispose();
    };
    const ready = () => !outfit.pending && crew.face.ready;
    try {
      const startApply = performance.now();
      crew.customize(look);
      outfit.apply(look);
      if (asleep) crew.face.setExpression("asleep");
      // At once on the seat, without the way down to it.
      const sit = () =>
        crew.update({
          moving: false,
          seated: false,
          reducedMotion: true,
          use: seat,
        });
      if (seat) sit();
      chargePeopleBudget(scene, startApply);
      if (
        !(await dressed(
          ready,
          mannequin && !look.figure,
          isStopped,
          kind,
          fileState,
        ))
      ) {
        leave();
        return undefined;
      }
      if (seat?.kind === "bed" && !scene.isDisposed) {
        // It is down now and may stretch its legs: until then it sat on the edge.
        const startBed = performance.now();
        sit();
        chargePeopleBudget(scene, startBed);
        if (!(await dressed(ready, false, isStopped, kind, fileState))) {
          leave();
          return undefined;
        }
      }
    } catch (error) {
      leave();
      throw error;
    }
    if (look.wear && !isStopped()) {
      if (!(await waitPeopleTurn(scene, isStopped, false, bindWake))) {
        leave();
        return undefined;
      }
      await wearClothesAsync(
        crew,
        outfit.covers,
        look.wear,
        look,
        isStopped,
        bindWake,
      );
    }
    if (isStopped()) {
      leave();
      return undefined;
    }
    const body = liveBodyMeshes(crew.root);
    return { crew, body, ready, leave };
  }

  async function waitPipelinesReady(
    meshes: readonly Mesh[],
    stopEarly: () => boolean,
    maxWaitMs = 2000,
  ) {
    const prewarm = getWebGPUPipelinePrewarm(scene);
    if (!prewarm?.supported || !meshes.length) return;
    const deadline = performance.now() + maxWaitMs;
    for (let waited = 0; waited < 60; waited++) {
      if (disposed || scene.isDisposed || isTabHidden() || stopEarly()) return;
      if (prewarm.ensureMeshReady(meshes, "scene")) return;
      const leftMs = deadline - performance.now();
      if (leftMs <= 0) return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(100, leftMs));
        void framePassed(scene).then(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  function packStatic(data: VertexData): StaticMeshDataCache {
    const vertexCount = data.positions!.length / 3;
    return {
      positions: packFloat32(data.positions!),
      normals: packFloat32(data.normals!),
      colors: packFloat32(data.colors!),
      indices: packIndices(data.indices!, vertexCount),
    };
  }
  function toVertexData(cached: StaticMeshDataCache): VertexData {
    const data = new VertexData();
    data.positions = cached.positions;
    data.normals = cached.normals;
    data.colors = cached.colors;
    data.indices = cached.indices;
    return data;
  }

  /**
   * Builds a still body from cached pre-concatenated `[near..., far...]`
   * buffers, packing and uploading each part once without unpack/repack,
   * sliced across frames when the ~3 ms budget is spent.
   */
  async function buildStillFromCacheAsync(
    name: string,
    cached: StillBodyCacheEntry,
    stopEarly: () => boolean,
  ): Promise<TransformNode | undefined> {
    const isStopped = () =>
      disposed || scene.isDisposed || isTabHidden() || stopEarly();
    if (isStopped()) return undefined;
    if (peopleBudgetRemainingMs(scene) <= 0.25) {
      if (!(await waitPeopleTurn(scene, isStopped, false, bindWake)))
        return undefined;
    }
    if (isStopped()) return undefined;
    const node = new TransformNode(name, scene);
    node.setEnabled(false);
    const builtMeshes: Mesh[] = [];
    try {
      for (let i = 0; i < cached.parts.length; i++) {
        if (i > 0 && peopleBudgetRemainingMs(scene) <= 0.25) {
          if (!(await waitPeopleTurn(scene, isStopped, false, bindWake))) {
            if (!node.isDisposed()) node.dispose();
            return undefined;
          }
        }
        if (isStopped()) {
          if (!node.isDisposed()) node.dispose();
          return undefined;
        }
        const part = cached.parts[i]!;
        const startPart = performance.now();
        const finish = finishes[part.kind];
        const mesh = createCompactMesh(
          `${name}:${part.kind}`,
          scene,
          toVertexData(part.mesh),
          { light: canReadPackedLight(finish) ? "pack" : undefined },
        );
        mesh.material = finish;
        mesh.isVisible = true;
        dress(mesh);
        mesh.parent = node;
        if (part.hasFar) {
          attachPrebuiltFarVersion(
            mesh,
            part.nearVertices,
            part.nearIndices,
            new Vector3(part.nearMin[0], part.nearMin[1], part.nearMin[2]),
            new Vector3(part.nearMax[0], part.nearMax[1], part.nearMax[2]),
          );
        } else if (part.farMesh) {
          attachFarForJoining(mesh, toVertexData(part.farMesh));
        }
        builtMeshes.push(mesh);
        chargePeopleBudget(scene, startPart);
      }
      await waitPipelinesReady(builtMeshes, isStopped, 2000);
      if (isStopped()) {
        if (!node.isDisposed()) node.dispose();
        return undefined;
      }
      node.setEnabled(true);
      return node;
    } catch (error) {
      if (!node.isDisposed()) node.dispose();
      throw error;
    }
  }

  /** Enqueues building a node from a cached entry inside the single slot (one waiter, no stampede). */
  function enqueueCachedBuild(
    name: string,
    entry: StillBodyCacheEntry,
    priority: number,
    wanted: (() => boolean) | undefined,
  ): Promise<TransformNode | undefined> {
    return runVisible(priority, wanted, async (stillWanted, done) => {
      const node = await buildStillFromCacheAsync(
        name,
        entry,
        () => !stillWanted(),
      );
      if (node) {
        if (!stillWanted()) {
          if (!node.isDisposed()) node.dispose();
          return "dropped";
        }
        done(node);
        return "done";
      }
      return isTabHidden() && stillWanted() ? "requeue" : "dropped";
    });
  }

  /** Extracts raw buffers for `mergeStillPartsCore`, yielding when the ~3 ms frame budget is spent. */
  async function extractStillJobAsync(
    crewRoot: TransformNode,
    ready: () => boolean,
    facePicture: FacePicture | undefined,
    stopEarly: () => boolean,
    isFigure = false,
  ): Promise<StillMergeJobInput | undefined> {
    const isStopped = () =>
      disposed || scene.isDisposed || isTabHidden() || stopEarly();
    // Re-settle once if an outfit swap (e.g. seated hair) started before extraction.
    if (!ready()) {
      if (!(await dressed(ready, false, isStopped))) return undefined;
    }
    let body = liveBodyMeshes(crewRoot);
    for (let attempt = 0; attempt < 2; attempt++) {
      const parts: RawPartInput[] = [];
      const facePlates: RawFacePlateInput[] = [];
      let swapped = false;
      for (let i = 0; i < body.length; i++) {
        if (i > 0 && peopleBudgetRemainingMs(scene) <= 0.25) {
          if (!(await waitPeopleTurn(scene, isStopped, false, bindWake)))
            return undefined;
        }
        if (isStopped()) return undefined;
        const mesh = body[i]!;
        if (mesh.isDisposed()) {
          swapped = true;
          break;
        }
        const startMesh = performance.now();
        const matrix = Float32Array.from(
          mesh.computeWorldMatrix(true).multiply(FACING).m,
        );
        if (textureOf(mesh)) {
          if (!isFigure) {
            const data = still(mesh);
            if (data.positions && data.normals && data.uvs && data.indices) {
              const paint = extractMaterialPaint(mesh, !!data.colors);
              facePlates.push({
                positions: packFloat32(data.positions),
                normals: packFloat32(data.normals),
                uvs: packFloat32(data.uvs),
                indices: packIndices(data.indices, data.positions.length / 3),
                tint: paint.tint,
                glows: paint.glows,
                matrix,
              });
            }
          }
        } else {
          const data = still(mesh);
          if (data.positions && data.indices) {
            const paint = extractMaterialPaint(mesh, !!data.colors);
            parts.push({
              ...paint,
              positions: packFloat32(data.positions),
              normals: data.normals ? packFloat32(data.normals) : null,
              colors: data.colors ? packFloat32(data.colors) : null,
              indices: packIndices(data.indices, data.positions.length / 3),
              matrix,
            });
          }
        }
        chargePeopleBudget(scene, startMesh);
      }
      if (!swapped) {
        return {
          parts,
          facePlates,
          facePicture:
            !isFigure && facePicture
              ? {
                  size: facePicture.size,
                  rgba: new Uint8Array(facePicture.rgba),
                  lighter: FACE_LIGHTER,
                }
              : undefined,
          farTriangles: FAR_TRIANGLES,
          ...(isFigure ? { separateFar: true } : {}),
        };
      }
      // Seated hair mesh swapped across a slice yield: wait for it to finish and re-read live meshes.
      if (!(await dressed(ready, false, isStopped))) return undefined;
      body = liveBodyMeshes(crewRoot);
    }
    return undefined;
  }

  /**
   * Computes an uncached still body entry strictly inside the single slot:
   * - If a prewarm is in the slot and THIS person becomes visible, it keeps
   *   going (same code, same result).
   * - If ANOTHER person becomes visible, the prewarm stops at the next step
   *   boundary, disposes completely in `finally`, and is put back at the end
   *   of the queue at most once.
   * - If the tab hides, the build disposes completely in `finally` and requeues
   *   until the tab becomes visible again.
   * - Before awaiting the worker, the temporary rig is disposed (seated hair
   *   fix) while the slot stays held so there is at most 1 worker job + 1 backup
   *   copy and worker fallbacks run one after another within the 3 ms budget.
   */
  function startStillBuild(
    name: string,
    look: Look,
    seat: VoxelCrewUse | undefined,
    asleep: boolean | undefined,
    kind: QueueKind,
    priority: number,
    wanted: (() => boolean) | undefined,
    cacheKey: string,
    cacheOnly: boolean,
  ): Promise<TransformNode | undefined> {
    const cache = outfitCacheFor(scene);
    const visibleWanted: (() => boolean)[] = [];
    const prewarmWanted: (() => boolean)[] = [];
    if (kind === "visible") visibleWanted.push(wanted ?? (() => true));
    else prewarmWanted.push(wanted ?? (() => true));

    const callerWanted = () =>
      !disposed && !scene.isDisposed && (!wanted || wanted());

    let resolveEntry!: (entry: StillBodyCacheEntry | undefined) => void;
    const entryPromise = new Promise<StillBodyCacheEntry | undefined>(
      (resolve) => {
        resolveEntry = resolve;
      },
    );
    const tracker: InFlightStill = {
      promise: entryPromise,
      visibleWanted,
      prewarmWanted,
      requeues: 0,
      fileTimeouts: 0,
      hasVisibleWaiter: () =>
        !disposed && !scene.isDisposed && visibleWanted.some((fn) => fn()),
      anyWanted: () =>
        !disposed &&
        !scene.isDisposed &&
        (visibleWanted.some((fn) => fn()) || prewarmWanted.some((fn) => fn())),
    };
    inFlightStill.set(cacheKey, tracker);

    let directNode: TransformNode | undefined;
    let settled = false;
    const finishEntry = (entry: StillBodyCacheEntry | undefined) => {
      if (settled) return;
      settled = true;
      if (inFlightStill.get(cacheKey) === tracker) {
        inFlightStill.delete(cacheKey);
      }
      resolveEntry(entry);
    };

    const shouldYieldToVisible = () =>
      !tracker.hasVisibleWaiter() && hasQueuedVisible();
    const stopStep = () => !tracker.anyWanted() || shouldYieldToVisible();

    const decideInterrupt = (fileTimedOut = false): BuildOutcome => {
      if (!tracker.anyWanted() || disposed || scene.isDisposed)
        return "dropped";
      if (isTabHidden()) return "requeue";
      if (fileTimedOut) {
        if (tracker.fileTimeouts < 1) {
          tracker.fileTimeouts++;
          return "requeue-back";
        }
        return "dropped";
      }
      if (tracker.hasVisibleWaiter()) return "requeue";
      if (shouldYieldToVisible()) {
        if (tracker.requeues < 1) {
          tracker.requeues++;
          return "requeue";
        }
        return "dropped";
      }
      return "dropped";
    };

    const item: QueueItem = {
      kind,
      priority,
      order: seq++,
      wanted: () => tracker.anyWanted(),
      async run(): Promise<BuildOutcome> {
        const already = cache?.getStill(cacheKey);
        if (already) {
          finishEntry(already);
          return "done";
        }
        if (!tracker.anyWanted()) return "dropped";

        const activeKind: QueueKind = tracker.hasVisibleWaiter()
          ? "visible"
          : "prewarm";
        const fileState = { timedOut: false };
        const worker = peopleWorkerFor(scene);
        if (worker?.usesWorker) {
          const stage = new TransformNode("shop-keeper-fitting", scene);
          let fitted: Awaited<ReturnType<typeof fit>> | undefined;
          let backupJob: StillMergeJobInput | undefined;
          try {
            fitted = await withStageHidden(stage, () =>
              fit(
                stage,
                look,
                !seat,
                seat,
                !!asleep,
                stopStep,
                activeKind,
                fileState,
              ),
            );
            if (!fitted || stopStep() || isTabHidden()) {
              return decideInterrupt(fileState.timedOut);
            }
            const features = fitted.crew.face;
            stage.setEnabled(false);
            if (
              !(await waitPeopleTurn(
                scene,
                () => stopStep() || isTabHidden(),
                true,
                bindWake,
              ))
            ) {
              return decideInterrupt();
            }
            const job = await extractStillJobAsync(
              fitted.crew.root,
              fitted.ready,
              features.pixels,
              stopStep,
              !!look.figure,
            );
            if (!job || stopStep() || isTabHidden()) {
              return decideInterrupt();
            }
            // Clone intact fallback buffers and dispose the temporary rig BEFORE
            // awaiting the worker (keeps seated hair intact), while keeping the
            // single slot held so at most 1 worker job + 1 backup exist.
            const startClone = performance.now();
            backupJob = cloneStillMergeJob(job);
            chargePeopleBudget(scene, startClone);
            fitted.leave();
            fitted = undefined;
            if (!scene.isDisposed && !stage.isDisposed()) stage.dispose();

            let merged = await worker.mergeStill(job);
            if (isTabHidden()) return decideInterrupt();
            if (!tracker.anyWanted()) return "dropped";
            if (shouldYieldToVisible()) {
              if (merged && merged.parts.length) {
                cache?.setStill(cacheKey, merged);
                finishEntry(merged);
                return "done";
              }
              return decideInterrupt();
            }
            if (!merged || !merged.parts.length) {
              const simplify =
                backupJob.farTriangles > 0
                  ? await createMainThreadSimplify()
                  : undefined;
              if (isTabHidden() || stopStep()) return decideInterrupt();
              if (
                !(await waitPeopleTurn(
                  scene,
                  () => stopStep() || isTabHidden(),
                  true,
                  bindWake,
                ))
              ) {
                return decideInterrupt();
              }
              const startFallback = performance.now();
              merged = mergeStillPartsCore(backupJob, simplify);
              chargePeopleBudget(scene, startFallback);
            }
            if (merged && merged.parts.length && tracker.anyWanted()) {
              cache?.setStill(cacheKey, merged);
              if (!cacheOnly && callerWanted() && !isTabHidden()) {
                directNode = await buildStillFromCacheAsync(
                  name,
                  merged,
                  () => !callerWanted(),
                );
                if (!directNode && isTabHidden() && callerWanted()) {
                  finishEntry(merged);
                  return "done";
                }
              }
              finishEntry(merged);
              return "done";
            }
            return "dropped";
          } catch (error) {
            console.warn("shopkeeper unavailable", error);
            return "dropped";
          } finally {
            backupJob = undefined;
            fitted?.leave();
            if (!scene.isDisposed && !stage.isDisposed()) stage.dispose();
          }
        }

        // Synchronous / low-power main-thread path (no worker), inside the same slot.
        const result = await makeSync(
          name,
          look,
          seat,
          asleep,
          stopStep,
          activeKind,
          fileState,
          cacheOnly,
          cacheKey,
        );
        if (result.entry) {
          directNode = result.node;
          finishEntry(result.entry);
          return "done";
        }
        if (result.node && !result.node.isDisposed()) result.node.dispose();
        return decideInterrupt(fileState.timedOut);
      },
      drop: () => finishEntry(undefined),
    };
    tracker.item = item;
    enqueue(item);

    return (async () => {
      const entry = await entryPromise;
      if (directNode) {
        if (cacheOnly || !callerWanted()) {
          if (!directNode.isDisposed()) directNode.dispose();
          return undefined;
        }
        return directNode;
      }
      if (!entry || cacheOnly || !callerWanted()) return undefined;
      return enqueueCachedBuild(name, entry, priority, wanted);
    })();
  }

  async function makeSync(
    name: string,
    look: Look,
    seat: VoxelCrewUse | undefined,
    asleep: boolean | undefined,
    stopEarly: () => boolean,
    kind: QueueKind = "visible",
    fileState?: { timedOut: boolean },
    cacheOnly = false,
    cacheKey?: string,
  ): Promise<{ node?: TransformNode; entry?: StillBodyCacheEntry }> {
    const isStopped = () =>
      disposed || scene.isDisposed || isTabHidden() || stopEarly();
    const cache = !look.figure ? outfitCacheFor(scene) : undefined;
    const key =
      cacheKey ?? (cache ? stillBodyKey(look, seat, asleep) : undefined);
    const cached = key ? cache?.getStill(key) : undefined;
    if (cached) {
      if (isStopped() || cacheOnly) return { entry: cached };
      const node = await buildStillFromCacheAsync(name, cached, isStopped);
      return { node, entry: cached };
    }
    if (isStopped()) return {};
    const stage = new TransformNode("shop-keeper-fitting", scene);
    let fitted: Awaited<ReturnType<typeof fit>> | undefined;
    let pending: TransformNode | undefined;
    try {
      // A display body has no knees to bend: who sits is one that can move.
      fitted = await withStageHidden(stage, () =>
        fit(stage, look, !seat, seat, !!asleep, isStopped, kind, fileState),
      );
      if (!fitted || isStopped()) return {};
      const features = fitted.crew.face;
      stage.setEnabled(false);
      if (!(await waitPeopleTurn(scene, isStopped, true, bindWake))) return {};
      // Re-settle once if an outfit swap (e.g. seated hair) ran across the yield.
      if (!fitted.ready()) {
        if (!(await dressed(fitted.ready, false, isStopped))) return {};
      }
      const body = liveBodyMeshes(fitted.crew.root);

      const startBake = performance.now();
      const node = (pending = new TransformNode(name, scene));
      node.setEnabled(false);
      const { parts } = bake(
        `${name}`,
        body.filter((m) => !textureOf(m)),
        finishes,
        scene,
        { origin: FACING },
      );
      const face = look.figure ? undefined : facesOf(body, features.pixels);
      for (const part of parts) part.parent = node;
      chargePeopleBudget(scene, startBake);
      if (!(await waitPeopleTurn(scene, isStopped, true, bindWake))) return {};
      const cachedParts: StillPartCache[] = [];
      for (const part of parts) {
        // Figures are joined with the goods around them later, with both versions.
        if (look.figure) await makeFarForJoining(part, FAR_TRIANGLES);
        const startRead = performance.now();
        const nearPoints = pointsOf(part);
        chargePeopleBudget(scene, startRead);
        const far = look.figure
          ? undefined
          : await plainerVersion(nearPoints, FAR_TRIANGLES);
        if (isStopped()) return {};
        const startApply = performance.now();
        part.isVisible = true;
        // Only now: a plainer version must not leave an eye out.
        let finalNear = nearPoints;
        if (face && part.material === finishes.lit) {
          finalNear = nearPoints.merge(face);
          replacePoints(part, finalNear);
          far?.merge(face);
        }
        if (key) {
          cachedParts.push(
            buildStillPartCache(
              part.material === finishes.glow ? "glow" : "lit",
              packStatic(finalNear),
              far ? packStatic(far) : undefined,
            ),
          );
        }
        if (far) addFarVersion(part, far);
        chargePeopleBudget(scene, startApply);
      }
      const entry: StillBodyCacheEntry | undefined =
        key && cachedParts.length ? { parts: cachedParts } : undefined;
      if (key && entry) cache?.setStill(key, entry);
      if (cacheOnly) return { entry };
      await waitPipelinesReady(parts, isStopped, 2000);
      if (isStopped()) return { entry };
      pending = undefined;
      node.setEnabled(true);
      return { node, entry };
    } catch (error) {
      // The shop still trades with nobody behind the counter.
      console.warn("shopkeeper unavailable", error);
      return {};
    } finally {
      fitted?.leave();
      if (!scene.isDisposed) {
        stage.dispose();
        pending?.dispose();
      }
    }
  }

  function awake(
    look: Look,
    wanted: () => boolean,
  ): Promise<LivingBody | undefined> {
    let fileTimeouts = 0;
    return runVisible(0, wanted, async (stillWanted, done) => {
      const stage = new TransformNode("station-person", scene);
      let fitted: Awaited<ReturnType<typeof fit>> | undefined;
      let living: LivingBody | undefined;
      let handed = false;
      const stopWake = () => !stillWanted();
      const fileState = { timedOut: false };
      try {
        const built = await withStageHidden(stage, async () => {
          fitted = await fit(
            stage,
            look,
            false,
            undefined,
            false,
            stopWake,
            "visible",
            fileState,
          );
          if (!fitted || !stillWanted() || isTabHidden()) return undefined;
          if (
            !(await waitPeopleTurn(
              scene,
              () => !stillWanted() || isTabHidden(),
              true,
              bindWake,
            ))
          ) {
            return undefined;
          }
          const prewarm = getWebGPUPipelinePrewarm(scene);
          const res = await livingBodyAsync(scene, stage, fitted, finishes, {
            hidden: prewarm?.supported ? true : undefined,
            look,
            isCancelled: () => !stillWanted() || isTabHidden(),
            bindWake,
          });
          if (res) handed = true;
          return res;
        });
        if (!built || !stillWanted() || isTabHidden()) {
          built?.dispose();
          if (isTabHidden() && stillWanted()) return "requeue";
          if (fileState.timedOut && stillWanted() && fileTimeouts < 1) {
            fileTimeouts++;
            return "requeue-back";
          }
          return "dropped";
        }
        const prewarm = getWebGPUPipelinePrewarm(scene);
        if (prewarm?.supported) {
          await waitPipelinesReady(built.meshes, stopWake);
          if (!stillWanted() || isTabHidden()) {
            built.dispose();
            return isTabHidden() && stillWanted() ? "requeue" : "dropped";
          }
          built.show();
        }
        living = built;
        done(living);
        return "done";
      } catch (error) {
        // The still one stays where it is.
        console.warn("station person stays still", error);
        return "dropped";
      } finally {
        if (!handed) fitted?.leave();
        if (!living && !scene.isDisposed && !stage.isDisposed()) {
          stage.dispose();
        }
      }
    });
  }

  function enqueueFigure(
    name: string,
    look: Look,
    seat: VoxelCrewUse | undefined,
    asleep: boolean | undefined,
    priority: number,
    wanted: (() => boolean) | undefined,
  ): Promise<TransformNode | undefined> {
    let fileTimeouts = 0;
    return runVisible(priority, wanted, async (stillWanted, done) => {
      const fileState = { timedOut: false };
      const { node } = await makeSync(
        name,
        look,
        seat,
        asleep,
        () => !stillWanted(),
        "visible",
        fileState,
      );
      if (node) {
        if (!stillWanted()) {
          if (!node.isDisposed()) node.dispose();
          return "dropped";
        }
        done(node);
        return "done";
      }
      if (isTabHidden() && stillWanted()) return "requeue";
      if (fileState.timedOut && stillWanted() && fileTimeouts < 1) {
        fileTimeouts++;
        return "requeue-back";
      }
      return "dropped";
    });
  }

  function buildStillOrFigure(
    name: string,
    look: Look,
    seat: VoxelCrewUse | undefined,
    asleep: boolean | undefined,
    priority: number,
    wanted: (() => boolean) | undefined,
  ): Promise<TransformNode | undefined> {
    const stillWanted = () =>
      !disposed && !scene.isDisposed && (!wanted || wanted());
    if (!stillWanted()) return Promise.resolve(undefined);
    const stillKey = stillBodyKey(look, seat, asleep);
    const cached = outfitCacheFor(scene)?.getStill(stillKey);
    if (cached) {
      return enqueueCachedBuild(name, cached, priority, wanted);
    }
    const pending = inFlightStill.get(stillKey);
    if (pending) {
      pending.visibleWanted.push(wanted ?? (() => true));
      if (pending.item) {
        pending.item.kind = "visible";
        if (priority < pending.item.priority) pending.item.priority = priority;
      }
      return (async () => {
        const entry = await pending.promise;
        if (!entry || !stillWanted()) return undefined;
        return enqueueCachedBuild(name, entry, priority, wanted);
      })();
    }
    return startStillBuild(
      name,
      look,
      seat,
      asleep,
      "visible",
      priority,
      wanted,
      stillKey,
      false,
    );
  }

  return {
    /** True while any person is currently being dressed or queued. */
    isBusy: () => busy || line.length > 0,
    /** Someone standing at the origin, facing the shop's front, or on a `seat`. */
    pose: async (
      name: string,
      look: Look,
      seat?: VoxelCrewUse,
      /** With closed eyes. */
      asleep?: boolean,
      options?: { priority?: number; wanted?: () => boolean },
    ) => {
      const priority = options?.priority ?? 0;
      if (look.figure && !peopleWorkerFor(scene)?.usesWorker) {
        return enqueueFigure(
          name,
          look,
          seat,
          asleep,
          priority,
          options?.wanted,
        );
      }
      return buildStillOrFigure(
        name,
        look,
        seat,
        asleep,
        priority,
        options?.wanted,
      );
    },
    /** Pre-warms a still person into the outfit/still cache ahead of their door opening. */
    prewarm: (
      look: Look,
      seat?: VoxelCrewUse,
      priority = 100,
      wanted?: () => boolean,
      asleep = false,
    ) => {
      if (disposed || scene.isDisposed || look.figure) return Promise.resolve();
      const stillKey = stillBodyKey(look, seat, asleep);
      if (outfitCacheFor(scene)?.getStill(stillKey)) return Promise.resolve();
      const pending = inFlightStill.get(stillKey);
      if (pending) {
        pending.prewarmWanted.push(wanted ?? (() => true));
        return pending.promise.then(() => {});
      }
      return startStillBuild(
        "station-prewarm",
        look,
        seat,
        asleep,
        "prewarm",
        priority,
        wanted,
        stillKey,
        true,
      ).then(() => {});
    },
    /** The same person with a body that moves; undefined when that is not
     * `wanted` any more by the time it is their turn. */
    wake: (look: Look, wanted: () => boolean) => awake(look, wanted),
    /** A shop figure in clothes that are for sale. */
    wear: (definitionIds: readonly string[]) => {
      const name = `shop-figure:${definitionIds[0]}`;
      const look = shopFigureLook(definitionIds);
      if (peopleWorkerFor(scene)?.usesWorker) {
        return buildStillOrFigure(
          name,
          look,
          undefined,
          undefined,
          10,
          undefined,
        );
      }
      return enqueueFigure(name, look, undefined, undefined, 10, undefined);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      offSceneDispose();
      cleanupVisibility();
      for (const item of line.splice(0)) item.drop();
      const left = (activeKeepers.get(scene) ?? 1) - 1;
      if (left <= 0) {
        activeKeepers.delete(scene);
        disposePeopleWorkerFor(scene);
        disposeOutfitCacheFor(scene);
      } else {
        activeKeepers.set(scene, left);
      }
    },
  };
}
