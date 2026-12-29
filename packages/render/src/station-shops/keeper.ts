/**
 * The person behind a shop's counter (#490): the crew body in work clothes, put
 * in one standing pose and baked, so that a shop's staff cost two draws and
 * no animation. For a player close by, `wake` gives the same person a body that
 * moves (#877).
 */
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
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
  livingBody,
  livingBodyAsync,
} from "../station-people/body";
import { wearClothesAsync } from "../station-people/worn-clothes";
import {
  outfitCacheFor,
  packFloat32,
  packIndices,
  stillBodyKey,
  type StaticMeshDataCache,
  type StillBodyCacheEntry,
  type StillPartCache,
} from "../station-people/outfit-cache";
import type {
  RawFacePlateInput,
  RawPartInput,
} from "../station-people/body-merge-core";
import {
  chargePeopleBudget,
  peopleBudgetRemainingMs,
  waitPeopleTurn,
} from "../station-people/people-budget";
import { createPersonStock } from "../station-people/person-stock";
import { peopleWorkerFor } from "../station-people/people-worker-client";
import {
  createCompactMesh,
  pointsOf,
  replacePoints,
} from "../compact-geometry";
import { canReadPackedLight } from "../packed-light";
import {
  addFarVersion,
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
const textureOf = (mesh: Mesh) =>
  mesh.material instanceof PBRMaterial ? mesh.material.albedoTexture : null;

export function createShopKeepers(scene: Scene, finishes: Finishes) {
  let disposed = false,
    preparing = false;
  const stock = createPersonStock();
  scene.onDisposeObservable.addOnce(() => stock.dispose());

  function attachRecycle(stockKey: string, living: LivingBody): LivingBody {
    let returned = false;
    living.recycle = () => {
      if (returned) return;
      returned = true;
      stock.parkLiving(stockKey, living);
    };
    return living;
  }

  /** Clothes load and the pose settles while the scene draws; the half-dressed
   * body itself is never drawn. */
  function dressed(
    stage: TransformNode,
    done: () => boolean,
    standing = false,
  ) {
    return new Promise<void>((resolve) => {
      const hide = scene.onBeforeActiveMeshesEvaluationObservable.add(() => {
        for (const mesh of stage.getChildMeshes(false)) mesh.layerMask = 0;
      });
      let steady = 0,
        waited = 0;
      const watch = scene.onAfterRenderObservable.add(() => {
        steady = done() ? steady + 1 : 0;
        // Clothes that never arrive must not hold the shop up for ever.
        if (steady >= 3 || ++waited > 1800 || disposed) finish();
      });
      const gone = scene.onDisposeObservable.addOnce(() => finish());
      const finish = () => {
        scene.onBeforeActiveMeshesEvaluationObservable.remove(hide);
        scene.onAfterRenderObservable.remove(watch);
        scene.onDisposeObservable.remove(gone);
        resolve();
      };
      // The mannequin has already sampled idle. WebGPU can spend many
      // loading ticks preparing the view without drawing the scene once.
      // Use those ticks for standing people only. Once the scene draws,
      // leave fitting and its timeout to the normal observer above.
      if (standing && scene.getFrameId() === 0) {
        const check = () => {
          if (scene.isDisposed || disposed || scene.getFrameId() !== 0) return;
          if (done()) finish();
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

  // One body is dressed at a time, ordered by priority (visible/waking = 0,
  // ahead-of-walking rooms > 0). Cancelled ahead requests are skipped cleanly.
  interface QueueItem {
    priority: number;
    order: number;
    wanted?: () => boolean;
    run: () => Promise<void>;
    cancel: () => void;
  }
  interface InFlightStill {
    promise: Promise<StillBodyCacheEntry | undefined>;
    item?: QueueItem;
    wantedList: (() => boolean)[];
  }
  const MAX_INFLIGHT_WORKER = 2;
  const line: QueueItem[] = [];
  const inFlightStill = new Map<string, InFlightStill>();
  const workerSlotWaiters: (() => void)[] = [];
  let inflightWorkers = 0;
  let busy = false;
  let seq = 0;
  function acquireWorkerSlot(): Promise<void> {
    if (inflightWorkers < MAX_INFLIGHT_WORKER) {
      inflightWorkers++;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      workerSlotWaiters.push(() => {
        inflightWorkers++;
        resolve();
      });
    });
  }
  function releaseWorkerSlot() {
    inflightWorkers = Math.max(0, inflightWorkers - 1);
    const next = workerSlotWaiters.shift();
    if (next) next();
  }
  function promoteInFlight(
    tracker: InFlightStill,
    priority: number,
    wanted?: () => boolean,
  ) {
    tracker.wantedList.push(wanted ?? (() => true));
    if (tracker.item && priority < tracker.item.priority) {
      tracker.item.priority = priority;
    }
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
        await waitPeopleTurn(scene, () => disposed, true);
      }
    }
    busy = false;
  }
  const inLine = <T>(
    work: () => Promise<T | undefined>,
    priority = 0,
    wanted?: () => boolean,
    onQueued?: (item: QueueItem) => void,
  ) =>
    new Promise<T | undefined>((resolve, reject) => {
      const item: QueueItem = {
        priority,
        order: seq++,
        wanted,
        // One that fails must not leave everybody after it undressed.
        run: () =>
          (disposed || (wanted && !wanted())
            ? Promise.resolve(undefined)
            : work()
          ).then(resolve, reject),
        cancel: () => resolve(undefined),
      };
      onQueued?.(item);
      line.push(item);
      void serve();
    });
  /** The crew body with these clothes on, not drawn yet. */
  async function fit(
    stage: TransformNode,
    look: Look,
    mannequin: boolean,
    seat?: VoxelCrewUse,
    asleep = false,
    wanted?: () => boolean,
  ) {
    const startCreate = performance.now();
    const crew = await createVoxelCrewVisual(scene, stage, undefined, {
      shared: true,
      mannequin,
    });
    chargePeopleBudget(scene, startCreate);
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
    let outfitDisposed = false;
    const dropOutfit = () => {
      if (outfitDisposed || scene.isDisposed) return;
      outfitDisposed = true;
      outfit.dispose();
    };
    const leave = () => {
      // A scene that went away took the body and its clothes with it.
      if (scene.isDisposed) return;
      dropOutfit();
      crew.dispose();
    };
    try {
      const startApply = performance.now();
      crew.customize(look);
      outfit.apply(look);
      if (asleep) crew.face.setExpression("asleep");
      const ready = () => !outfit.pending && crew.face.ready;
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
      await dressed(stage, ready, mannequin && !look.figure);
      if (seat?.kind === "bed" && !scene.isDisposed) {
        // It is down now and may stretch its legs: until then it sat on the edge.
        sit();
        await dressed(stage, ready);
      }
    } catch (error) {
      leave();
      throw error;
    }
    if (look.wear && !scene.isDisposed && !(wanted && !wanted())) {
      // Yield out of onAfterRenderObservable before reading mesh channels or
      // applying cached wear buffers so we respect the ~3 ms frame budget.
      if (
        !(await waitPeopleTurn(
          scene,
          () => disposed || (!!wanted && !wanted()),
        ))
      ) {
        leave();
        return undefined;
      }
      const startWear = performance.now();
      await wearClothesAsync(
        crew,
        outfit.covers,
        look.wear,
        look,
        () => disposed || scene.isDisposed || (!!wanted && !wanted()),
      );
      chargePeopleBudget(scene, startWear);
    }
    if (disposed || scene.isDisposed || (wanted && !wanted())) {
      leave();
      return undefined;
    }
    const body = crew.root
      .getChildMeshes(false)
      .filter(
        (m): m is Mesh =>
          m instanceof Mesh &&
          m.isVisible &&
          m.isEnabled() &&
          m.getTotalVertices() > 0,
      );
    return { crew, body, leave, dropOutfit };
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
  function buildStillFromCache(
    name: string,
    cached: StillBodyCacheEntry,
  ): TransformNode {
    const node = new TransformNode(name, scene);
    node.setEnabled(false);
    for (const part of cached.parts) {
      const finish = finishes[part.kind];
      const mesh = createCompactMesh(
        `${name}:${part.kind}`,
        scene,
        toVertexData(part.near),
        { light: canReadPackedLight(finish) ? "pack" : undefined },
      );
      mesh.material = finish;
      mesh.isVisible = true;
      dress(mesh);
      mesh.parent = node;
      if (part.far) addFarVersion(mesh, toVertexData(part.far));
    }
    node.setEnabled(true);
    return node;
  }
  function livingLookKey(look: Look): string {
    return JSON.stringify([
      look.bodyType ?? "",
      look.skin ?? "",
      look.hair ?? "",
      look.hairStyle ?? "",
      look.facialHair ?? "",
      look.equippedComponents ?? {},
      look.dyes ?? null,
      look.suit ?? "",
      look.trim ?? "",
      look.insignia ?? "",
      look.accent ?? "",
      look.light ?? "",
      look.visor ?? "",
      !!look.civilianBase,
      look.wear ?? null,
    ]);
  }
  async function awake(
    look: Look,
    wanted: () => boolean,
    stockKey: string,
  ): Promise<LivingBody | undefined> {
    if (!wanted()) return undefined;
    const reused = stock.takeLiving(stockKey);
    if (reused) return attachRecycle(stockKey, reused);
    const stage = new TransformNode("station-person", scene);
    try {
      const fitted = await fit(stage, look, false, undefined, false, wanted);
      if (!fitted || disposed || scene.isDisposed || !wanted()) {
        fitted?.leave();
        if (!scene.isDisposed) stage.dispose();
        return undefined;
      }
      // Yield between outfit fitting and living-body merge so neither stacks onto
      // the other in one browser task.
      if (!(await waitPeopleTurn(scene, () => disposed || !wanted(), true))) {
        fitted.leave();
        if (!scene.isDisposed) stage.dispose();
        return undefined;
      }
      const prewarm = getWebGPUPipelinePrewarm(scene);
      const startLiving = performance.now();
      const living = await livingBodyAsync(scene, stage, fitted, finishes, {
        hidden: prewarm?.supported ? true : undefined,
        cacheKey: livingLookKey(look),
        isCancelled: () => disposed || !wanted(),
      });
      chargePeopleBudget(scene, startLiving);
      if (!living || disposed || scene.isDisposed || !wanted()) {
        living?.dispose();
        if (!living) {
          fitted.leave();
          if (!scene.isDisposed) stage.dispose();
        }
        return undefined;
      }
      if (prewarm?.supported) {
        await waitPipelinesReady(living.meshes, wanted);
        if (disposed || scene.isDisposed || !wanted()) {
          living.dispose();
          return undefined;
        }
        living.show();
      }
      return attachRecycle(stockKey, living);
    } catch (error) {
      // The still one stays where it is.
      console.warn("station person stays still", error);
      if (!scene.isDisposed) stage.dispose();
      return undefined;
    }
  }
  function extractStillJob(
    body: readonly Mesh[],
    facePicture?: FacePicture,
  ): {
    parts: RawPartInput[];
    facePlates: RawFacePlateInput[];
    facePicture?: { size: number; rgba: Uint8Array; lighter: number };
    farTriangles: number;
  } {
    const parts: RawPartInput[] = [];
    const facePlates: RawFacePlateInput[] = [];
    for (const mesh of body) {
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
        continue;
      }
      const data = still(mesh);
      if (!data.positions || !data.indices) continue;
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
  async function buildCachedNode(
    name: string,
    cached: StillBodyCacheEntry,
    isCancelled: () => boolean,
  ): Promise<TransformNode | undefined> {
    if (isCancelled()) return undefined;
    if (peopleBudgetRemainingMs(scene) <= 0.25) {
      if (!(await waitPeopleTurn(scene, isCancelled))) return undefined;
    }
    if (isCancelled()) return undefined;
    const startBuild = performance.now();
    const node = buildStillFromCache(name, cached);
    chargePeopleBudget(scene, startBuild);
    return node;
  }

  /**
   * Computes an uncached still body entry with in-flight deduplication and
   * non-blocking worker offload: once the fitting rig is extracted and disposed,
   * the fitting queue is released so the next person can fit while the worker
   * merges and simplifies off-thread.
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
    };
    inFlightStill.set(cacheKey, tracker);

    let syncNode: TransformNode | undefined;
    let workerResultPromise:
      Promise<StillBodyCacheEntry | undefined> | undefined;
    let handedToWorker = false;

    const finishEntry = (entry: StillBodyCacheEntry | undefined) => {
      inFlightStill.delete(cacheKey);
      resolveEntry(entry);
    };

    const queuePromise = inLine<void>(
      async () => {
        tracker.item = undefined;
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
          await acquireWorkerSlot();
          if (!anyWanted()) {
            releaseWorkerSlot();
            finishEntry(undefined);
            return;
          }
          const stage = new TransformNode("shop-keeper-fitting", scene);
          let fitted: Awaited<ReturnType<typeof fit>> | undefined;
          try {
            fitted = await fit(stage, look, !seat, seat, asleep, anyWanted);
            if (!fitted || !anyWanted()) {
              releaseWorkerSlot();
              finishEntry(undefined);
              return;
            }
            const { body } = fitted,
              features = fitted.crew.face;
            stage.setEnabled(false);
            if (!(await waitPeopleTurn(scene, () => !anyWanted(), true))) {
              releaseWorkerSlot();
              finishEntry(undefined);
              return;
            }
            const startExtract = performance.now();
            const job = extractStillJob(body, features.pixels);
            chargePeopleBudget(scene, startExtract);
            // Release the temporary crew rig before the worker runs so peak
            // scene meshes stay flat and the next person can begin fitting.
            fitted.leave();
            fitted = undefined;
            if (!scene.isDisposed) stage.dispose();
            handedToWorker = true;
            workerResultPromise = worker
              .mergeStill(job)
              .then((merged) => {
                if (
                  merged &&
                  merged.parts.length &&
                  !disposed &&
                  !scene.isDisposed
                ) {
                  cache?.setStill(cacheKey, merged);
                  return merged;
                }
                return undefined;
              })
              .catch((error) => {
                console.warn("shopkeeper worker merge failed", error);
                return undefined;
              })
              .finally(() => {
                releaseWorkerSlot();
              });
            void workerResultPromise.then((entry) => finishEntry(entry));
            return;
          } catch (error) {
            console.warn("shopkeeper unavailable", error);
            if (!handedToWorker) {
              releaseWorkerSlot();
              finishEntry(undefined);
            }
            return;
          } finally {
            fitted?.leave();
            if (!scene.isDisposed && !stage.isDisposed()) stage.dispose();
          }
        }

        // Synchronous fallback (Node tests or browsers without Worker).
        const result = await makeSync(
          name,
          look,
          seat,
          asleep,
          anyWanted,
          cacheOnly,
          cacheKey,
        );
        syncNode = result.node;
        finishEntry(result.entry);
      },
      priority,
      anyWanted,
      (item) => {
        tracker.item = item;
      },
    ).then((res) => {
      if (!handedToWorker && inFlightStill.get(cacheKey) === tracker) {
        finishEntry(undefined);
      }
      return res;
    });

    return (async () => {
      await queuePromise;
      if (syncNode) {
        if (cacheOnly || callerCancelled()) {
          if (!syncNode.isDisposed()) syncNode.dispose();
          return undefined;
        }
        return syncNode;
      }
      const entry = await (workerResultPromise ?? entryPromise);
      if (!entry || cacheOnly || callerCancelled()) return undefined;
      return buildCachedNode(name, entry, callerCancelled);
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
  ): Promise<{ node?: TransformNode; entry?: StillBodyCacheEntry }> {
    const isCancelled = () =>
      disposed || scene.isDisposed || (!!wanted && !wanted());
    const cache = !look.figure ? outfitCacheFor(scene) : undefined;
    const key =
      cacheKey ?? (cache ? stillBodyKey(look, seat, asleep) : undefined);
    const cached = key ? cache?.getStill(key) : undefined;
    if (cached) {
      if (isCancelled() || cacheOnly) return { entry: cached };
      const startBuild = performance.now();
      const node = buildStillFromCache(name, cached);
      chargePeopleBudget(scene, startBuild);
      return { node, entry: cached };
    }
    if (isCancelled()) return {};
    const stage = new TransformNode("shop-keeper-fitting", scene);
    let fitted: Awaited<ReturnType<typeof fit>> | undefined;
    let pending: TransformNode | undefined;
    try {
      // A display body has no knees to bend: who sits is one that can move.
      fitted = await fit(stage, look, !seat, seat, asleep, wanted);
      if (!fitted || isCancelled()) return {};
      const { body } = fitted,
        features = fitted.crew.face;
      stage.setEnabled(false);
      if (!(await waitPeopleTurn(scene, isCancelled, true))) return {};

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
      if (!(await waitPeopleTurn(scene, isCancelled, true))) return {};
      const cachedParts: StillPartCache[] = [];
      for (const part of parts) {
        // Figures are joined with the goods around them later, with both versions.
        if (look.figure) await makeFarForJoining(part, FAR_TRIANGLES);
        const startSimp = performance.now();
        const nearPoints = pointsOf(part);
        const far = look.figure
          ? undefined
          : await plainerVersion(nearPoints, FAR_TRIANGLES);
        chargePeopleBudget(scene, startSimp);
        if (isCancelled()) return {};
        part.isVisible = true;
        // Only now: a plainer version must not leave an eye out.
        let finalNear = nearPoints;
        if (face && part.material === finishes.lit) {
          finalNear = nearPoints.merge(face);
          replacePoints(part, finalNear);
          far?.merge(face);
        }
        if (key) {
          cachedParts.push({
            kind: part.material === finishes.glow ? "glow" : "lit",
            near: packStatic(finalNear),
            ...(far ? { far: packStatic(far) } : {}),
          });
        }
        if (far) addFarVersion(part, far);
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
        const reused = stock.takeStill(stillKey, name);
        if (reused) return reused;
        const cached = outfitCacheFor(scene)?.getStill(stillKey);
        if (cached) return buildCachedNode(name, cached, isCancelled);
        const pending = inFlightStill.get(stillKey);
        if (pending) {
          promoteInFlight(pending, priority, options?.wanted);
          const entry = await pending.promise;
          if (!entry || isCancelled()) return undefined;
          return buildCachedNode(name, entry, isCancelled);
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
    /** Returns a still body to the bounded reuse stock instead of disposing it. */
    parkStill: (
      node: TransformNode | undefined,
      look: Look,
      seat?: VoxelCrewUse,
      asleep?: boolean,
    ) => {
      if (!node || node.isDisposed()) return;
      if (disposed || scene.isDisposed || look.figure) {
        node.dispose();
        return;
      }
      stock.parkStill(stillBodyKey(look, seat, asleep), node);
    },
    /** The same person with a body that moves; undefined when that is not
     * `wanted` any more by the time it is their turn. */
    wake: (look: Look, wanted: () => boolean) => {
      if (disposed || scene.isDisposed || !wanted())
        return Promise.resolve(undefined);
      const stockKey = stillBodyKey(look, undefined, false);
      const reused = stock.takeLiving(stockKey);
      if (reused) return Promise.resolve(attachRecycle(stockKey, reused));
      return inLine(() => awake(look, wanted, stockKey), 0, wanted);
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
    /** Reuse stock metrics for diagnostics and tests. */
    stockStats: () => stock.stats(),
    dispose() {
      disposed = true;
      for (const item of line.splice(0)) item.cancel();
      stock.dispose();
    },
  };
}
