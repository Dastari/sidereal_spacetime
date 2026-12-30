import { isJumpPart } from "@sidereal/content/jump-parts";
import { hasShipHead } from "@sidereal/content/ship-cameras";
import { shownMarkings } from "@sidereal/content/display-names";
import { sessionTemplate } from "../orbital-session";
export { createPbrLightBudget } from "../pbr-light-budget";
import type { FurnishingOverrides } from "@sidereal/content/wayfarer-furnishings";
import { buildAuthoredTemplateView } from "./authored-template-view";
import {
  usesFleetAccessDoors,
  createFederationFleetAccessDoors,
} from "./federation-fleet-access";
import { publishedShipAccessBytes } from "./wayfarer-access-assets";
import { retainedAuthoredTemplateKitPlacement } from "@sidereal/sim/authored-template-plan";
import {
  authoredTemplateObjectPiece,
  authoredInteriorComponentPiece,
} from "./authored-template-objects";
import {
  registerLocalPbrLight,
  setPbrLightBudget,
  GAME_PBR_LIGHT_LIMIT,
} from "../pbr-light-budget";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
/**
 * Babylon presentation of a prefab ship (docs/shipyard_player_builder_design.md §3.7, §6, §12).
 *
 * Input is grammar data; `dressShip` (packages/sim) derives kit placements, generated brick boxes,
 * decals, component mounts, object sockets and lights. This module only draws them:
 * - kit pieces: one source mesh per (piece, glTF primitive/slot) with thin instances, one matrix
 *   per placement; GLB geometry is cached per URL per scene (glb-library.ts);
 * - generated geometry: one chamfered-brick mesh per (generated group, slot) (box-mesher.ts);
 * - theme: one PBRMaterial per (scene, theme, slot) (materials.ts); `setTheme` only swaps materials;
 * - components: published GLBs when their URL resolves, otherwise procedural stand-ins merged per
 *   slot; presentation-only plumes on aft engines;
 * - decals, object-socket placeholders and cheap emissive room-light pools.
 *
 * Views: "flight" shows items tagged both/flight (roofed), "deck" shows both/deck (cut away).
 * `setView` swaps thin-instance buffers and toggles meshes; nothing is rebuilt.
 *
 * Frames: `root` is the ship-local game frame (origin `prefabOrigin(doc)`, game +X starboard,
 * game +Y fore, Babylon X = game x, Y = up, Z = -game y). An inner node carries the prefab frame
 * (+X fore, +Y port, +Z up), see frames.ts. Requires `scene.useRightHandedSystem` (the game and
 * dashboard scenes are right-handed). Rendering never writes simulation state.
 */
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Light } from "@babylonjs/core/Lights/light";
import { Constants } from "@babylonjs/core/Engines/constants";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { G, TEXEL } from "@sidereal/content/construction-grammar";
import {
  SHIP_KIT_REVISION,
  SHIP_KIT_SLOTS,
  type ShipKitManifest,
  type ShipKitSlot,
} from "@sidereal/content/ship-kit";
import {
  deckObjectVisualUrl,
  interiorArtQuarterTurns,
} from "@sidereal/content/ship-furniture";
import {
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
  type ShipThemeId,
} from "@sidereal/content/ship-prefab";
import {
  dressShip,
  type ComponentPlacement,
  type DressView,
  type DressedShip,
} from "@sidereal/sim/ship-dresser";
import { exteriorOnlyDress } from "@sidereal/sim/ship-exterior";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { setMeshRole, type MeshRole } from "../mesh-roles";
import { machineFit } from "./orbital-fit";
import { registerHatchLamps } from "./pressure-light";
import { bindCabinLens } from "./orbital-deck-light";
import { createPrefabDoors, withoutAirlockLeaves } from "./doors";
import {
  CONTACT_STRIP_OPACITY,
  applySurfaceFinish,
  shipSlotFamily,
} from "../molded-plastic";
import { meshBoxes, newBuilder, type GeometryBuilder } from "./box-mesher";
import {
  appendTransformed,
  localToParent,
  meshGeometry,
  type MergeGroup,
} from "./batch";
import {
  appendStandin,
  componentStandin,
  emitPlume,
  type StandinSocket,
} from "./component-standins";
import {
  applyDecalTheme,
  decalAtlases,
  nextDecalSheet,
  disposeDecals,
  writeDecalName,
  type DecalHandle,
} from "./decals";
import {
  componentMatrix,
  frameOfSocket,
  GLTF_TO_ZUP,
  kitInstanceMatrix,
  mountRotation,
  multiply,
  prefabFrameMatrix,
  transformPoint,
  type Mat4,
  type MountSocket,
} from "./frames";
import {
  fleetBytes,
  fleetMaterialChannel,
  fleetModel,
} from "./fleet-components";
import {
  loadPreverifiedOwnedGlbGeometry,
  loadGlbGeometry,
  loadJsonOnce,
  type GlbGeometry,
} from "./glb-library";
import { resolveCoplanarLayers } from "./coplanar";
import { normalDetailMaterial, normalDetailSelectionOf } from "./normal-detail";
import {
  surfaceBatchLayoutKey,
  validateSurfaceChannels,
  type SurfaceChannels,
} from "./surface-attributes";
import { plasmaTurret } from "../gun-kit/pieces";
import {
  plasmaLightMaterial,
  placeholderMaterial,
  plumeMaterial,
  roleSlotMaterial,
  slotMaterial,
  slotOfMaterialName,
} from "./materials";

import { compileShipVisual } from "@sidereal/sim/ship-visual-compiler";
import { meshSampledStructure } from "./sampled-structure";
import {
  prepareCandidateMaterials,
  referenceFloraMaterial,
  resolveVisualVariant,
  type VisualVariantSelection,
  type VerifiedVisualVariant,
} from "./visual-variant";

const roleOf = (mesh: Mesh): string =>
  (mesh.metadata as { role?: string } | null)?.role ?? "hull";

/** Coplanar winner order: things mounted in or on the ship over the structure that carries them,
 * then detail slots over body slots (trim over the panel it sits on, screens over their bezel). */
const ROLE_DEPTH: Partial<Record<MeshRole, number>> = {
  hull: 0,
  roof: 1,
  floor: 2,
  wall: 3,
  equipment: 4,
  effect: 5,
};
const SLOT_DEPTH: Record<ShipKitSlot, number> = {
  primary: 0,
  secondary: 1,
  dark: 2,
  metal: 3,
  trim: 4,
  accent: 5,
  emit_a: 6,
  emit_b: 7,
  glass: 8,
};
export const coplanarPriority = (role: MeshRole, slot: ShipKitSlot) =>
  (ROLE_DEPTH[role] ?? 0) * 16 + SLOT_DEPTH[slot];

export type PrefabShipPresentation = "flight" | "deck";
export { orbitalServiceGrid } from "./orbital-services";

export interface LocalTemplate {
  panels?: import("../atlas-paint").PanelFinish;
  /** In the game only achieved engine output drives plumes. */
  gameplay?: boolean;
  maps: Uint8Array;
  level?: number;
  covered?: boolean;
  above?: ShipPrefabDocumentV1;
  playback?: import("../orbital-motion").Playback;
  services?: boolean;
  /** Local deck preview only. Keys are integer x,y cells, values force placement or removal. */
  serviceEdits?: ReadonlyMap<string, boolean>;
  /** Present only when the operator chose an Atlas finish in this preview. */
  paintMapping?: ReadonlyMap<
    string,
    import("../atlas-paint").Channel | "original"
  >;
  stair?: { at: [number, number]; upper: boolean };
  /** Workshop only. The game always applies the authoritative room choices to surfaces. */
  decor?: { seed: number; placement: "study" | "surfaces" };
  colours: Partial<
    Record<ShipThemeId, Partial<Record<ShipKitSlot, [number, number, number]>>>
  >;
  pieces: ReadonlyMap<
    string,
    {
      sha256: string;
      triangles: number;
      /** Local X, Y, Z and radius in socket metres. */
      exits?: readonly (readonly number[])[];
      bytes: Uint8Array;
    }
  >;
}

export type DeckInstallations =
  import("@sidereal/sim/ship-draft-ops").ShipDraftExtensions & {
    deckIndex: number;
  };

export interface PrefabShipViewOptions {
  playback?: import("../orbital-motion").Playback;
  installations?: DeckInstallations;
  /** Unpublished native access proposal bytes; never resolved implicitly or by a public URL. */
  accessResolver?: (
    piece: import("@sidereal/content/ship-access-doors").ShipAccessDoorPiece,
  ) => Promise<Uint8Array>;
  furnishings?: FurnishingOverrides;
  catalog: PrefabComponentCatalog;
  /** Private local review only. Never serialized into the prefab or loaded from a URL. */
  localTemplate?: LocalTemplate;
  /** Explicit exact proposal pin; absent preserves all legacy art/defaults. */
  visualVariant?: VisualVariantSelection;
  /** Explicit offline review cut, never connected to accepted damage state. */
  visualReviewRemovedCells?: ReadonlySet<string>;
  onVisualVariantError?: (message: string) => void;
  /** The ship is drawn without this file, or with a plain shape in its place. */
  onMissing?: (url: string) => void;
  view: PrefabShipPresentation;
  /** Kit GLB directory, with trailing slash. Default `/assets/ship-kit/${SHIP_KIT_REVISION}/`. */
  kitBaseUrl?: string;
  parent?: TransformNode;
  /** When set, component GLBs load from `${componentsBaseUrl}${basename(spec.visual.url)}`. */
  componentsBaseUrl?: string;
  /** Initial theme; default the document's theme. */
  theme?: ShipThemeId;
  /** Real point lights for the brightest deck-view room lights (0-8). Default: one per room, up to 8. */
  roomLights?: number;
  /** Optional slice yield for background preparation so frames keep drawing. */
  pause?: import("../steps").Pause;
  /** Skip component and furniture GLB lookups and always draw procedural stand-ins. */
  standinComponents?: boolean;
  /** Deck object GLBs (SHIPS-COMPONENTS ship-objects) load from `${objectsBaseUrl}<designId>.glb`.
   * Default `/assets/ship-objects/r001/`. */
  objectsBaseUrl?: string;
  /** Merge static geometry into one mesh per (view, slot, role). Default true; false keeps
   * per-piece thin instances (useful for editors that inspect pieces). */
  batch?: boolean;
  /** The caller draws animated airlock leaves (doors.ts); strip the airlock GLB's baked leaves. */
  externalDoorLeaves?: boolean;
  /** Bake a static idle plume on every main drive (editor previews). Default true; the game passes
   * false and draws throttle-driven exhaust from the achieved actuator outputs (exhaust.ts). */
  staticPlumes?: boolean;
  /** Another player's ship (wiki `Architecture/Visibility and Interest Management`, hard rule 6):
   * build the flight exterior only (`exteriorOnlyDress`): no deck geometry, interior modules,
   * furniture, room lights or labels, and no static exhaust plumes. The view stays "flight". */
  exteriorOnly?: boolean;
}

export interface PrefabShipMetrics {
  /** Selected immutable proposal revision; absent is the legacy renderer. */
  visualRevision?: string;
  /** Engine draw calls of the last rendered frame (whole scene, including post/glow passes). */
  drawCalls: number;
  /** Enabled thin instances (kit pieces and component GLB primitives). */
  instances: number;
  /** Triangles this view draws in the current presentation (instanced triangles expanded). */
  triangles: number;
  /** Distinct kit piece ids drawn in the current presentation. */
  pieces: number;
  /** Enabled meshes of this view; each is one draw call per render pass. */
  meshes: number;
  kitTriangles: number;
  /** Visible TypeScript-generated structure/stand-in triangles (hull visuals must keep this at 0). */
  generatedTriangles: number;
  /** Visible triangles from Blender GLBs (kit, components, furniture), batched or instanced. */
  glbTriangles: number;
  /** Presentation effects: plumes, light pools, contact shadows, labels, placeholders. */
  effectTriangles: number;
  componentGlbs: number;
  componentStandins: number;
}

export interface PrefabShipView {
  readonly mapExhaust?: ReturnType<
    typeof import("./orbital-exhaust").mountExhaust
  >;
  root: TransformNode;
  readonly dressed: DressedShip;
  setView(v: PrefabShipPresentation): void;
  /** While `draw` runs, somebody outside looks at the ship: its hull and roof are
   * closed. Only for a second picture, as lights and equipment stay as they are. */
  withHullClosed?(draw: () => void): void;
  /** What stands in one of its two views, also while the other one is shown. */
  meshesOf?(view: PrefabShipPresentation): AbstractMesh[];
  update(
    doc: ShipPrefabDocumentV1,
    kit?: LocalTemplate,
    installations?: DeckInstallations,
  ): Promise<void>;
  /** The same ship with other rooms known. It is made out of view, and `show` puts it in place.
   * An outside that is the same stays as it is. */
  prepareRooms?(
    doc: ShipPrefabDocumentV1,
    installations: DeckInstallations,
    furnishings: FurnishingOverrides,
    pause: () => Promise<void>,
  ): Promise<{
    /** What will be new in the picture. */
    meshes: readonly AbstractMesh[];
    /** Those of its own lamps that will be on. */
    lamps: readonly Light[];
    show(): void;
    drop(): void;
  }>;
  setTheme(themeId: ShipThemeId): void;
  /** The ship's own name on its hull; an empty one is the design's again. */
  setName(name: string): void;
  dispose(): void;
  metrics(): PrefabShipMetrics;
  /** Meshes carrying emissive light (emit slots, plumes, light pools) for an optional glow layer. */
  emissiveMeshes(): Mesh[];
}

/** Matrices per view tag for one instanced source. */
interface Buckets {
  both: number[];
  flight: number[];
  deck: number[];
}
const buckets = (): Buckets => ({ both: [], flight: [], deck: [] });
/** Real room lights per ship; slot materials accept this many plus the scene's own lights. */
const MAX_ROOM_LIGHTS = 8;

interface InstancedEntry {
  mesh: Mesh;
  slot: ShipKitSlot | null;
  piece: string | null;
  matrices: Buckets;
  triangles: number;
  count: number;
}

interface StaticEntry {
  mesh: Mesh;
  tag: DressView;
  slot: ShipKitSlot | null;
  triangles: number;
  kind:
    | "generated"
    | "standin"
    | "plume"
    | "object-fill"
    | "object-frame"
    | "pool"
    | "decal";
  /** Batched meshes: triangles that came from Blender GLBs vs TypeScript-generated geometry. */
  origin?: { glb: number; ts: number };
}

interface Built {
  /** Borrowed at commit, never owned while the room is being prepared. */
  retainBatches?: boolean;
  access?: Awaited<ReturnType<typeof createFederationFleetAccessDoors>>;
  separateAccess: boolean;
  previewDoors?: ReturnType<typeof createPrefabDoors>;
  paint?: { kit: LocalTemplate; copies: Map<PBRMaterial, PBRMaterial> };
  authored?: Awaited<ReturnType<typeof buildAuthoredTemplateView>>;
  applied: boolean;
  document: ShipPrefabDocumentV1;
  variant: VerifiedVisualVariant | null;
  dressed: DressedShip;
  instanced: InstancedEntry[];
  statics: StaticEntry[];
  decals: (DecalHandle & { tag: DressView })[];
  lights: { light: PointLight; tag: DressView; ownerId: string }[];
  textures: DynamicTexture[];
  materials: StandardMaterial[];
  componentGlbs: number;
  componentStandins: number;
}

const shows = (tag: DressView, view: PrefabShipPresentation) =>
  tag === "both" || tag === view;
const EMISSIVE: ReadonlySet<ShipKitSlot> = new Set(["emit_a", "emit_b"]);
const warned = new Set<string>();
function warnOnce(key: string, message: string) {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(message);
}

function makeMesh(
  scene: Scene,
  name: string,
  parent: TransformNode,
  g: SurfaceChannels & {
    positions: ArrayLike<number>;
    normals: ArrayLike<number>;
    indices: ArrayLike<number>;
  },
  colours?: number[],
): Mesh {
  const mesh = new Mesh(name, scene);
  // Build asynchronously off-screen; apply() enables the completed coherent view.
  mesh.setEnabled(false);
  const vd = new VertexData();
  validateSurfaceChannels(g, g.positions.length / 3);
  vd.positions =
    g.positions instanceof Float32Array
      ? g.positions
      : Float32Array.from(g.positions);
  vd.normals =
    g.normals instanceof Float32Array
      ? g.normals
      : Float32Array.from(g.normals);
  vd.indices =
    g.indices instanceof Uint32Array ? g.indices : Uint32Array.from(g.indices);
  if (g.uvs) vd.uvs = Float32Array.from(g.uvs);
  if (g.uvs2) vd.uvs2 = Float32Array.from(g.uvs2);
  if (g.tangents) vd.tangents = Float32Array.from(g.tangents);
  if (colours) vd.colors = Float32Array.from(colours);
  vd.applyToMesh(mesh, false);
  // Prefab geometry (glTF GLBs, box-mesher polygons, merged batches) is wound counter-clockwise
  // seen from outside. A new Mesh in a right-handed scene defaults to clockwise front faces
  // (Babylon's own builders), so without this every prefab surface rendered inside-out: the far
  // interior faces were drawn and the near exterior culled. The glTF loader sets the same value
  // on the meshes it creates; extraction into our own meshes has to restore it.
  mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
  mesh.parent = parent;
  mesh.isPickable = false;
  return mesh;
}

function pushMatrix(target: number[], m: Mat4) {
  for (let i = 0; i < 16; i++) target.push(m[i]);
}

function applyFrame(node: TransformNode, origin: [number, number]) {
  const scaling = new Vector3();
  const rotation = new Quaternion();
  const position = new Vector3();
  Matrix.FromArray(prefabFrameMatrix(origin)).decompose(
    scaling,
    rotation,
    position,
  );
  node.rotationQuaternion = rotation;
  node.position = position;
}

const roleOfPiece = (piece: string): MeshRole =>
  piece.startsWith("canopy.nav.")
    ? "effect"
    : piece.startsWith("roof.") || piece.startsWith("deco.")
      ? "roof"
      : piece.startsWith("int.floor")
        ? "floor"
        : piece.startsWith("int.")
          ? "wall"
          : "hull";

const roleOfGenerated = (kind: string): MeshRole =>
  kind === "floor-slab"
    ? "floor"
    : kind === "slope-wall" || kind === "shell-band"
      ? "wall"
      : "hull";

/** Socket class used for authored-frame rotation. */
function socketOf(c: ComponentPlacement): MountSocket {
  const m = c.placement.mount;
  if (m.attach === "face") return c.placement.rear ? "rear" : "face";
  return m.attach;
}

/** Placement quarter turns plus the art turn that points an interior GLB's +Y (access side) the
 * way the facing convention needs (ship-furniture.ts: a console's operator looks at `facing`). */
function artQuarterTurns(c: ComponentPlacement): number {
  const extra =
    c.placement.mount.attach === "interior" && c.placement.spec
      ? interiorArtQuarterTurns(c.placement.spec.id)
      : 0;
  return (c.placement.quarterTurns + extra) % 4;
}

function standinSocketOf(c: ComponentPlacement): StandinSocket {
  return c.placement.mount.attach;
}

/** Component-frame quarter turns that point a deck object's +Y front along its socket facing. */
const FACING_QT: Record<"fore" | "port" | "aft" | "starboard", number> = {
  fore: 0,
  port: 1,
  aft: 2,
  starboard: 3,
};

function componentUrl(
  c: ComponentPlacement,
  base: string | undefined,
): string | null {
  const url = c.placement.spec?.visual?.url;
  if (!url) return null;
  if (!base) return url;
  return base + url.split("/").pop();
}

export async function createPrefabShipView(
  scene: Scene,
  doc: ShipPrefabDocumentV1,
  options: PrefabShipViewOptions,
): Promise<PrefabShipView> {
  const local =
    !options.visualVariant && !options.localTemplate
      ? sessionTemplate(scene.getEngine().getRenderingCanvas())
      : undefined;
  return createPrefabShipViewImpl(
    scene,
    doc,
    local ? { ...options, localTemplate: local } : options,
    false,
  );
}

/** Explicit historical review renderer. Normal game/editor callers use createPrefabShipView. */
export async function createLegacyPrefabShipView(
  scene: Scene,
  doc: ShipPrefabDocumentV1,
  options: PrefabShipViewOptions,
): Promise<PrefabShipView> {
  return createPrefabShipViewImpl(scene, doc, options, true);
}

async function createPrefabShipViewImpl(
  scene: Scene,
  doc: ShipPrefabDocumentV1,
  options: PrefabShipViewOptions,
  legacyReview: boolean,
): Promise<PrefabShipView> {
  if (doc.id === "fed.m.wayfarer") {
    const { createWayfarerLiveView } = await import("./wayfarer-live-view");
    return createWayfarerLiveView(scene, doc, options);
  }
  if (!scene.useRightHandedSystem)
    throw Error(
      "createPrefabShipView requires a right-handed scene (scene.useRightHandedSystem = true)",
    );
  const kitBase =
    options.kitBaseUrl ?? `/assets/ship-kit/${SHIP_KIT_REVISION}/`;
  const root = new TransformNode(`prefab-ship:${doc.id}`, scene);
  // UUID when supplied by the placed-ship owner; otherwise a scene instance
  // handle stable across this view's rebuilds, never a sorted lamp ordinal.
  const lightOwner =
    options.parent?.metadata?.shipId ?? `view:${root.uniqueId}`;
  if (options.parent) root.parent = options.parent;
  const frame = new TransformNode(`prefab-ship:${doc.id}:prefab-frame`, scene);
  frame.parent = root;
  let view: PrefabShipPresentation = options.exteriorOnly
    ? "flight"
    : options.view;
  let theme: ShipThemeId = options.theme ?? doc.theme;
  let built: Built | null = null;
  let generation = 0;
  let disposed = false;

  async function build(
    d: ShipPrefabDocumentV1,
    candidateAllowed = true,
    localTemplate = options.localTemplate,
    installations?: DeckInstallations,
    rooms?: { previous: Built; pause: () => Promise<void> },
  ): Promise<Built> {
    const dressing = dressShip(d, { catalog: options.catalog });
    const dressed = options.exteriorOnly
      ? exteriorOnlyDress(dressing)
      : dressing;
    let variant: VerifiedVisualVariant | null = null;
    if (candidateAllowed && options.visualVariant) {
      try {
        variant = await resolveVisualVariant(
          scene,
          d,
          dressed,
          options.visualVariant,
        );
      } catch (error) {
        const message = `Visual candidate rejected: ${String(error)}`;
        options.onVisualVariantError?.(message);
        warnOnce(`visual:${options.visualVariant.sha256}:${d.id}`, message);
      }
    }
    let sampled: ReturnType<typeof meshSampledStructure>[] | null = null;
    if (variant) {
      try {
        sampled = (
          options.exteriorOnly
            ? (["flight"] as const)
            : (["deck", "flight"] as const)
        ).map((v) =>
          meshSampledStructure(
            compileShipVisual(
              d,
              options.catalog,
              v,
              variant!.profile,
              options.visualReviewRemovedCells,
            ).cells,
          ),
        );
      } catch (error) {
        variant.release();
        variant = null;
        const message = `Visual compiler rejected: ${String(error)}`;
        options.onVisualVariantError?.(message);
        warnOnce(`visual-compile:${d.id}`, message);
      }
    }
    // The client owns its animated leaves. The workshop owns a closed
    // set on the same sockets, rebuilt with the current draft, never the
    // first document that happened to be mounted in this view.
    const previewAccess =
      !!localTemplate &&
      !localTemplate.services &&
      !localTemplate.gameplay &&
      !options.externalDoorLeaves &&
      !options.accessResolver &&
      !options.standinComponents;
    const out: Built = {
      separateAccess:
        (previewAccess || !!options.accessResolver) && usesFleetAccessDoors(d),
      applied: false,
      document: d,
      variant,
      dressed,
      instanced: [],
      statics: [],
      decals: [],
      lights: [],
      textures: [],
      materials: [],
      componentGlbs: 0,
      componentStandins: 0,
    };
    try {
      // Historical explicitly pinned studies remain isolated review paths. The normal game
      // and Shipyard both use the native authored kit over the same authoritative grammar.
      if (!legacyReview && !variant && !options.visualVariant) {
        out.authored = await buildAuthoredTemplateView(
          scene,
          root,
          d,
          dressed,
          {
            catalog: options.catalog,
            exteriorOnly: options.exteriorOnly,
            theme,
            playback: options.playback,
            localTemplate,
            installations,
            standinComponents: options.standinComponents,
            nativeAccess: out.separateAccess,
            furnishings: options.furnishings,
            previous: rooms?.previous.authored,
            pause: rooms?.pause ?? options.pause,
          },
        );
      }
      if (previewAccess && out.separateAccess) {
        out.access = await createFederationFleetAccessDoors(
          scene,
          root,
          d,
          options.catalog,
          publishedShipAccessBytes,
          { exteriorOnly: true, theme: options.theme },
        );
      }
      if (previewAccess && !out.separateAccess) {
        out.previewDoors = createPrefabDoors(
          scene,
          root,
          d,
          options.catalog,
          theme,
          true,
          new Set(),
          true,
        );
      }
      out.retainBatches = !!(
        rooms &&
        out.authored?.layered &&
        rooms.previous.authored?.layered &&
        options.batch !== false &&
        batchKey(out) === batchKey(rooms.previous)
      );
      const stepPause = rooms?.pause ?? options.pause;
      if (stepPause) {
        await stepPause();
        if (frame.isDisposed() || scene.isDisposed)
          throw new Error("Prefab ship build cancelled");
      }
      const loads = await Promise.allSettled(
        out.retainBatches
          ? []
          : [
              buildKit(out),
              ...(localTemplate?.services
                ? []
                : [buildComponents(out, localTemplate), buildObjects(out)]),
            ],
      );
      const failed = loads.find((r) => r.status === "rejected");
      if (failed?.status === "rejected") throw failed.reason;
      if (variant && sampled) buildSampled(out, sampled);
      else if (!out.authored) buildGenerated(out);
      if (!localTemplate?.services) {
        if (!out.authored || localTemplate)
          buildLightPools(out, localTemplate ? d : undefined);
        buildContactShadows(out, prefabOrigin(d));
      }
      for (const draw of decalAtlases(
        scene,
        frame,
        {
          ...dressed,
          markings: shownMarkings(dressed),
          ...(out.authored?.decals && { decals: out.authored.decals }),
        },
        theme,
        !!out.authored,
        out.authored?.layered,
        options.exteriorOnly,
      )) {
        // Remote prototypes and background own-ship prep stay hidden until ready.
        if (
          options.exteriorOnly &&
          typeof requestAnimationFrame === "function"
        ) {
          await nextDecalSheet(scene);
          if (frame.isDisposed() || scene.isDisposed)
            throw new Error("Exterior decals cancelled");
        } else if (stepPause) {
          await stepPause();
          if (frame.isDisposed() || scene.isDisposed)
            throw new Error("Decals cancelled");
        }
        const handle = draw();
        out.decals.push({ ...handle, tag: handle.decal.view });
      }
      if (stepPause) {
        await stepPause();
        if (frame.isDisposed() || scene.isDisposed)
          throw new Error("Prefab ship batch cancelled");
      }
      if (options.batch !== false) batchBuilt(out);
      if (out.authored && localTemplate?.paintMapping) {
        out.paint = { kit: localTemplate, copies: new Map() };
        paintNativeSlots(out);
      }
      if (options.visualVariant) {
        // Prepare the exact thin-instance shader variant while hidden, including view-only entries.
        for (const entry of out.instanced) {
          const matrices = [
            ...entry.matrices.both,
            ...entry.matrices.deck,
            ...entry.matrices.flight,
          ];
          if (matrices.length) {
            entry.mesh.thinInstanceSetBuffer(
              "matrix",
              new Float32Array(matrices),
              16,
              true,
            );
            entry.mesh.thinInstanceRefreshBoundingInfo(false);
          }
        }
        for (const entry of out.instanced) entry.mesh.setEnabled(false);
        for (const entry of out.statics) entry.mesh.setEnabled(false);
        for (const light of out.lights) light.light.setEnabled(false);
        for (const decal of out.decals) decal.mesh.setEnabled(false);
        await prepareCandidateMaterials(scene, [
          ...out.instanced.map((e) => e.mesh),
          ...out.statics.map((s) => s.mesh),
        ]);
      }
      return out;
    } catch (error) {
      release(out);
      if (variant && !disposed && !scene.isDisposed) {
        const message = `Visual build rejected: ${String(error)}`;
        options.onVisualVariantError?.(message);
        warnOnce(`visual-build:${d.id}`, message);
        return build(d, false, localTemplate, installations);
      }
      throw error;
    }
  }

  /**
   * Bake thin-instanced primitives and static slot meshes into one mesh per
   * (view tag, slot, role). Plumes, light pools, object placeholders and decals keep their
   * own materials and stay separate (a handful of draws).
   */
  function batchBuilt(out: Built) {
    // One mesh per (presentation, material): "both"-tagged geometry is baked into the flight and
    // the deck mesh alike, so each view draws once per material instead of once per tag x slot x role.
    type Group = MergeGroup & {
      view: "flight" | "deck";
      slot: ShipKitSlot;
      roles: Map<MeshRole, number>;
      glb: number;
      ts: number;
      material: ReturnType<typeof roleSlotMaterial>;
      surfaceCharts: Set<string>;
    };
    const groups = new Map<string, Group>();
    // Every appended placement primitive, per presentation, for the coplanar pass below.
    const chunks: Record<
      "flight" | "deck",
      {
        group: Group;
        first: number;
        count: number;
        priority: number;
        role: MeshRole;
      }[]
    > = { flight: [], deck: [] };
    // An exterior-only view never shows "deck": no deck-tagged copies of shared geometry.
    const views = (tag: DressView): ("flight" | "deck")[] =>
      tag === "both"
        ? options.exteriorOnly
          ? ["flight"]
          : ["flight", "deck"]
        : [tag];
    const add = (
      tag: DressView,
      slot: ShipKitSlot,
      role: MeshRole,
      geo: NonNullable<ReturnType<typeof meshGeometry>>,
      m: ArrayLike<number>,
      glb: boolean,
      sourceMaterial: Mesh["material"],
      sourceCharts: readonly string[] = [],
    ) => {
      const detail = normalDetailSelectionOf(sourceMaterial);
      const material = sourceMaterial?.metadata?.shipAuthoredPalette
        ? (sourceMaterial as PBRMaterial)
        : normalDetailMaterial(
            roleSlotMaterial(scene, theme, slot, role),
            detail,
            geo,
          );
      const mat = material.name;
      for (const view of views(tag)) {
        const key = detail
          ? `${view}|${mat}|${surfaceBatchLayoutKey(geo, detail.coordinatesIndex)}`
          : `${view}|${mat}`;
        let g = groups.get(key);
        if (!g)
          groups.set(
            key,
            (g = {
              key,
              view,
              slot,
              roles: new Map(),
              positions: [],
              normals: [],
              indices: [],
              glb: 0,
              ts: 0,
              material,
              surfaceCharts: new Set(),
            }),
          );
        for (const chart of sourceCharts) g.surfaceCharts.add(chart);
        const first = g.indices.length;
        appendTransformed(g, geo.positions, geo.normals, geo.indices, m, geo, {
          correctNormals: !!detail,
        });
        chunks[view].push({
          group: g,
          first,
          count: geo.indices.length,
          priority: coplanarPriority(role, slot),
          role,
        });
        const tris = geo.indices.length / 3;
        g.roles.set(role, (g.roles.get(role) ?? 0) + tris);
        if (glb) g.glb += tris;
        else g.ts += tris;
      }
    };
    for (const e of out.instanced) {
      const geo = meshGeometry(e.mesh);
      const role = ((e.mesh.metadata as { role?: MeshRole } | null)?.role ??
        "hull") as MeshRole;
      if (geo)
        for (const tag of ["both", "flight", "deck"] as const) {
          const m = e.matrices[tag];
          for (let i = 0; i < m.length; i += 16)
            add(
              tag,
              e.slot ?? "primary",
              role,
              geo,
              m.slice(i, i + 16),
              true,
              e.mesh.material,
            );
        }
      e.mesh.dispose();
    }
    out.instanced = [];
    const kept: StaticEntry[] = [];
    for (const st of out.statics) {
      if ((st.kind !== "generated" && st.kind !== "standin") || !st.slot) {
        kept.push(st);
        continue;
      }
      const geo = meshGeometry(st.mesh);
      const role = ((st.mesh.metadata as { role?: MeshRole } | null)?.role ??
        "hull") as MeshRole;
      if (geo)
        add(
          st.tag,
          st.slot,
          role,
          geo,
          localToParent(st.mesh),
          false,
          st.mesh.material,
          st.mesh.metadata?.shipSurfaceCharts,
        );
      st.mesh.dispose();
    }
    // Coplanar faces of different materials (trim flush with a body panel, a module flush with a
    // wall, a floor flush with a hull base) z-fight. Give each overlap one deterministic winner by
    // role, then slot, before the geometry is frozen into meshes.
    for (const view of ["flight", "deck"] as const)
      resolveCoplanarLayers(
        chunks[view].map((c) => ({
          positions: c.group.positions,
          normals: c.group.normals,
          uvs: c.group.uvs,
          uvs2: c.group.uvs2,
          tangents: c.group.tangents,
          indices: c.group.indices,
          first: c.first,
          count: c.count,
          priority: c.priority,
          material: c.group.key,
        })),
      );
    for (const g of groups.values()) {
      if (!g.indices.length) continue;
      const role = [...g.roles].sort((a, b) => b[1] - a[1])[0][0];
      const mesh = makeMesh(
        scene,
        `${out.dressed.id}:batch:${g.key}`,
        frame,
        // Merged detail uses Babylon's derivative frame. Preserve authored tangents in
        // cache/source data without enabling a partial or inconsistent tangent buffer.
        { ...g, tangents: undefined },
      );
      mesh.material =
        normalDetailSelectionOf(g.material) ||
        g.material.metadata?.shipAuthoredPalette
          ? g.material
          : roleSlotMaterial(scene, theme, g.slot, role);
      setMeshRole(mesh, role);
      mesh.metadata.shipSurfaceCharts = [...g.surfaceCharts];
      // Index ranges per source role (a batch merges every role of one material), so an
      // outline can cut one placed object's triangles out of the batch (prefab-ship-interaction).
      mesh.metadata.roleRanges = (["flight", "deck"] as const).flatMap((v) =>
        chunks[v]
          .filter((c) => c.group === g)
          .map((c) => ({ role: c.role, first: c.first, count: c.count })),
      );
      if (
        g.view === "deck" &&
        EMISSIVE.has(g.slot) &&
        options.playback &&
        mesh.material instanceof PBRMaterial &&
        registerHatchLamps(
          mesh,
          mesh.metadata.roleRanges,
          out.authored?.plan.interiors[0]?.doors ?? [],
        )
      ) {
        bindCabinLens(mesh, mesh.material, options.playback, theme);
      }
      // No freezeWorldMatrix: the ship root moves in game, and a frozen world matrix would
      // leave the hull at its spawn pose. Geometry is baked relative to the parent frame.
      kept.push({
        mesh,
        tag: g.view,
        slot: g.slot,
        triangles: g.indices.length / 3,
        kind: "generated",
        origin: { glb: g.glb, ts: g.ts },
      });
    }
    out.statics = kept;
  }

  async function buildKit(out: Built) {
    const manifest = await loadJsonOnce<ShipKitManifest>(
      scene,
      `${kitBase}manifest.json`,
    );
    const plasmaTiles = new Set(
      out.document.mounts.flatMap((m) =>
        m.tile && plasmaTurret(m.component) ? [m.tile] : [],
      ),
    );
    const byPiece = new Map<
      string,
      { piece: string; matrices: Buckets; plasma: boolean }
    >();
    for (const k of out.dressed.kit) {
      if (out.separateAccess && k.piece === "exterior.airlock") continue;
      // Of the kit's pieces only gun mounts stand on a hull built from layers.
      if (out.authored?.layered && !k.piece.startsWith("mount.")) continue;
      if (
        out.authored &&
        !retainedAuthoredTemplateKitPlacement(out.authored.plan, k)
      )
        continue;
      const plasma = !!k.tile && plasmaTiles.has(k.tile);
      const key = plasma ? "plasma:" + k.piece : k.piece;
      let group = byPiece.get(key);
      if (!group)
        byPiece.set(
          key,
          (group = { piece: k.piece, matrices: buckets(), plasma }),
        );
      pushMatrix(
        group.matrices[k.view],
        kitInstanceMatrix(k.x, k.y, k.z, k.rotDeg, k.mirror),
      );
    }
    await Promise.all(
      [...byPiece.values()].map(async ({ piece, matrices, plasma }) => {
        if (out.variant) {
          const geom = out.variant.kit.get(piece);
          if (geom)
            addInstanced(
              out,
              geom,
              piece,
              matrices,
              roleOfPiece(piece),
              plasma,
            );
          return;
        }
        const file =
          manifest?.pieces[piece]?.file ?? (manifest ? null : `${piece}.glb`);
        if (!file)
          return warnOnce(
            `kit:${piece}`,
            `prefab-ship: kit piece ${piece} is not in ${kitBase}manifest.json`,
          );
        const geom = await loadGlbGeometry(
          scene,
          kitBase + file,
          manifest?.pieces[piece]?.node,
        );
        if (!geom) {
          options.onMissing?.(kitBase + file);
          return warnOnce(
            `kit:${piece}`,
            `prefab-ship: kit piece ${piece} failed to load from ${kitBase}${file}`,
          );
        }
        addInstanced(out, geom, piece, matrices, roleOfPiece(piece), plasma);
      }),
    );
  }

  function addInstanced(
    out: Built,
    geom: GlbGeometry,
    piece: string | null,
    matrices: Buckets,
    role: MeshRole,
    plasma = false,
  ) {
    geom.primitives.forEach((p, i) => {
      if (
        out.variant &&
        piece &&
        slotOfMaterialName(p.material) !== "glass" &&
        !piece.startsWith("mount.")
      )
        return;
      const slot = slotOfMaterialName(fleetMaterialChannel(p.material));
      if (!slot)
        warnOnce(
          `material:${geom.url}:${p.material}`,
          `prefab-ship: ${geom.url} material "${p.material}" is not a theme slot; using primary`,
        );
      const mesh = makeMesh(
        scene,
        `${piece ?? geom.url}:${p.material || i}`,
        frame,
        p,
      );
      const finishRole =
        piece?.startsWith("bow.") && slot === "emit_b" ? "effect" : role;
      mesh.material =
        plasma && slot === "emit_a"
          ? plasmaLightMaterial(scene)
          : roleSlotMaterial(scene, theme, slot ?? "primary", finishRole);
      if (
        out.variant &&
        slot &&
        !["emit_a", "emit_b", "glass"].includes(slot)
      ) {
        mesh.material =
          slot === "accent" &&
          geom.url.endsWith("shipyard.equipment.bridge-bank.glb")
            ? referenceFloraMaterial(scene, mesh.material as PBRMaterial)
            : candidateMaterial(mesh.material as PBRMaterial, out.variant, p);
      }
      setMeshRole(mesh, finishRole);
      out.instanced.push({
        mesh,
        slot: slot ?? "primary",
        piece,
        matrices,
        triangles: p.triangles,
        count: 0,
      });
    });
  }

  function candidateMaterial(
    base: PBRMaterial,
    variant: VerifiedVisualVariant,
    channels: SurfaceChannels,
  ) {
    return normalDetailMaterial(
      base,
      {
        enabled: true,
        profile: variant.profile,
        family: "panel",
        revision: variant.manifest.revision,
        normalUrl: variant.normalUrl,
        normalSha256: variant.normalSha256,
        strength: 0.32,
      },
      channels,
    );
  }

  function buildSampled(
    out: Built,
    results: ReturnType<typeof meshSampledStructure>[],
  ) {
    const tags = options.exteriorOnly
      ? (["flight"] as const)
      : (["deck", "flight"] as const);
    for (let index = 0; index < results.length; index++)
      for (const s of results[index]) {
        const tag = tags[index];
        const role: MeshRole =
          s.role === "floor"
            ? "floor"
            : s.role === "roof"
              ? "roof"
              : s.role === "doorframe"
                ? "wall"
                : "hull";
        const mesh = makeMesh(
          scene,
          `${out.dressed.id}:sampled:${tag}:${s.slot}:${s.role}`,
          frame,
          s,
        );
        const base = roleSlotMaterial(scene, theme, s.slot, role);
        mesh.material = ["emit_a", "emit_b", "glass"].includes(s.slot)
          ? base
          : candidateMaterial(base, out.variant!, s);
        setMeshRole(mesh, role);
        mesh.metadata.shipSurfaceCharts = s.surfaceCharts;
        out.statics.push({
          mesh,
          tag,
          slot: s.slot,
          triangles: s.triangles,
          kind: "generated",
        });
      }
  }

  function buildGenerated(out: Built) {
    for (const g of out.dressed.generated) {
      if (!g.boxes.length) continue;
      const result = meshBoxes(g.boxes);
      for (const s of result.slots) {
        const slot = SHIP_KIT_SLOTS[s.slot];
        const mesh = makeMesh(scene, `${g.id}:${slot}`, frame, s);
        mesh.material = roleSlotMaterial(
          scene,
          theme,
          slot,
          roleOfGenerated(g.kind),
        );
        setMeshRole(mesh, roleOfGenerated(g.kind));
        out.statics.push({
          mesh,
          tag: g.view,
          slot,
          triangles: s.triangles,
          kind: "generated",
        });
      }
    }
  }

  function* remainingComponents(out: Built) {
    for (const c of out.dressed.components) {
      // The live model of `../jump-drive` stands there, with everything it does.
      if (isJumpPart(c.component) || hasShipHead(c.component)) continue;
      // The exact native frame and moving leaves are owned by the access adapter.
      if (
        (out.separateAccess || out.authored?.layered) &&
        c.placement.mount.attach === "edge"
      )
        continue;
      if (
        out.authored &&
        !options.standinComponents &&
        ((c.placement.mount.attach === "interior" &&
          authoredInteriorComponentPiece(c.component)) ||
          out.authored.replacedMounts.has(c.placement.mount.id))
      )
        continue;
      yield c;
    }
  }
  function* remainingObjects(out: Built) {
    for (const o of out.dressed.objects) {
      if (
        out.authored &&
        !options.standinComponents &&
        (authoredTemplateObjectPiece(o) ||
          (out.authored.replacedReactorObjects &&
            o.designId === "shipyard.equipment.reactor"))
      )
        continue;
      yield o;
    }
  }
  // The layered kit keeps only mounts. Materials, equipment and fallback
  // objects are batched together, so all their inputs have to match.
  function batchKey(out: Built) {
    return JSON.stringify([
      out.document.mounts,
      out.dressed.kit.filter(
        (k) =>
          k.piece.startsWith("mount.") &&
          retainedAuthoredTemplateKitPlacement(out.authored!.plan, k),
      ),
      [...remainingComponents(out)],
      [...remainingObjects(out)],
    ]);
  }

  async function buildComponents(out: Built, review?: LocalTemplate) {
    const glbs = new Map<string, { list: ComponentPlacement[] }>();
    const standins: ComponentPlacement[] = [];
    for (const c of remainingComponents(out)) {
      const url = options.standinComponents
        ? null
        : componentUrl(c, options.componentsBaseUrl);
      if (!url) standins.push(c);
      else {
        let e = glbs.get(url);
        if (!e) glbs.set(url, (e = { list: [] }));
        e.list.push(c);
      }
    }
    const plumes: Record<DressView, { g: GeometryBuilder; colours: number[] }> =
      {
        both: { g: newBuilder(), colours: [] },
        flight: { g: newBuilder(), colours: [] },
        deck: { g: newBuilder(), colours: [] },
      };
    const missing: string[] = [];
    await Promise.all(
      [...glbs].map(async ([url, { list }]) => {
        // Edge frames keep their separate traversal adapter. Only a closed
        // inspection/flight model retains the authored sliding inserts.
        const framePin =
          out.authored &&
          !options.componentsBaseUrl &&
          list[0].placement.mount.attach === "edge"
            ? fleetModel(list[0].component)
            : undefined;
        const loaded = framePin
          ? await loadPreverifiedOwnedGlbGeometry(
              scene,
              framePin.id + ".glb",
              review?.pieces.get(framePin.id)?.bytes ??
                (await fleetBytes(framePin.sha256, framePin.bytes)),
              framePin.sha256,
            )
          : out.variant
            ? (out.variant.components.get(list[0].component) ?? null)
            : await loadGlbGeometry(scene, url);
        const geom =
          loaded && (options.externalDoorLeaves || out.previewDoors)
            ? withoutAirlockLeaves(loaded)
            : loaded;
        if (!geom) {
          missing.push(url);
          options.onMissing?.(url);
          standins.push(...list);
          return;
        }
        const matrices = buckets();
        for (const c of list) {
          const spec = c.placement.spec;
          const authored = frameOfSocket(spec?.attach[0]);
          const place = componentMatrix(
            c.placement.anchor,
            c.placement.anchorZ * TEXEL,
            artQuarterTurns(c),
          );
          // Edge hatches (airlocks, cargo doors, docking ports) are authored to the grammar's deck
          // height classes (flush with the side cassettes, top at the tier top), so no rescaling.
          const m = multiply(
            multiply(GLTF_TO_ZUP, mountRotation(authored, socketOf(c))),
            place,
          );
          pushMatrix(
            matrices[c.view],
            review && spec && c.placement.mount.attach === "interior"
              ? multiply(
                  machineFit(
                    geom.bounds,
                    spec.cells,
                    spec.heightTexels * TEXEL,
                  ),
                  m,
                )
              : m,
          );
          if (isMainEngine(c)) {
            // Nozzle exit: the GLB's outward extreme (component -Y is glTF +Z).
            const r =
              Math.min(
                geom.bounds[3] - geom.bounds[0],
                geom.bounds[4] - geom.bounds[1],
              ) * 0.26;
            emitPlumeAt(plumes[c.view], place, [0, -geom.bounds[5], 0], r, c);
          }
        }
        addInstanced(out, geom, null, matrices, "equipment");
        out.componentGlbs += list.length;
      }),
    );
    if (missing.length)
      warnOnce(
        `components:${missing.sort().join(",")}`,
        `prefab-ship: ${missing.length} component GLB(s) not published (e.g. ${missing[0]}); drawing procedural stand-ins`,
      );
    const perTag: Record<DressView, Map<ShipKitSlot, GeometryBuilder>> = {
      both: new Map(),
      flight: new Map(),
      deck: new Map(),
    };
    for (const c of standins) {
      const s = componentStandin(c.placement.spec, standinSocketOf(c));
      const place = componentMatrix(
        c.placement.anchor,
        c.placement.anchorZ * TEXEL,
        artQuarterTurns(c),
      );
      appendStandin(s, place, perTag[c.view]);
      if (s.nozzle && isMainEngine(c))
        emitPlumeAt(plumes[c.view], place, s.nozzle.at, s.nozzle.radius, c);
      out.componentStandins++;
    }
    for (const tag of ["both", "flight", "deck"] as const) {
      for (const [slot, g] of perTag[tag]) {
        const mesh = makeMesh(
          scene,
          `${out.dressed.id}:standins:${tag}:${slot}`,
          frame,
          g,
        );
        mesh.material = slotMaterial(scene, theme, slot);
        setMeshRole(mesh, "equipment");
        out.statics.push({
          mesh,
          tag,
          slot,
          triangles: g.indices.length / 3,
          kind: "standin",
        });
      }
      const p = plumes[tag];
      if (!p.g.indices.length) continue;
      const mesh = makeMesh(
        scene,
        `${out.dressed.id}:plumes:${tag}`,
        frame,
        p.g,
        p.colours,
      );
      mesh.hasVertexAlpha = true;
      mesh.material = plumeMaterial(scene, theme);
      setMeshRole(mesh, "effect");
      out.statics.push({
        mesh,
        tag,
        slot: null,
        triangles: p.g.indices.length / 3,
        kind: "plume",
      });
    }
  }

  function isMainEngine(c: ComponentPlacement) {
    return (
      c.placement.spec?.category === "propulsion" &&
      c.placement.rear &&
      c.placement.mount.attach === "face"
    );
  }

  function emitPlumeAt(
    target: { g: GeometryBuilder; colours: number[] },
    place: Mat4,
    at: [number, number, number],
    radius: number,
    c: ComponentPlacement,
  ) {
    if (options.staticPlumes === false || options.exteriorOnly) return;
    const local = newBuilder();
    const colours: number[] = [];
    const main = !!c.placement.spec?.thrustN;
    // Compact exhaust like the reference engine assemblies: about one nozzle diameter long.
    emitPlume(local, colours, at, radius, (main ? 2.0 : 1.2) * radius);
    const base = target.g.positions.length / 3;
    for (let i = 0; i < local.positions.length; i += 3) {
      const p = transformPoint(place, [
        local.positions[i],
        local.positions[i + 1],
        local.positions[i + 2],
      ]);
      target.g.positions.push(...p);
      target.g.normals.push(0, 0, 1);
    }
    for (const idx of local.indices) target.g.indices.push(base + idx);
    target.colours.push(...colours);
  }

  function objectUrl(designId: string): string | null {
    const url = deckObjectVisualUrl(designId);
    if (!url) return null;
    const base = options.objectsBaseUrl;
    return base ? base + url.split("/").pop() : url;
  }

  /** Deck furniture: published GLBs where a design has one (ship-furniture.ts), else placeholder boxes. */
  async function buildObjects(out: Built) {
    const fill: Record<DressView, GeometryBuilder> = {
      both: newBuilder(),
      flight: newBuilder(),
      deck: newBuilder(),
    };
    const edges: Record<DressView, GeometryBuilder> = {
      both: newBuilder(),
      flight: newBuilder(),
      deck: newBuilder(),
    };
    const z0 = G.deck.floorTopTexels * TEXEL;
    type DeckObject = DressedShip["objects"][number];
    const byUrl = new Map<string, DeckObject[]>();
    const placeholders: DeckObject[] = [];
    for (const o of remainingObjects(out)) {
      const url = options.standinComponents ? null : objectUrl(o.designId);
      if (!url) placeholders.push(o);
      else byUrl.set(url, [...(byUrl.get(url) ?? []), o]);
    }
    await Promise.all(
      [...byUrl].map(async ([url, list]) => {
        const geom = out.variant
          ? (out.variant.objects.get(list[0].designId) ?? null)
          : await loadGlbGeometry(scene, url);
        if (!geom) {
          options.onMissing?.(url);
          warnOnce(
            `object:${url}`,
            `prefab-ship: deck object GLB ${url} not published; drawing a placeholder`,
          );
          placeholders.push(...list);
          return;
        }
        const matrices = buckets();
        for (const o of list) {
          const anchor: [number, number] = [
            o.at[0] + o.size[0] / 2,
            o.at[1] + o.size[1] / 2,
          ];
          const place = componentMatrix(
            anchor,
            z0,
            (FACING_QT[o.facing] + interiorArtQuarterTurns(o.designId)) % 4,
          );
          pushMatrix(
            matrices[o.view],
            multiply(
              multiply(GLTF_TO_ZUP, mountRotation("interior", "interior")),
              place,
            ),
          );
        }
        addInstanced(out, geom, null, matrices, "equipment");
      }),
    );
    for (const o of placeholders) {
      const inset = 0.08;
      const lo = [o.at[0] + inset, o.at[1] + inset, z0 + 0.01];
      const hi = [
        o.at[0] + o.size[0] - inset,
        o.at[1] + o.size[1] - inset,
        z0 + Math.max(0.3, o.heightTexels * TEXEL),
      ];
      appendBox(fill[o.view], lo, hi);
      const t = 0.035;
      for (const a of [0, 1, 2] as const) {
        const b = (a + 1) % 3;
        const c = (a + 2) % 3;
        for (const vb of [lo[b], hi[b] - t])
          for (const vc of [lo[c], hi[c] - t]) {
            const l = [0, 0, 0];
            const h = [0, 0, 0];
            l[a] = lo[a];
            h[a] = hi[a];
            l[b] = vb;
            h[b] = vb + t;
            l[c] = vc;
            h[c] = vc + t;
            appendBox(edges[o.view], l, h);
          }
      }
    }
    for (const tag of ["both", "flight", "deck"] as const) {
      for (const [kind, g, isFrame] of [
        ["object-fill", fill[tag], false],
        ["object-frame", edges[tag], true],
      ] as const) {
        if (!g.indices.length) continue;
        const mesh = makeMesh(
          scene,
          `${out.dressed.id}:${kind}:${tag}`,
          frame,
          g,
        );
        mesh.material = placeholderMaterial(scene, theme, isFrame);
        setMeshRole(mesh, "proxy");
        out.statics.push({
          mesh,
          tag,
          slot: null,
          triangles: g.indices.length / 3,
          kind,
        });
      }
    }
  }

  /**
   * Soft contact shadows where walls meet the deck (baked-AO stand-in): a translucent black
   * gradient strip on the floor either side of every deck-view wall run. One mesh, deck view.
   */
  function buildContactShadows(
    out: Built,
    [ox, oy]: readonly [number, number],
  ) {
    const props = out.authored?.footings ?? [],
      walls = out.authored?.floorShade;
    if (!out.dressed.contacts.length && !props.length) return;
    const g = {
      positions: [] as number[],
      normals: [] as number[],
      indices: [] as number[],
    };
    const colours: number[] = [];
    const floor = G.deck.floorTopTexels * TEXEL + 0.012;
    // The tile lattice alone misses small pads between its vertices. Feather
    // the fitted contact patch into the existing transparent wall-shadow batch.
    for (const { x0, x1, z0, z1 } of props) {
      const cx = ox - (z0 + z1) / 2,
        cy = oy - (x0 + x1) / 2,
        // Parts on the hull stand on no floor.
        over = walls ? walls.over(cx, cy) : 0;
      if (over === undefined) continue;
      const z = floor + over;
      const a = (z1 - z0) / 2,
        b = (x1 - x0) / 2;
      const start = g.positions.length / 3;
      g.positions.push(cx, cy, z);
      g.normals.push(0, 0, 1);
      colours.push(0, 0, 0, 0.69);
      for (const [pad, alpha] of [
        [0, 0.58],
        // What is tall and wide takes the light from more of the floor.
        [Math.min(0.42, Math.max(0.24, Math.min(a, b) * 0.4)), 0],
      ]) {
        for (const [u, v] of [
          [-1, -0.72],
          [-0.72, -1],
          [0.72, -1],
          [1, -0.72],
          [1, 0.72],
          [0.72, 1],
          [-0.72, 1],
          [-1, 0.72],
        ]) {
          g.positions.push(cx + u * (a + pad), cy + v * (b + pad), z);
          g.normals.push(0, 0, 1);
          colours.push(0, 0, 0, alpha);
        }
      }
      for (let i = 0; i < 8; i++) {
        const j = start + 1 + i,
          k = start + 1 + ((i + 1) % 8);
        g.indices.push(start, j, k, j, j + 8, k + 8, j, k + 8, k);
      }
    }
    if (walls) {
      const first = g.positions.length / 3;
      // Over a carpet as well: nothing else lies on the floor so close to a wall.
      for (let i = 0; i < walls.points.length; i += 2) {
        g.positions.push(walls.points[i]!, walls.points[i + 1]!, floor + 0.028);
        g.normals.push(0, 0, 1);
      }
      for (const alpha of walls.alphas) colours.push(0, 0, 0, alpha);
      for (const i of walls.indices) g.indices.push(first + i);
    }
    const W = 0.42,
      z = floor;
    for (const [a, b] of walls ? [] : out.dressed.contacts) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-6) continue;
      const n = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
      for (const side of [1, -1]) {
        const base = g.positions.length / 3;
        const o = [n[0] * W * side, n[1] * W * side];
        for (const [p, far] of [
          [a, 0],
          [b, 0],
          [b, 1],
          [a, 1],
        ] as const) {
          g.positions.push(p[0] + o[0] * far, p[1] + o[1] * far, z);
          g.normals.push(0, 0, 1);
          colours.push(0, 0, 0, far ? 0 : CONTACT_STRIP_OPACITY);
        }
        if (side > 0)
          g.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        else g.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
      }
    }
    const mesh = makeMesh(
      scene,
      `${out.dressed.id}:contact-shadows`,
      frame,
      g,
      colours,
    );
    mesh.hasVertexAlpha = true;
    mesh.isPickable = false;
    const mat = new StandardMaterial(
      `${out.dressed.id}:contact-shadows`,
      scene,
    );
    mat.disableLighting = true;
    mat.diffuseColor = Color3.Black();
    mat.specularColor = Color3.Black();
    mat.emissiveColor = Color3.Black();
    mat.disableDepthWrite = true;
    mat.backFaceCulling = false;
    mat.alpha = 0.999; // force the transparent pass so vertex alpha blends
    mesh.material = mat;
    out.materials.push(mat);
    setMeshRole(mesh, "effect");
    out.statics.push({
      mesh,
      tag: "deck",
      slot: null,
      triangles: g.indices.length / 3,
      kind: "pool",
    });
  }

  function buildLightPools(out: Built, orbital?: ShipPrefabDocumentV1) {
    // Keep the pink accent on the signage. A smaller amber pool leaves the
    // cooler perimeter visible next to the seating and the wall displays.
    const lounges = new Set(
      orbital?.rooms.filter((r) => r.type === "lounge").map((r) => r.id),
    );
    const aisles = new Set(
      orbital?.rooms.filter((r) => r.type === "corridor").map((r) => r.id),
    );
    const lights = out.dressed.lights;
    if (!lights.length) return;
    const tex = new DynamicTexture(
      `prefab-light-pool`,
      { width: 64, height: 64 },
      scene,
      true,
    );
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,0.8)");
    grad.addColorStop(0.5, "rgba(255,255,255,0.3)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    tex.hasAlpha = true;
    tex.update(true);
    const mat = new StandardMaterial(`${out.dressed.id}:light-pools`, scene);
    mat.disableLighting = true;
    mat.diffuseColor = Color3.Black();
    mat.specularColor = Color3.Black();
    mat.emissiveTexture = tex;
    mat.opacityTexture = tex;
    mat.alphaMode = Constants.ALPHA_ADD;
    // Leave room for the fitted bulkhead lamps and the metal between pools.
    // This secondary bounce follows the same power envelope in the client.
    if (orbital) {
      mat.alpha = 0.26;
      mat.metadata = { orbitalPool: true, mutableMaterial: true };
    }
    mat.disableDepthWrite = true;
    out.textures.push(tex);
    out.materials.push(mat);
    const per: Record<
      DressView,
      {
        positions: number[];
        normals: number[];
        indices: number[];
        uvs: number[];
        colours: number[];
      }
    > = {
      both: { positions: [], normals: [], indices: [], uvs: [], colours: [] },
      flight: { positions: [], normals: [], indices: [], uvs: [], colours: [] },
      deck: { positions: [], normals: [], indices: [], uvs: [], colours: [] },
    };
    const z = G.deck.floorTopTexels * TEXEL + 0.02;
    for (const l of lights) {
      const g = per[l.view];
      const warm = lounges.has(l.room);
      const aisle = aisles.has(l.room);
      const spill = aisle ? [0.74, 0.83, 1] : warm ? [1, 0.56, 0.24] : l.colour;
      const r = (1.2 + l.intensity * 1.6) * (orbital && !aisle ? 0.64 : 1);
      const quad = (x0: number, y0: number, x1: number, y1: number) => {
        if (x1 <= x0 || y1 <= y0) return;
        const base = g.positions.length / 3;
        for (const [x, y] of [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ]) {
          g.positions.push(x, y, z);
          g.normals.push(0, 0, 1);
          g.uvs.push(
            0.5 + (x - l.at[0]) / (2 * r),
            0.5 + (y - l.at[1]) / (2 * r),
          );
          const k = Math.min(1, 0.35 + l.intensity * 0.5);
          g.colours.push(spill[0] * k, spill[1] * k, spill[2] * k, 1);
        }
        g.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      };
      const x0 = l.at[0] - r,
        y0 = l.at[1] - r,
        x1 = l.at[0] + r,
        y1 = l.at[1] + r;
      // A pool must never project beyond the hull, through a stair opening
      // or into a neighbouring cabin. Preserve continuous UVs on each tile.
      if (out.authored) {
        for (const tile of out.authored.plan.interiors[0]?.floors ?? []) {
          if (tile.partial || tile.room !== l.room) continue;
          const [x, y] = tile.cell;
          quad(
            Math.max(x, x0),
            Math.max(y, y0),
            Math.min(x + 1, x1),
            Math.min(y + 1, y1),
          );
        }
      } else quad(x0, y0, x1, y1);
    }
    for (const tag of ["both", "flight", "deck"] as const) {
      const g = per[tag];
      if (!g.indices.length) continue;
      const mesh = new Mesh(`${out.dressed.id}:light-pools:${tag}`, scene);
      const vd = new VertexData();
      vd.positions = g.positions;
      vd.normals = g.normals;
      vd.indices = g.indices;
      vd.uvs = g.uvs;
      vd.colors = g.colours;
      vd.applyToMesh(mesh);
      mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation; // see makeMesh
      mesh.parent = frame;
      mesh.isPickable = false;
      mesh.material = mat;
      setMeshRole(mesh, "effect");
      out.statics.push({
        mesh,
        tag,
        slot: null,
        triangles: g.indices.length / 3,
        kind: "pool",
      });
    }
    // Ceiling lights, one per room: linear falloff to a range sized to the room so small ships
    // are evenly lit in any scene environment (the game has no IBL inside hulls).
    const count = Math.max(
      0,
      Math.min(MAX_ROOM_LIGHTS, options.roomLights ?? lights.length),
    );
    [...lights]
      .sort((a, b) => b.intensity - a.intensity)
      .slice(0, count)
      .forEach((l) => {
        const light = new PointLight(
          `${out.dressed.id}:room-light:${l.room}`,
          new Vector3(l.at[0], l.at[1], l.at[2]),
          scene,
        );
        light.parent = frame;
        light.diffuse = new Color3(
          ...((lounges.has(l.room) ? [1, 0.78, 0.58] : l.colour).map(
            (c) => 0.35 + 0.65 * c,
          ) as [number, number, number]),
        );
        light.specular = orbital ? light.diffuse.scale(0.16) : Color3.Black();
        light.falloffType = Light.FALLOFF_STANDARD;
        light.intensity = 1.0 + l.intensity * 0.8;
        light.range =
          orbital && !aisles.has(l.room)
            ? 3.1 + l.intensity * 1.6
            : 4.5 + l.intensity * 3;
        light.shadowEnabled = false; // This room fixture owns no shadow generator.
        out.lights.push({
          light,
          tag: l.view,
          ownerId: `${lightOwner}:room:${l.room}`,
        });
      });
  }

  function apply(b: Built) {
    b.authored?.setView(view);
    b.access?.setView(view);
    b.previewDoors?.setView(view);
    for (const e of b.instanced) {
      const m = e.matrices;
      const data = new Float32Array(m.both.length + m[view].length);
      data.set(m.both, 0);
      data.set(m[view], m.both.length);
      e.count = data.length / 16;
      if (!e.count) {
        e.mesh.setEnabled(false);
        continue;
      }
      e.mesh.thinInstanceSetBuffer("matrix", data, 16, true);
      e.mesh.thinInstanceRefreshBoundingInfo(false);
      e.mesh.setEnabled(true);
    }
    for (const s of b.statics) s.mesh.setEnabled(shows(s.tag, view));
    for (const d of b.decals) d.mesh.setEnabled(shows(d.tag, view));
    for (const l of b.lights) {
      registerLocalPbrLight(l.light, l.ownerId);
      const enabled = shows(l.tag, view);
      if (l.light.isEnabled(false) !== enabled) l.light.setEnabled(enabled);
    }
  }

  /** Native equipment slots normally share a scene-wide material pool.
   * Isolate the small number of solid-colour copies in this preview build. */
  function paintNativeSlots(b: Built) {
    const paint = b.paint;
    if (!paint) return;
    const applySlot = ({ mesh, slot }: InstancedEntry | StaticEntry) => {
      if (!slot || slot === "glass" || EMISSIVE.has(slot)) return;
      const base = mesh.material;
      if (
        !(base instanceof PBRMaterial) ||
        base.getActiveTextures().some((t) => t !== base.reflectionTexture)
      )
        return;
      const channel =
        paint.kit.paintMapping?.get(
          `slot${SHIP_KIT_SLOTS.indexOf(slot)}_${slot}`,
        ) ?? slot;
      if (channel === "original") return;
      const colour = paint.kit.colours[theme]?.[channel];
      if (!colour) return;
      let copy = paint.copies.get(base);
      if (!copy) {
        // A full PBR clone duplicates the shared HDR reflection environment.
        // Reuse the finish's scene resources and own only this solid paint.
        copy = new PBRMaterial(base.name + ":preview", scene);
        setPbrLightBudget(copy, GAME_PBR_LIGHT_LIMIT);
        copy.metallic = base.metallic;
        copy.roughness = base.roughness;
        applySurfaceFinish(copy, shipSlotFamily(slot) ?? "plastic-light");
        copy.albedoColor.set(...colour);
        paint.copies.set(base, copy);
      }
      mesh.material = copy;
    };
    for (const entry of b.instanced) applySlot(entry);
    for (const entry of b.statics)
      if (entry.kind === "generated" || entry.kind === "standin")
        applySlot(entry);
  }

  function release(b: Built) {
    b.previewDoors?.dispose();
    b.access?.dispose();
    b.authored?.dispose();
    b.variant?.release();
    for (const e of b.instanced) e.mesh.dispose();
    for (const s of b.statics) s.mesh.dispose();
    for (const l of b.lights) l.light.dispose();
    for (const t of b.textures) t.dispose();
    for (const m of b.materials) m.dispose();
    if (b.paint) for (const m of b.paint.copies.values()) m.dispose();
    disposeDecals(b.decals);
  }

  async function rebuild(
    d: ShipPrefabDocumentV1,
    kit?: LocalTemplate,
    installations?: DeckInstallations,
  ) {
    const mine = ++generation;
    const next = await build(d, true, kit, installations);
    if (disposed || mine !== generation) {
      release(next);
      return;
    }
    show(next);
  }
  function show(next: Built) {
    next.authored?.takeOver();
    if (built && next.retainBatches) {
      // Contact shadows belong to the new furniture. Keep the independent
      // equipment batches, including the compiled materials on the hull.
      next.statics.push(
        ...built.statics.filter((part) => part.kind !== "pool"),
      );
      built.statics = built.statics.filter((part) => part.kind === "pool");
      next.componentGlbs = built.componentGlbs;
      next.componentStandins = built.componentStandins;
    }
    if (built) release(built);
    built = next;
    applyFrame(frame, prefabOrigin(next.document));
    apply(next);
    next.applied = true;
  }

  try {
    await rebuild(doc, options.localTemplate, options.installations);
  } catch (error) {
    frame.dispose();
    root.dispose();
    throw error;
  }

  const handle: PrefabShipView = {
    root,
    get mapExhaust() {
      return built?.authored?.mapExhaust;
    },
    get dressed() {
      return built!.dressed;
    },
    setView(v) {
      if (v === view || options.exteriorOnly) return;
      view = v;
      if (built) apply(built);
    },
    meshesOf(v) {
      return [
        ...(built?.authored?.banks ?? [])
          .filter((bank) => bank.tag === v)
          .flatMap((bank) => bank.parent.getChildMeshes()),
        ...(built?.statics ?? [])
          .filter(({ tag }) => shows(tag, v))
          .map(({ mesh }) => mesh),
      ];
    },
    withHullClosed(draw) {
      const b = built;
      if (!b || view === "flight") return draw();
      const show = (v: PrefabShipPresentation) => {
        b.authored?.showHull(v);
        for (const { mesh, tag } of [...b.statics, ...b.decals])
          mesh.setEnabled(shows(tag, v));
      };
      show("flight");
      try {
        draw();
      } finally {
        show(view);
      }
    },
    update: (d, kit, installations) => rebuild(d, kit, installations),
    async prepareRooms(d, installations, furnishings, pause) {
      const mine = ++generation;
      options = { ...options, furnishings };
      const next = await build(d, true, undefined, installations, {
        previous: built!,
        pause,
      });
      // Nothing of it is in the picture yet, not even over the old markings.
      const loose = [...next.instanced, ...next.statics, ...next.decals].map(
        ({ mesh }) => mesh,
      );
      for (const mesh of loose) mesh.setEnabled(false);
      const fresh = (next.authored?.banks ?? [])
        .filter((bank) => !built?.authored?.banks.includes(bank))
        .map((bank) => bank.parent);
      return {
        meshes: fresh
          .flatMap((node): AbstractMesh[] => node.getChildMeshes())
          .concat(loose),
        lamps: fresh.flatMap((node) =>
          node
            .getDescendants<Light>(false, (n) => n instanceof Light)
            .filter((lamp) => lamp.isEnabled(false)),
        ),
        show() {
          if (disposed || mine !== generation) release(next);
          else show(next);
        },
        drop: () => release(next),
      };
    },
    setName(name) {
      if (built)
        writeDecalName(built.decals, name || shownMarkings(built.dressed).name);
    },
    setTheme(t) {
      theme = t;
      if (!built) return;
      built.authored?.setTheme(t);
      for (const e of built.instanced)
        if (
          e.slot &&
          e.mesh.material?.metadata?.shipAuthoredPalette !== "plasma"
        )
          e.mesh.material = e.mesh.material?.metadata?.shipAuthoredPalette
            ? referenceFloraMaterial(
                scene,
                roleSlotMaterial(scene, t, e.slot, roleOf(e.mesh)),
              )
            : normalDetailMaterial(
                roleSlotMaterial(scene, t, e.slot, roleOf(e.mesh)),
                normalDetailSelectionOf(e.mesh.material),
                meshGeometry(e.mesh) ?? undefined,
              );
      for (const s of built.statics) {
        if (s.mesh.material?.metadata?.shipAuthoredPalette === "plasma")
          continue;
        if (s.kind === "generated" || s.kind === "standin")
          s.mesh.material = s.mesh.material?.metadata?.shipAuthoredPalette
            ? referenceFloraMaterial(
                scene,
                roleSlotMaterial(scene, t, s.slot!, roleOf(s.mesh)),
              )
            : normalDetailMaterial(
                roleSlotMaterial(scene, t, s.slot!, roleOf(s.mesh)),
                normalDetailSelectionOf(s.mesh.material),
                meshGeometry(s.mesh) ?? undefined,
              );
        else if (s.kind === "plume") s.mesh.material = plumeMaterial(scene, t);
        else if (s.kind === "object-fill" || s.kind === "object-frame")
          s.mesh.material = placeholderMaterial(
            scene,
            t,
            s.kind === "object-frame",
          );
      }
      for (const d of built.decals) applyDecalTheme(d, t);
      if (built.paint) paintNativeSlots(built);
    },
    dispose() {
      disposed = true;
      if (built) release(built);
      built = null;
      frame.dispose();
      root.dispose();
    },
    metrics() {
      const b = built;
      const engine = scene.getEngine();
      const drawCalls = engine._drawCalls?.current ?? 0;
      if (!b)
        return {
          drawCalls,
          instances: 0,
          triangles: 0,
          pieces: 0,
          meshes: 0,
          kitTriangles: 0,
          generatedTriangles: 0,
          glbTriangles: 0,
          effectTriangles: 0,
          componentGlbs: 0,
          componentStandins: 0,
        };
      let instances = 0;
      let kitTriangles = 0;
      let generatedTriangles = 0;
      let glbTriangles = 0;
      let effectTriangles = 0;
      let triangles = 0;
      let meshes = 0;
      const pieces = new Set<string>();
      if (b.previewDoors) {
        const count = b.previewDoors.instances();
        instances += count;
        meshes += b.previewDoors.meshes().filter((m) => m.isEnabled()).length;
        triangles += count * 12;
        generatedTriangles += count * 12;
      }
      for (const mesh of b.access?.meshes() ?? []) {
        if (!mesh.isEnabled()) continue;
        const count = mesh.getTotalIndices() / 3;
        meshes++;
        triangles += count;
        glbTriangles += count;
      }
      if (b.authored) {
        for (const bank of b.authored.banks) {
          if (bank.tag !== view) continue;
          instances += bank.loaded.report.instances;
          const nativeTriangles = bank.loaded.report.placedTriangles;
          triangles += nativeTriangles;
          kitTriangles += bank.loaded.report.placementRanges
            .filter((r) => r.role !== "equipment")
            .reduce((sum, r) => sum + r.indexCount / 3, 0);
          glbTriangles += nativeTriangles;
          meshes += bank.loaded.meshes.length;
          for (const mesh of bank.structure?.meshes ?? []) {
            const count = mesh.getTotalIndices() / 3;
            meshes++;
            triangles += count;
            generatedTriangles += count;
          }
          if (!bank.room && view === "deck" && b.authored.cargoFloor) {
            meshes++;
            const count = b.authored.cargoFloor.getTotalIndices() / 3;
            triangles += count;
            effectTriangles += count;
          }
          if (bank.prints) {
            meshes++;
            triangles += bank.prints.triangles;
            effectTriangles += bank.prints.triangles;
          }
          for (const range of bank.loaded.report.placementRanges)
            pieces.add(range.piece);
        }
      }
      for (const e of b.instanced)
        if (e.mesh.isEnabled() && e.count) {
          instances += e.count;
          meshes++;
          triangles += e.triangles * e.count;
          glbTriangles += e.triangles * e.count;
          if (e.piece) {
            pieces.add(e.piece);
            kitTriangles += e.triangles * e.count;
          }
        }
      for (const s of b.statics)
        if (s.mesh.isEnabled()) {
          meshes++;
          triangles += s.triangles;
          if (s.origin) {
            glbTriangles += s.origin.glb;
            generatedTriangles += s.origin.ts;
          } else if (s.kind === "generated" || s.kind === "standin")
            generatedTriangles += s.triangles;
          else effectTriangles += s.triangles;
        }
      for (const d of b.decals)
        if (d.mesh.isEnabled()) {
          meshes++;
          triangles += 2 * (d.slots?.length ?? 1);
        }
      return {
        visualRevision: b.authored?.revision ?? b.variant?.manifest.revision,
        drawCalls,
        instances,
        triangles,
        pieces: pieces.size,
        meshes,
        kitTriangles,
        generatedTriangles,
        glbTriangles,
        effectTriangles,
        componentGlbs:
          b.componentGlbs + (b.authored?.nativeComponentCount ?? 0),
        componentStandins: b.componentStandins,
      };
    },
    emissiveMeshes() {
      if (!built) return [];
      return [
        ...(built.authored?.emissiveMeshes() ?? []),
        ...built.instanced
          .filter((e) => e.slot && EMISSIVE.has(e.slot))
          .map((e) => e.mesh),
        ...built.statics
          .filter(
            (s) =>
              (s.slot && EMISSIVE.has(s.slot)) ||
              s.kind === "plume" ||
              s.kind === "object-frame",
          )
          .map((s) => s.mesh),
      ];
    },
  };
  return handle;
}

/** Plain 12-triangle box (placeholders), outward winding. */
function appendBox(out: GeometryBuilder, lo: number[], hi: number[]) {
  const faces: [number, number][] = [
    [0, -1],
    [0, 1],
    [1, -1],
    [1, 1],
    [2, -1],
    [2, 1],
  ];
  for (const [axis, side] of faces) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    const n = [0, 0, 0];
    n[axis] = side;
    const start = out.positions.length / 3;
    for (const [su, sv] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]) {
      const p = [0, 0, 0];
      p[axis] = side > 0 ? hi[axis] : lo[axis];
      p[u] = su ? hi[u] : lo[u];
      p[v] = sv ? hi[v] : lo[v];
      out.positions.push(p[0], p[1], p[2]);
      out.normals.push(n[0], n[1], n[2]);
    }
    // (u, v, axis) is a right-handed cycle, so u x v = +axis: counter-clockwise for side > 0.
    if (side > 0)
      out.indices.push(
        start,
        start + 1,
        start + 2,
        start,
        start + 2,
        start + 3,
      );
    else
      out.indices.push(
        start,
        start + 2,
        start + 1,
        start,
        start + 3,
        start + 2,
      );
  }
  out.boxes++;
}
