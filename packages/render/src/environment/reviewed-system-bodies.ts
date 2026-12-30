import { planetAxialAngle } from "./planet-rotation";
import { isWatchedInScene } from "../scene-watchers";
import { createDistantStar } from "./distant-star";
import { createReviewedUploadLifetime } from "./reviewed-native/upload-lifetime";
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { planetRecipe, planetEffects } from "@sidereal/content/environment";
import { reviewedNativePlanet } from "./reviewed-native-planet-catalog";
import {
  createReviewedPlanetRuntime,
  type ReviewedPlanetRuntime,
} from "./reviewed-native/runtime";
import { starKind, starLook } from "@sidereal/content/stars";
import type { StarSky } from "./stellar-parts";
import { createStarRuntime, STAR_ENVELOPE } from "./stellar-runtime";
import { createNativePlanetAtmosphere } from "./planet-atmosphere";
import { createPlanetNight, towardsStar } from "./planet-night";
import type { createPlanetWorkerClient } from "./planet-worker-client";
import type { createPlanetShadows } from "./planet-shadows";
import {
  bodyWithinRenderRange,
  setBodyRenderEnabled,
  sphereInFrustum,
  updateBodyFrustumPlanes,
} from "./body-visibility";
import type { SpaceBodyState } from "./index";
import { appearFades } from "../appear-fade";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import {
  enqueueWebGPUPipelinePrewarm,
  getWebGPUPipelinePrewarm,
} from "../webgpu-pipeline-prewarm";

type Runtime = {
  root: TransformNode;
  update(projected: number, time: number, camera: Vector3): void;
  /** Of a planet: its radius may change at any time. */
  size?(radius: number): void;
  /** Where its star is, of a planet. */
  light?(camera: Vector3, star: Vector3 | undefined): void;
  ready(): boolean;
  lod(): number;
  error?(): string | undefined;
  /** The light around it, while it comes into view or goes: 0 to 1. */
  shine?(share: number): void;
  dispose(): void;
};
type Candidate = {
  signature: string;
  controller: AbortController;
  runtime?: Runtime;
};
type Entry = {
  body: SpaceBodyState;
  seen: number;
  priority: number;
  active?: Candidate;
  pending?: Candidate;
  error?: string;
  retryAt?: number;
  /** Built for the other end of a jump and not in the picture so far. */
  ahead?: boolean;
  /** When its body left the list. */
  leftAt?: number;
  /** It was in the picture, or could have been, since it was chosen. */
  shown?: boolean;
  /** It was coming or going in the last picture. */
  faded?: boolean;
  warmWaited?: number;
  warmStartedMs?: number;
  glowMeshes?: Set<Mesh>;
  glowActive: boolean;
  glowDirty: boolean;
  glowSyncRuntime?: Runtime;
  glowSyncLod?: number;
  glowSyncMeshGen: number;
};
type AdmittedSlot = {
  body?: SpaceBodyState;
  position: Vector3;
  projected: number;
};
const MAX_RETAINED = 3;
/** The ship is already in the next system, and the list of its bodies comes a moment later. */
const AHEAD_KEPT_MS = 5000;
/** Where the ship will be. `bodies`: those of that place, when it lies in another star system. */
export interface ArrivalAhead {
  committed?: boolean;
  x: number;
  y: number;
  bodies?: readonly SpaceBodyState[];
}
/** A planet of another size is the same planet, only scaled. The matter of a star depends on its size. */
const signatureOf = (body: SpaceBodyState) =>
  [
    ...[body.appearance, body.seed],
    starKind(body.appearance) ? body.radius : 0,
    ...[body.star?.temperatureK, body.star?.ageGyr, body.star?.colour],
  ].join(":");
function frustumEnvelope(body: Pick<SpaceBodyState, "kind" | "appearance">) {
  // Gas giants carry rings and stars carry flares/corona; regular planets need
  // only a modest margin for clouds, relief and atmosphere.
  const sort = starKind(body.appearance)?.sort;
  if (sort) return STAR_ENVELOPE[sort];
  return body.kind === "star" || body.appearance.startsWith("gas") ? 3.2 : 1.35;
}
export const isReviewedSystemBody = (
  body: Pick<SpaceBodyState, "appearance">,
) => !!starKind(body.appearance) || !!reviewedNativePlanet(body.appearance);
/** Camera-selected native bodies share the existing worker/shadow scheduler.
 * Three retained bodies bound memory. Each body retains its own ready LOD levels;
 * incomplete replacements never displace its currently visible native node. */
export function createReviewedSystemBodies(
  scene: Scene,
  root: TransformNode,
  worker: ReturnType<typeof createPlanetWorkerClient>,
  shadows: ReturnType<typeof createPlanetShadows>,
  glow: GlowLayer,
  options: {
    shareTemperateInvariantBanks?: boolean;
    lightDirection?: Vector3;
    manageGlowEnabled?: boolean;
    sky?: StarSky;
  } = {},
) {
  const manageGlowEnabled = options.manageGlowEnabled !== false;
  const entries = new Map<string, Entry>();
  const distantStars = new Map<string, ReturnType<typeof createDistantStar>>();
  const allIds = new Set<string>();
  const selectedIds = new Set<string>();
  const scratchGlowMeshes = new Set<Mesh>();
  const tempPosition = new Vector3();
  const starlight = new Vector3();
  const frustumPlanes: Plane[] = Array.from(
    { length: 6 },
    () => new Plane(0, 0, 1, 0),
  );
  const topSlots: AdmittedSlot[] = Array.from({ length: MAX_RETAINED }, () => ({
    body: undefined,
    position: new Vector3(),
    projected: 0,
  }));
  let serial = 0,
    disposed = false,
    sceneMeshGeneration = 0;
  const onNewMeshObserver = scene.onNewMeshAddedObservable.add(() => {
    sceneMeshGeneration++;
  });
  const fades = appearFades(scene);
  /** Still in the picture, on its way out of it. */
  const goes = ({ active }: Entry) =>
    !!active?.runtime && !!fades?.leaving(active.runtime.root);
  const stop = (candidate?: Candidate) => {
    candidate?.controller.abort();
    candidate?.runtime?.dispose();
  };
  const release = (entry: Entry) => {
    if (entry.glowMeshes) {
      for (const mesh of entry.glowMeshes) glow.removeIncludedOnlyMesh(mesh);
      entry.glowMeshes.clear();
    }
    entry.glowActive = false;
    entry.glowDirty = true;
    entry.glowSyncRuntime = undefined;
    entry.glowSyncLod = undefined;
    stop(entry.pending);
    stop(entry.active);
  };
  const syncEntryGlow = (entry: Entry, active: Runtime | undefined) => {
    // Its glow is no part of the dots.
    const faint = !!active && !!fades && fades.share(active.root) < 0.5,
      shouldGlow =
        !!active &&
        !faint &&
        !!reviewedNativePlanet(entry.body.appearance)?.glow;
    if (!shouldGlow) {
      if (entry.glowMeshes && entry.glowMeshes.size > 0) {
        for (const mesh of entry.glowMeshes) glow.removeIncludedOnlyMesh(mesh);
        entry.glowMeshes.clear();
      }
      entry.glowActive = false;
      entry.glowDirty = faint;
      entry.glowSyncRuntime = active;
      entry.glowSyncLod = active?.lod();
      entry.glowSyncMeshGen = sceneMeshGeneration;
      return;
    }
    const lod = active.lod();
    if (
      !entry.glowDirty &&
      entry.glowSyncRuntime === active &&
      entry.glowSyncLod === lod &&
      entry.glowSyncMeshGen === sceneMeshGeneration
    ) {
      entry.glowActive = (entry.glowMeshes?.size ?? 0) > 0;
      return;
    }
    const tracked = (entry.glowMeshes ??= new Set<Mesh>());
    scratchGlowMeshes.clear();
    const children = active.root.getChildMeshes();
    for (let i = 0; i < children.length; i++) {
      const mesh = children[i];
      if (
        mesh instanceof Mesh &&
        !mesh.isDisposed() &&
        mesh.material instanceof PBRMaterial &&
        mesh.material.alpha === 1
      ) {
        scratchGlowMeshes.add(mesh);
        if (!tracked.has(mesh)) {
          tracked.add(mesh);
          glow.addIncludedOnlyMesh(mesh);
          mesh.onDisposeObservable.addOnce(() => {
            tracked.delete(mesh);
            entry.glowDirty = true;
            if (tracked.size === 0) entry.glowActive = false;
            glow.removeIncludedOnlyMesh(mesh);
          });
        }
      }
    }
    for (const mesh of tracked) {
      if (!scratchGlowMeshes.has(mesh)) {
        tracked.delete(mesh);
        glow.removeIncludedOnlyMesh(mesh);
      }
    }
    scratchGlowMeshes.clear();
    entry.glowDirty = false;
    entry.glowSyncRuntime = active;
    entry.glowSyncLod = lod;
    entry.glowSyncMeshGen = sceneMeshGeneration;
    entry.glowActive = tracked.size > 0;
  };
  const activeGlowCount = () => {
    let count = 0;
    for (const entry of entries.values()) if (entry.glowActive) count++;
    return count;
  };
  async function start(entry: Entry, signature: string) {
    stop(entry.pending);
    const pending: Candidate = { signature, controller: new AbortController() };
    entry.pending = pending;
    entry.error = undefined;
    const body = entry.body,
      signal = pending.controller.signal;
    let created: Runtime | undefined;
    const upload = createReviewedUploadLifetime();
    const abortUpload = () => upload.dispose();
    signal.addEventListener("abort", abortUpload, { once: true });
    try {
      if (starKind(body.appearance)) {
        const star = await createStarRuntime(scene, {
          ...{ bodyId: body.id, appearance: body.appearance },
          ...{ traits: body.star, radius: body.radius, seed: body.seed },
          ...{ signal, sky: options.sky },
        });
        created = {
          root: star.root,
          update: (projected, time, camera) =>
            star.update(time, camera, projected),
          ready: () => true,
          lod: () => 2,
          dispose: star.dispose,
        };
      } else {
        const descriptor = reviewedNativePlanet(body.appearance)!;
        const recipe = planetRecipe(descriptor.style, body.seed);
        const bodyWorker =
          typeof worker?.nextFrame === "function"
            ? {
                ...worker,
                nextFrame: (opts?: Parameters<typeof worker.nextFrame>[0]) =>
                  worker.nextFrame({
                    priority: opts?.priority ?? entry.priority,
                    signal: opts?.signal ?? signal,
                  }),
              }
            : worker;
        const planet: ReviewedPlanetRuntime = await createReviewedPlanetRuntime(
          scene,
          {
            bodyId: body.id,
            descriptor,
            recipe,
            worker: bodyWorker,
            signal,
            shareTemperateInvariantBanks: options.shareTemperateInvariantBanks,
            prewarmTag: entry.ahead ? "jump" : "planet-arrival",
            prepareMaterial: (mesh, nextFrame, opaqueRefraction) =>
              shadows.prepare(mesh, nextFrame, {
                signal,
                opaqueRefraction,
                tag: entry.ahead ? "jump" : "planet-arrival",
              }),
          },
        );
        let atmosphere:
          ReturnType<typeof createNativePlanetAtmosphere> | undefined;
        const night = createPlanetNight(
          scene,
          body.id,
          planet.root,
          descriptor.glow,
          body.appearance,
        );
        created = {
          root: planet.root,
          update: (projected) => planet.update(projected),
          size(radius) {
            if (planet.root.scaling.x !== radius)
              planet.root.scaling.setAll(radius);
          },
          light(eye, star) {
            night.update(eye, star);
            atmosphere?.material.setVector3(
              "lightDirection",
              star ? night.star : (options.lightDirection ?? Vector3.Up()),
            );
          },
          ready: () => planet.stats().active !== undefined,
          lod: () => planet.stats().requestedLOD ?? 2,
          error: () => planet.stats().error,
          shine: (share) => void atmosphere?.shine(share),
          dispose: () => {
            for (const mesh of planet.root.getChildMeshes())
              if (mesh instanceof Mesh) glow.removeIncludedOnlyMesh(mesh);
            atmosphere?.material.dispose();
            night.dispose();
            planet.dispose();
          },
        };
        upload.check();
        atmosphere = createNativePlanetAtmosphere(
          scene,
          body.id + ":atmosphere",
          descriptor,
          planetEffects(recipe).atmosphere,
          options.lightDirection,
        );
        atmosphere.mesh.parent = planet.root;
        atmosphere.mesh.metadata = {
          ...atmosphere.mesh.metadata,
          bodyId: body.id,
          partId: body.id + ":atmosphere",
        };
        planet.root.scaling.setAll(body.radius);
        await upload.wait(
          Promise.all([
            atmosphere.material.forceCompilationAsync(atmosphere.mesh),
            night.mesh.material!.forceCompilationAsync(night.mesh),
          ]),
        );
        const tag = entry.ahead ? "jump" : "planet-arrival";
        enqueueWebGPUPipelinePrewarm(scene, [atmosphere.mesh, night.mesh], tag);
        if (planet.iceTarget)
          enqueueWebGPUPipelinePrewarm(
            scene,
            [atmosphere.mesh, night.mesh],
            tag,
            planet.iceTarget,
          );
      }
      if (disposed || signal.aborted || entry.pending !== pending) {
        created.dispose();
        return;
      }
      created.root.parent = root;
      created.root.setEnabled(false);
      pending.runtime = created;
      enqueueWebGPUPipelinePrewarm(
        scene,
        created.root.getChildMeshes(),
        entry.ahead ? "jump" : "planet-arrival",
      );
    } catch (error) {
      created?.dispose();
      if (!signal.aborted && entry.pending === pending) {
        entry.error = String(error);
        entry.retryAt = performance.now() + 5000;
        entry.pending = undefined;
      }
    } finally {
      signal.removeEventListener("abort", abortUpload);
      upload.dispose();
    }
  }
  return {
    update(
      bodies: readonly SpaceBodyState[],
      origin: { x: number; y: number },
      camera: Vector3,
      far: Plane | undefined,
      time: number,
      planetsEnabled: boolean,
      rotationAge = time,
      arrival?: ArrivalAhead,
      /** Built and kept, but not in the picture: the walls of a jump cover it. */
      unseen: (body: SpaceBodyState) => boolean = () => false,
    ) {
      allIds.clear();
      for (let i = 0; i < bodies.length; i++) allIds.add(bodies[i].id);
      for (const body of arrival?.bodies ?? []) allIds.add(body.id);
      const nowMs = performance.now();
      for (const [id, entry] of entries)
        if (allIds.has(id)) entry.leftAt = undefined;
        else if (
          !entry.ahead ||
          nowMs - (entry.leftAt ??= nowMs) > AHEAD_KEPT_MS
        ) {
          // Still in the picture: it goes out of it first.
          if (
            fades &&
            !fades.still &&
            entry.active?.runtime?.root.isEnabled(false)
          )
            continue;
          release(entry);
          entries.delete(id);
        }
      for (const [id, star] of distantStars)
        if (!allIds.has(id)) {
          star.dispose();
          distantStars.delete(id);
        }
      const renderHeight = scene.getEngine().getRenderHeight();
      const projScale =
        renderHeight / (2 * Math.tan((scene.activeCamera?.fov ?? 0.5) / 2));
      const activeFrustum = updateBodyFrustumPlanes(
        scene.activeCamera,
        frustumPlanes,
      );
      let admittedCount = 0;
      for (let i = 0; i < bodies.length; i++) {
        const body = bodies[i];
        if (!isReviewedSystemBody(body)) continue;
        tempPosition.set(body.x - origin.x, body.height, -(body.y - origin.y));
        const distance = Math.max(
          body.radius,
          Vector3.Distance(camera, tempPosition),
        );
        const projected = (body.radius * projScale) / distance;
        if (body.kind === "star") {
          let light = distantStars.get(body.id);
          if (!light) {
            light = createDistantStar(scene, body.id);
            distantStars.set(body.id, light);
          }
          const look = starLook(body.appearance, body.star);
          if (look) light.colour(look);
          if (unseen(body)) light.mesh.setEnabled(false);
          else light.update(tempPosition, camera, projected);
        }
        if (
          !(body.kind === "star" || planetsEnabled) ||
          // Once the jump wall covers the departure it no longer needs any
          // of the three slots. A visible departure always wins over a preview.
          (arrival?.committed && unseen(body)) ||
          // Do not fill the shared compilation queue for unresolved subpixel
          // bodies. Observe uses the camera projection, so its target warms
          // normally even when the player's ship is millions of metres away.
          projected < 0.25 ||
          !bodyWithinRenderRange(tempPosition, body.radius, projected, far)
        )
          continue;
        let insertAt = admittedCount;
        for (let k = 0; k < admittedCount; k++) {
          if (projected > topSlots[k].projected) {
            insertAt = k;
            break;
          }
        }
        if (insertAt < MAX_RETAINED) {
          if (admittedCount < MAX_RETAINED) admittedCount++;
          const slot = topSlots[admittedCount - 1];
          for (let k = admittedCount - 1; k > insertAt; k--)
            topSlots[k] = topSlots[k - 1];
          topSlots[insertAt] = slot;
          slot.body = body;
          slot.position.copyFrom(tempPosition);
          slot.projected = projected;
        }
      }
      selectedIds.clear();
      for (let i = 0; i < admittedCount; i++)
        selectedIds.add(topSlots[i].body!.id);
      for (const [id, entry] of entries)
        if (!selectedIds.has(id)) {
          const node = entry.active?.runtime?.root;
          if (node?.isEnabled(false)) {
            const body = bodies.find((b) => b.id === id) ?? entry.body;
            // A larger one took its place, or it is not there any more. It stays at its place
            // in the world until nothing of it is left.
            if (!unseen(body) && fades && !fades.still) {
              node.position.set(
                body.x - origin.x,
                body.height,
                -(body.y - origin.y),
              );
              if (!fades.leaving(node))
                fades.leave(node, () => node.setEnabled(false));
              entry.active!.runtime!.shine?.(fades.share(node));
              entry.faded = true;
            } else {
              fades?.drop(node);
              node.setEnabled(false);
            }
          }
          entry.glowActive = false;
          entry.shown = false;
        }
      for (let i = 0; i < admittedCount; i++) {
        const slot = topSlots[i];
        const body = slot.body!;
        const position = slot.position;
        const projected = slot.projected;
        let entry = entries.get(body.id);
        if (!entry) {
          if (entries.size >= MAX_RETAINED) {
            let oldestId: string | undefined;
            let oldestEntry: Entry | undefined;
            for (const [id, candidate] of entries) {
              if (selectedIds.has(id) || goes(candidate)) continue;
              if (!oldestEntry || candidate.seen < oldestEntry.seen) {
                oldestId = id;
                oldestEntry = candidate;
              }
            }
            if (!oldestEntry || oldestId === undefined) continue;
            release(oldestEntry);
            entries.delete(oldestId);
          }
          entry = {
            body,
            seen: ++serial,
            priority: projected,
            glowActive: false,
            glowDirty: true,
            glowSyncMeshGen: -1,
          };
          entries.set(body.id, entry);
        }
        entry.ahead = false;
        entry.body = body;
        entry.seen = ++serial;
        entry.priority = projected;
        const signature = signatureOf(body);
        if (
          !entry.pending &&
          entry.active?.signature !== signature &&
          !entry.error
        )
          void start(entry, signature);
        else if (entry.pending && entry.pending.signature !== signature)
          void start(entry, signature);
        if (entry.active?.runtime) {
          entry.active.runtime.root.position.copyFrom(position);
          entry.active.runtime.size?.(body.radius);
          if (body.kind === "planet")
            entry.active.runtime.root.rotation.y =
              body.heading + planetAxialAngle(body.seed, rotationAge);
          entry.active.runtime.update(projected, time, camera);
        }
        if (entry.pending?.runtime) {
          entry.pending.runtime.root.position.copyFrom(position);
          entry.pending.runtime.size?.(body.radius);
          if (body.kind === "planet")
            entry.pending.runtime.root.rotation.y =
              body.heading + planetAxialAngle(body.seed, rotationAge);
          entry.pending.runtime.update(projected, time, camera);
        }
        const failure =
          entry.pending?.runtime?.error?.() ?? entry.active?.runtime?.error?.();
        if (failure && !entry.error) {
          entry.error = failure;
          entry.retryAt = nowMs + 5000;
        }
        if (entry.error && nowMs >= (entry.retryAt ?? Infinity)) {
          stop(entry.pending);
          entry.pending = undefined;
          entry.error = undefined;
          void start(entry, signature);
        }
        if (entry.pending?.runtime?.ready()) {
          const previous = entry.active;
          entry.active = entry.pending;
          entry.pending = undefined;
          entry.glowDirty = true;
          stop(previous);
        }
        const active = entry.active?.runtime;
        if (active) {
          // Disabling the root also hides it from mounted cameras looking away from the player.
          const envelope = body.radius * frustumEnvelope(body);
          const inView =
            !unseen(body) &&
            (sphereInFrustum(position, envelope, activeFrustum) ||
              isWatchedInScene(scene, position, envelope, active.root));
          let showNow = inView;
          if (showNow && !entry.shown && !active.root.isEnabled(false)) {
            const prewarm = getWebGPUPipelinePrewarm(scene);
            if (prewarm?.supported && (entry.warmWaited ?? 0) < 20) {
              const started = (entry.warmStartedMs ??= nowMs);
              if (nowMs - started < 500) {
                const meshes = active.root.getChildMeshes();
                if (meshes.length && !prewarm.ensureMeshReady(meshes, "jump")) {
                  entry.warmWaited = (entry.warmWaited ?? 0) + 1;
                  showNow = false;
                }
              }
            }
          }
          // Built only now, while it is in the picture already.
          if (fades && showNow && (!entry.shown || fades.leaving(active.root)))
            fades.arrive(active.root);
          else if (fades && active.root.isEnabled(false) && !showNow)
            fades.drop(active.root);
          if (showNow) entry.shown = true;
          if (fades?.fades(active.root) || entry.faded) {
            entry.faded = fades!.fades(active.root);
            active.shine?.(fades!.share(active.root));
          }
          setBodyRenderEnabled(active.root, showNow);
          if (showNow)
            active.light?.(
              camera,
              towardsStar(body, bodies, starlight) ? starlight : undefined,
            );
          if (showNow) syncEntryGlow(entry, active);
          else entry.glowActive = false;
        } else {
          entry.glowActive = false;
        }
      }
      // Spare slots load the largest bodies at the end of a guided run or of a jump. Visible
      // bodies keep priority, and a preloaded one stays disabled until it is
      // admitted by the ordinary range check above.
      // Only a committed destination may occupy more than one spare slot.
      const aheadSlots = arrival?.committed ? MAX_RETAINED - admittedCount : 1;
      for (
        let slot = 0;
        arrival &&
        planetsEnabled &&
        admittedCount < MAX_RETAINED &&
        slot < aheadSlots;
        slot++
      ) {
        let next: SpaceBodyState | undefined,
          size = 0.25;
        for (const body of arrival.bodies ?? bodies) {
          if (!isReviewedSystemBody(body) || selectedIds.has(body.id)) continue;
          tempPosition.set(
            body.x - arrival.x,
            body.height,
            -(body.y - arrival.y),
          );
          const projected =
            (body.radius * projScale) /
            Math.max(body.radius, Vector3.Distance(camera, tempPosition));
          if (
            projected > size &&
            bodyWithinRenderRange(tempPosition, body.radius, projected, far)
          ) {
            next = body;
            size = projected;
          }
        }
        if (!next) break;
        selectedIds.add(next.id);
        {
          let entry = entries.get(next.id);
          if (!entry && entries.size >= MAX_RETAINED) {
            let oldest: Entry | undefined;
            for (const [id, candidate] of entries)
              if (
                !selectedIds.has(id) &&
                !goes(candidate) &&
                (!oldest || candidate.seen < oldest.seen)
              )
                oldest = candidate;
            // A visible fade owns its slot until it finishes.
            if (!oldest) break;
            release(oldest);
            entries.delete(oldest.body.id);
          }
          if (!entry) {
            entry = {
              body: next,
              seen: ++serial,
              priority: size,
              glowActive: false,
              glowDirty: true,
              glowSyncMeshGen: -1,
            };
            entries.set(next.id, entry);
          }
          entry.ahead = true;
          entry.body = next;
          entry.seen = ++serial;
          entry.priority = size;
          const signature = signatureOf(next);
          if (
            !entry.error &&
            entry.active?.signature !== signature &&
            entry.pending?.signature !== signature
          )
            void start(entry, signature);
          // Request the detail level needed on arrival. The root is disabled.
          const runtime = (entry.pending ?? entry.active)?.runtime;
          runtime?.update(size, time, camera);
          if (!runtime?.ready() && !entry.error) break;
        }
      }
      for (let i = 0; i < MAX_RETAINED; i++) topSlots[i].body = undefined;
      if (manageGlowEnabled) {
        const nextGlowEnabled = activeGlowCount() > 0;
        if (glow.isEnabled !== nextGlowEnabled)
          glow.isEnabled = nextGlowEnabled;
      }
    },
    /** The body for the other end of a jump is built. */
    get preparingArrival() {
      for (const [id, entry] of entries) {
        if (
          selectedIds.has(id) &&
          entry.ahead &&
          !entry.error &&
          !(entry.pending ?? entry.active)?.runtime?.ready()
        )
          return true;
      }
      return false;
    },
    get aheadReady() {
      for (const { ahead, pending, active } of entries.values())
        if (ahead && (pending ?? active)?.runtime?.ready()) return true;
      return false;
    },
    bodyPosition(id: string) {
      const root = entries.get(id)?.active?.runtime?.root;
      return root?.isEnabled() ? root.position : undefined;
    },
    activeGlowCount,
    /** Staged/disabled planet and arrival meshes eligible for bounded WebGPU pipeline prewarming. */
    prewarmMeshes(): AbstractMesh[] {
      const meshes: AbstractMesh[] = [];
      for (const entry of entries.values()) {
        const pendingRoot = entry.pending?.runtime?.root;
        if (
          pendingRoot &&
          !pendingRoot.isDisposed() &&
          !pendingRoot.isEnabled(false)
        ) {
          meshes.push(...pendingRoot.getChildMeshes());
        }
        const activeRoot = entry.active?.runtime?.root;
        if (
          activeRoot &&
          !activeRoot.isDisposed() &&
          !activeRoot.isEnabled(false)
        ) {
          meshes.push(...activeRoot.getChildMeshes());
        }
      }
      return meshes;
    },
    shadowCandidates: () =>
      [...entries.values()].flatMap((e) =>
        e.active?.runtime
          ? [
              {
                node: e.active.runtime.root,
                radius: e.body.radius,
                lod: e.active.runtime.lod(),
              },
            ]
          : [],
      ),
    stats: () => ({
      retainedBodies: entries.size,
      activeBodies: [...entries.values()].filter((e) =>
        e.active?.runtime?.ready(),
      ).length,
      pendingBodies: [...entries.values()].filter((e) => !!e.pending).length,
      errors: [...entries.values()]
        .filter((e) => e.error)
        .map((e) => ({ bodyId: e.body.id, error: e.error })),
    }),
    dispose() {
      disposed = true;
      scene.onNewMeshAddedObservable.remove(onNewMeshObserver);
      for (const entry of entries.values()) release(entry);
      entries.clear();
      for (const light of distantStars.values()) light.dispose();
      distantStars.clear();
      allIds.clear();
      selectedIds.clear();
      scratchGlowMeshes.clear();
      if (manageGlowEnabled && glow.isEnabled) glow.isEnabled = false;
    },
  };
}
