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
  raceCancel,
  waitPeopleTurn,
  watchHiddenCancel,
  type PeopleCancelSignal,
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
/** A dressed body has 9,000 triangles and stands 80 dots high on the screen. */
const FAR_TRIANGLES = 2400;
/** The crew body looks to -Z, a customer stands at +Z. */
const FACING = Matrix.RotationY(Math.PI);
/** The finish of the goods is partly metal. Measured beside a face with a skin of its own (#766). */
const FACE_LIGHTER = 1.22;
/** Priority threshold separating visible/waking foreground work (< 45) from background ahead prep (>= 45). */
const BACKGROUND_PRIORITY = 45;
const textureOf = (mesh: Mesh) =>
  mesh.material instanceof PBRMaterial ? mesh.material.albedoTexture : null;

/** Reference count of active `createShopKeepers` instances per scene so leaving
 * a station terminates the worker and empties the cache once all keepers dispose. */
const activeKeepers = new WeakMap<Scene, number>();

export function createShopKeepers(scene: Scene, finishes: Finishes) {
  let disposed = false,
    preparing = false;
  activeKeepers.set(scene, (activeKeepers.get(scene) ?? 0) + 1);

  const cancelListeners = new Set<() => void>();
  const cancelSignal: PeopleCancelSignal = {
    subscribe(listener) {
      cancelListeners.add(listener);
      return () => cancelListeners.delete(listener);
    },
  };
  function notifyCancel() {
    for (const listener of [...cancelListeners]) listener();
  }

  /** Currently running background ahead-prep job, preemptible on foreground arrival. */
  let activeBackground: { preempted: boolean } | undefined;
  function preemptBackgroundIfNeeded(priority: number) {
    if (priority < BACKGROUND_PRIORITY && activeBackground) {
      activeBackground.preempted = true;
      notifyCancel();
    }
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

  /** Clothes load and the pose settles while the scene draws; ends promptly on
   * disposal, cancellation (`!wanted()`), or preemption even while hidden. */
  function dressed(
    done: () => boolean,
    standing = false,
    isCancelled: () => boolean = () => false,
  ) {
    if (disposed || scene.isDisposed || isCancelled()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let settled = false;
      let steady = 0,
        waited = 0;
      const finish = () => {
        if (settled) return;
        settled = true;
        offHidden();
        offSignal();
        if (!scene.isDisposed) {
          scene.onAfterRenderObservable.remove(watch);
          scene.onDisposeObservable.remove(gone);
        }
        resolve();
      };
      const checkCancel = () => {
        if (disposed || scene.isDisposed || isCancelled()) finish();
      };
      const watch = scene.onAfterRenderObservable.add(() => {
        if (disposed || scene.isDisposed || isCancelled()) return finish();
        steady = done() ? steady + 1 : 0;
        // Clothes that never arrive must not hold the shop up for ever.
        if (steady >= 3 || ++waited > 1800) finish();
      });
      const gone = scene.onDisposeObservable.addOnce(() => finish());
      const offSignal = cancelSignal.subscribe(checkCancel);
      const offHidden = watchHiddenCancel(checkCancel);
      // The mannequin has already sampled idle. WebGPU can spend many
      // loading ticks preparing the view without drawing the scene once.
      // Use those ticks for standing people only. Once the scene draws,
      // leave fitting and its timeout to the normal observer above.
      if (standing && scene.getFrameId() === 0) {
        const check = () => {
          if (settled || scene.isDisposed || scene.getFrameId() !== 0) return;
          if (disposed || isCancelled() || done()) finish();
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

  // One body is fitted on a temporary rig at a time, ordered by priority
  // (visible/waking < 45 always preempt background ahead prep >= 45).
  // The serial slot is released before waiting on the worker or a file.
  interface QueueItem {
    priority: number;
    order: number;
    wanted?: () => boolean;
    run: () => Promise<void>;
    cancel: () => void;
  }
  interface SlotHandle {
    release: () => void;
    reacquire: () => Promise<boolean>;
  }
  interface InFlightStill {
    promise: Promise<StillBodyCacheEntry | undefined>;
    item?: QueueItem;
    wantedList: (() => boolean)[];
    priority: number;
    isBackground: boolean;
    onPromote?: () => void;
  }
  const line: QueueItem[] = [];
  const inFlightStill = new Map<string, InFlightStill>();
  let busy = false;
  let activeJobs = 0;
  let seq = 0;

  function promoteInFlight(
    tracker: InFlightStill,
    priority: number,
    wanted?: () => boolean,
  ) {
    tracker.wantedList.push(wanted ?? (() => true));
    if (priority < tracker.priority) {
      tracker.priority = priority;
      if (tracker.item) tracker.item.priority = priority;
    }
    if (priority < BACKGROUND_PRIORITY && tracker.isBackground) {
      tracker.isBackground = false;
      tracker.onPromote?.();
    }
    preemptBackgroundIfNeeded(priority);
  }
  function pickNext(): QueueItem | undefined {
    while (line.length) {
      let bestIdx = 0;
      for (let i = 1; i < line.length; i++) {
        const a = line[i]!,
          b = line[bestIdx]!;
        if (
          a.priority < b.priority ||
          (a.priority === b.priority && a.order < b.order)
        ) {
          bestIdx = i;
        }
      }
      const [item] = line.splice(bestIdx, 1);
      if (!item) return undefined;
      if (disposed || (item.wanted && !item.wanted())) {
        item.cancel();
        continue;
      }
      return item;
    }
    return undefined;
  }
  async function serve() {
    if (busy) return;
    busy = true;
    for (let next = pickNext(); next; next = pickNext()) {
      await next.run();
      if (line.length && !disposed) {
        await waitPeopleTurn(scene, () => disposed, true, cancelSignal);
      }
    }
    busy = false;
  }
  const acquireSlot = (
    priority = 0,
    wanted?: () => boolean,
    onQueued?: (item: QueueItem) => void,
  ): Promise<(() => void) | undefined> =>
    new Promise((resolve) => {
      if (disposed || scene.isDisposed || (wanted && !wanted())) {
        resolve(undefined);
        return;
      }
      let settled = false;
      const offCancel = cancelSignal.subscribe(() => {
        if (settled) return;
        if (disposed || scene.isDisposed || (wanted && !wanted())) {
          const idx = line.indexOf(item);
          if (idx >= 0) line.splice(idx, 1);
          settled = true;
          offCancel();
          resolve(undefined);
        }
      });
      const item: QueueItem = {
        priority,
        order: seq++,
        wanted,
        run: () =>
          new Promise<void>((doneSlot) => {
            if (settled) {
              doneSlot();
              return;
            }
            settled = true;
            offCancel();
            if (disposed || scene.isDisposed || (wanted && !wanted())) {
              resolve(undefined);
              doneSlot();
              return;
            }
            let released = false;
            resolve(() => {
              if (released) return;
              released = true;
              doneSlot();
            });
          }),
        cancel: () => {
          if (settled) return;
          settled = true;
          offCancel();
          resolve(undefined);
        },
      };
      onQueued?.(item);
      line.push(item);
      preemptBackgroundIfNeeded(priority);
      void serve();
    });
  const inLine = <T>(
    work: () => Promise<T | undefined>,
    priority = 0,
    wanted?: () => boolean,
  ) =>
    acquireSlot(priority, wanted).then((release) => {
      if (!release) return undefined;
      if (disposed || scene.isDisposed || (wanted && !wanted())) {
        release();
        return undefined;
      }
      // One that fails must not leave everybody after it undressed.
      return work().finally(release);
    });

  /** The crew body with these clothes on, kept hidden on layerMask 0 throughout all awaits. */
  async function fit(
    stage: TransformNode,
    look: Look,
    mannequin: boolean,
    seat?: VoxelCrewUse,
    asleep = false,
    wanted?: () => boolean,
    slot?: SlotHandle,
  ) {
    const isCancelled = () =>
      disposed || scene.isDisposed || (!!wanted && !wanted());
    const crew = await raceCancel(
      createVoxelCrewVisual(scene, stage, undefined, {
        shared: true,
        mannequin,
      }),
      isCancelled,
      cancelSignal,
      (late) => {
        if (!scene.isDisposed) late.dispose();
      },
    );
    if (!crew || isCancelled()) {
      if (crew && !scene.isDisposed) crew.dispose();
      return undefined;
    }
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
    const outfit = createVoxelCrewOutfit(scene, crew);
    const leave = () => {
      // A scene that went away took the body and its clothes with it.
      if (scene.isDisposed) return;
      outfit.dispose();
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
      // Do not hold the serial slot while waiting for uncached outfit GLB files.
      const waitFile = outfit.pending > 0 && !!slot;
      if (waitFile) slot.release();
      await dressed(ready, mannequin && !look.figure, isCancelled);
      if (isCancelled() || (waitFile && !(await slot.reacquire()))) {
        leave();
        return undefined;
      }
      if (seat?.kind === "bed" && !scene.isDisposed) {
        // It is down now and may stretch its legs: until then it sat on the edge.
        const startBed = performance.now();
        sit();
        chargePeopleBudget(scene, startBed);
        const waitBedFile = outfit.pending > 0 && !!slot;
        if (waitBedFile) slot.release();
        await dressed(ready, false, isCancelled);
        if (isCancelled() || (waitBedFile && !(await slot.reacquire()))) {
          leave();
          return undefined;
        }
      }
    } catch (error) {
      leave();
      throw error;
    }
    if (look.wear && !isCancelled()) {
      if (!(await waitPeopleTurn(scene, isCancelled, false, cancelSignal))) {
        leave();
        return undefined;
      }
      await wearClothesAsync(
        crew,
        outfit.covers,
        look.wear,
        look,
        isCancelled,
        {
          signal: cancelSignal,
          onBeforeWorker: slot?.release,
          onAfterWorker: slot?.reacquire,
        },
      );
    }
    if (isCancelled()) {
      leave();
      return undefined;
    }
    const body = liveBodyMeshes(crew.root);
    return { crew, body, ready, leave };
  }

  async function waitPipelinesReady(
    meshes: readonly Mesh[],
    wanted: () => boolean,
  ) {
    const prewarm = getWebGPUPipelinePrewarm(scene);
    if (!prewarm?.supported || !meshes.length) return;
    const deadline = performance.now() + 2000;
    for (let waited = 0; waited < 60; waited++) {
      if (disposed || scene.isDisposed || !wanted()) return;
      if (prewarm.ensureMeshReady(meshes, "scene")) return;
      if (performance.now() >= deadline) return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 100);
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
    isCancelled: () => boolean,
  ): Promise<TransformNode | undefined> {
    if (isCancelled()) return undefined;
    if (peopleBudgetRemainingMs(scene) <= 0.25) {
      if (!(await waitPeopleTurn(scene, isCancelled, false, cancelSignal)))
        return undefined;
    }
    if (isCancelled()) return undefined;
    const node = new TransformNode(name, scene);
    node.setEnabled(false);
    try {
      for (let i = 0; i < cached.parts.length; i++) {
        if (i > 0 && peopleBudgetRemainingMs(scene) <= 0.25) {
          if (
            !(await waitPeopleTurn(scene, isCancelled, false, cancelSignal))
          ) {
            if (!node.isDisposed()) node.dispose();
            return undefined;
          }
        }
        if (isCancelled()) {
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
        }
        chargePeopleBudget(scene, startPart);
      }
      node.setEnabled(true);
      return node;
    } catch (error) {
      if (!node.isDisposed()) node.dispose();
      throw error;
    }
  }

  async function awake(
    look: Look,
    wanted: () => boolean,
  ): Promise<LivingBody | undefined> {
    if (disposed || scene.isDisposed || !wanted()) return undefined;
    activeJobs++;
    let releaseCurrent: (() => void) | undefined;
    const releaseSlot = () => {
      releaseCurrent?.();
      releaseCurrent = undefined;
    };
    const slot: SlotHandle = {
      release: releaseSlot,
      reacquire: async () => {
        if (disposed || scene.isDisposed || !wanted()) return false;
        releaseCurrent = await acquireSlot(0, wanted);
        return !!releaseCurrent;
      },
    };
    const stage = new TransformNode("station-person", scene);
    let fitted: Awaited<ReturnType<typeof fit>> | undefined;
    let handedToLiving = false;
    try {
      releaseCurrent = await acquireSlot(0, wanted);
      if (!releaseCurrent || disposed || scene.isDisposed || !wanted()) {
        if (!scene.isDisposed && !stage.isDisposed()) stage.dispose();
        return undefined;
      }
      const living = await withStageHidden(stage, async () => {
        fitted = await fit(stage, look, false, undefined, false, wanted, slot);
        if (!fitted || disposed || scene.isDisposed || !wanted()) {
          fitted?.leave();
          fitted = undefined;
          return undefined;
        }
        // Yield between outfit fitting and living-body merge so neither stacks
        // onto the other in one browser task.
        if (
          !(await waitPeopleTurn(
            scene,
            () => disposed || !wanted(),
            true,
            cancelSignal,
          ))
        ) {
          fitted.leave();
          fitted = undefined;
          return undefined;
        }
        const prewarm = getWebGPUPipelinePrewarm(scene);
        const built = await livingBodyAsync(scene, stage, fitted, finishes, {
          hidden: prewarm?.supported ? true : undefined,
          look,
          isCancelled: () => disposed || !wanted(),
          signal: cancelSignal,
          onBeforeWorker: releaseSlot,
        });
        releaseSlot();
        if (!built || disposed || scene.isDisposed || !wanted()) {
          if (built) {
            handedToLiving = true;
            built.dispose();
          } else {
            fitted.leave();
            fitted = undefined;
          }
          return undefined;
        }
        handedToLiving = true;
        return built;
      });
      releaseSlot();
      if (!living || disposed || scene.isDisposed || !wanted()) {
        living?.dispose();
        if (!handedToLiving) fitted?.leave();
        if (!living && !scene.isDisposed && !stage.isDisposed())
          stage.dispose();
        return undefined;
      }
      const prewarm = getWebGPUPipelinePrewarm(scene);
      if (prewarm?.supported) {
        await waitPipelinesReady(living.meshes, wanted);
        if (disposed || scene.isDisposed || !wanted()) {
          living.dispose();
          return undefined;
        }
        living.show();
      }
      return living;
    } catch (error) {
      // The still one stays where it is.
      console.warn("station person stays still", error);
      if (!handedToLiving) fitted?.leave();
      if (!scene.isDisposed && !stage.isDisposed()) stage.dispose();
      return undefined;
    } finally {
      releaseSlot();
      activeJobs--;
    }
  }

  /** Extracts raw buffers for `mergeStillPartsCore`, yielding when the ~3 ms frame budget is spent. */
  async function extractStillJobAsync(
    crewRoot: TransformNode,
    ready: () => boolean,
    facePicture: FacePicture | undefined,
    isCancelled: () => boolean,
  ): Promise<StillMergeJobInput | undefined> {
    // Re-settle once if an outfit swap (e.g. seated hair) started before extraction.
    if (!ready()) {
      await dressed(ready, false, isCancelled);
      if (isCancelled()) return undefined;
    }
    let body = liveBodyMeshes(crewRoot);
    for (let attempt = 0; attempt < 2; attempt++) {
      const parts: RawPartInput[] = [];
      const facePlates: RawFacePlateInput[] = [];
      let swapped = false;
      for (let i = 0; i < body.length; i++) {
        if (i > 0 && peopleBudgetRemainingMs(scene) <= 0.25) {
          if (!(await waitPeopleTurn(scene, isCancelled, false, cancelSignal)))
            return undefined;
        }
        if (isCancelled()) return undefined;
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
          facePicture: facePicture
            ? {
                size: facePicture.size,
                rgba: new Uint8Array(facePicture.rgba),
                lighter: FACE_LIGHTER,
              }
            : undefined,
          farTriangles: FAR_TRIANGLES,
        };
      }
      // Seated hair mesh swapped across a slice yield: wait for it to finish and re-read live meshes.
      await dressed(ready, false, isCancelled);
      if (isCancelled()) return undefined;
      body = liveBodyMeshes(crewRoot);
    }
    return undefined;
  }

  /**
   * Computes an uncached still body entry with:
   * - in-flight deduplication and foreground priority promotion;
   * - immediate preemption & re-queue of background ahead prewarm when a visible
   *   room opens;
   * - immediate rig disposal before `worker.mergeStill()` (preventing outfit/hair
   *   mutations while waiting AND releasing the serial slot before the worker runs),
   *   with a cloned fallback buffer so any worker failure still completes on the
   *   main thread without ever losing a person.
   */
  function startStillComputation(
    name: string,
    look: Look,
    seat: VoxelCrewUse | undefined,
    asleep: boolean | undefined,
    priority: number,
    wanted: (() => boolean) | undefined,
    cacheKey: string,
    cacheOnly: boolean,
  ): Promise<TransformNode | undefined> {
    const cache = outfitCacheFor(scene);
    const wantedList: (() => boolean)[] = [wanted ?? (() => true)];
    const anyWanted = () =>
      !disposed && !scene.isDisposed && wantedList.some((fn) => fn());
    const callerCancelled = () =>
      disposed || scene.isDisposed || (!!wanted && !wanted());

    let resolveEntry!: (entry: StillBodyCacheEntry | undefined) => void;
    const entryPromise = new Promise<StillBodyCacheEntry | undefined>(
      (resolve) => {
        resolveEntry = resolve;
      },
    );
    const tracker: InFlightStill = {
      promise: entryPromise,
      wantedList,
      priority,
      isBackground: priority >= BACKGROUND_PRIORITY,
    };
    inFlightStill.set(cacheKey, tracker);

    let syncNode: TransformNode | undefined;
    let finished = false;
    activeJobs++;

    const finishEntry = (entry: StillBodyCacheEntry | undefined) => {
      if (finished) return;
      finished = true;
      activeJobs--;
      if (inFlightStill.get(cacheKey) === tracker) {
        inFlightStill.delete(cacheKey);
      }
      resolveEntry(entry);
    };

    const enqueueAttempt = (): void => {
      void (async () => {
        let handedToWorker = false;
        let requeued = false;
        let releaseCurrent: (() => void) | undefined;
        const releaseSlot = () => {
          releaseCurrent?.();
          releaseCurrent = undefined;
        };
        const firstRelease = await acquireSlot(
          tracker.priority,
          anyWanted,
          (item) => {
            tracker.item = item;
          },
        );
        tracker.item = undefined;
        if (!firstRelease) {
          finishEntry(undefined);
          return;
        }
        releaseCurrent = firstRelease;

        const bgGuard = tracker.isBackground ? { preempted: false } : undefined;
        if (bgGuard) {
          activeBackground = bgGuard;
          tracker.onPromote = () => {
            bgGuard.preempted = false;
            if (activeBackground === bgGuard) activeBackground = undefined;
          };
        }
        const isPreempted = () =>
          !!bgGuard && tracker.isBackground && bgGuard.preempted;
        const isStepCancelled = () => !anyWanted() || isPreempted();
        const slot: SlotHandle = {
          release: releaseSlot,
          reacquire: async () => {
            if (isStepCancelled()) return false;
            const nextRelease = await acquireSlot(
              tracker.priority,
              () => !isStepCancelled(),
              (item) => {
                tracker.item = item;
              },
            );
            tracker.item = undefined;
            if (!nextRelease) return false;
            releaseCurrent = nextRelease;
            return true;
          },
        };

        try {
          const already = cache?.getStill(cacheKey);
          if (already) {
            finishEntry(already);
            return;
          }
          if (!anyWanted()) {
            finishEntry(undefined);
            return;
          }
          const worker = peopleWorkerFor(scene);
          if (worker?.usesWorker) {
            const stage = new TransformNode("shop-keeper-fitting", scene);
            let fitted: Awaited<ReturnType<typeof fit>> | undefined;
            try {
              fitted = await withStageHidden(stage, () =>
                fit(
                  stage,
                  look,
                  !seat,
                  seat,
                  asleep,
                  () => !isStepCancelled(),
                  slot,
                ),
              );
              if (!fitted || isStepCancelled()) {
                if (isPreempted() && anyWanted()) {
                  requeued = true;
                } else {
                  finishEntry(undefined);
                }
                return;
              }
              const features = fitted.crew.face;
              stage.setEnabled(false);
              if (
                !(await waitPeopleTurn(
                  scene,
                  isStepCancelled,
                  true,
                  cancelSignal,
                ))
              ) {
                if (isPreempted() && anyWanted()) {
                  requeued = true;
                } else {
                  finishEntry(undefined);
                }
                return;
              }
              const job = await extractStillJobAsync(
                fitted.crew.root,
                fitted.ready,
                features.pixels,
                isStepCancelled,
              );
              if (!job || isStepCancelled()) {
                if (isPreempted() && anyWanted()) {
                  requeued = true;
                } else {
                  finishEntry(undefined);
                }
                return;
              }
              // Keep an intact fallback copy of the extracted buffers and drop
              // the temporary crew rig + serial slot IMMEDIATELY before waiting
              // on the worker:
              // - prevents outfit/hair observers from mutating the rig while waiting;
              // - frees the serial slot right away so a newly opened room never
              //   waits behind a worker job.
              const startClone = performance.now();
              const backupJob = cloneStillMergeJob(job);
              chargePeopleBudget(scene, startClone);
              fitted.leave();
              fitted = undefined;
              if (!scene.isDisposed && !stage.isDisposed()) stage.dispose();
              releaseSlot();

              handedToWorker = true;
              void (async () => {
                try {
                  let merged = await worker.mergeStill(job);
                  if (!anyWanted()) {
                    finishEntry(undefined);
                    return;
                  }
                  if (!merged || !merged.parts.length) {
                    const simplify =
                      backupJob.farTriangles > 0
                        ? await createMainThreadSimplify()
                        : undefined;
                    if (!anyWanted()) {
                      finishEntry(undefined);
                      return;
                    }
                    if (
                      !(await waitPeopleTurn(
                        scene,
                        () => !anyWanted(),
                        true,
                        cancelSignal,
                      ))
                    ) {
                      finishEntry(undefined);
                      return;
                    }
                    const startFallback = performance.now();
                    merged = mergeStillPartsCore(backupJob, simplify);
                    chargePeopleBudget(scene, startFallback);
                  }
                  if (merged && merged.parts.length && anyWanted()) {
                    cache?.setStill(cacheKey, merged);
                    finishEntry(merged);
                    return;
                  }
                  finishEntry(undefined);
                } catch (error) {
                  console.warn("shopkeeper unavailable", error);
                  finishEntry(undefined);
                }
              })();
              return;
            } catch (error) {
              console.warn("shopkeeper unavailable", error);
              finishEntry(undefined);
              return;
            } finally {
              fitted?.leave();
              if (!scene.isDisposed && !stage.isDisposed()) stage.dispose();
            }
          }

          // Synchronous / low-power main-thread path (no worker).
          const result = await makeSync(
            name,
            look,
            seat,
            asleep,
            () => !isStepCancelled(),
            cacheOnly,
            cacheKey,
            slot,
          );
          if (isPreempted() && anyWanted() && !result.entry) {
            if (result.node && !result.node.isDisposed()) result.node.dispose();
            requeued = true;
            return;
          }
          syncNode = result.node;
          finishEntry(result.entry);
        } finally {
          releaseSlot();
          if (bgGuard && activeBackground === bgGuard) {
            activeBackground = undefined;
          }
          tracker.onPromote = undefined;
          if (requeued && anyWanted()) {
            enqueueAttempt();
          } else if (!handedToWorker && !finished) {
            finishEntry(undefined);
          }
        }
      })();
    };

    enqueueAttempt();

    return (async () => {
      const entry = await entryPromise;
      if (syncNode) {
        if (cacheOnly || callerCancelled()) {
          if (!syncNode.isDisposed()) syncNode.dispose();
          return undefined;
        }
        return syncNode;
      }
      if (!entry || cacheOnly || callerCancelled()) return undefined;
      return buildStillFromCacheAsync(name, entry, callerCancelled);
    })();
  }

  async function makeSync(
    name: string,
    look: Look,
    seat?: VoxelCrewUse,
    asleep?: boolean,
    wanted?: () => boolean,
    cacheOnly = false,
    cacheKey?: string,
    slot?: SlotHandle,
  ): Promise<{ node?: TransformNode; entry?: StillBodyCacheEntry }> {
    const isCancelled = () =>
      disposed || scene.isDisposed || (!!wanted && !wanted());
    const cache = !look.figure ? outfitCacheFor(scene) : undefined;
    const key =
      cacheKey ?? (cache ? stillBodyKey(look, seat, asleep) : undefined);
    const cached = key ? cache?.getStill(key) : undefined;
    if (cached) {
      if (isCancelled() || cacheOnly) return { entry: cached };
      const node = await buildStillFromCacheAsync(name, cached, isCancelled);
      return { node, entry: cached };
    }
    if (isCancelled()) return {};
    const stage = new TransformNode("shop-keeper-fitting", scene);
    let fitted: Awaited<ReturnType<typeof fit>> | undefined;
    let pending: TransformNode | undefined;
    try {
      // A display body has no knees to bend: who sits is one that can move.
      fitted = await withStageHidden(stage, () =>
        fit(stage, look, !seat, seat, asleep, wanted, slot),
      );
      if (!fitted || isCancelled()) return {};
      const features = fitted.crew.face;
      stage.setEnabled(false);
      if (!(await waitPeopleTurn(scene, isCancelled, true, cancelSignal)))
        return {};
      // Re-settle once if an outfit swap (e.g. seated hair) ran across the yield.
      if (!fitted.ready()) {
        await dressed(fitted.ready, false, isCancelled);
        if (isCancelled()) return {};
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
      if (!(await waitPeopleTurn(scene, isCancelled, true, cancelSignal)))
        return {};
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
        if (isCancelled()) return {};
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

  return {
    /** True while any person is currently being dressed, queued or in flight on the worker. */
    isBusy: () => busy || line.length > 0 || activeJobs > 0,
    /** Someone standing at the origin, facing the shop's front, or on a `seat`. */
    pose: async (
      name: string,
      look: Look,
      seat?: VoxelCrewUse,
      /** With closed eyes. */
      asleep?: boolean,
      options?: { priority?: number; wanted?: () => boolean },
    ) => {
      const isCancelled = () =>
        disposed ||
        scene.isDisposed ||
        (!!options?.wanted && !options.wanted());
      if (isCancelled()) return undefined;
      const priority = options?.priority ?? 0;
      const stillKey = !look.figure
        ? stillBodyKey(look, seat, asleep)
        : undefined;
      if (stillKey) {
        const cached = outfitCacheFor(scene)?.getStill(stillKey);
        if (cached) return buildStillFromCacheAsync(name, cached, isCancelled);
        const pending = inFlightStill.get(stillKey);
        if (pending) {
          promoteInFlight(pending, priority, options?.wanted);
          const entry = await pending.promise;
          if (!entry || isCancelled()) return undefined;
          return buildStillFromCacheAsync(name, entry, isCancelled);
        }
        return startStillComputation(
          name,
          look,
          seat,
          asleep,
          priority,
          options?.wanted,
          stillKey,
          false,
        );
      }
      return inLine(
        () =>
          makeSync(name, look, seat, asleep, options?.wanted).then(
            (r) => r.node,
          ),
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
    ) => {
      if (disposed || scene.isDisposed || look.figure) return Promise.resolve();
      const stillKey = stillBodyKey(look, seat, false);
      if (outfitCacheFor(scene)?.getStill(stillKey)) return Promise.resolve();
      const pending = inFlightStill.get(stillKey);
      if (pending) {
        promoteInFlight(pending, priority, wanted);
        return pending.promise.then(() => {});
      }
      return startStillComputation(
        "station-prewarm",
        look,
        seat,
        false,
        priority,
        wanted,
        stillKey,
        true,
      ).then(() => {});
    },
    /** The same person with a body that moves; undefined when that is not
     * `wanted` any more by the time it is their turn. */
    wake: (look: Look, wanted: () => boolean) => {
      if (disposed || scene.isDisposed || !wanted())
        return Promise.resolve(undefined);
      return awake(look, wanted);
    },
    /** A shop figure in clothes that are for sale. */
    wear: (definitionIds: readonly string[]) =>
      inLine(
        () =>
          makeSync(
            `shop-figure:${definitionIds[0]}`,
            shopFigureLook(definitionIds),
          ).then((r) => r.node),
        10,
      ),
    dispose() {
      if (disposed) return;
      disposed = true;
      notifyCancel();
      for (const item of line.splice(0)) item.cancel();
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
