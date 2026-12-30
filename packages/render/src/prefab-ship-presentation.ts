import { setGlowLayerEnabled } from "./glow-switch";
import { opensForPlayer } from "./see-player";
import { cabinReceiver } from "./cabin-lighting";
import { driveProfiles } from "./prefab-ship/drive-technology";
import { batchDriveLights } from "./prefab-ship/formation-lights";
import { shipBatchesEnabled } from "./prefab-ship/ship-palette";
import { playback } from "./orbital-motion";
import { sessionTemplate } from "./orbital-session";
import { shipSystems } from "./prefab-ship/orbital-systems";
import type { SootPlace } from "./room-fire/soot";
import { engineLight, usesShipStructure } from "./structure/switch";
import { isWayfarerHullAccessProfile } from "@sidereal/content/hull-access-profile";
import { readFurnishingOverrides } from "@sidereal/content/wayfarer-furnishings";
import { isWayfarerAccessProfile } from "@sidereal/content/wayfarer-access-profile";
import {
  createFederationFleetAccessDoors,
  usesFleetAccessDoors,
} from "./prefab-ship/federation-fleet-access";
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { helmDetail } from "./prefab-ship/helm-detail";
import { farOutside } from "./prefab-ship/far-outside";
import { createFlightScale } from "./prefab-ship/flight-scale";
import { flightBank, turningBatches } from "./prefab-ship/helm-detail-batches";
import { createShipShutters } from "./prefab-ship/shutters";
import { createShipCovers } from "./prefab-ship/ship-covers";
import { createHiddenPieces } from "./prefab-ship/loose-pieces";
import { paintAhead } from "./prefab-ship/paint-ahead";
import {
  createShipWoundLayer,
  type ShipWoundLayer,
} from "./prefab-ship/ship-wounds";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShipGlowLayer } from "./ship-glow-blur";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { fetchAhead } from "./asset-downloads";
import { shipModelUrls } from "./prefab-ship/ship-models";
import { buildShadersAhead } from "./mesh-readiness";
import { surfaceOf } from "./surface/open-surfaces";
import { pbrLightOrder } from "./pbr-light-budget";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import type { Light } from "@babylonjs/core/Lights/light";
import { shaderBudget } from "./shader-budget";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { sharedShipPrefab } from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { createGlowOccluders } from "./glow-occluders";
import { createShipGlowOccluders } from "./ship-glow-occluders";
import { notifySceneViewTransition } from "./session-resources";
import {
  enqueueWebGPUPipelinePrewarm,
  getWebGPUPipelinePrewarm,
  prepareDrawsAhead,
} from "./webgpu-pipeline-prewarm";
import { moldedLightRig } from "./molded-plastic";
import {
  applyShipGlowProfile,
  SHIP_GLOW_PROFILE,
  authoredGlowTargetOptions,
} from "./ship-glow-profile";
import {
  createPrefabExhaustBuffer,
  createShipExhaust,
  prefabExhaustJets,
  type ShipExhaust,
} from "./prefab-ship/exhaust";

type PrefabDoors = import("./prefab-ship/doors").PrefabDoors;

/** Game-side handle over the SHIPS-PREFABS dressed ship view. */
export interface PrefabShipViewHandle {
  holdCrane?: (
    pose: import("@sidereal/sim/crane").CranePose,
    dt: number,
  ) => void;
  readonly machinery?: ReturnType<typeof playback>;
  setFlightScale?(pixelsPerMetre: number): boolean;
  setInterior(interior: boolean): void;
  /** While `draw` runs, hull and roof are closed: see `PrefabShipView`. */
  withHullClosed(draw: () => void): void;
  /** What stands in one of its two views, also while the other one is shown. */
  meshesOf(view: "deck" | "flight"): AbstractMesh[];
  setDormant(dormant: boolean): void;
  /** Progressively compile shaders on inactive view banks without blocking startup or switches. */
  warmInactiveBank?(budget?: number): boolean;
  updateSystems(...state: Parameters<ReturnType<typeof shipSystems>>): boolean;
  /** Surfaces that show a burnt room themselves (#2969). False when this ship has none. */
  blacken?(places: readonly SootPlace[] | undefined): boolean;
  /** The same ship with other rooms known (#493), made out of view. `show` puts it in place within
   * one frame. `cabin` gives the new meshes the light of the rooms. Undefined: this ship has to
   * be built anew. */
  prepareRooms?(
    documentJson: string,
    furnishingsJson: string | undefined,
    pause: () => Promise<void>,
    cabin?: (meshes: readonly AbstractMesh[]) => void,
  ): Promise<{ show(): void; drop(): void } | undefined>;
  /** How far its rooms have fallen to the low blue light, 0 to 1. */
  darkRooms?(): number;
  /** How far they have lost all power (0 to 1). */
  unlitRooms?(): number;
  /** Holes and lost outside parts (`visible_ship_wounds`), every frame. Says if the picture changed. */
  setWounds?(wounds: string): boolean;
  /** The covers fitted over its outside parts (`visible_ship_covers`). Says if the picture changed. */
  setCovers?(kinds: string): boolean;
  /** The name its player gave it, on the hull; empty for the design's. Says if it changed. */
  setName?(name: string): boolean;
  /** A station core: whether the landing pad stands at its bow. */
  setBowDoor?(stands: boolean): void;
  /** Animate door leaves (airlock outer door from the EVA cycle, interior doors on approach). */
  updateDoors(input: import("./prefab-ship/doors").DoorUpdate): void;
  /** Wall button lights and press flashes by button device id (ship logic). */
  updatePanels(
    lights:
      ReadonlyMap<string, { light: string; pressedMicros: number }> | undefined,
    nowMs: number,
  ): void;
  /** Merged glow masks drawn now. A rebuild replaces the array. */
  glowMasks?(): readonly Mesh[];
  /** While on, the glow masks are not swapped for lighter ones in the distance. */
  holdGlowMasks?(on: boolean): void;
  /** The closed cover over hidden rooms: no lamp under it may glow through. */
  setRoomCover?(mesh: AbstractMesh | undefined): void;
  /** Which interior doors and buttons are drawn, by ship-local place; all when absent. */
  setFittings?(shown: ((x: number, y: number) => boolean) | undefined): void;
  /** Door leaf states (review diagnostics). */
  doors(): { id: string; open: number; airlock: boolean }[];
  /** Server-authorized effects and joint angles relative to each socket. */
  activeMounts?(
    ids: ReadonlySet<string>,
    headings?: ReadonlyMap<string, number>,
    kicks?: ReadonlyMap<string, number>,
  ): void;
  /** Per-actuator exhaust from `own_authored_flight_actuators` rows (achieved throttles). */
  updateExhaust(
    actuators: Parameters<typeof prefabExhaustJets>[2],
    nowMs: number,
    redline?: boolean,
  ): void;
  /** Lit jets (review diagnostics). */
  exhaust(): ReturnType<ShipExhaust["lit"]>;
  dispose(): void;
  /** Mesh-origin and draw metrics of the dressed view (evidence/diagnostics). */
  metrics(): ReturnType<
    import("./prefab-ship/ship-view").PrefabShipView["metrics"]
  >;
}

/** Molded-plastic presentation (molded-plastic.ts): slot materials carry the shared family finish,
 * studio reflection environment and grading; the game adds only the direct-light share. The space
 * key light is strong (2.1): hull plastic takes 60 % of it so light shells stay light grey rather
 * than clipping, and cut-away interiors (lit mostly by room lights) take 90 %. */
const GAME_SHIP_DIRECT = 0.6;
const GAME_INTERIOR_DIRECT = 0.9;

/** Compact unfinished work in place. One slow shader must never block other
 * materials, or consume both checks within the same frame. */
export function bankWarmup<T>(queue: T[], ready: (item: T) => boolean) {
  let cursor = 0,
    deferred = 0;
  return (budget: number) => {
    const end = Math.min(queue.length, cursor + budget);
    while (cursor < end) {
      const item = queue[cursor++];
      if (!ready(item)) queue[deferred++] = item;
    }
    if (cursor === queue.length) {
      queue.length = deferred;
      cursor = deferred = 0;
    }
    return queue.length > 0;
  };
}

/** A ship can have dozens of identical lamp panels. Give each shader
 * a first turn before its repeats. Keep every mesh in the queue because
 * a shared effect can still draw with another vertex layout or winding. */
export function firstFinishes(meshes: AbstractMesh[]) {
  const batches: AbstractMesh[] = [],
    first: AbstractMesh[] = [],
    repeat: AbstractMesh[] = [];
  const seen = new Set<unknown>();
  for (const mesh of meshes) {
    if (mesh.metadata?.helmBatch) {
      batches.push(mesh);
      continue;
    }
    const effect = mesh.subMeshes?.[0]?.effect ?? mesh.material ?? mesh;
    (seen.has(effect) ? repeat : first).push(mesh);
    seen.add(effect);
  }
  return batches.concat(first, repeat);
}

/** On deck the exterior strips are disabled. The flight shaders still
 * need their point-light defines. Keep these lists off the real receivers. */
class FlightLampSample extends Mesh {
  lamps: Light[] = [];
  override get lightSources() {
    return this.lamps;
  }
}
export function flightLampSamples(outside: TransformNode) {
  const scene = outside.getScene();
  const byReceiver = new Map<AbstractMesh, PointLight[]>();
  for (const light of scene.lights) {
    if (
      !(light instanceof PointLight) ||
      light.shadowEnabled ||
      !light.isDescendantOf(outside)
    )
      continue;
    for (const mesh of light.includedOnlyMeshes) {
      const list = byReceiver.get(mesh) ?? [];
      list.push(light);
      byReceiver.set(mesh, list);
    }
  }
  const variants = new Set<string>(),
    samples: Mesh[] = [];
  for (const [source, lamps] of byReceiver) {
    if (
      !(source instanceof Mesh) ||
      !source.geometry ||
      !(source.material instanceof PBRMaterial) ||
      !source.isVisible ||
      source.hasThinInstances ||
      source.isDisposed()
    )
      continue;
    const base = source.lightSources.filter(
      (l) => !lamps.includes(l as PointLight),
    );
    const count = Math.min(
      lamps.length,
      source.material.maxSimultaneousLights - base.length,
    );
    if (count <= 0) continue;
    const shader =
      source.subMeshes?.[0]?.effect?.uniqueId ?? "m" + source.material.uniqueId;
    const variant = [
      shader,
      base.length,
      count,
      source.sideOrientation,
      source.hasVertexAlpha,
    ].join("/");
    if (variants.has(variant)) continue;
    variants.add(variant);
    const sample = new FlightLampSample("flight-strip-sample", scene);
    sample.lamps = pbrLightOrder(scene, [...base, ...lamps.slice(0, count)]);
    sample.setEnabled(false);
    sample.isVisible = sample.isPickable = false;
    source.geometry.applyToMesh(sample);
    sample.material = source.material;
    sample.hasVertexAlpha = source.hasVertexAlpha;
    sample.sideOrientation = source.sideOrientation;
    sample.receiveShadows = source.receiveShadows;
    sample.metadata = { seePlayer: opensForPlayer(source) };
    source.onDisposeObservable.addOnce(() => sample.dispose());
    samples.push(sample);
  }
  return samples;
}

/** Start as the flight bank is assembled, before the parked ship and
 * station queue hundreds of individual surfaces. */
function warmFlightDraws(
  scene: Scene,
  root: TransformNode,
  outside: TransformNode,
  current: () => boolean,
) {
  const rig = moldedLightRig(scene);
  const draws = outside
    .getChildMeshes()
    .filter(
      (mesh) =>
        mesh.isVisible &&
        (mesh.metadata?.shipStructure ||
          mesh.metadata?.helmBatch ||
          mesh.hasThinInstances),
    );
  // The door leaves and the hull lamps also draw while the
  // cutaway is closing. Their own material is still under the
  // ceiling light then. Give the outside variant its own submesh
  // with the same geometry and instancing as the real draw.
  const samples: Mesh[] = [];
  for (const source of [
    ...draws.filter((m) => m.metadata?.shipStructure && cabinReceiver(m)),
    ...root
      .getChildMeshes()
      .filter((m) => m.metadata?.flightDoor && m.hasThinInstances),
  ]) {
    if (!(source instanceof Mesh) || !source.geometry) continue;
    const sample = new Mesh("flight-light-sample", scene);
    sample.setEnabled(false);
    sample.isVisible = sample.isPickable = false;
    source.geometry.applyToMesh(sample);
    sample.material = source.material;
    sample.forcedInstanceCount = source.hasThinInstances ? 1 : 0;
    sample.hasVertexAlpha = source.hasVertexAlpha;
    sample.sideOrientation = source.sideOrientation;
    sample.receiveShadows = source.receiveShadows;
    sample.metadata = { seePlayer: opensForPlayer(source) };
    // Babylon keys effects by the ordered defines. The first
    // (cabin) light inserts LIGHTCOUNT before lights 1–3.
    const outsideMask = sample.layerMask;
    // Use the camera render pass, as prepareDrawsAhead does.
    scene.onAfterRenderObservable.addOnce(() => {
      if (sample.isDisposed()) return;
      sample.layerMask = source.layerMask;
      sample.isReady(true);
      sample.layerMask = outsideMask;
    });
    samples.push(sample);
    source.onDisposeObservable.addOnce(() => sample.dispose());
  }
  if (scene.getEngine().isWebGPU)
    scene.onAfterRenderObservable.addOnce(() => {
      if (!current() || outside.isDisposed()) return;
      const strips = flightLampSamples(outside);
      void prepareDrawsAhead(scene, strips, current, "ship-bank", "background");
    });
  rig.include(samples);
  draws.push(...samples);
  void prepareDrawsAhead(scene, draws, current, "ship-bank");
}

type Binding = {
  document?: unknown;
  catalog?: unknown;
} & import("@sidereal/sim/ship-draft-ops").ShipDraftExtensions;
function readBinding(documentJson: string): Binding | undefined {
  try {
    return (JSON.parse(documentJson) as { prefab?: Binding }).prefab;
  } catch {
    return undefined;
  }
}
const installationsOf = ({ furnishings, servicePipes }: Binding) => ({
  deckIndex: 0,
  furnishings,
  servicePipes,
});

/** A trusted prefab construction document carries its canonical grammar source
 * under `prefab` (admitted by readConstructionDraft). Returns undefined for any
 * other construction, so native Wayfarer/Studio instances are untouched. The
 * view is presentation only: collision, walking and flight stay authoritative. */
export async function loadPrefabShipPresentation(
  scene: Scene,
  shipRoot: TransformNode,
  documentJson: string,
  visualVariant?: import("./prefab-ship/visual-variant").VisualVariantSelection,
  furnishingsJson?: string,
  accessResolver?: (
    piece: import("@sidereal/content/ship-access-doors").ShipAccessDoorPiece,
  ) => Promise<Uint8Array>,
  initialInteriorVisibility = false,
  onMissing?: (url: string) => void,
  pause?: import("./steps").Pause,
): Promise<PrefabShipViewHandle | undefined> {
  const binding = readBinding(documentJson);
  if (!binding || typeof binding.catalog !== "string") return undefined;
  let doc = sharedShipPrefab(binding.document, binding.catalog);
  const catalog = prefabComponentCatalogFor(binding.catalog);
  fetchAhead(shipModelUrls(doc), "auto");
  const [
    { createPrefabShipView },
    { createPrefabDoors },
    { createLogicPanels },
  ] = await Promise.all([
    import("./prefab-ship/ship-view"),
    import("./prefab-ship/doors"),
    import("./prefab-ship/logic-panels"),
  ]);
  let interior = initialInteriorVisibility;
  let hierarchyEnabled = shipRoot.isEnabled();
  // Share achieved output with the fitted machinery in either presentation.
  const cleanups: (() => void)[] = [];
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const cleanup of cleanups.reverse()) cleanup();
  };
  try {
    const controls = playback();
    const thrustByMount = new Map<string, number>();
    controls.thrustByMount = thrustByMount;
    // The same achieved output drives the plume and the joint clock. A missing
    // actuator row clears its old load, including all extra nozzles in a bank.
    const drives = [...driveProfiles(doc.mounts).keys()].map((source) => ({
      source,
      key: "mount:" + source.slice(6),
      signals: { load: 0, overheated: false },
    }));
    if (drives.length)
      controls.machines = new Map(drives.map((m) => [m.key, m.signals]));
    const local =
      !visualVariant && sessionTemplate(scene.getEngine().getRenderingCanvas());
    if (!visualVariant && !local) controls.plume = engineLight(scene, doc);
    const holdModule = doc.rooms.some((r) => r.tallHold)
      ? import("./albatross-hall")
      : undefined;
    const bowModule =
      doc.id === "ind.s.station-core"
        ? import("./prefab-ship/bow-door")
        : undefined;
    const usesStructure =
      !visualVariant && !local && usesShipStructure(scene, doc);
    const structureDoorsModule = usesStructure
      ? import("./structure/doors")
      : undefined;
    const wayfarerAccessModule =
      !usesStructure &&
      (isWayfarerHullAccessProfile(doc) || isWayfarerAccessProfile(doc))
        ? import("./prefab-ship/wayfarer-access-doors")
        : undefined;
    for (const mod of [
      holdModule,
      bowModule,
      structureDoorsModule,
      wayfarerAccessModule,
    ])
      mod?.catch(() => {});
    const view = await createPrefabShipView(scene, doc, {
      playback: controls,
      localTemplate: local ? { ...local, playback: controls } : undefined,
      catalog,
      furnishings: readFurnishingOverrides(furnishingsJson),
      installations: installationsOf(binding),
      visualVariant,
      onMissing,
      view: interior ? "deck" : "flight",
      parent: shipRoot,
      // Closed, animated door leaves (doors.ts) replace the airlock GLB's baked leaves.
      externalDoorLeaves: true,
      // Engines glow only while the server fires them (exhaust.ts), not as a baked idle plume.
      staticPlumes: false,
      accessResolver,
      pause,
    });
    cleanups.push(() => view.dispose());
    if (pause) {
      await pause();
      if (scene.isDisposed || shipRoot.isDisposed())
        throw Error("Prefab presentation load cancelled");
    }
    const hold = holdModule
      ? await (await holdModule).attachHall(scene, view.root, doc)
      : undefined;
    if (hold) cleanups.push(hold.dispose);
    const bow = bowModule
      ? (await bowModule).createBowDoor(scene, view.root, doc.theme)
      : undefined;
    if (bow) {
      bow.setInside(interior);
      cleanups.push(bow.dispose);
    }
    const exhaust = createShipExhaust(
      scene,
      doc.id === "fed.m.wayfarer" ? shipRoot : view.root,
      doc.theme,
      {
        plume: controls.plume,
        mounts: doc.mounts,
      },
    );
    cleanups.push(() => exhaust.dispose());
    const structureDoors = structureDoorsModule
      ? (await structureDoorsModule).createStructureDoors
      : undefined;
    let doors = structureDoors
      ? structureDoors(scene, view.root, doc, catalog, { controls })
      : isWayfarerHullAccessProfile(doc)
        ? await (
            await wayfarerAccessModule!
          ).createWayfarerHullAccessDoors(
            scene,
            view.root,
            doc,
            catalog,
            accessResolver!,
          )
        : isWayfarerAccessProfile(doc)
          ? await (
              await wayfarerAccessModule!
            ).createWayfarerAccessDoors(scene, view.root, accessResolver!)
          : accessResolver && usesFleetAccessDoors(doc)
            ? await createFederationFleetAccessDoors(
                scene,
                view.root,
                doc,
                catalog,
                accessResolver!,
              )
            : createPrefabDoors(
                scene,
                view.root,
                doc,
                catalog,
                doc.theme,
                view.metrics().visualRevision !== undefined,
              );
    cleanups.push(() => doors.dispose());
    if (scene.isDisposed || shipRoot.isDisposed())
      throw Error("Prefab presentation load cancelled");
    // Ship logic wall buttons (wiki Systems/Ship Logic): lights follow `visible_ship_logic`.
    const createPanels = () =>
      createLogicPanels(scene, view.root, doc, catalog, undefined, {
        finish: (meshes) => light(meshes),
      });
    let panels = createPanels();
    cleanups.push(() => panels.dispose());
    if (pause) {
      await pause();
      if (scene.isDisposed || shipRoot.isDisposed())
        throw Error("Prefab presentation load cancelled");
    }
    doors.setView(interior ? "deck" : "flight");
    panels.setView(interior ? "deck" : "flight");
    // The native construction loader also builds boundary guide meshes for the same layout; the
    // dressed view replaces them visually (walking and collision stay authoritative), so hide them.
    for (const mesh of shipRoot.getChildMeshes())
      if (
        mesh.name.startsWith("construction-boundary-guide") &&
        !mesh.isDescendantOf(view.root)
      )
        mesh.setEnabled(false);
    // Bloom: a ship-owned glow layer over the ship's emissive meshes only (light strips, canopy
    // edges, exhaust). The game's instrument glow layer stays untouched; one grading path.
    const halo = authoredGlowTargetOptions(
      scene,
      view
        .emissiveMeshes()
        .some((mesh) => mesh.material?.metadata?.authoredAssetEmission),
    );
    const glow = new ShipGlowLayer(scene, {
      mainTextureFixedSize: SHIP_GLOW_PROFILE.mainTextureFixedSize,
      blurKernelSize: SHIP_GLOW_PROFILE.blurKernelSize,
      ...(halo.assetHalo
        ? {
            mainTextureType: halo.mainTextureType,
            alphaBlendingMode: halo.alphaBlendingMode,
            blurKernelSize: halo.blurKernelSize,
          }
        : {}),
    });
    setGlowLayerEnabled(scene, glow, true);
    cleanups.push(() => glow.dispose());
    applyShipGlowProfile(glow, { assetHalo: halo.assetHalo });
    // Opaque ship geometry occludes the glow (drawn black into its mask), so emitters behind
    // housings, walls and hull plates do not bloom through them.
    const occluders = createGlowOccluders(glow);
    cleanups.push(() => occluders.dispose());
    let surfaces: readonly AbstractMesh[] = [],
      roomCover: AbstractMesh | undefined;
    const setOccluders = () =>
      occluders.set(roomCover ? [...surfaces, roomCover] : surfaces);
    // Shared molded light rig (cool fill + camera-relative rim), also lighting the crew.
    const rig = moldedLightRig(scene);
    const detail =
      !local && !visualVariant
        ? helmDetail(view.root, (mesh, finish) => {
            // Add only this opaque, non-emissive surface. Re-adapting every
            // source here would discard the detailed glow buffers during zoom.
            finish.allowShaderHotSwapping = false;
            finish.directIntensity = GAME_SHIP_DIRECT;
            rig.include([mesh]);
            glow.addIncludedOnlyMesh(mesh);
          })
        : undefined;
    if (detail) cleanups.push(() => detail.dispose());
    const far =
      !local && !visualVariant ? farOutside(view.root, detail) : undefined;
    // Before the middle distance is put away: it gives back what it hides.
    if (far) cleanups.push(() => far.dispose());
    const flightScale = createFlightScale(far, detail);
    let scale = Infinity;
    let guns: ReturnType<typeof turningBatches> | undefined,
      outside: TransformNode | undefined;
    const glowBatches = createShipGlowOccluders(
      scene,
      view.root,
      glow,
      shipBatchesEnabled(scene),
      detail,
    );
    cleanups.push(() => glowBatches.dispose());
    if (pause) {
      await pause();
      if (scene.isDisposed || shipRoot.isDisposed())
        throw Error("Prefab presentation load cancelled");
    }
    // The flames exist before the first achieved output. Register them before
    // adapt() can mistake a hidden one for a black-mask occluder.
    const glowing = new Set<AbstractMesh>();
    const trackedGlow = new Set<AbstractMesh>();
    const includeGlowMesh = (mesh: AbstractMesh) => {
      if (mesh.isDisposed()) return;
      glowing.add(mesh);
      glow.addIncludedOnlyMesh(mesh as Mesh);
      if (trackedGlow.has(mesh)) return;
      trackedGlow.add(mesh);
      // Raise the plume mask without increasing bloom on the hull or RCS.
      if (mesh.material?.metadata?.ionExhaust)
        glow.setEffectIntensity(mesh, 2.2);
      mesh.onDisposeObservable.addOnce(() => {
        trackedGlow.delete(mesh);
        glowing.delete(mesh);
        glow.removeIncludedOnlyMesh(mesh as Mesh);
      });
    };
    for (const mesh of exhaust.meshes()) includeGlowMesh(mesh);
    let adaptedMeshes: AbstractMesh[] = [];
    const warmedMeshes = new WeakSet<AbstractMesh>();
    let warmedPipelineMeshes = new WeakSet<AbstractMesh>();
    let lastPipelineTargetRevision = -1;
    let warmBank: ((budget: number) => boolean) | undefined;
    const hasDisabledAncestorUnderView = (mesh: AbstractMesh) => {
      if (!mesh.isEnabled(false)) return true;
      for (
        let node = mesh.parent;
        node && node !== view.root;
        node = node.parent
      )
        if (!node.isEnabled(false)) return true;
      return false;
    };
    const isAuthoredEmissive = (mesh: AbstractMesh) => {
      const m = mesh.material;
      return (
        m instanceof PBRMaterial &&
        (m.emissiveColor.r + m.emissiveColor.g + m.emissiveColor.b > 0 ||
          !!m.emissiveTexture)
      );
    };
    const light = (meshes: readonly AbstractMesh[]) => {
      rig.include(meshes);
      for (const mesh of meshes) {
        const m = mesh.material;
        // Interior-palette clones (materials.ts roleSlotMaterial) are named prefab-<theme>-<role>-<slot>.
        if (m instanceof PBRMaterial) {
          m.allowShaderHotSwapping = false;
          m.directIntensity = /-(floor|wall)-/.test(m.name)
            ? GAME_INTERIOR_DIRECT
            : GAME_SHIP_DIRECT;
        }
      }
    };
    const adapt = () => {
      const proxies = glowBatches.proxies;
      const children = view.root.getChildMeshes();
      const meshes: AbstractMesh[] = [];
      /** Lit like the others, but the glow is made of their sources. */
      const joinedLamps: AbstractMesh[] = [];
      for (let i = 0; i < children.length; i++) {
        const mesh = children[i];
        if (mesh.metadata?.lampJoin) joinedLamps.push(mesh);
        else if (
          !mesh.metadata?.drivePalette &&
          !proxies.includes(mesh as Mesh)
        )
          meshes.push(mesh);
      }
      const viewEmissive = view.emissiveMeshes();
      let sameMeshes = meshes.length === adaptedMeshes.length;
      for (let i = 0; sameMeshes && i < meshes.length; i++)
        if (meshes[i] !== adaptedMeshes[i]) sameMeshes = false;
      if (sameMeshes) {
        let allKnownEmitters = true;
        for (let i = 0; i < viewEmissive.length; i++) {
          if (!glowing.has(viewEmissive[i])) {
            allKnownEmitters = false;
            break;
          }
        }
        if (allKnownEmitters) {
          glowBatches.update();
          return;
        }
      }
      adaptedMeshes = meshes;
      warmBank = undefined;

      light([...meshes, ...joinedLamps]);
      const emissive = new Set<AbstractMesh>(viewEmissive);
      // Admit emissive meshes from inactive authored banks up front so switching
      // views (e.g. Wayfarer deck <-> flight) never invalidates cached glow masks.
      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        const parent = mesh.parent;
        if (
          parent &&
          parent.parent === view.root &&
          parent.name.startsWith("authored-template:") &&
          !parent.isEnabled(false) &&
          isAuthoredEmissive(mesh)
        )
          emissive.add(mesh);
      }
      for (const mesh of emissive) glowing.add(mesh);
      const opaque = meshes.filter((m) => !glowing.has(m));
      surfaces = opaque;
      setOccluders();
      // Match the black-mask owner. Transparent non-emitters (decals,
      // lenses) must not re-enter as retained draws on the second list.
      glowBatches.set(
        // Late-arriving panels have no mergeable placement. Keep them in
        // the normal occluder list without invalidating either hull mask.
        opaque.filter(
          (m) =>
            !m.name.startsWith("logic-panel:") &&
            m.material &&
            !m.material.needAlphaBlending(),
        ),
        [...emissive],
      );
      // A previously hidden cohort can have been owned by the black-mask set.
      // Re-admit its emitters after those owners release their old memberships.
      for (const mesh of emissive) includeGlowMesh(mesh);
    };
    adapt();
    // (#2969) The shaders of a torn hull in the one material of the solid parts. The loading screen does not wait for
    // them: they are made in quiet pictures after it.
    const solid = view.root.getChildMeshes().filter(surfaceOf);
    if (solid.length) {
      const torn = paintAhead(scene),
        budget = shaderBudget(scene);
      torn.ask(
        solid.map((mesh) => ({
          mesh,
          role: mesh.metadata.role,
          coloured: true,
        })),
      );
      const turns = scene.onBeforeRenderObservable.add(() => {
        if (!budget.covered) torn.step();
      });
      cleanups.push(() => {
        scene.onBeforeRenderObservable.remove(turns);
        torn.dispose();
      });
    }
    const driveLights = new Map<
      TransformNode,
      ReturnType<typeof batchDriveLights>
    >();
    /** Each half of the ship by itself, as the inside may be made anew. */
    const lightDrives = () => {
      for (const [bank, release] of driveLights)
        if (bank.isDisposed()) {
          release?.();
          driveLights.delete(bank);
        }
      for (const bank of view.root.getChildTransformNodes(true, (n) =>
        n.name.startsWith("authored-template:"),
      ))
        if (!driveLights.has(bank))
          driveLights.set(bank, batchDriveLights(bank));
    };
    if (!local && !visualVariant) {
      lightDrives();
      cleanups.push(() => {
        for (const release of driveLights.values()) release?.();
      });
    }
    // Draw-cost evidence: one line per presentation after its first rendered frame.
    const logMetrics = () => {
      const observer = scene.onAfterRenderObservable.addOnce(() => {
        const m = view.metrics();
        console.info(
          `prefab-ship ${doc.id} ${interior ? "deck" : "flight"}: shipDrawsPerPass=${m.meshes} triangles=${m.triangles} instances=${m.instances}`,
        );
      });
      cleanups.push(() => scene.onAfterRenderObservable.remove(observer));
    };
    logMetrics();
    const exhaustBuffer =
      typeof createPrefabExhaustBuffer === "function"
        ? createPrefabExhaustBuffer(doc, catalog)
        : undefined;
    let lastLitCount = -1;
    const systemsOf = () =>
      shipSystems(
        view.root,
        controls,
        doc.mounts.reduce(
          (sum, m) => sum + (catalog.get(m.component)?.powerGenerationW ?? 0),
          0,
        ),
        (mesh) => {
          // A new cover is opaque. Do not re-batch every glow mask on a hit.
          light([mesh]);
          glow.addIncludedOnlyMesh(mesh);
          mesh.onDisposeObservable.addOnce(() =>
            glow.removeIncludedOnlyMesh(mesh),
          );
        },
      );
    let systems = systemsOf();
    if (pause) {
      await pause();
      if (scene.isDisposed || shipRoot.isDisposed())
        throw Error("Prefab presentation load cancelled");
    }
    if (!local && !visualVariant) {
      // Build the exterior turning batches before the first frame so the loading-cover
      // inactive-bank prewarmer sees and compiles their WebGPU pipelines ahead of Tab.
      outside = flightBank(view.root);
      guns = outside && turningBatches(outside);
      let warmedFlight = false;
      // After the guns were turned and their lamps set.
      const turned = scene.onBeforeRenderObservable.add(() => {
        if (!warmedFlight && shipRoot.isEnabled()) {
          warmedFlight = true;
          if (outside && interior)
            warmFlightDraws(
              scene,
              view.root,
              outside,
              () => !disposed && interior,
            );
        }
        // From afar a dish or a fan stays where it is until a corner has moved a quarter of a point.
        if (outside?.isEnabled())
          guns?.update(true, scale < 12 ? 0.25 / scale : 0);
      });
      cleanups.push(() => {
        scene.onBeforeRenderObservable.remove(turned);
        guns?.dispose();
      });
    }
    const shutters = createShipShutters(
      view.root,
      SHIP_THEMES[doc.theme].slots,
      (meshes) => {
        rig.include(meshes);
        for (const { material } of meshes)
          if (material instanceof PBRMaterial)
            material.directIntensity = GAME_SHIP_DIRECT;
      },
    );
    cleanups.push(() => shutters.dispose());
    const covers = createShipCovers(scene, view.root, doc, catalog, {
      view: interior ? "deck" : "flight",
      // They hide the glow behind them like every other part of the hull.
      onMeshes: () => adapt(),
      onError: (error) => console.warn("ship covers unavailable", error),
    });
    cleanups.push(() => covers.dispose());
    let wounds: ShipWoundLayer | undefined,
      woundText: Parameters<ShipWoundLayer["set"]>[0];
    cleanups.push(() => wounds?.dispose());
    let painted = "";
    const handle: PrefabShipViewHandle = {
      machinery: controls,
      holdCrane: hold?.draw,
      updateSystems(state, now, reduced) {
        const changed = systems(state, now, reduced, interior);
        // The panes belong to the view from outside.
        if (!interior) shutters.update(controls.dark ?? 0);
        return changed;
      },
      blacken: (places) => interior && systems.blacken(places, shipRoot),
      setCovers: (kinds) => covers.set(kinds),
      setWounds(text) {
        const whole = woundText === "";
        woundText = text;
        // All that a hit needs is made ready while the ship is whole, best in a calm moment aboard.
        if (
          !wounds &&
          !text &&
          (text === undefined ||
            (interior && shaderBudget(scene).due("background")))
        )
          return false;
        if (!wounds) {
          wounds = createShipWoundLayer(scene, view.root, doc, catalog, {
            view: interior ? "deck" : "flight",
            hide: createHiddenPieces(view.root),
            outside: systems.outside,
            closed: (draw) => handle.withHullClosed(draw),
          });
          // The first damage of a whole ship is news.
          if (whole) wounds.set("");
        }
        const scaled = flightScale.before(text),
          changed = wounds.set(text);
        controls.wreck = wounds.shown().ended;
        flightScale.after(!!controls.wreck);
        return changed || scaled;
      },
      setName(name) {
        if (name === painted) return false;
        view.setName((painted = name));
        return true;
      },
      async prepareRooms(nextJson, nextFurnishings, pause, cabin) {
        const next = readBinding(nextJson),
          known = next && sharedShipPrefab(next.document, String(next.catalog));
        if (
          !structureDoors ||
          !view.prepareRooms ||
          !known ||
          next.catalog !== binding.catalog ||
          known.id !== doc.id ||
          known.theme !== doc.theme
        )
          return undefined;
        const rooms = await view.prepareRooms(
          known,
          installationsOf(next),
          readFurnishingOverrides(nextFurnishings),
          pause,
        );
        light(rooms.meshes);
        cabin?.(rooms.meshes);
        // Babylon gives a lamp to its meshes only when it is in the picture.
        for (const lamp of rooms.lamps)
          for (const { lightSources } of lamp.includedOnlyMeshes)
            if (!lightSources.includes(lamp)) lightSources.push(lamp);
        // The room and its lights are ready. A busy scene can spend every
        // frame's shader allowance before the visitor gets a turn (#3023).
        // Bound only the optional warm-up. The normal draw can finish it.
        const warmUntil = performance.now() + 1000;
        await buildShadersAhead(
          rooms.meshes,
          pause,
          () => !disposed && performance.now() < warmUntil,
        );
        return {
          drop: rooms.drop,
          show() {
            if (disposed) return rooms.drop();
            doc = known;
            const shown = interior ? "deck" : "flight",
              open = new Map(doors.doors().map((d) => [d.id, d.open]));
            systems.restore();
            wounds?.dispose();
            wounds = undefined;
            doors.dispose();
            panels.dispose();
            rooms.show();
            if (painted) view.setName(painted);
            doors = structureDoors(scene, view.root, doc, catalog, {
              view: shown,
              open,
              controls,
            });
            panels = createPanels();
            panels.setView(shown);
            systems = systemsOf();
            adapt();
            lightDrives();
            handle.setWounds?.(woundText);
          },
        };
      },
      darkRooms: () => controls.darkRooms ?? 0,
      unlitRooms: () => controls.unlit ?? 0,
      setFlightScale(pixelsPerMetre) {
        scale = pixelsPerMetre;
        return flightScale.update(pixelsPerMetre);
      },
      setDormant(dormant) {
        // The render target belongs to the scene, outside the disabled ship tree.
        if (!setGlowLayerEnabled(scene, glow, !dormant)) return;
        notifySceneViewTransition(
          scene,
          dormant ? "view:dormant" : "view:active",
        );
      },
      warmInactiveBank(budget = 2) {
        if (disposed || scene.isDisposed || !shipRoot.isEnabled()) return false;
        const prewarmer = getWebGPUPipelinePrewarm(scene);
        const targetRev = prewarmer?.targetRevision() ?? -1;
        if (targetRev !== lastPipelineTargetRevision) {
          lastPipelineTargetRevision = targetRev;
          warmedPipelineMeshes = new WeakSet<AbstractMesh>();
          warmBank = undefined;
        }
        if (!warmBank) {
          const warmQueue: AbstractMesh[] = [];
          const proxies = glowBatches.proxies;
          const children = view.root.getChildMeshes();
          for (let i = 0; i < children.length; i++) {
            const mesh = children[i];
            if (
              hasDisabledAncestorUnderView(mesh) &&
              mesh.isVisible &&
              mesh.visibility > 0 &&
              mesh.getTotalVertices() > 0 &&
              !mesh.metadata?.drivePalette &&
              !proxies.includes(mesh as Mesh) &&
              (!warmedMeshes.has(mesh) ||
                (!!prewarmer?.supported && !warmedPipelineMeshes.has(mesh)))
            )
              warmQueue.push(mesh);
          }
          warmBank = bankWarmup(
            interior && prewarmer?.supported
              ? firstFinishes(warmQueue)
              : warmQueue,
            (mesh) => {
              if (mesh.isDisposed()) return true;
              // A door batch with no boards still has its instance buffers.
              // Babylon would compile a non-instanced variant it never draws.
              if (
                !mesh.hasThinInstances &&
                mesh.isVerticesDataPresent("world0")
              )
                return true;
              // The deck has already drawn with its room lights. Checking that
              // same paint after switching them off builds an unused variant.
              if (
                !interior &&
                cabinReceiver(mesh) &&
                mesh.subMeshes?.length &&
                mesh.subMeshes.every((sub) => sub.effect?.isReady())
              )
                return true;
              if (!warmedMeshes.has(mesh) && !mesh.isReady(true)) return false;
              warmedMeshes.add(mesh);
              if (prewarmer?.supported && !warmedPipelineMeshes.has(mesh)) {
                enqueueWebGPUPipelinePrewarm(scene, mesh, "ship-bank");
                warmedPipelineMeshes.add(mesh);
              }
              return true;
            },
          );
        }
        return warmBank(budget);
      },
      meshesOf: (side) => view.meshesOf?.(side) ?? [],
      withHullClosed: (draw) =>
        view.withHullClosed ? view.withHullClosed(draw) : draw(),
      setInterior(next) {
        const enabled = shipRoot.isEnabled();
        if (next === interior && enabled === hierarchyEnabled) return;
        hierarchyEnabled = enabled;
        interior = next;
        view.setView(next ? "deck" : "flight");
        doors.setView(next ? "deck" : "flight");
        covers.setView(next ? "deck" : "flight");
        wounds?.setView(next ? "deck" : "flight");
        panels.setView(next ? "deck" : "flight");
        bow?.setInside(next);
        adapt();
        notifySceneViewTransition(scene, next ? "view:deck" : "view:flight");
        logMetrics();
      },
      metrics: () => view.metrics(),
      updateDoors(input) {
        doors.update(input);
        bow?.update(input.actors, input.dt);
      },
      ...(bow && { setBowDoor: bow.setStands }),
      updatePanels: (lights, nowMs) => panels.update(lights, nowMs),
      glowMasks: () => glowBatches.proxies,
      holdGlowMasks: (on) => glowBatches.holdExact(on),
      setRoomCover(mesh) {
        if (roomCover === mesh || disposed) return;
        roomCover = mesh;
        setOccluders();
      },
      setFittings(shown) {
        // One access profile has no plain interior leaves; its housings are ordinary batches.
        (doors as Partial<Pick<PrefabDoors, "setShown">>).setShown?.(shown);
        panels.setShown(shown);
      },
      activeMounts(ids, headings, kicks) {
        controls.activeMounts = ids;
        controls.mountKicks = kicks;
        controls.mountHeadings = headings;
      },
      updateExhaust(actuators, nowMs, redline = false) {
        controls.redline = redline || controls.state === "overload";
        // An engine without power, or in a wreck, has no flame, whatever the last row says.
        if (controls.state === "off") actuators = [];
        const jets = exhaustBuffer
          ? exhaustBuffer.update(actuators, view.mapExhaust)
          : (() => {
              const raw = prefabExhaustJets(doc, catalog, actuators);
              return view.mapExhaust?.(raw) ?? raw;
            })();
        thrustByMount.clear();
        for (const jet of jets) {
          if (!Number.isFinite(jet.throttle)) continue;
          const index = jet.id.indexOf("#");
          const mount = index < 0 ? jet.id : jet.id.slice(0, index);
          if (jet.throttle > (thrustByMount.get(mount) ?? 0))
            thrustByMount.set(mount, jet.throttle);
        }
        for (const drive of drives) {
          drive.signals.load = thrustByMount.get(drive.source) ?? 0;
          drive.signals.overheated =
            !!controls.redline && drive.signals.load > 0;
        }
        exhaust.update(jets, nowMs, controls.redline, controls.dark);
        // Review diagnostics: lit jet count on the canvas (changes only when the count changes).
        const litCount =
          typeof exhaust.litCount === "function"
            ? exhaust.litCount()
            : exhaust.lit().length;
        if (litCount !== lastLitCount) {
          lastLitCount = litCount;
          const canvas = scene.getEngine().getRenderingCanvas();
          const lit = String(litCount);
          if (canvas && canvas.dataset.exhaustLit !== lit)
            canvas.dataset.exhaustLit = lit;
        }
      },
      exhaust: () => exhaust.lit(),
      doors: () => doors.doors(),
      dispose,
    };
    // Diagnostics hook (review harnesses read mesh-origin metrics from the ship frame).
    shipRoot.metadata = { ...shipRoot.metadata, prefabView: handle };
    return handle;
  } catch (error) {
    dispose();
    throw error;
  }
}
