import { answersPing } from "../sensor-ping/answers";
import { qualityOf } from "../quality-presets";
import { appearFades, canAppear } from "../appear-fade";
import { lateFiles } from "../late-files";
import { proxySurface } from "./hull-proxy";
import { createFlightMotion, seenFieldSpeed } from "../flight-motion";
import { formationBank, farShipSamples } from "./compact-exterior";
import { buildWhenQuiet } from "../shader-keeping";
import { loadDeferredExterior } from "./deferred-exteriors";
import { createDoorFields } from "./door-fields";
import {
  isWayfarerHullAccessProfile,
  HULL_ACCESS_DOORS,
} from "@sidereal/content/hull-access-profile";
/**
 * Other players' ships in flight view: exterior only, dynamic LOD, shared GPU geometry.
 *
 * Wiki `Architecture/Visibility and Interest Management`:
 * - hard rule 5: every authorised, perceived ship is represented; the last LOD tier is a marker;
 * - hard rule 6: other ships never render interiors (the prototype is built with
 *   `exteriorOnly`, from the published developer prefab named by the server, never from a
 *   remote instance document);
 * - hard rule 7: dynamic LOD by projected size with hysteresis (presentation-lod.ts).
 *
 * One prototype per published exterior (blueprint pin): its batched exterior meshes and a
 * low-poly hull proxy are hidden sources; every remote ship is a set of Babylon instances of them,
 * so N ships of one hull cost one draw call per batch material. Presentation only: positions come
 * from the accepted shared-world store and nothing is written back.
 */
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import "@babylonjs/core/Meshes/instancedMesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { prefabById, publishedPrefab } from "@sidereal/content/prefabs";
import {
  defaultPrefabComponentCatalog,
  prefabComponentCatalogAt,
} from "@sidereal/content/ship-prefab-catalog";
import { SHIP_BUILD_CATALOG_REVISION } from "@sidereal/content/ship-components-source";
import {
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  applyExteriorSwaps,
  exteriorSwapsOf,
  prefabIdOfExterior,
} from "@sidereal/sim/ship-exterior";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { renderRootMeshes, waitForRenderRoot } from "../mesh-readiness";
import { shaderBudget } from "../shader-budget";
import {
  backgroundPrepRemainingMs,
  chargeBackgroundPrep,
  isStationBuilding,
} from "../station/build-budget";
import {
  enqueueWebGPUPipelinePrewarm,
  prepareDrawsAhead,
} from "../webgpu-pipeline-prewarm";
import { setMeshRole } from "../mesh-roles";
import { moldedLightRig } from "../molded-plastic";
import {
  assignShipTiers,
  projectedRadiusPx,
  SHIP_LOD,
  type ShipLodTier,
} from "../presentation-lod";
import {
  createShipExhaust,
  enginePoints,
  jetsFromLayout,
  prefabNozzleLayout,
  type ExhaustJet,
  type ShipExhaust,
} from "./exhaust";
import { dyingLight } from "./dying-light";
import { createRemoteDarkness } from "./remote-dark";
import { createShipCovers, type ShipCovers } from "./ship-covers";
import type { ShipWounds } from "@sidereal/sim/ship-wounds";
import {
  createShipWoundLayer,
  prepareShipWounds,
  type ShipWoundLayer,
} from "./ship-wounds";
import { advanceDark } from "./running-dark";
import { createPrefabShipView } from "./ship-view";
import { engineLight, usesShipStructure } from "../structure/switch";
import {
  createFederationFleetAccessDoors,
  isFederationFleet,
  usesFleetAccessDoors,
} from "./federation-fleet-access";
import { createExteriorPanelLibrary } from "./logic-panels";
import { ownName } from "./name-boards";
import type { ShipAccessDoorPiece } from "@sidereal/content/ship-access-doors";
import {
  WAYFARER_ACCESS_DOORS,
  isWayfarerAccessProfile,
} from "@sidereal/content/wayfarer-access-profile";
import {
  accessDoorPlacements,
  loadAuthoredAccessDoors,
} from "./authored-access-doors";
import { createPrefabDoors, prefabDoorSpecs, type DoorUpdate } from "./doors";

/** Direct-light share of prefab hull plastic in the game (prefab-ship-presentation.ts). */
const REMOTE_SHIP_DIRECT = 0.6;
/** Hull radius used before a prototype has loaded or for an unpublished hull (m). */
const DEFAULT_RADIUS_M = 8;

export interface RemoteShipSnapshot {
  epoch: number;
  /** Scenery is drawn like a ship, but cannot be picked. */
  shipMotion: readonly { shipId: string; scenery?: boolean }[];
  shipDescription: readonly {
    shipId: string;
    publishedExteriorAssetId: string;
    appearanceRevision: bigint;
    displayName?: string;
  }[];
}
/** The accepted shared-world store (packages/net SharedWorldStore). */
export interface RemoteShipStore {
  getSnapshot(): RemoteShipSnapshot;
  subscribeTable(
    table: "shipMotion" | "shipDescription" | "admission",
    listener: () => void,
  ): () => void;
  sampleShip(
    id: string,
    atMs?: number,
    delayMs?: number,
  ):
    | {
        x: number;
        y: number;
        heading: number;
        vx?: number;
        vy?: number;
        systemId?: string;
        serverTick?: bigint;
      }
    | undefined;
}

export interface ResolvedExterior {
  /** Prototype cache key: the published exterior and the prefab revision actually drawn. */
  key: string;
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
  /** False when the outside of the pinned revision is not the one drawn (legacy live pins). */
  exact: boolean;
}

/** The published developer prefab for a server-named exterior (client-bundled content). */
export function resolvePublishedExterior(
  assetId: string,
  revision: bigint,
): ResolvedExterior | undefined {
  const prefabId = prefabIdOfExterior(assetId);
  if (!prefabId) return undefined;
  const known = publishedPrefab(prefabId, revision);
  // An outside that changed since is drawn as the design looks today.
  const baseDoc = known ?? prefabById(prefabId, revision);
  if (!baseDoc) return undefined;
  if (isFederationFleet(baseDoc) && !known) return undefined;
  const swaps = exteriorSwapsOf(assetId);
  const doc = swaps ? applyExteriorSwaps(baseDoc, swaps) : baseDoc;
  return {
    key: `${assetId}@r${baseDoc.revision}`,
    doc,
    // A published swap can name a part newer than the original prefab.
    catalog: swaps
      ? prefabComponentCatalogAt(SHIP_BUILD_CATALOG_REVISION)
      : defaultPrefabComponentCatalog(),
    exact: !!known,
  };
}

interface SourcePart {
  mesh: Mesh;
  position: Vector3;
  rotation: Quaternion;
  scaling: Vector3;
}
interface ExteriorMotion {
  lostMounts?: (ids: readonly string[]) => boolean;
  activeMounts?: (
    active: ReadonlySet<string>,
    headings: ReadonlyMap<string, number>,
    kicks?: ReadonlyMap<string, number>,
  ) => void;
  updateMotion?: (
    dt: number,
    px: number,
    level: "full" | "proxy" | "hidden",
    /** A wreck: its machines stand still. */
    dead?: boolean,
    /** Outside the camera frustum: skip shared vertex-buffer uploads until visible. */
    offscreen?: boolean,
  ) => void;
  /** The glass of a fighter that stands near, and the hatch that it opens with. */
  hood?: () => { door?: string; pose(open: number): void } | undefined;
}
export interface RemoteExteriorPrototype {
  /** Files that did not arrive: it is drawn without them. */
  readonly missing?: readonly string[];
  /** Immutable public template access slots; never a remote instance document. */
  readonly nativeAccess?: ResolvedExterior;
  prepareProxy?: () => boolean;
  hasShell?: () => boolean;
  readonly key: string;
  readonly exact: boolean;
  /** Plan radius of the hull around the ship pivot (m). */
  readonly radius: number;
  /** Hidden source meshes (exterior batches and the proxy); lighting binds to these. */
  readonly sources: readonly Mesh[];
  /** Hull theme (exhaust colour) and nozzle geometry keyed by flight source id (exhaust.ts). */
  readonly theme: ShipPrefabDocumentV1["theme"];
  /** Light of its engines, when it is not the usual blue. */
  readonly plume?: Color3;
  readonly mapExhaust?: (jets: ExhaustJet[]) => ExhaustJet[];
  readonly nozzles: readonly Omit<ExhaustJet, "throttle">[];
  readonly metrics: {
    exteriorMeshes: number;
    exteriorTriangles: number;
    proxyTriangles: number;
  };
  /** Shared immutable native demand; consumer revocation never cancels a peer bank. */
  ensureFull?: () => Promise<boolean>;
  fullReady?: () => boolean;
  /** Do not spend a preparation turn on a load in progress or in retry backoff. */
  canStartFull?: (now: number) => boolean;
  settleFull?: () => Promise<unknown>;
  instantiate(
    parent: TransformNode,
    shipId: string,
  ): ExteriorMotion & {
    full: TransformNode;
    proxy: TransformNode;
    /** Allocate the expensive native instances only when selected for full detail. */
    prepareFull?: (px?: number) => void;
    releaseFull?: () => void;
    /** A name of its own on the hull; undefined for the design's. */
    setName?: (name: string | undefined) => void;
  };
  dispose(): void;
}

function triangles(mesh: Mesh) {
  return (mesh.getTotalIndices() || 0) / 3;
}

/** Low-poly hull proxy (LOD S3): every volume outline extruded to its height, 4 m panels. */
export function buildProxy(
  scene: Scene,
  doc: ShipPrefabDocumentV1,
  frame: TransformNode,
  name: string,
  catalog = defaultPrefabComponentCatalog(),
): Mesh[] {
  const surface = proxySurface(doc, catalog);
  if (!surface) return [];
  const mesh = new Mesh(name + ":proxy:hull", scene);
  const data = new VertexData();
  Object.assign(data, surface);
  data.applyToMesh(mesh);
  mesh.hasVertexAlpha = false;
  mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
  mesh.parent = frame;
  const paint = new PBRMaterial("proxy-paint", scene);
  paint.metallic = 0.24;
  paint.roughness = 0.62;
  mesh.material = paint;
  mesh.onDisposeObservable.addOnce(() => paint.dispose());
  setMeshRole(mesh, "remote");
  return [mesh];
}

/** Build one exterior prototype: never deck geometry, interior modules, furniture or lights. */
export async function loadRemoteExteriorPrototype(
  scene: Scene,
  resolved: ResolvedExterior,
  options: {
    standinComponents?: boolean;
    accessResolver?: (piece: ShipAccessDoorPiece) => Promise<Uint8Array>;
  } = {},
): Promise<RemoteExteriorPrototype> {
  if (isFederationFleet(resolved.doc) && !resolved.exact)
    throw Error("Fleet exterior requires its exact published revision");
  const root = canAppear(
    new TransformNode(`remote-exterior:${resolved.key}`, scene),
  );
  // Source assembly spans asynchronous asset loads. Never render partial
  // prototypes at the camera origin while the actual ships show markers.
  root.setEnabled(false);
  const missing: string[] = [];
  const view = await createPrefabShipView(scene, resolved.doc, {
    onMissing: (url) => missing.push(url),
    catalog: resolved.catalog,
    view: "flight",
    exteriorOnly: true,
    parent: root,
    standinComponents: options.standinComponents,
    accessResolver: options.accessResolver,
    externalDoorLeaves: true,
  }).catch((error) => {
    root.dispose();
    throw error;
  });
  // No await below: hide every source before another frame can observe it.
  root.setEnabled(true);
  const frame = view.root
    .getChildren()
    .find((n) => n.name.endsWith(":prefab-frame")) as TransformNode | undefined;
  const exterior = view.root
    .getChildMeshes(false)
    .filter(
      (m): m is Mesh =>
        m instanceof Mesh &&
        m.isEnabled() &&
        m.getTotalVertices() > 0 &&
        !m.hasThinInstances,
    );
  const proxy = frame
    ? buildProxy(
        scene,
        resolved.doc,
        frame,
        `remote-exterior:${resolved.key}`,
        resolved.catalog,
      )
    : [];
  root.computeWorldMatrix(true);
  const part = (mesh: Mesh): SourcePart => {
    const position = new Vector3(),
      rotation = new Quaternion(),
      scaling = new Vector3();
    mesh.computeWorldMatrix(true).decompose(scaling, rotation, position);
    mesh.isVisible = false;
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    return { mesh, position, rotation, scaling };
  };
  const fullParts = exterior.map(part);
  const proxyParts = proxy.map(part);
  // Same finish as the own prefab hull: plastic takes a share of the key light.
  for (const mesh of [...exterior, ...proxy])
    if (mesh.material instanceof PBRMaterial) {
      mesh.material.directIntensity = REMOTE_SHIP_DIRECT;
      // A newly promoted source must wait for its actual light-slot shader;
      // an old effect may expect a different LightN uniform-buffer layout.
      mesh.material.allowShaderHotSwapping = false;
    }
  const sources = [...exterior, ...proxy];
  moldedLightRig(scene).include(sources);
  const bounds = root.getHierarchyBoundingVectors(true);
  const radius = Math.max(
    DEFAULT_RADIUS_M / 4,
    Math.hypot(
      Math.max(Math.abs(bounds.min.x), Math.abs(bounds.max.x)),
      Math.max(Math.abs(bounds.min.z), Math.abs(bounds.max.z)),
    ) || DEFAULT_RADIUS_M,
  );
  let disposed = false;
  const instanceParts = (
    parts: SourcePart[],
    parent: TransformNode,
    shipId: string,
  ) => {
    for (const p of parts) {
      const mesh: InstancedMesh = p.mesh.createInstance(
        `remote-ship-${shipId}--${p.mesh.name}`,
      );
      mesh.parent = parent;
      mesh.position.copyFrom(p.position);
      mesh.rotationQuaternion = p.rotation.clone();
      mesh.scaling.copyFrom(p.scaling);
      mesh.isVisible = true;
      mesh.isPickable = false;
      mesh.metadata = {
        ...(p.mesh.metadata?.orbitalJoint ? p.mesh.metadata : undefined),
        role: "remote",
        remoteShipId: shipId,
        publishedExterior: resolved.key,
      };
    }
  };
  let nozzles: Omit<ExhaustJet, "throttle">[] = [];
  try {
    nozzles = prefabNozzleLayout(resolved.doc, resolved.catalog);
  } catch (error) {
    console.warn("remote ship exhaust layout unavailable", error);
  }
  const bank = formationBank(
    root,
    () => fullParts,
    part,
    instanceParts,
    proxy[0],
    enginePoints(scene, resolved.doc, nozzles, view.mapExhaust),
  );
  return {
    missing,
    nativeAccess: resolved,
    prepareProxy: bank.prepareProxy,
    hasShell: bank.hasShell,
    key: resolved.key,
    exact: resolved.exact,
    radius,
    get sources() {
      return bank.sources.length ? [...sources, ...bank.sources] : sources;
    },
    theme: resolved.doc.theme,
    plume: engineLight(scene, resolved.doc),
    nozzles,
    mapExhaust: view.mapExhaust,
    metrics: {
      exteriorMeshes: exterior.length,
      exteriorTriangles: exterior.reduce((n, m) => n + triangles(m), 0),
      proxyTriangles: proxy.reduce((n, m) => n + triangles(m), 0),
    },
    instantiate(parent, shipId) {
      if (disposed) throw Error("Remote exterior prototype disposed");
      const full = new TransformNode(`remote-ship-${shipId}:full`, scene);
      const coarse = new TransformNode(`remote-ship-${shipId}:proxy`, scene);
      full.parent = parent;
      coarse.parent = parent;
      instanceParts(proxyParts, coarse, shipId);
      return { full, proxy: coarse, ...bank.instance(full, shipId, coarse) };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      bank.dispose();
      view.dispose();
      root.dispose();
    },
  };
}

/** Flat chevron pointing along ship forward (render -Z), unit size; LOD S5 marker. */
function createMarkerSource(scene: Scene): Mesh {
  const mesh = new Mesh("remote-ship-marker-source", scene);
  const vd = new VertexData();
  vd.positions = [0, 0, -0.6, 0.45, 0, 0.45, 0, 0, 0.15, -0.45, 0, 0.45];
  vd.indices = [0, 2, 1, 0, 3, 2];
  vd.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0];
  vd.applyToMesh(mesh, false);
  const material = new StandardMaterial("remote-ship-marker", scene);
  material.disableLighting = true;
  material.emissiveColor = new Color3(0.45, 0.85, 1);
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.backFaceCulling = false;
  mesh.material = material;
  mesh.isVisible = false;
  mesh.isPickable = false;
  setMeshRole(mesh, "effect");
  return mesh;
}

interface ExteriorAccessHandle {
  doors?(): readonly { id: string; open: number }[];
  setView(view: "deck" | "flight"): void;
  update(
    input: DoorUpdate,
    deck?: import("../structure/doorway").EntryDeck,
  ): void;
  dispose(): void;
}
async function createExteriorAccess(
  scene: Scene,
  root: TransformNode,
  resolved: ResolvedExterior,
  resolver?: (piece: ShipAccessDoorPiece) => Promise<Uint8Array>,
): Promise<ExteriorAccessHandle> {
  if (usesShipStructure(scene, resolved.doc)) {
    const { exteriorDoorPlan, createStructureDoors } =
      await import("../structure/doors");
    const { doc, catalog } = resolved;
    const exteriorPlan = exteriorDoorPlan(doc, catalog);
    // Never publish half an access assembly. Separate deriving the hull
    // from creating the materials and instances, including during startup.
    if (typeof requestAnimationFrame === "function")
      await new Promise<void>((done) => requestAnimationFrame(() => done()));
    if (root.isDisposed() || scene.isDisposed)
      throw new Error("Remote exterior access cancelled");
    return createStructureDoors(scene, root, doc, catalog, {
      exteriorOnly: true,
      exteriorPlan,
    });
  }
  if (
    isFederationFleet(resolved.doc) ||
    (resolver && resolved.exact && usesFleetAccessDoors(resolved.doc))
  ) {
    if (!resolver) throw Error("Fleet exterior access requires pinned bytes");
    return createFederationFleetAccessDoors(
      scene,
      root,
      resolved.doc,
      resolved.catalog,
      resolver,
      { exteriorOnly: true },
    );
  }
  if (
    isWayfarerAccessProfile(resolved.doc) ||
    isWayfarerHullAccessProfile(resolved.doc)
  ) {
    if (!resolver)
      throw Error("Native Wayfarer exterior access requires pinned bytes");
    const native = await loadAuthoredAccessDoors(
      scene,
      root,
      accessDoorPlacements(prefabDoorSpecs(resolved.doc, resolved.catalog)),
      {
        pack: isWayfarerHullAccessProfile(resolved.doc)
          ? HULL_ACCESS_DOORS
          : WAYFARER_ACCESS_DOORS,
        fetchBytes: resolver,
        instanceMeshes: true,
      },
    );
    const fields = isWayfarerHullAccessProfile(resolved.doc)
      ? createDoorFields(
          scene,
          root,
          accessDoorPlacements(prefabDoorSpecs(resolved.doc, resolved.catalog)),
          HULL_ACCESS_DOORS,
        )
      : undefined;
    return {
      setView: () => native.setEnabled(true),
      update: (input) => {
        native.update(
          input.logic === undefined
            ? undefined
            : new Map([...input.logic].map(([id, open]) => [id, { open }])),
          input.dt,
        );
        fields?.update(native.states(), input.fields);
      },
      dispose() {
        native.dispose();
        fields?.dispose();
      },
    };
  }
  return createPrefabDoors(
    scene,
    root,
    resolved.doc,
    resolved.catalog,
    resolved.doc.theme,
    true,
    new Set(),
    true,
  );
}
/** Where a ship is by now that went on as it did when it was last seen. */
function flownOn(pose: NonNullable<Entry["pose"]>, nowMs: number) {
  const s = Math.max(0, nowMs - pose.ms) / 1000;
  return {
    x: pose.x + pose.vx * s,
    y: pose.y + pose.vy * s,
    heading: pose.heading,
  };
}
function moved(
  last: Entry["pose"],
  { x, y, heading }: { x: number; y: number; heading: number },
  ms: number,
  held: boolean,
): NonNullable<Entry["pose"]> {
  const s = last ? (ms - last.ms) / 1000 : 0,
    pose = last ?? { x, y, heading, vx: 0, vy: 0, ms, held };
  // Smoothed, as single pictures come unevenly. Not over a pause: the ship was somewhere else.
  if (s > 0) {
    const k = s > 0.5 ? 1 : 0.3,
      slow = s > 0.5 ? 0 : 1;
    pose.vx += (((x - pose.x) / s) * slow - pose.vx) * k;
    pose.vy += (((y - pose.y) / s) * slow - pose.vy) * k;
  }
  return Object.assign(pose, { x, y, heading, ms, held });
}
/** The hood of a fighter follows its hatch. */
function poseHood({ hood, access }: Entry) {
  const own = hood?.();
  if (own && access?.doors)
    own.pose(access.doors().find(({ id }) => id === own.door)?.open ?? 0);
}
interface Entry extends ExteriorMotion {
  flight?: ReturnType<typeof createFlightMotion>;
  displayed?: { x: number; y: number; heading: number };
  /** The latest place, and the field speed it was reached with. */
  observed?: {
    x: number;
    y: number;
    heading: number;
    tick: bigint;
    transitSpeed?: number;
  };
  pinLifetime?: AbortController;
  /** Only a design from this ship's current public description may be staged. */
  design?: ResolvedExterior;
  accessCompletion?: Promise<void>;
  accessRoot?: TransformNode;
  accessNeedsSync?: boolean;
  prepareFull?: (px?: number) => void;
  releaseFull?: () => void;
  setName?: (name: string | undefined) => void;
  /** What its player called it, where that is not the design's name. */
  name?: string;
  lastFullAt?: number;
  detailed?: boolean;
  rankedTier?: ShipLodTier;
  offscreen?: boolean;
  extendedShell?: boolean;
  access?: ExteriorAccessHandle;
  panels?: ReturnType<ReturnType<typeof createExteriorPanelLibrary>["attach"]>;
  accessToken?: object;
  accessPending?: boolean;
  accessUnavailable?: boolean;
  accessFailures?: number;
  accessRetryAt?: number;
  shipId: string;
  root: TransformNode;
  /** Prototype key this entry wants, or undefined for an unpublished hull (marker only). */
  key?: string;
  prototype?: RemoteExteriorPrototype;
  full?: TransformNode;
  proxy?: TransformNode;
  marker: InstancedMesh;
  /** The one of the three that shows, or that takes the place of another. */
  model?: "full" | "proxy" | "marker";
  /** It has been in the picture. */
  met?: boolean;
  /** Out of sight, and drawn only until it has faded. Nobody can find it any more. */
  leaving?: boolean;
  /** Where it was drawn last, and how fast it went (m/s). */
  pose?: {
    x: number;
    y: number;
    heading: number;
    vx: number;
    vy: number;
    ms: number;
    /** On a pad, at a collar or on its way through a jump: it comes and goes without a fade. */
    held: boolean;
  };
  tier?: ShipLodTier;
  /** Plumes and RCS puffs from `visible_ship_exhaust` (created when a jet first fires). */
  exhaust?: ShipExhaust;
  /** How far this ship has gone dark, 0 to 1. Undefined until it is seen with a hull. */
  dark?: number;
  /** Its lamps are out and its windows shut. */
  covered?: boolean;
  /** What is fitted over its outside parts. Built the first time that it is near. */
  covers?: ShipCovers;
  wounds?: ShipWoundLayer;
  /** What the layer was told last. */
  toldWounds?: string;
  /** It was seen without any, so the first ones are news. */
  whole?: boolean;
  /** Since when it is shown whole and near by. */
  wholeAt?: number;
  /** Its engines, lamps and windows go out when it is lost or has no power. */
  light?: ReturnType<typeof dyingLight>;
  lit?: boolean;
}

/** A ship has been in the picture for so long before the shaders of its wounds are built. */
const SETTLED_MS = 1000;
const NO_JETS: ReadonlyMap<string, number> = new Map();
/** The last row of a ship may still say that it pushes. No light, no flame, and none where no engine is. */
function livingJets(
  jets = NO_JETS,
  harm: ShipWounds | undefined,
  unlit: boolean,
) {
  if (unlit) return NO_JETS;
  if (!harm?.lost.length || !jets.size) return jets;
  const gone = new Set(harm.lost.map((id) => `mount-${id}`));
  return new Map(
    [...jets].filter(([nozzle]) => !gone.has(nozzle.split("#")[0]!)),
  );
}

/** Smaller than this radius on the screen, pixels, nobody sees what a ship is made of. */
const FAR_SHELL_PX = 12,
  /** Between two designs, so that a whole fleet in view does not stop the picture. */
  FAR_SHELL_MS = 400;

export interface RemoteShipExteriorsOptions {
  accessResolver?: (piece: ShipAccessDoorPiece) => Promise<Uint8Array>;
  localShipId: () => string | undefined;
  warmShipId?: () => string | undefined;
  entryDeck?: (
    shipId: string,
  ) => import("../structure/doorway").EntryDeck | undefined;
  exteriorLogic?: () => ReadonlyMap<
    string,
    {
      doors: ReadonlyMap<string, boolean>;
      fields?: ReadonlySet<string>;
      panels: ReadonlyMap<string, { state: string; light: string }>;
    }
  >;
  /** `visible_ship_covers`: the kinds of covers on each ship. */
  covers?: () => ReadonlyMap<string, string>;
  /** `visible_ship_wounds`: holes and lost outside parts of each ship. */
  wounds?: () => ReadonlyMap<string, string>;
  /** Covers came or went. */
  onCoversChanged?: () => void;
  resolve?: typeof resolvePublishedExterior;
  load?: (
    scene: Scene,
    resolved: ResolvedExterior,
  ) => Promise<RemoteExteriorPrototype>;
  fullDetailBudget?: number;
  /** The game calls prepareNearest from the shared arrival rotation. */
  stagePrototypes?: boolean;
  /** Single-view gameplay. Keep the size-only policy for multi-view and export scenes. */
  viewDependentDetail?: boolean;
  onError?: (error: unknown) => void;
  /** Ships nobody can see now: they are in the light of a jump gate. */
  hidden?: (shipId: string) => boolean;
  /** Draws a ship long that is about to jump or lands; `x` and `z` are its place in the scene. Then it puts
   * the root there itself and says so. */
  stretch?: (
    shipId: string,
    root: TransformNode,
    pose: { x: number; y: number; heading: number },
    x: number,
    z: number,
    nowMs: number,
  ) => boolean;
  /** Every ship is about to go: the viewer's place in the world is a new one. */
  onLeave?: () => void;
  /** A ship that is out of sight was destroyed here just now: its wreck lies there. */
  destroyed?: (at: { x: number; y: number }, radius: number) => boolean;
  /** How far a ship hangs over the plane that ships fly in, or under it: on a landing pad (m). */
  heightM?: (shipId: string) => number;
}

/**
 * Remote ship presentation keyed by the store's accepted rows. Every perceived ship
 * gets a public root: its exterior at the tier its projected size allows, or a marker
 * while its hull is unpublished or still loading. A ship whose row leaves the store cannot be found from
 * then on; its picture fades out (`../appear-fade`), or goes at once where a fade would tell something wrong.
 * The occupied ship also keeps a hidden public consumer, including its doors,
 * so its first exit never needs to substitute the coarse hull proxy.
 */
export function createRemoteShipExteriors(
  scene: Scene,
  store: RemoteShipStore,
  options: RemoteShipExteriorsOptions,
) {
  const resolve = options.resolve ?? resolvePublishedExterior;
  const load =
    options.load ??
    ((s, r) =>
      loadDeferredExterior(s, r, {
        accessResolver: options.accessResolver,
      }));
  let planes: ReturnType<typeof Frustum.GetPlanes> | undefined;
  const budget = options.fullDetailBudget ?? SHIP_LOD.fullDetailBudget;
  const fades = appearFades(scene);
  const group = canAppear(new TransformNode("remote-ships", scene));
  const markerSource = canAppear(createMarkerSource(scene));
  const panelLibrary = createExteriorPanelLibrary(scene);
  const darkness = createRemoteDarkness(scene);
  prepareShipWounds(scene);
  let farSamples: ReturnType<typeof farShipSamples> | undefined;
  const forgetFarSamples = buildWhenQuiet(
    scene,
    () => (farSamples ??= farShipSamples(scene)).meshes,
  );
  /** Designs whose far version was asked for, and when the next may be. */
  const shellAsked = new WeakSet<RemoteExteriorPrototype>();
  let nextShell = 0;
  markerSource.parent = group;
  // It is only drawn as copies. One from the start: without any, the shader for a single mesh would be built.
  markerSource.createInstance("remote-ship-marker-first").setEnabled(false);
  const prototypes = new Map<
    string,
    Promise<RemoteExteriorPrototype | undefined>
  >();
  const loaded = new Map<string, RemoteExteriorPrototype>();
  const prototypeFailures = new Map<
    string,
    { resolved: ResolvedExterior; count: number; retryAt: number }
  >();
  const entries = new Map<string, Entry>();
  const waiting = new Set<Entry>();
  /** How many of them are leaving. */
  let going = 0;
  const warmWaiters = new Set<() => void>();
  const checkWarmWaiters = () => {
    for (const check of [...warmWaiters]) check();
  };
  const waitForDemand = <T>(
    source: Promise<T>,
    lifetime: AbortController,
    current: () => boolean,
  ) =>
    new Promise<T | undefined>((resolve, reject) => {
      let done = false;
      const finish = (value?: T, error?: unknown) => {
        if (done) return;
        done = true;
        warmWaiters.delete(check);
        lifetime.signal.removeEventListener("abort", check);
        if (error !== undefined) reject(error);
        else resolve(value);
      };
      const check = () => {
        if (!current()) finish();
      };
      warmWaiters.add(check);
      lifetime.signal.addEventListener("abort", check, { once: true });
      check();
      source.then(
        (value) => finish(current() ? value : undefined),
        (error) => finish(undefined, error),
      );
    });
  const remoteCoverMeshes = (meshes: readonly Mesh[]) => {
    for (const { material } of meshes)
      if (material instanceof PBRMaterial) {
        material.directIntensity = REMOTE_SHIP_DIRECT;
        material.allowShaderHotSwapping = false;
      }
    moldedLightRig(scene).include([...meshes]);
    if (scene.getEngine().isWebGPU)
      enqueueWebGPUPipelinePrewarm(scene, meshes, "ship-bank");
  };
  let disposed = false,
    epoch = store.getSnapshot().epoch,
    inexact = 0;

  const release = (entry: Entry) => {
    entry.accessCompletion = undefined;
    entry.accessToken = undefined;
    entry.accessPending = false;
    entry.accessNeedsSync = false;
    entry.accessUnavailable = false;
    entry.accessFailures = 0;
    entry.accessRetryAt = 0;
    entry.access?.dispose();
    entry.panels?.dispose();
    entry.accessRoot?.dispose();
    entry.accessRoot = undefined;
    entry.access = entry.panels = undefined;
    entry.exhaust?.dispose();
    entry.full?.dispose();
    entry.proxy?.dispose();
    entry.rankedTier = undefined;
    entry.extendedShell = false;
    entry.full = entry.proxy = entry.prototype = entry.tier = undefined;
    if (entry.model !== "marker") entry.model = undefined;
    entry.prepareFull = entry.releaseFull = entry.setName = undefined;
    entry.activeMounts = entry.updateMotion = entry.hood = undefined;
    entry.lastFullAt = undefined;
    entry.detailed = false;
    entry.exhaust = undefined;
    entry.dark = entry.covered = undefined;
    entry.covers?.dispose();
    entry.covers = undefined;
    entry.lostMounts = undefined;
    entry.wounds?.dispose();
    entry.wounds = undefined;
    entry.whole = entry.light = entry.lit = entry.wholeAt = undefined;
  };
  const destroy = (id: string) => {
    const entry = entries.get(id);
    if (!entry) return;
    entries.delete(id);
    waiting.delete(entry);
    if (entry.leaving) going--;
    entry.pinLifetime?.abort();
    release(entry);
    entry.root.dispose();
  };
  const leave = (id: string) => {
    const entry = entries.get(id)!;
    if (entry.leaving) return;
    if (
      !fades ||
      fades.still ||
      !entry.root.isEnabled() ||
      !entry.pose ||
      entry.pose.held
    )
      return destroy(id);
    waiting.delete(entry);
    entry.leaving = true;
    going++;
    fades.leave(entry.root, () => destroy(id));
  };
  /** One of its three models, and with two of them in turn both for a moment. */
  const show = (entry: Entry, name: "full" | "proxy" | "marker") => {
    const from = entry.model && entry[entry.model],
      to = entry[name];
    if (!to || (name === entry.model && to.isEnabled(false))) return;
    const others = (["full", "proxy", "marker"] as const).flatMap((other) =>
      other === name ? [] : (entry[other] ?? []),
    );
    if (from && from !== to && fades && !fades.still && !entry.offscreen) {
      // A third one waits until the two are through.
      if (fades.leaving(from) || (fades.fades(from) && !fades.leaving(to)))
        return;
      to.setEnabled(true);
      fades.swap(from, to, () => from.setEnabled(false));
    } else
      for (const other of others) {
        fades?.drop(other);
        other.setEnabled(false);
      }
    to.setEnabled(true);
    entry.model = name;
  };
  const requestAccess = (entry: Entry) => {
    const prototype = entry.prototype,
      full = entry.full;
    if (
      !prototype?.nativeAccess ||
      (prototype.fullReady && !prototype.fullReady()) ||
      !full ||
      entry.access ||
      entry.accessPending ||
      Date.now() < (entry.accessRetryAt ?? 0)
    )
      return;
    const token = {};
    entry.accessToken = token;
    entry.accessPending = true;
    const resolved = prototype.nativeAccess;
    const accessRoot = new TransformNode(
      `remote-ship-${entry.shipId}:access`,
      scene,
    );
    accessRoot.parent = full;
    accessRoot.setEnabled(true);
    entry.accessRoot = accessRoot;
    let cancel!: () => void;
    const cancelled = new Promise<void>((resolve) => {
      cancel = resolve;
    });
    const cancelObserver = accessRoot.onDisposeObservable.add(() => cancel());
    const work = createExteriorAccess(
      scene,
      accessRoot,
      resolved,
      options.accessResolver,
    )
      .then((access) => {
        if (
          disposed ||
          entry.accessToken !== token ||
          entries.get(entry.shipId) !== entry
        ) {
          access.dispose();
          accessRoot.dispose();
          return;
        }
        entry.access = access;
        entry.accessNeedsSync = true;
        entry.accessPending = false;
        entry.accessUnavailable = false;
        entry.accessFailures = 0;
        access.setView("flight");
        entry.panels = panelLibrary.attach(
          full,
          resolved.doc,
          resolved.catalog,
        );
        moldedLightRig(scene).include(full.getChildMeshes());
        for (const mesh of full.getChildMeshes())
          if (mesh.material instanceof PBRMaterial)
            mesh.material.allowShaderHotSwapping = false;
        if (scene.getEngine().isWebGPU)
          enqueueWebGPUPipelinePrewarm(
            scene,
            renderRootMeshes(full, true),
            "ship-bank",
          );
      })
      .catch((error) => {
        accessRoot.dispose();
        if (
          !disposed &&
          entry.accessToken === token &&
          entries.get(entry.shipId) === entry
        ) {
          entry.accessRoot = undefined;
          entry.accessPending = false;
          entry.accessUnavailable = true;
          entry.accessFailures = (entry.accessFailures ?? 0) + 1;
          entry.accessRetryAt =
            Date.now() +
            Math.min(30_000, 1000 * 2 ** Math.min(5, entry.accessFailures - 1));
          options.onError?.(error);
        }
      });
    entry.accessCompletion = Promise.race([work, cancelled]).finally(() =>
      accessRoot.onDisposeObservable.remove(cancelObserver),
    );
  };
  const demandFull = (entry: Entry, px?: number) => {
    const prototype = entry.prototype;
    if (prototype?.ensureFull && !prototype.fullReady?.())
      void prototype.ensureFull();
    entry.prepareFull?.(px);
  };
  const prepareWarm = (entry: Entry) => {
    demandFull(entry);
    requestAccess(entry);
    // Root suppression is separate from child readiness. Disabled children
    // cannot be compiled as the cohort that will draw on the first exit.
    for (const node of [entry.full, entry.proxy, entry.marker])
      if (node) {
        fades?.drop(node);
        node.setEnabled(node === entry.full);
      }
    entry.model = entry.full && "full";
  };
  // The own ship can arrive after warmLocal ran under the loading cover.
  // WebGPU already queues this bank in the render loop. WebGL needs the
  // actual exterior copies, including the doors and their panel lights.
  const prepared = new WeakSet<ExteriorAccessHandle>();
  let preparingOutside: ExteriorAccessHandle | undefined;
  const prepareOutside = (entry: Entry) => {
    const { access, full } = entry;
    if (!access || !full || prepared.has(access) || scene.getEngine().isWebGPU)
      return;
    prepared.add(access);
    preparingOutside = access;
    void prepareDrawsAhead(
      scene,
      renderRootMeshes(full),
      () =>
        entry.access === access &&
        !entry.root.isEnabled() &&
        options.localShipId() === entry.shipId,
      "eva",
      "outside",
    ).finally(() => {
      if (preparingOutside === access) preparingOutside = undefined;
    });
  };
  const woundLayerOf = (entry: Entry, { doc, catalog }: ResolvedExterior) =>
    createShipWoundLayer(scene, entry.root, doc, catalog, {
      exteriorOnly: true,
      hide: entry.lostMounts,
    });
  /** Nobody sees the outside of the ship that the player is in. What a hit needs there is made ready
   * now, and not when the player goes out. */
  const readyInside = (entry: Entry, wounds: string, nowMs: number) => {
    const design = entry.prototype?.nativeAccess;
    if (wounds) {
      // It was hit since. Whoever comes out sees the holes, and not once more how they were made.
      if (entry.wounds && entry.toldWounds !== wounds) {
        entry.wounds.dispose();
        entry.wounds = undefined;
      }
      entry.whole = false;
      entry.wholeAt = undefined;
      return;
    }
    if (!options.wounds || !design || !entry.full || !entry.access) return;
    entry.wholeAt ??= nowMs;
    if (!entry.wounds) {
      if (nowMs - entry.wholeAt <= SETTLED_MS) return;
      if (isStationBuilding(scene) || backgroundPrepRemainingMs(scene) <= 0)
        return;
      if (shaderBudget(scene).due("background")) return;
      const started = performance.now();
      entry.wounds = woundLayerOf(entry, design);
      chargeBackgroundPrep(scene, started);
    }
    entry.wounds.setEnabled(true);
    entry.wounds.setHull("full");
    entry.toldWounds = "";
    entry.wounds.set("");
  };
  const attach = (entry: Entry) => {
    const prototype = entry.key ? loaded.get(entry.key) : undefined;
    if (!prototype || entry.prototype === prototype) return;
    release(entry);
    const instance = prototype.instantiate(entry.root, entry.shipId);
    instance.full.setEnabled(false);
    instance.proxy.setEnabled(false);
    Object.assign(entry, { prototype, ...instance });
    entry.setName?.(entry.name);
    if (scene.getEngine().isWebGPU)
      enqueueWebGPUPipelinePrewarm(
        scene,
        renderRootMeshes(instance.proxy, true),
        "ship-bank",
      );
    if (entry.shipId === (options.warmShipId?.() ?? options.localShipId()))
      prepareWarm(entry);
  };
  const request = (resolved: ResolvedExterior) => {
    if (prototypes.has(resolved.key)) return;
    if (Date.now() < (prototypeFailures.get(resolved.key)?.retryAt ?? 0))
      return;
    if (!resolved.exact) inexact++;
    prototypes.set(
      resolved.key,
      load(scene, resolved)
        .then((prototype) => {
          if (disposed || scene.isDisposed) {
            prototype.dispose();
            return undefined;
          }
          const before = loaded.get(resolved.key);
          loaded.set(resolved.key, prototype);
          prototypeFailures.delete(resolved.key);
          for (const entry of entries.values())
            if (entry.key === resolved.key) attach(entry);
          before?.dispose();
          const again = () => {
            if (disposed || loaded.get(resolved.key) !== prototype) return;
            prototypes.delete(resolved.key);
            if (!options.stagePrototypes) return request(resolved);
            const warm = options.warmShipId?.() ?? options.localShipId();
            for (const entry of entries.values()) {
              if (entry.leaving || entry.key !== resolved.key) continue;
              if (entry.shipId === warm) return request(resolved);
              waiting.add(entry);
            }
          };
          for (const url of prototype.missing ?? []) lateFiles.ask(url, again);
          return prototype;
        })
        .catch((error) => {
          // The ship stays a marker; never hidden because its hull failed to load.
          if (!disposed) {
            prototypes.delete(resolved.key);
            const count = (prototypeFailures.get(resolved.key)?.count ?? 0) + 1;
            prototypeFailures.set(resolved.key, {
              resolved,
              count,
              retryAt:
                Date.now() +
                Math.min(30_000, 1000 * 2 ** Math.min(5, count - 1)),
            });
            options.onError?.(error);
          }
          return undefined;
        }),
    );
  };
  /** Start one design or its detailed hull per turn. Re-evaluate current entries
   * instead of keeping jobs alive across a change of visibility, revision or system. */
  function prepareNearest(origin: { x: number; y: number }, until: number) {
    if (
      !waiting.size ||
      disposed ||
      scene.isDisposed ||
      performance.now() >= until
    )
      return;
    let nearest = Infinity,
      next: ResolvedExterior | undefined,
      detail: RemoteExteriorPrototype | undefined;
    const now = Date.now();
    for (const entry of waiting) {
      const { design, prototype, shipId } = entry;
      if (!design || entry.leaving) {
        waiting.delete(entry);
        continue;
      }
      const requested = prototypes.has(design.key);
      if (requested) {
        if (
          !entry.detailed ||
          !prototype?.ensureFull ||
          prototype !== loaded.get(design.key) ||
          prototype.fullReady?.() ||
          prototype.canStartFull?.(now) === false
        ) {
          waiting.delete(entry);
          continue;
        }
      } else if ((prototypeFailures.get(design.key)?.retryAt ?? 0) > now)
        continue;
      const pose = store.sampleShip(shipId, undefined, 0);
      if (!pose) continue;
      const distance = (pose.x - origin.x) ** 2 + (pose.y - origin.y) ** 2;
      if (distance < nearest) {
        nearest = distance;
        next = design;
        detail = requested ? prototype : undefined;
      }
    }
    if (!next || performance.now() >= until) return;
    if (!detail) return request(next);
    void detail.ensureFull?.();
  }
  const clear = () => {
    for (const id of [...entries.keys()]) destroy(id);
  };
  let reconciledDescriptions: RemoteShipSnapshot["shipDescription"] | undefined;
  let reconciledLocal: string | undefined;
  let reconciledWarm: string | undefined;
  const reconcile = () => {
    checkWarmWaiters();
    if (disposed) return;
    const snapshot = store.getSnapshot();
    if (snapshot.epoch !== epoch) {
      if (entries.size) options.onLeave?.();
      clear();
      epoch = snapshot.epoch;
      reconciledDescriptions = undefined;
    }
    const local = options.localShipId();
    const warm = options.warmShipId?.() ?? local;
    if (
      reconciledDescriptions === snapshot.shipDescription &&
      reconciledLocal === local &&
      reconciledWarm === warm
    ) {
      let members = 0;
      for (const motion of snapshot.shipMotion) {
        const entry = entries.get(motion.shipId);
        if (!entry || entry.leaving) break;
        members++;
      }
      // Hot pose updates do not change appearance or membership. Keep pose
      // interpolation live; removals and new IDs still reconcile immediately.
      if (
        members === entries.size - going &&
        members === snapshot.shipMotion.length
      )
        return;
    }
    const descriptions = new Map(
      snapshot.shipDescription.map((d) => [d.shipId, d]),
    );
    // Prepare the public exterior while its private occupied assembly is drawn.
    // Exit only switches representation; it must not start a cold hull load.
    const ownDescription = warm ? descriptions.get(warm) : undefined;
    const ownExterior = ownDescription
      ? resolve(
          ownDescription.publishedExteriorAssetId,
          ownDescription.appearanceRevision,
        )
      : undefined;
    if (ownExterior) request(ownExterior);
    const wanted = new Set(snapshot.shipMotion.map((m) => m.shipId));
    for (const id of [...entries.keys()]) if (!wanted.has(id)) leave(id);
    for (const id of wanted) {
      const d = descriptions.get(id);
      const resolved = d
        ? resolve(d.publishedExteriorAssetId, d.appearanceRevision)
        : undefined;
      let entry = entries.get(id);
      if (!entry) {
        const root = answersPing(
          new TransformNode(`remote-ship-${id}`, scene),
          "ship",
          { shipId: id },
        );
        root.parent = group;
        // Never flash a newly perceived ship at the camera origin before its first sample.
        root.setEnabled(false);
        root.metadata = { role: "remote", remoteShipId: id };
        const marker = markerSource.createInstance(`remote-ship-${id}:marker`);
        marker.parent = root;
        marker.isVisible = true;
        marker.isPickable = false;
        marker.setEnabled(false);
        entry = { shipId: id, root, marker };
        entries.set(id, entry);
      } else if (entry.leaving) {
        entry.leaving = false;
        going--;
        entry.flight = undefined;
        fades?.arrive(entry.root);
      }
      if (entry.key !== resolved?.key) {
        entry.pinLifetime?.abort();
        entry.pinLifetime = new AbortController();
        // Keep the previous exterior visible while the updated prototype loads so
        // completing a drone build step never flickers or flashes to a marker.
        if (!resolved) release(entry);
        entry.design = undefined;
        entry.key = resolved?.key;
      }
      if (resolved) {
        entry.name = ownName(d?.displayName, resolved.doc);
        entry.setName?.(entry.name);
        if (options.stagePrototypes) {
          entry.design = resolved;
          if (!prototypes.has(resolved.key)) waiting.add(entry);
        } else request(resolved);
        attach(entry);
        if (id === warm && entry.prototype) prepareWarm(entry);
      }
    }
    reconciledDescriptions = snapshot.shipDescription;
    reconciledLocal = local;
    reconciledWarm = warm;
  };
  const unbind = (["shipMotion", "shipDescription", "admission"] as const).map(
    (table) => store.subscribeTable(table, reconcile),
  );
  reconcile();
  let lastLocal = options.localShipId();
  let lastWarm = options.warmShipId?.() ?? lastLocal;
  let lastUpdateMs: number | undefined;
  // Coordinate close passes using the previous frame, without an extra
  // pass over the fleet. Distant streams cannot slow down helm feedback.
  const formationRangeM = 250;
  let nearbyReserveMs = 0;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const stop of unbind) stop();
    clear();
    darkness.dispose();
    for (const p of loaded.values()) p.dispose();
    loaded.clear();
    prototypeFailures.clear();
    panelLibrary.dispose();
    forgetFarSamples();
    farSamples?.dispose();
    markerSource.material?.dispose();
    markerSource.dispose();
    group.dispose();
    scene.onDisposeObservable.remove(sceneObserver);
  };
  const sceneObserver = scene.onDisposeObservable.add(dispose);

  return {
    group,
    prepareNearest,
    get preparingOutside() {
      return !!preparingOutside;
    },
    pickBounds(id: string) {
      const e = entries.get(id);
      if (!e?.root.isEnabled() || e.leaving || id === options.localShipId())
        return;
      return {
        center: e.root.position,
        radius:
          e.tier === 2
            ? e.marker.scaling.x
            : (e.prototype?.radius ?? DEFAULT_RADIUS_M),
      };
    },
    /** Transform root of any active visible remote ship hull (for hull marks without breaking batches). */
    rootOf(id: string): TransformNode | undefined {
      const entry = entries.get(id);
      if (
        entry &&
        !entry.leaving &&
        entry.root.isEnabled() &&
        (entry.full?.isEnabled() || entry.proxy?.isEnabled())
      )
        return entry.root;
      return undefined;
    },
    activationTarget(id: string) {
      const entry = entries.get(id);
      const binding = entry?.prototype?.nativeAccess;
      if (
        binding &&
        !entry?.leaving &&
        (entry?.full?.isEnabled() || entry?.proxy?.isEnabled())
      )
        return {
          root: entry.root,
          ...binding,
          activeMounts: entry.activeMounts,
        };
    },
    /** Every ship drawn as a hull this frame, with its public design. `leaving`: also those that are out of
     * sight and fade: for what is drawn on them, never for what a player may do with them. */
    *hulls(leaving = false) {
      for (const [id, entry] of entries) {
        const { root, prototype, full, proxy } = entry;
        if (
          (leaving || !entry.leaving) &&
          prototype?.nativeAccess &&
          root.isEnabled() &&
          (full?.isEnabled() || proxy?.isEnabled())
        )
          yield {
            id,
            root,
            doc: prototype.nativeAccess.doc,
            catalog: prototype.nativeAccess.catalog,
            /** A wreck or a ship without power: its lamps do not shine. */
            unlit: entry.lit === false,
            wreck: entry.lit === false && !!entry.wounds?.shown().ended,
          };
      }
    },
    /** Every ship that is seen, also as a light far away. */
    *seen() {
      const own = options.localShipId();
      for (const [id, { root, leaving }] of entries)
        if (id !== own && !leaving && root.isEnabled())
          yield this.pickBounds(id)!;
    },
    /** The name of its own on a ship's hull, empty for its design's. Undefined: not known yet. */
    ownName(id: string) {
      const entry = entries.get(id);
      return entry?.key && !entry.leaving ? (entry.name ?? "") : undefined;
    },
    get nearbyReserveMs() {
      return nearbyReserveMs;
    },
    /** Per frame: pose every root from the accepted store and pick its LOD tier. */
    update(
      origin: {
        x: number;
        formationMs?: number;
        y: number;
        heading?: number;
        coupled?: ReadonlyMap<
          string,
          { x: number; y: number; heading: number }
        >;
      },
      nowMs: number,
      camera: Camera | null | undefined,
      viewportHeightPx: number,
      /** Firing thrusters per perceived ship: flight source id -> coarse achieved throttle. */
      exhaust?: ReadonlyMap<string, ReadonlyMap<string, number>>,
      delayMs = 100,
      exteriorLogic?: ReadonlyMap<
        string,
        {
          doors: ReadonlyMap<string, boolean>;
          fields?: ReadonlySet<string>;
          panels: ReadonlyMap<string, { state: string; light: string }>;
        }
      >,
      /** Ships that run dark (`visible_ships_running_dark`). */
      runningDark?: ReadonlySet<string>,
      reducedMotion = false,
      /** Ships whose firing exhaust is in cruise or overload (`visible_ship_exhaust`). */
      redline?: ReadonlySet<string>,
    ) {
      if (disposed) return;
      checkWarmWaiters();
      const local = options.localShipId();
      const warm = options.warmShipId?.() ?? local;
      if (local !== lastLocal || warm !== lastWarm) {
        lastLocal = options.localShipId();
        lastWarm = warm;
        reconcile();
      }
      if (![origin.x, origin.y, nowMs].every(Number.isFinite)) return;
      const accessDt =
        lastUpdateMs === undefined
          ? 0
          : Math.max(0, Math.min(1, (nowMs - lastUpdateMs) / 1000));
      lastUpdateMs = nowMs;
      nearbyReserveMs = 0;
      // The world camera can turn or rebase since the previous scene.render().
      // Refresh once before ranking. Never cull against last frame's matrices.
      const useView = options.viewDependentDetail && camera && entries.size > 0;
      if (useView) {
        camera.getViewMatrix();
        camera.getProjectionMatrix();
        const transform = camera.getTransformationMatrix();
        if (planes) Frustum.GetPlanesToRef(transform, planes);
        else planes = Frustum.GetPlanes(transform);
      }
      const eye = camera?.globalPosition;
      const fov = camera?.fov ?? 0.8;
      const sized: { id: string; px: number; previous?: ShipLodTier }[] = [];
      for (const [id, entry] of entries) {
        const failed = entry.key ? prototypeFailures.get(entry.key) : undefined;
        if (failed && !entry.leaving) {
          if (options.stagePrototypes && id !== warm) waiting.add(entry);
          else request(failed.resolved);
        }
        // Sample the accepted endpoint once. The same gradual clock correction
        // as the helm replaces the arrival-relative delay, never stacking two
        // buffers of latency. Keep custom sampling delays for review callers.
        const smooth = delayMs === 100 && !entry.leaving,
          { pose } = entry;
        if (
          entry.leaving &&
          options.destroyed?.(
            pose!,
            entry.prototype?.radius ?? DEFAULT_RADIUS_M,
          )
        ) {
          destroy(id);
          continue;
        }
        let sample: ReturnType<RemoteShipStore["sampleShip"]> = entry.leaving
          ? flownOn(pose!, nowMs)
          : store.sampleShip(id, nowMs, smooth ? 0 : delayMs);
        if (
          !sample ||
          ![sample.x, sample.y, sample.heading].every(Number.isFinite)
        ) {
          entry.root.setEnabled(false);
          entry.flight = undefined;
          continue;
        }
        if (smooth && sample.serverTick !== undefined && sample.systemId) {
          const flight = (entry.flight ??= createFlightMotion());
          const displayed = (entry.displayed ??= { x: 0, y: 0, heading: 0 });
          const tick = sample.serverTick;
          if (entry.observed?.tick !== tick)
            entry.observed = {
              ...{ x: sample.x, y: sample.y, heading: sample.heading, tick },
              transitSpeed: seenFieldSpeed(entry.observed, { ...sample, tick }),
            };
          flight.receive(
            { scope: sample.systemId, tick },
            { ...sample, transitSpeed: entry.observed.transitSpeed },
            nowMs,
          );
          const nearby =
            id !== local &&
            (sample.x - origin.x) ** 2 + (sample.y - origin.y) ** 2 <=
              formationRangeM ** 2;
          if (nearby)
            nearbyReserveMs = Math.max(
              nearbyReserveMs,
              flight.movingReserve(nowMs),
            );
          flight.sample(displayed, nowMs, nearby ? origin.formationMs : 0);
          sample = displayed;
        } else entry.flight = undefined;
        const visible = id !== local && !options.hidden?.(id);
        entry.root.setEnabled(visible);
        // A coupled hull and the sleeve share one rigid frame. Independent
        // remote interpolation leaves a gap during motion and camera catch-up.
        const mate = origin.coupled?.get(id);
        let x = sample.x - origin.x,
          z = origin.y - sample.y,
          heading = sample.heading;
        if (mate && origin.heading !== undefined) {
          const c = Math.cos(origin.heading),
            s = Math.sin(origin.heading);
          x = c * mate.x - s * mate.y;
          z = -(s * mate.x + c * mate.y);
          heading = origin.heading + mate.heading;
        }
        // Babylon dirties descendants even on identical assignments.
        const up = options.heightM?.(id) ?? 0,
          jumps = options.stretch?.(id, entry.root, sample, x, z, nowMs);
        if (!jumps && !entry.root.position.equalsToFloats(x, up, z))
          entry.root.position.set(x, up, z);
        if (entry.root.rotation.y !== heading) entry.root.rotation.y = heading;
        if (entry.leaving) continue;
        const held = !!jumps || !!mate || up !== 0 || !visible;
        entry.pose = moved(pose, { ...sample, heading }, nowMs, held);
        if (!entry.met) {
          entry.met = true;
          if (!held) fades?.arrive(entry.root);
        }
        if (id === local) {
          prepareWarm(entry);
          const logic = exteriorLogic?.get(id);
          entry.access?.update({
            actors: [],
            nowMs,
            dt: entry.accessNeedsSync ? 1 : accessDt,
            logic: logic?.doors,
            fields: logic?.fields,
          });
          if (entry.access) entry.accessNeedsSync = false;
          poseHood(entry);
          entry.panels?.update(logic?.panels);
          prepareOutside(entry);
          readyInside(entry, options.wounds?.()?.get(id) ?? "", nowMs);
          continue;
        }
        const radius = entry.prototype?.radius ?? DEFAULT_RADIUS_M;
        const distance = eye
          ? Vector3.Distance(eye, entry.root.position)
          : Number.POSITIVE_INFINITY;
        const projected = projectedRadiusPx(
          radius,
          distance,
          fov,
          viewportHeightPx,
        );
        // Adjust the full-detail threshold without changing marker eligibility.
        const px =
          projected < SHIP_LOD.proxyEnterPx
            ? projected
            : Math.max(
                SHIP_LOD.proxyEnterPx,
                projected * qualityOf(scene).models,
              );
        sized.push({ id, px, previous: entry.rankedTier });
      }
      const coversOf = options.covers?.();
      const woundsOf = options.wounds?.();
      let readied = false;
      const reservedWarm = warm && entries.get(warm)?.prototype ? 1 : 0;
      const tiers = assignShipTiers(
        sized.filter(({ id }) => id !== warm),
        Math.max(0, budget - reservedWarm),
      );
      const warmSize = sized.find(({ id }) => id === warm);
      if (warmSize)
        tiers.set(
          warmSize.id,
          assignShipTiers([warmSize], 1).get(warmSize.id)!,
        );
      // Keep the closest few already-baked silhouettes readable beyond the
      // native cutoff without loading a single extra ship or exceeding the
      // detail budget. Count offscreen reservations too, just like full LODs.
      let spare = budget - reservedWarm;
      for (const [id, tier] of tiers) if (tier === 0 && id !== warm) spare--;
      const shells =
        spare > 0
          ? sized
              .filter(({ id, px, previous }) => {
                if (id === warm || tiers.get(id) !== 1) return false;
                const e = entries.get(id)!;
                return (
                  px >= (previous === 0 || e.extendedShell ? 24 : 32) &&
                  e.prototype?.hasShell?.()
                );
              })
              .sort((a, b) => b.px - a.px || a.id.localeCompare(b.id))
              .slice(0, Math.min(6, spare))
          : [];
      // Apply the view test *after* ranking. Backfilling all offscreen slots
      // with farther ships can double visible triangles in a close formation.
      // Keep hysteresis independent of camera direction and preserve the EVA bank.
      for (const [id, tier] of tiers) {
        const entry = entries.get(id)!;
        entry.rankedTier = entry.prototype ? tier : undefined;
        entry.extendedShell = shells.some((s) => s.id === id);
        entry.offscreen = false;
        if (
          !useView ||
          !planes ||
          id === warm ||
          (tier !== 0 && !entry.extendedShell) ||
          !entry.prototype
        )
          continue;
        // Admission radii describe the plan. Pad for height and approach;
        // keep existing detail a little farther out to avoid edge cycling.
        const margin = entry.prototype.radius * (entry.detailed ? 1.75 : 1.4);
        for (const plane of planes) {
          if (plane.dotCoordinate(entry.root.position) < -margin) {
            tiers.set(id, 1);
            entry.offscreen = true;
            break;
          }
        }
      }
      // At intermediate ranges share baked hull and articulated geometry.
      // Keep live open doors, active fields and the EVA hand-off independent.
      for (const { id, px } of sized) {
        const entry = entries.get(id)!;
        if (
          id === warm ||
          tiers.get(id) !== 0 ||
          px >= (entry.detailed ? 80 : 96)
        )
          continue;
        const logic = exteriorLogic?.get(id);
        if (
          logic?.fields?.size ||
          (logic && Array.from(logic.doors.values()).some(Boolean)) ||
          !entry.prototype?.prepareProxy?.()
        )
          continue;
        tiers.set(id, 1);
      }
      // A ship first seen from afar gets its own shape and paint there too, not only after
      // it was near once. Its parts are here already; the work is done one design at a time.
      if (nowMs >= nextShell) {
        const next = sized
          .filter(({ id, px }) => {
            const { prototype: p, offscreen } = entries.get(id)!;
            return (
              tiers.get(id) === 1 &&
              !offscreen &&
              px >= FAR_SHELL_PX &&
              p?.prepareProxy &&
              !shellAsked.has(p) &&
              (p.fullReady?.() ?? true)
            );
          })
          .sort((a, b) => b.px - a.px)[0];
        if (next) {
          const prototype = entries.get(next.id)!.prototype!;
          shellAsked.add(prototype);
          prototype.prepareProxy!();
          nextShell = nowMs + FAR_SHELL_MS;
        }
      }
      const retireDetail = (entry: Entry) => {
        entry.accessCompletion = undefined;
        entry.accessToken = undefined;
        entry.accessPending = false;
        entry.accessNeedsSync = false;
        entry.access?.dispose();
        entry.panels?.dispose();
        entry.accessRoot?.dispose();
        entry.accessRoot = undefined;
        entry.access = entry.panels = undefined;
        entry.releaseFull?.();
        entry.full?.setEnabled(false);
        entry.lastFullAt = undefined;
        entry.detailed = false;
      };
      // A cooldown alone does not bound allocations while moving through a
      // fleet. Reserve space for this frame's selected ships, then keep only
      // the most recently used inactive detail within that same budget.
      const selected = sized.filter(
        ({ id }) => entries.get(id)!.prototype && tiers.get(id) === 0,
      ).length;
      const retained = [...entries.values()]
        .filter(
          (entry) =>
            entry.shipId !== warm &&
            !entry.leaving &&
            entry.model !== "full" &&
            !(entry.full && fades?.fades(entry.full)) &&
            entry.lastFullAt !== undefined &&
            tiers.get(entry.shipId) !== 0,
        )
        .sort((a, b) => b.lastFullAt! - a.lastFullAt!);
      let available = Math.max(
        0,
        budget - selected - (warm && tiers.get(warm) === 0 ? 0 : reservedWarm),
      );
      for (const entry of retained) {
        if (nowMs - entry.lastFullAt! >= 5000 || available <= 0)
          retireDetail(entry);
        else available--;
      }
      for (const { id, px } of sized) {
        const entry = entries.get(id)!;
        // Without a loaded hull the ship is a marker, whatever its size.
        const tier: ShipLodTier = entry.prototype ? tiers.get(id)! : 2;
        const promoted = tier === 0 && !entry.detailed;
        entry.tier = entry.prototype ? tier : undefined;
        if (tier === 0) {
          if (options.stagePrototypes && id !== warm) {
            if (entry.prototype?.ensureFull && !entry.prototype.fullReady?.())
              waiting.add(entry);
            entry.prepareFull?.(px);
          } else demandFull(entry, id === warm ? undefined : px);
          requestAccess(entry);
          entry.lastFullAt = nowMs;
        }
        entry.detailed = tier === 0;
        const safeProxy =
          entry.accessPending ||
          entry.accessUnavailable ||
          (entry.prototype?.fullReady && !entry.prototype.fullReady());
        const logic = exteriorLogic?.get(id);
        if (tier === 0)
          entry.access?.update(
            {
              actors: [],
              nowMs,
              // Promotion reflects current accepted state before enabling full
              // meshes; hidden animations are never replayed from stale states.
              dt: promoted || entry.accessNeedsSync ? 1 : accessDt,
              logic: logic?.doors,
              fields: logic?.fields,
            },
            entry.prototype?.nativeAccess?.exact && !runningDark?.has(id)
              ? options.entryDeck?.(id)
              : undefined,
          );
        if (tier === 0 && entry.access) entry.accessNeedsSync = false;
        if (tier === 0) poseHood(entry);
        if (tier === 0) entry.panels?.update(logic?.panels);
        show(
          entry,
          tier === 2 ? "marker" : tier === 0 && !safeProxy ? "full" : "proxy",
        );
        const full = entry.model === "full";
        // Only ships within the ranked, visible budget can acquire articulated
        // relief. Never animate all offscreen or demoted contacts in a fleet.
        entry.updateMotion?.(
          accessDt,
          px,
          full
            ? "full"
            : (tier === 1 || safeProxy) &&
                (entry.rankedTier === 0 || entry.extendedShell) &&
                !entry.offscreen
              ? "proxy"
              : // Its guns go with the hull that they stand on.
                entry.full && fades?.leaving(entry.full)
                ? "full"
                : "hidden",
          !!entry.wounds?.shown().ended,
          !!entry.offscreen,
        );
        // Too small to see beyond the ships with full detail.
        const near = tier < 2 && entry.rankedTier === 0 && !entry.offscreen;
        const design = entry.prototype?.nativeAccess;
        const kinds = coversOf?.get(id) ?? "";
        if (design && (entry.covers || (near && kinds))) {
          entry.covers ??= createShipCovers(
            scene,
            entry.root,
            design.doc,
            design.catalog,
            {
              exteriorOnly: true,
              onMeshes: remoteCoverMeshes,
              onError: options.onError,
            },
          );
          entry.covers.setEnabled(near);
          if (entry.covers.set(kinds)) options.onCoversChanged?.();
        }
        const wounds = woundsOf?.get(id) ?? "";
        entry.wholeAt =
          woundsOf && near && full && !wounds
            ? (entry.wholeAt ?? nowMs)
            : undefined;
        // What it needs when it is hit is made ready while it is whole, one ship in a picture.
        const ready: boolean =
          !readied && !entry.wounds && nowMs - entry.wholeAt! > SETTLED_MS;
        readied ||= ready;
        if (design && (entry.wounds || (tier < 2 && wounds) || ready)) {
          entry.wounds ??= woundLayerOf(entry, design);
          if (entry.whole) entry.wounds.set("");
          entry.whole = false;
          entry.wounds.setEnabled(tier < 2);
          // Far off it has plain blocks first and then its own shape: another place for each hole.
          if (tier < 2)
            entry.wounds.setHull(
              full ? "full" : entry.prototype?.hasShell?.() ? "far" : "proxy",
            );
          entry.toldWounds = wounds;
          if (entry.wounds.set(wounds)) options.onCoversChanged?.();
        } else if (design) entry.whole = !wounds;
        const harm = entry.wounds?.shown(),
          loss = harm?.ended ? "lost" : harm?.dark ? "dark" : undefined;
        if (loss || entry.light)
          entry.lit = (entry.light ??= dyingLight())(
            // What it was before it came into view is over.
            ...([loss, performance.now(), reducedMotion] as const),
          );
        const goesDark = !!runningDark?.has(id),
          unlit = entry.lit === false;
        // A ship seen for the first time shows as it is, without the fade.
        entry.dark = advanceDark(
          entry.dark ?? Number(goesDark),
          goesDark,
          accessDt,
          reducedMotion,
        );
        if (entry.prototype && (entry.dark || entry.covered || unlit)) {
          entry.covered = unlit || entry.dark >= 0.5;
          darkness.apply(
            ...([entry.root, entry.prototype.theme, entry.covered] as const),
            unlit,
          );
        }
        // Plumes and RCS puffs on hull tiers only, from the server's achieved outputs.
        const jets = exhaust?.get(id);
        if (entry.prototype && tier !== 2 && (jets?.size || entry.exhaust)) {
          entry.exhaust ??= createShipExhaust(
            scene,
            entry.root,
            entry.prototype.theme,
            {
              fleet: true,
              plume: entry.prototype.plume,
              mounts: entry.prototype.nativeAccess?.doc.mounts,
            },
          );
          const active = jetsFromLayout(
            entry.prototype.nozzles,
            livingJets(jets, harm, unlit),
          );
          entry.exhaust.update(
            entry.prototype.mapExhaust?.(active) ?? active,
            nowMs,
            Boolean(redline?.has(id)),
            entry.dark,
          );
        } else entry.exhaust?.update([], nowMs);
        if (tier === 2) {
          // A constant on-screen size: scale by metres per pixel at this distance.
          const radius = entry.prototype?.radius ?? DEFAULT_RADIUS_M;
          const metresPerPx = px > 0 ? radius / px : 1;
          const scale = Math.max(1, SHIP_LOD.markerPx * metresPerPx);
          if (entry.marker.scaling.x !== scale)
            entry.marker.scaling.setAll(scale);
          if (entry.marker.position.y !== 2) entry.marker.position.y = 2;
        }
      }
    },
    /** Review diagnostics: every represented remote ship and its tier. */
    diagnostics() {
      return {
        ships: [...entries.values()]
          .filter((e) => e.shipId !== options.localShipId() && !e.leaving)
          .map((e) => ({
            shipId: e.shipId,
            exterior: e.key ?? null,
            loaded: !!e.prototype,
            fullReady:
              !!e.prototype &&
              (!e.prototype.fullReady || e.prototype.fullReady()),
            fullPending: e.tier === 0 && e.prototype?.fullReady?.() === false,
            desiredTier: e.tier,
            accessPending: !!e.accessPending,
            accessUnavailable: !!e.accessUnavailable,
            litJets: e.exhaust?.lit().length ?? 0,
            enabled: e.root.isEnabled(),
            tier:
              e.tier === 0 &&
              !e.accessPending &&
              !e.accessUnavailable &&
              (!e.prototype?.fullReady || e.prototype.fullReady())
                ? "exterior"
                : e.tier === 0 || e.tier === 1
                  ? "proxy"
                  : ("marker" as const),
          }))
          .sort((a, b) => (a.shipId < b.shipId ? -1 : 1)),
        prototypes: [...loaded.values()].map((p) => ({
          key: p.key,
          exact: p.exact,
          radius: p.radius,
          ...p.metrics,
        })),
        warm: (() => {
          const id = options.warmShipId?.() ?? options.localShipId();
          const entry = id ? entries.get(id) : undefined;
          return entry
            ? {
                shipId: id,
                loaded: !!entry.prototype,
                accessPending: !!entry.accessPending,
                accessUnavailable: !!entry.accessUnavailable,
                enabled: entry.root.isEnabled(),
                fullMeshes: entry.full?.getChildMeshes().length ?? 0,
              }
            : undefined;
        })(),
        inexactPrototypes: inexact,
      };
    },
    /** Hidden prototype sources (for lighting/occlusion lists); instances share their bindings. */
    sourceMeshes(): Mesh[] {
      return [...loaded.values()].flatMap((p) => [...p.sources]);
    },
    async warmLocal() {
      const id = options.warmShipId?.() ?? options.localShipId();
      const d = store
        .getSnapshot()
        .shipDescription.find((row) => row.shipId === id);
      const resolved = d
        ? resolve(d.publishedExteriorAssetId, d.appearanceRevision)
        : undefined;
      if (resolved) {
        request(resolved);
        const entry = id ? entries.get(id) : undefined;
        const source = prototypes.get(resolved.key);
        const lifetime = entry?.pinLifetime;
        if (!entry || !source || !lifetime) return;
        // The immutable source may finish warming after revocation; this
        // consumer must stop waiting immediately on row, pin or scene loss.
        const current = () =>
          !disposed &&
          !scene.isDisposed &&
          !lifetime.signal.aborted &&
          entries.get(entry.shipId) === entry &&
          entry.key === resolved.key &&
          entry.pinLifetime === lifetime &&
          (options.warmShipId?.() ?? options.localShipId()) === id;
        const prototype = await waitForDemand(source, lifetime, current);
        if (!prototype || !current()) return;
        if (prototype.ensureFull) {
          const ready = await waitForDemand(
            prototype.ensureFull(),
            lifetime,
            current,
          );
          if (!ready || !current()) return;
        }
        attach(entry);
        prepareWarm(entry);
        await waitForDemand(
          entry.accessCompletion ?? Promise.resolve(),
          lifetime,
          current,
        );
        if (!current() || entry.accessUnavailable || !entry.full) return;
        const root = entry.full;
        const logic = options.exteriorLogic?.().get(entry.shipId);
        entry.access?.update({
          actors: [],
          nowMs: Date.now(),
          dt: 1,
          logic: logic?.doors,
          fields: logic?.fields,
        });
        entry.panels?.update(logic?.panels);
        if (entry.access) entry.accessNeedsSync = false;
        moldedLightRig(scene).include(root.getChildMeshes());
        for (const mesh of renderRootMeshes(root, true))
          if (mesh.material instanceof PBRMaterial)
            mesh.material.allowShaderHotSwapping = false;
        if (scene.getEngine().getRenderingCanvas()) {
          const access = entry.access;
          if ((await waitForRenderRoot(root, current, true)) && access)
            prepared.add(access);
        }
        if (current())
          enqueueWebGPUPipelinePrewarm(
            scene,
            renderRootMeshes(root, true),
            "eva",
          );
      }
    },
    /** The ship on its pad can be small enough for the formation view.
     * Stage that bank only while its exterior is hidden under the deck. */
    prepareLanded() {
      const id = options.localShipId();
      const entry = id ? entries.get(id) : undefined;
      if (!entry?.full || !entry.prepareFull || entry.root.isEnabled()) return;
      const root = entry.full;
      entry.prepareFull(180);
      const meshes = renderRootMeshes(root);
      entry.prepareFull();
      const current = () =>
        !disposed && !root.isDisposed() && entry.full === root;
      void prepareDrawsAhead(scene, meshes, current, "eva");
    },
    /** Hidden/warmed exterior meshes for the own ship (used for bounded WebGPU EVA pipeline prewarming). */
    warmLocalMeshes(): AbstractMesh[] {
      const id = options.warmShipId?.() ?? options.localShipId();
      const entry = id ? entries.get(id) : undefined;
      if (!entry?.full || entry.full.isDisposed()) return [];
      return renderRootMeshes(entry.full, true);
    },
    /** Resolves when every requested prototype has settled (review harnesses). */
    async settled() {
      await Promise.all(prototypes.values());
      await Promise.all(
        [...loaded.values()].map((prototype) => prototype.settleFull?.()),
      );
    },
    get count() {
      return (
        entries.size -
        going -
        (entries.has(options.localShipId() ?? "") ? 1 : 0)
      );
    },
    dispose,
  };
}

export type RemoteShipExteriors = ReturnType<typeof createRemoteShipExteriors>;
