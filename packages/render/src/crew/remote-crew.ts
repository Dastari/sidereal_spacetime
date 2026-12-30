import { EVA } from "@sidereal/sim/eva";
import { steadyCrewDetails } from "../render-quality";
import { qualityOf } from "../quality-presets";
import { BODY_HEIGHT_M, MUZZLE_HEIGHT_M } from "@sidereal/sim/body";
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import "@babylonjs/core/Meshes/instancedMesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  castCharacterBeam,
  characterBeamTarget,
} from "@sidereal/sim/combat-damage";
import { appearFades, canAppear } from "../appear-fade";
import { setMeshRole } from "../mesh-roles";
import { evaTetherMount } from "../eva/eva-tethers";
import {
  hullHold,
  poseOutside,
  turnOutside,
  type HullPoint,
  type SpaceHold,
} from "../eva/eva-hands";
import type { CrewAppearance } from "./appearance";
import type { SeatContact } from "./seat-presentation";
import {
  nameScale,
  NAME_PLATE,
  pagePixelsPerMetre,
  paintName,
} from "./name-label";
import { createVoxelCrewVisual } from "./voxel-crew";
import { NamePlacement, placeNames } from "./name-placement";
import { createJoinedBody, type JoinedBody } from "./joined-body";
import type { VisorEvent } from "./crew-visor";
import type { LampBearer } from "../ship-lamps/bodies";
import { createVoxelCrewOutfit } from "./voxel-crew-outfit";
import { createVoxelHeldItem, type VoxelHeldItem } from "./voxel-held-item";
import { createCrewLocomotion } from "./crew-locomotion";
import { createRemoteCrewMotion } from "./remote-crew-motion";
import {
  assignCrewTiers,
  CREW_LOD,
  type CrewLodTier,
  type CrewCrossings,
} from "../presentation-lod";
import type { CrewLoadState } from "./crew-load";
import {
  createWorkSight,
  shownWork,
  workFacing,
  type CrewWorkState,
} from "./crew-work";
import { createVaultRun, type AcceptedVault, type VaultRun } from "./vault-run";
import type { LadderPlace } from "../station-ladder";
import type { VoxelCrewEva, VoxelCrewMotion } from "./voxel-crew-clips";
import { angleDelta } from "../camera";
import { getWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { createEvaBodyPresentation } from "../eva/eva-body";

/** Server-projected presentation of another character (current_interior_crew + visible_crew_presentation). */
export interface RemoteCrewState {
  id: string;
  name: string;
  /** Server deck id when on a station or multi-deck ship, used to match server shot filtering. */
  deckId?: string;
  /** Ship-local metres, the same frame as the local character. */
  localX: number;
  localY: number;
  /** Server-qualified standing elevation (m). */
  elevation: number;
  connected: boolean;
  sprinting: boolean;
  /** Ducked behind cover, unless aiming. */
  crouched?: boolean;
  /** On one knee after a hit that almost killed (Last Stand). */
  kneeling?: boolean;
  vault?: AcceptedVault;
  /** What its hands are busy with, and where that is. */
  work?: CrewWorkState;
  /** What it has in the arms. */
  load?: CrewLoadState;
  seated: boolean;
  /** Authored seat view direction from the admitted prefab (Babylon yaw). */
  seatFacing?: number;
  seatContact?: SeatContact;
  dead: boolean;
  /** The gun may be held while aim is inactive. */
  weaponDrawn?: boolean;
  aimActive: boolean;
  aimAngle: number;
  /** Changes once per accepted shot; the first value seen is a baseline, not a shot. */
  shotSequence: bigint;
  /** Ship-local end of the latest accepted shot. */
  shot?: { x: number; y: number; struck: boolean };
  appearance: CrewAppearance;
  /** r001 item in hand (the inventory definition's crewItemId), or null for an empty hand. */
  heldItem: string | null;
  secondaryHandOccupied?: boolean;
  /** Outside a ship (EVA, `visible_eva_bodies`): zero-g / maglock pose and heading. */
  eva?: VoxelCrewEva & { localHeading: number; hull?: HullPoint };
}

/** The body on its way over an obstacle instead of where the walk has it. */
const across = <T extends { x: number; y: number }>(
  walked: T,
  over: ReturnType<VaultRun["frame"]>,
): T =>
  over
    ? {
        ...walked,
        ...{ x: over.place.x, y: over.place.y },
        yaw: over.yaw,
        moving: false,
        speed: 0,
      }
    : walked;

/**
 * Skinned full-detail bodies drawn at once (nearest first). Every other body the server delivers
 * is still drawn, as an instanced marker body (crew LOD C3): no cap hides a perceived character
 * (wiki `Architecture/Visibility and Interest Management`, hard rule 5).
 */
export const REMOTE_CREW_FULL_BODIES = CREW_LOD.fullBodyBudget;
/** Beam height used by the authoritative shot (see the server beam and the local impact flash). */
const BEAM_HEIGHT_M = 1.3;
const TRACER_MS = 110;
/** After this long a body comes in without the clothes and hair that still load. */
const DRESS_MS = 3000;

type VoxelCrew = Awaited<ReturnType<typeof createVoxelCrewVisual>>;

interface Entry {
  state: RemoteCrewState;
  motion: ReturnType<typeof createRemoteCrewMotion>;
  gait: ReturnType<typeof createCrewLocomotion>;
  vault: VaultRun;
  work: ReturnType<typeof createWorkSight>;
  /** Presentation tier (presentation-lod.ts); a marker body is still a drawn, perceived body. */
  tier: CrewLodTier;
  /** Marker tier: one instance of the shared low-poly body. */
  marker?: InstancedMesh;
  /** Bumped on every tier change: a body load from an older promotion is discarded. */
  generation: number;
  crew?: VoxelCrew;
  outfit?: ReturnType<typeof createVoxelCrewOutfit>;
  /** Shares the local character’s held item attachments. */
  held?: VoxelHeldItem;
  /** All of the above in a few draws, while nothing changes on it. */
  joined?: JoinedBody;
  appearanceKey: string;
  /** Name label; absent where no 2D canvas exists (headless tests). */
  label?: Mesh;
  labelKey: string;
  labelWarmWaited?: number;
  labelWarmStartedMs?: number;
  labelShown?: boolean;
  namePlace?: NamePlacement;
  lastShot?: bigint;
  evaBody?: ReturnType<typeof createEvaBodyPresentation>;
  /** The way it is turned outside. */
  evaYaw?: number;
  /** Its turn while it is on a ladder, and until it looks its own way again. */
  climbYaw?: number;
  /** Not in the picture yet: it fades in with the first model that can be drawn. */
  fresh?: boolean;
  /** Its body has no clothes and hair yet. It is not drawn before it has, or before this time. */
  dressBy?: number;
  /** Out of sight: drawn until it has faded, and nobody can find it any more. */
  leaving?: boolean;
  /** In space: where it was in the frame of the ship, and how fast it went there (m/s). */
  way?: { x: number; y: number; vx: number; vy: number };
  disposed: boolean;
}

function passed(
  last: Entry["way"],
  { x, y }: { x: number; y: number },
  dt: number,
): NonNullable<Entry["way"]> {
  if (!last || !dt) return { x, y, vx: last?.vx ?? 0, vy: last?.vy ?? 0 };
  return {
    ...{ x, y },
    vx: last.vx + ((x - last.x) / dt - last.vx) * 0.3,
    vy: last.vy + ((y - last.y) / dt - last.vy) * 0.3,
  };
}

interface Crew {
  entries: ReadonlyMap<string, Entry>;
  /** Fades somebody out who left, or lets the body of another crew take their place. */
  go(entry: Entry, to?: TransformNode): void;
}
/**
 * All crews of a scene: aboard, in space, behind the glass of a station. Who goes through a lock
 * leaves one and joins another, and has to stay one person for the eye.
 */
const crews = new WeakMap<Scene, Set<Crew>>();
const nodeOf = (entry: Entry) =>
  entry.marker && (entry.tier === "marker" || entry.dressBy !== undefined)
    ? entry.marker
    : (entry.crew?.root ?? entry.marker);

/**
 * Other characters on the viewer's deck, drawn with the same voxel crew runtime as the local
 * character: shared body geometry (one parsed GLB per scene), per-body skeleton, clips, tinted
 * materials, head kit, armour and held item, the molded finish via the outfit, and a name label.
 * Presentation only: positions and poses come from accepted server rows and are never written back.
 */
/** A quick turn, as the own body does it. */
const turned = (from: number, to: number, dt: number) =>
  from + angleDelta(from, to) * -Math.expm1(-dt * 22);

export function createRemoteCrew(
  scene: Scene,
  shipRoot: TransformNode,
  options: {
    now?: () => number;
    /** Full-detail (skinned) body budget; bodies past it are drawn as markers, never hidden. */
    fullBodies?: number;
    assetUrl?: string;
    /** Called when meshes are added or removed (lighting, glow occlusion, molded finish). */
    onMeshesChanged?: () => void;
    /** A helmet visor of another character starts to open or close. */
    onVisor?: (id: string, event: VisorEvent) => void;
    /** Called once per accepted shot of another body (ship-local end point). */
    onShot?: (impact: { x: number; y: number; struck: boolean }) => void;
    /** A short-lived emissive effect mesh (shot tracer) was created (glow inclusion). */
    onEffectMesh?: (mesh: Mesh) => void;
    /** A load in the arms of somebody has come into the scene. */
    onLoad?: (meshes: AbstractMesh[]) => void;
    /** The safety line of somebody outside. */
    line?: (id: string) => SpaceHold | undefined;
    /** Draw the plain green tracer per shot (off where the r001 weapon FX play instead). */
    tracers?: boolean;
    /** The deck action stream triggers the rig directly. */
    combatActions?: boolean;
  } = {},
) {
  const now = options.now ?? (() => performance.now());

  const fades = appearFades(scene);
  const group = canAppear(new TransformNode("remote-crew", scene));
  group.parent = shipRoot;
  const entries = new Map<string, Entry>();
  const crossings: CrewCrossings | undefined = steadyCrewDetails(
    new URLSearchParams(globalThis.location?.search),
  )
    ? new Map()
    : undefined;
  let spraying: ReadonlySet<string> = new Set();
  const all = crews.get(scene) ?? new Set();
  crews.set(scene, all);
  /** The same person in another crew. */
  const elsewhere = ({ state }: Entry) => {
    for (const crew of all) {
      const entry = crew !== self && crew.entries.get(state.id);
      if (entry) return { entry, go: crew.go };
    }
  };
  /** One that has not begun to fade is all there. */
  const comeBack = (node: TransformNode) => {
    if (fades?.fades(node)) fades.arrive(node);
  };
  /** It has its body, or will never have one: nobody waits for it any more. */
  const arrive = (entry: Entry, node?: TransformNode) => {
    if (!entry.fresh) return;
    entry.fresh = false;
    const old = elsewhere(entry);
    if (old?.entry.leaving) old.go(old.entry, node);
    else if (node) fades?.arrive(node);
  };
  let disposed = false;
  let visible = true;
  let reducedMotion = false;
  let lastFrameAt: number | undefined;
  const outside = options.line;
  const onEffectMesh = options.onEffectMesh;
  const usesCombatActions = options.combatActions;
  /** Some bodies are drawn in other meshes. All lists are made anew for it, once in a picture. */
  let rejoined = false;
  const changed = () => {
    rejoined = false;
    if (!disposed) options.onMeshesChanged?.();
  };

  // Some crews use the weapon effect instead and never draw tracers.
  let tracerMaterial: StandardMaterial | undefined;
  const tracers: { mesh: Mesh; start: number }[] = [];

  // Crew LOD C3: one low-poly body source per crowd; every marker body is an instance of it, so
  // any number of marker bodies costs one draw call. Unlit, so it needs no light binding.
  let markerSource: Mesh | undefined;
  let markerMaterial: StandardMaterial | undefined;
  const markerOf = (id: string) => {
    if (!markerSource) {
      markerSource = CreateCylinder(
        "crowd-marker-source",
        {
          height: 1.6,
          diameterTop: 0.34,
          diameterBottom: 0.52,
          tessellation: 8,
        },
        scene,
      );
      // Feet at the origin, like the crew body.
      markerSource.bakeTransformIntoVertices(Matrix.Translation(0, 0.8, 0));
      markerMaterial = new StandardMaterial("crowd-marker", scene);
      markerMaterial.disableLighting = true;
      markerMaterial.emissiveColor = new Color3(0.62, 0.72, 0.86);
      markerMaterial.diffuseColor = Color3.Black();
      markerMaterial.specularColor = Color3.Black();
      markerSource.material = markerMaterial;
      markerSource.parent = group;
      markerSource.isPickable = false;
      markerSource.isVisible = false;
      setMeshRole(markerSource, "effect");
    }
    const marker = markerSource.createInstance("crowd-marker-" + id);
    marker.parent = group;
    marker.isPickable = false;
    marker.setEnabled(false);
    setMeshRole(marker, "effect");
    return marker;
  };

  const canDrawText =
    typeof OffscreenCanvas !== "undefined" || typeof document !== "undefined";
  const makeLabel = (id: string) => {
    if (!canDrawText) return undefined;
    const plane = CreatePlane(
      "remote-crew-label-" + id,
      { width: NAME_PLATE.width, height: NAME_PLATE.height },
      scene,
    );
    setMeshRole(plane, "effect");
    plane.billboardMode = Mesh.BILLBOARDMODE_ALL;
    plane.isPickable = false;
    const texture = new DynamicTexture(
      "remote-crew-label-" + id,
      { width: NAME_PLATE.px, height: NAME_PLATE.py },
      scene,
      true,
    );
    texture.hasAlpha = true;
    const material = new StandardMaterial("remote-crew-label-" + id, scene);
    material.diffuseTexture = texture;
    material.emissiveTexture = texture;
    material.opacityTexture = texture;
    material.disableLighting = true;
    material.backFaceCulling = false;
    plane.material = material;
    plane.parent = group;
    plane.setEnabled(false);
    return plane;
  };
  const drawLabel = (entry: Entry) => {
    const { name, connected, dead } = entry.state;
    const key = `${name}|${connected}|${dead}`;
    if (key === entry.labelKey || !entry.label) return;
    entry.labelKey = key;
    const material = entry.label.material as StandardMaterial;
    const texture = material.diffuseTexture as DynamicTexture;
    const ctx = texture.getContext();
    const place = (entry.namePlace ??= new NamePlacement(entry.state.id));
    place.paintedFraction = paintName(
      ctx as CanvasRenderingContext2D,
      name,
      dead ? "#ff8f8f" : connected ? "#e8f1ff" : "#8b98ab",
    );
    texture.update();
    getWebGPUPipelinePrewarm(scene)?.enqueue(entry.label, "scene");
  };
  // The camera moves before this crew is posed. Use its current view, not
  // the scene transform from the previous draw. Reuse storage for the full tier.
  const names: NamePlacement[] = [];
  const viewport = new Viewport(0, 0, 0, 0);
  const point = Vector3.Zero(),
    projected = Vector3.Zero();
  const viewProjection = new Matrix(),
    toBody = new Matrix();
  const projectHeight = (y: number) => {
    point.y = y;
    return Vector3.ProjectToRef(
      point,
      Matrix.IdentityReadOnly,
      viewProjection,
      viewport,
      projected,
    ).y;
  };
  const sizeLabel = (entry: Entry) => {
    const { label, namePlace: place } = entry,
      camera = scene.activeCamera;
    if (!label?.isEnabled() || !place || !camera) return;
    const at = entry.crew!.root.getAbsolutePosition();
    const px = pagePixelsPerMetre(camera, at);
    const scale = nameScale(px);
    if (!scale) return label.setEnabled(false);
    if (!names.length) {
      const engine = scene.getEngine(),
        css = engine.getHardwareScalingLevel();
      camera.viewport.toGlobalToRef(
        engine.getRenderWidth() * css,
        engine.getRenderHeight() * css,
        viewport,
      );
      camera
        .getViewMatrix()
        .multiplyToRef(camera.getProjectionMatrix(), viewProjection);
    }
    const head = entry.state.dead
      ? 0.2
      : entry.state.crouched || entry.state.seated
        ? BODY_HEIGHT_M.crouched
        : BODY_HEIGHT_M.standing - 0.2;
    const above = 2.04 + (NAME_PLATE.height * scale) / 2;
    point.copyFrom(at);
    place.foot = projectHeight(at.y);
    if (projected.z < 0 || projected.z > 1) return label.setEnabled(false);
    place.head = projectHeight(at.y + head);
    place.chestHeight = head * 0.6;
    place.chest = projectHeight(at.y + place.chestHeight);
    place.x = projected.x;
    place.y = projectHeight(at.y + above);
    place.aboveX = projected.x;
    place.radius = 0.28 * px;
    place.halfWidth =
      (NAME_PLATE.width * scale * px * place.paintedFraction) / 2;
    place.halfHeight = NAME_PLATE.height * scale * px * 0.4;
    place.distance = Vector3.Distance(at, camera.globalPosition);
    label.scaling.setAll(scale);
    place.aboveHeight = above;
    names.push(place);
  };

  const reworn = (entry: Entry) => {
    entry.joined?.touch();
    changed();
  };
  const applyLook = (entry: Entry) => {
    const crew = entry.crew;
    if (!crew || entry.disposed) return;
    const key = JSON.stringify(entry.state.appearance);
    if (key !== entry.appearanceKey) {
      entry.appearanceKey = key;
      entry.joined?.touch();
      crew.customize(entry.state.appearance);
      // Rows say nothing of a closed visor, so that a missing value is a known one.
      entry.outfit?.apply({
        ...entry.state.appearance,
        visorOpen: !!entry.state.appearance.visorOpen,
      });
    }
    entry.held ??= createVoxelHeldItem(scene, crew, {
      onChange: () => reworn(entry),
      resting: () =>
        entry.state.seated ||
        (!entry.state.weaponDrawn &&
          !entry.state.aimActive &&
          !entry.state.eva),
    });
    entry.held.set(entry.state.heldItem);
  };

  function showFull(entry: Entry) {
    const marker = entry.marker,
      body = entry.crew!.root;
    if (!marker) return arrive(entry, body);
    const done = () => {
      marker.dispose();
      entry.marker = undefined;
      changed();
    };
    if (!fades || fades.still || !marker.isEnabled()) done();
    else fades.swap(marker, body, done);
  }

  /** Full tier: load the skinned body, outfit, held item and name label. */
  const promote = (entry: Entry) => {
    entry.tier = "full";
    if (entry.crew) return showFull(entry);
    if (!fades || fades.still) {
      entry.marker?.dispose();
      entry.marker = undefined;
    }
    const token = ++entry.generation;
    entry.label ??= makeLabel(entry.state.id);
    entry.labelKey = "";
    entry.label?.setEnabled(false);
    createVoxelCrewVisual(scene, group, options.assetUrl, {
      onLoad: options.onLoad,
      shared: true,
    })
      .then((crew) => {
        if (entry.disposed || disposed || token !== entry.generation)
          return crew.dispose();
        crew.root.name = "remote-crew-" + entry.state.id;
        crew.root.setEnabled(false);
        entry.crew = crew;
        entry.dressBy = now() + DRESS_MS;
        entry.joined = createJoinedBody(scene, crew, () => (rejoined = true));
        entry.outfit = createVoxelCrewOutfit(scene, crew, {
          onChange: () => reworn(entry),
          onVisor: (event) => options.onVisor?.(entry.state.id, event),
        });
        if (entry.label) {
          entry.label.parent = crew.root;
          entry.label.position.set(0, 2.15, 0);
        }
        applyLook(entry);
        changed();
      })
      .catch((error) => {
        if (entry.disposed || disposed || token !== entry.generation) return;
        console.warn("remote crew body unavailable", error);
        arrive(entry);
      });
  };

  /** Release the full-detail body (skinned mesh, outfit, held item, label, EVA effects). */
  const releaseFull = (entry: Entry) => {
    entry.generation++;
    entry.joined?.dispose();
    entry.joined = undefined;
    entry.held?.dispose();
    entry.held = undefined;
    entry.outfit?.dispose();
    entry.outfit = undefined;
    const material = entry.label?.material;
    entry.label?.dispose();
    entry.label = undefined;
    entry.namePlace = undefined;
    material?.dispose(true, true);
    entry.evaBody?.dispose();
    entry.evaBody = undefined;
    const hadBody = !!entry.crew;
    entry.crew?.dispose();
    entry.crew = undefined;
    entry.dressBy = undefined;
    entry.appearanceKey = "";
    if (hadBody) changed();
  };

  /** Marker tier: the body stays on screen as an instance of the shared low-poly body. */
  const demote = (entry: Entry) => {
    entry.tier = "marker";
    entry.marker ??= markerOf(entry.state.id);
    const body = entry.crew?.root;
    if (fades && !fades.still && body?.isEnabled()) {
      entry.label?.setEnabled(false);
      fades.swap(body, entry.marker, () => releaseFull(entry));
    } else releaseFull(entry);
    arrive(entry, entry.marker);
  };

  const create = (state: RemoteCrewState, tier: CrewLodTier) => {
    const entry: Entry = {
      state,
      motion: createRemoteCrewMotion(),
      gait: createCrewLocomotion(),
      vault: createVaultRun(),
      work: createWorkSight(),
      tier,
      generation: 0,
      appearanceKey: "",
      labelKey: "",
      fresh: true,
      disposed: false,
    };
    entries.set(state.id, entry);
    // The body that leaves elsewhere stays until this one can be drawn.
    const old = elsewhere(entry)?.entry,
      node = old?.leaving && nodeOf(old);
    if (node) comeBack(node);
    if (tier === "full") promote(entry);
    else demote(entry);
    return entry;
  };

  const destroy = (id: string) => {
    const entry = entries.get(id);
    if (!entry) return;
    entry.disposed = true;
    entries.delete(id);
    arrive(entry);
    releaseFull(entry);
    entry.marker?.dispose();
    entry.marker = undefined;
    changed();
  };

  const leave = (id: string) => {
    const entry = entries.get(id)!;
    if (entry.leaving) return;
    entry.leaving = true;
    const next = elsewhere(entry)?.entry;
    if (!next || next.leaving) return self.go(entry);
    if (next.fresh) return;
    const node = nodeOf(next);
    self.go(entry, node && fades?.fades(node) ? node : undefined);
  };
  const self: Crew = {
    entries,
    go(entry, to) {
      const { id } = entry.state,
        node = nodeOf(entry);
      // The other tier may still be contributing dots. Stop it too, even if
      // the new body was still waiting for its outfit when the row left.
      if (entry.marker && node === entry.marker && entry.dressBy !== undefined)
        releaseFull(entry);
      if (!entry.crew && entry.marker) entry.generation++;
      if (!fades || fades.still || !node?.isEnabled()) {
        if (to) fades?.arrive(to);
        destroy(id);
      } else if (to) {
        fades.drop(to);
        fades.swap(node, to, () => destroy(id));
      } else {
        const other = node === entry.marker ? entry.crew?.root : entry.marker;
        if (other && fades.fades(other)) {
          // Wait for both halves, including a reversal very near zero.
          let left = 2;
          const end = (part: TransformNode) =>
            fades.leave(part, () => {
              if (!--left) return destroy(id);
              if (part === entry.marker) {
                entry.marker.dispose();
                entry.marker = undefined;
              } else releaseFull(entry);
            });
          end(other);
          end(node);
        } else fades.leave(node, () => destroy(id));
      }
    },
  };
  all.add(self);
  const belt = (id: string, out: Vector3) => {
    const entry = entries.get(id);
    if (!entry?.state.eva) return false;
    return entry.marker
      ? evaTetherMount(entry.marker, out, 0.8)
      : evaTetherMount(entry.crew?.socketNodes["socket.belt"], out);
  };
  const fireTracer = (entry: Entry) => {
    const shot = entry.state.shot;
    const crew = entry.crew;
    if (!shot || !crew) return;
    const ship = shipRoot.computeWorldMatrix(true);
    const muzzle = entry.held?.muzzle()?.position;
    const origin =
      muzzle ??
      Vector3.TransformCoordinates(
        crew.root.position.add(new Vector3(0, BEAM_HEIGHT_M, 0)),
        ship,
      );
    const end = Vector3.TransformCoordinates(
      new Vector3(shot.x, crew.root.position.y + BEAM_HEIGHT_M, -shot.y),
      ship,
    );
    const length = Vector3.Distance(origin, end);
    options.onShot?.(shot);
    if (length < 0.05 || reducedMotion || options.tracers === false) return;
    const mesh = CreateBox("remote-crew-tracer", { size: 1 }, scene);
    setMeshRole(mesh, "effect");
    if (!tracerMaterial) {
      tracerMaterial = new StandardMaterial("remote-crew-tracer", scene);
      tracerMaterial.disableLighting = true;
      tracerMaterial.emissiveColor = new Color3(0.15, 1, 0.35);
      tracerMaterial.diffuseColor = Color3.Black();
    }
    mesh.material = tracerMaterial;
    mesh.isPickable = false;
    mesh.position.copyFrom(origin.add(end).scale(0.5));
    mesh.scaling.set(0.018, 0.018, length);
    mesh.lookAt(end);
    tracers.push({ mesh, start: now() });
    options.onEffectMesh?.(mesh);
  };

  return {
    group,
    /** Replace the visible set (called whenever accepted rows change). */
    sync(states: readonly RemoteCrewState[], local?: { x: number; y: number }) {
      if (disposed) return;
      const t = now();
      if (!local) crossings?.clear();
      // Every delivered body is drawn; the nearest get the full tier (presentation-lod.ts).
      const tiers = assignCrewTiers(
        states.map((s, i) => {
          const entry = entries.get(s.id);
          return {
            id: s.id,
            distanceM: local
              ? Math.hypot(s.localX - local.x, s.localY - local.y)
              : i,
            previous: entry?.tier,
            urgent: s.aimActive || s.shotSequence !== entry?.state.shotSequence,
          };
        }),
        options.fullBodies ?? qualityOf(scene).crowds,
        local && crossings ? { now: t, pending: crossings } : undefined,
      );
      for (const id of [...entries.keys()]) if (!tiers.has(id)) leave(id);
      for (const state of states) {
        const tier = tiers.get(state.id)!;
        let entry = entries.get(state.id);
        if (entry?.leaving) {
          entry.leaving = false;
          const node = nodeOf(entry);
          if (entry.crew && entry.marker && entry.dressBy === undefined) {
            if (entry.tier === "full") showFull(entry);
            else demote(entry);
          } else if (node) comeBack(node);
          if (entry.tier === "full" && !entry.crew && entry.marker)
            promote(entry);
          if (entry.tier === "marker" && !entry.marker) demote(entry);
        }
        if (!entry) entry = create(state, tier);
        else if (entry.tier !== tier) {
          if (tier === "full") promote(entry);
          else demote(entry);
        }
        entry.state = state;
        entry.motion.push(t, state.localX, state.localY, state.elevation);
        applyLook(entry);
        drawLabel(entry);
      }
    },
    /** Per render frame: place, pose and animate every loaded body. */
    frame(
      show: boolean,
      options: {
        reducedMotion?: boolean;
        /** Called only when they are drawn, a few times a second. */
        aside?: boolean;
        /** The floor under a walker where it is drawn: stairs and lift cabins.
         * Undefined while that floor itself is not drawn. */
        heightOf?: (x: number, y: number, z: number) => number | undefined;
        /** The steps at somebody's feet, or undefined on a level floor. */
        groundAt?: (
          x: number,
          y: number,
          z: number,
        ) => VoxelCrewMotion["ground"];
        /** Where somebody on a ladder is drawn. */
        ladderAt?: (x: number, y: number, z: number) => LadderPlace | undefined;
        /** Is this place drawn? The server sends people a little before their room comes into
         * view, and whoever left goes with their room, however much of them has faded. */
        shows?: (x: number, y: number, z: number) => boolean;
        /** False where somebody else writes the names, as developer mode does. */
        names?: boolean;
      } = {},
    ) {
      if (disposed) return;
      visible = show;
      reducedMotion = !!options.reducedMotion;
      const t = now();
      const dt = Math.min(
        options.aside ? 1 : 0.1,
        Math.max(0, (t - (lastFrameAt ?? t)) / 1000),
      );
      // The last accepted step may be followed by silence. Finish the
      // pending handover without pushing another motion sample.
      if (crossings?.size) {
        for (const [id, { at, replace }] of crossings) {
          if (t - at < CREW_LOD.crossingMs) continue;
          crossings.delete(id);
          const enter = entries.get(id),
            exit = entries.get(replace);
          if (!enter || !exit || enter.leaving || exit.leaving) continue;
          demote(exit);
          promote(enter);
          drawLabel(enter);
        }
      }
      lastFrameAt = t;
      names.length = 0;
      const { heightOf } = options;
      const grounded = <T extends { x: number; y: number; z: number }>(
        at: T,
      ): T | undefined => {
        const z = heightOf ? heightOf(at.x, at.y, at.z) : at.z;
        return z === undefined || options.shows?.(at.x, at.y, z) === false
          ? undefined
          : { ...at, z };
      };
      for (const entry of entries.values()) {
        const { state } = entry;
        let crew = entry.crew;
        const from = entry.motion.last;
        if (crew && entry.dressBy !== undefined) {
          if (entry.outfit?.pending && t < entry.dressBy) crew = undefined;
          else {
            entry.dressBy = undefined;
            showFull(entry);
          }
        }
        if (entry.leaving && state.eva) {
          // The frame of the ship moves on; without rows the body would go with it.
          for (const node of [entry.marker, crew?.root])
            if (node && entry.way) {
              node.position.x += entry.way.vx * dt;
              node.position.z -= entry.way.vy * dt;
            }
          entry.label?.setEnabled(false);
          continue;
        }
        if (fades && from && state.eva) entry.way = passed(entry.way, from, dt);
        entry.vault.accept(state.vault, from ?? { x: NaN, y: NaN });
        const over =
          state.seated || state.dead ? undefined : entry.vault.frame(dt);
        const sprays = spraying.has(state.id);
        entry.held?.setExtinguisher(sprays);
        const aimActive = (state.aimActive || sprays) && !over;
        const work = entry.work(state.work);
        const pose = {
          seated: state.seated,
          dead: state.dead,
          aimActive,
          aimAngle: state.aimAngle,
          // Same seat facing rule as the local character (seats face the aisle).
          seatFacing:
            state.seatFacing ?? (Math.sign(state.localX) * Math.PI) / 2,
          facing:
            work && workFacing(work, { x: state.localX, y: state.localY }),
        };
        const marker = entry.marker;
        const d =
          visible && entry.motion.ready
            ? grounded(across(entry.motion.sample(t, pose), over))
            : undefined;
        if (marker) {
          // Marker tier: position and facing only; lying down when dead.
          marker.setEnabled(!!d);
          if (!d) {
            if (entry.leaving && visible) {
              destroy(state.id);
              continue;
            }
          } else {
            const height =
              d.z +
              (state.dead
                ? 0.26
                : state.seated
                  ? (state.seatContact?.lift ?? 0)
                  : 0);
            const roll = state.dead ? Math.PI / 2 : 0;
            if (!marker.position.equalsToFloats(d.x, height, -d.y))
              marker.position.set(d.x, height, -d.y);
            if (!marker.rotation.equalsToFloats(0, d.yaw, roll))
              marker.rotation.set(0, d.yaw, roll);
          }
        }
        if (!crew || !entry.motion.ready) continue;
        // Re-enabling a hidden body even for a moment wakes every paused clip.
        // The room and floor must both be visible before waking it.
        crew.root.setEnabled(!!d);
        // Only a fully visible body may compete for a name.
        if (entry.label) {
          const wantLabel =
            !!d &&
            options.names !== false &&
            entry.tier === "full" &&
            !entry.leaving &&
            !fades?.fades(crew.root);
          let showLabel = wantLabel;
          if (wantLabel && !entry.labelShown && !entry.label.isEnabled()) {
            const prewarm = getWebGPUPipelinePrewarm(scene);
            if (prewarm?.supported && (entry.labelWarmWaited ?? 0) < 20) {
              const started = (entry.labelWarmStartedMs ??= t);
              if (
                t - started < 500 &&
                !prewarm.ensureMeshReady([entry.label], "scene")
              ) {
                entry.labelWarmWaited = (entry.labelWarmWaited ?? 0) + 1;
                showLabel = false;
              }
            }
          }
          if (showLabel) entry.labelShown = true;
          entry.label.setEnabled(showLabel);
        }
        if (!d) {
          if (visible && entry.leaving) destroy(state.id);
          continue;
        }
        const seat = state.seated ? state.seatContact : undefined;
        crew.setSeatContact(seat && !seat.use ? seat : undefined);
        // Compare with the actual node. Outside, the suit may have lowered
        // or turned it since the last server sample.
        const x = seat?.at?.x ?? d.x,
          y = d.z + (seat?.lift ?? 0),
          z = -(seat?.at?.y ?? d.y);
        if (!crew.root.position.equalsToFloats(x, y, z))
          crew.root.position.set(x, y, z);
        if (crew.root.rotation.y !== d.yaw) crew.root.rotation.y = d.yaw;
        const ladder =
          state.eva || state.seated || state.dead || over
            ? undefined
            : options.ladderAt?.(d.x, d.y, d.z);
        if (ladder) {
          crew.root.position.set(ladder.x, ladder.z, -ladder.y);
          if (!aimActive)
            entry.climbYaw = turned(entry.climbYaw ?? d.yaw, ladder.yaw, dt);
        } else if (entry.climbYaw !== undefined) {
          entry.climbYaw = turned(entry.climbYaw, d.yaw, dt);
          if (Math.abs(angleDelta(entry.climbYaw, d.yaw)) < 0.05)
            entry.climbYaw = undefined;
        }
        if (entry.climbYaw !== undefined && !aimActive)
          crew.root.rotation.y = entry.climbYaw;
        sizeLabel(entry);
        const hold =
            state.eva && (outside?.(state.id) ?? hullHold(state.eva, shipRoot)),
          shown = shownWork(
            work,
            d.z - (state.eva ? EVA.floatElevationM : 0),
            shipRoot,
          ),
          eva =
            state.eva &&
            poseOutside(state.eva, crew.root.position, shipRoot, {
              hold,
              work: shown,
              aims: state.aimActive || !!state.dead,
            });
        if (eva) {
          // Outside a ship: the accepted heading (or the aim) turns the body; zero-g clips play.
          const yaw = state.aimActive ? -state.aimAngle : eva.localHeading;
          entry.evaYaw =
            entry.evaYaw === undefined || reducedMotion || state.aimActive
              ? yaw
              : entry.evaYaw + turnOutside(angleDelta(entry.evaYaw, yaw), dt);
          crew.root.rotation.y = entry.evaYaw;
          entry.evaBody ??= createEvaBodyPresentation(scene, crew, {
            onMeshes: (meshes) => meshes.forEach((m) => onEffectMesh?.(m)),
          });
        } else entry.evaYaw = undefined;
        entry.evaBody?.update(eva, dt, {
          reducedMotion,
          dead: state.dead,
        });
        if (eva) crew.root.position.y -= entry.evaBody?.lift ?? 0;
        const gait = entry.gait(
          d.speed,
          dt,
          state.sprinting,
          !!state.eva || !d.moving,
        );
        crew.update({
          weaponPose: entry.held?.phase === "stowed" ? "none" : undefined,
          eva,
          speed: state.eva ? undefined : gait.speed,
          moving: state.eva ? state.eva.walking : d.moving && !ladder,
          travelYaw: d.travelYaw,
          crouching:
            ((!!state.crouched && !state.aimActive) || !!state.kneeling) &&
            !state.eva,
          vault: over?.shown,
          climbing: !!ladder,
          ladder: ladder?.shown,
          seated: state.seated && !seat?.use,
          use: seat?.use,
          work: shown,
          hold,
          load: state.load,
          sprinting: state.sprinting && d.moving,
          combat: aimActive,
          aimAlongFacing: state.aimActive && !state.eva,
          secondaryHandOccupied: state.secondaryHandOccupied,
          dead: state.dead,
          reducedMotion,
          asideS: options.aside ? dt : undefined,
          shotSequence: usesCombatActions ? undefined : state.shotSequence,
          ground:
            state.eva || state.seated || ladder
              ? undefined
              : options.groundAt?.(d.x, d.y, d.z),
        });
        if (
          entry.lastShot !== undefined &&
          !usesCombatActions &&
          state.shotSequence !== entry.lastShot
        )
          fireTracer(entry);
        entry.lastShot = state.shotSequence;
        if (entry.dressBy === undefined && !entry.outfit?.pending)
          entry.joined?.step(dt);
      }
      if (names.length) {
        placeNames(
          names,
          scene.pointerX,
          scene.pointerY,
          reducedMotion ? 1 : dt,
        );
        for (const place of names) {
          const entry = entries.get(place.id)!;
          const label = entry.label!;
          if (place.lower) {
            // Bring the text just in front of the jacket or pack on the
            // same sight line. Walls must still be able to hide the name.
            const root = entry.crew!.root;
            point.copyFrom(root.getAbsolutePosition());
            point.y += place.chestHeight;
            Vector3.LerpToRef(
              point,
              scene.activeCamera!.globalPosition,
              Math.min(0.18, 0.75 / place.distance),
              projected,
            );
            root.getWorldMatrix().invertToRef(toBody);
            Vector3.TransformCoordinatesToRef(
              projected,
              toBody,
              label.position,
            );
          } else label.position.set(0, place.aboveHeight, 0);
          label.isVisible = place.opacity > 0;
          label.visibility = place.opacity;
        }
      }
      for (let i = tracers.length - 1; i >= 0; i--) {
        const k = (t - tracers[i].start) / TRACER_MS;
        if (k >= 1) {
          tracers[i].mesh.dispose();
          tracers.splice(i, 1);
        } else tracers[i].mesh.visibility = 1 - k;
      }
      if (rejoined) changed();
    },
    /** Every mesh of every loaded body: those that are lit and seen, those that throw a shadow, all. */
    meshes(): AbstractMesh[] {
      return [...entries.values()].flatMap(
        (e) =>
          e.crew?.root
            .getChildMeshes()
            .filter((m) => !m.name.startsWith("remote-crew-label")) ?? [],
      );
    },
    /** Aim and fire may arrive in the same transaction, before the next pose frame. */
    shoot(id: string) {
      const entry = entries.get(id);
      if (!entry?.crew || entry.leaving || !entry.crew.root.isEnabled()) return;
      const { state, crew, held } = entry;
      if (state.dead || state.seated) return;
      if (state.aimActive) {
        crew.root.rotation.y = -state.aimAngle;
        held?.setStowed(false);
      }
      crew.shoot();
    },
    /** A loaded body on this deck: its crew visual, held item and ship-frame position. */
    body(id: string) {
      const e = entries.get(id);
      return e?.crew && !e.leaving ? { crew: e.crew, held: e.held } : undefined;
    },
    /** Where everybody is drawn, in the frame of the ship or station. */
    standing(): { id: string; x: number; y: number; z: number }[] {
      return [...entries].flatMap(([id, { state, motion, leaving }]) =>
        motion.last && !state.eva && !leaving
          ? [{ id, x: motion.last.x, y: motion.last.y, z: motion.last.z }]
          : [],
      );
    },
    /** Where the line runs through its hands. */
    lineGrip: (id: string, out: Vector3) =>
      entries.get(id)?.crew?.lineGrip(out) ?? 0,
    /** For the line of somebody in a suit who comes into view or goes out of it. */
    linePerson: {
      comes(id: string) {
        const entry = entries.get(id),
          node = entry && !entry.leaving && nodeOf(entry);
        return !!node && !!fades?.fades(node);
      },
      goes: (id: string, out: Vector3) =>
        !!entries.get(id)?.leaving && belt(id, out),
    },
    tetherMount: (id: string, out: Vector3) =>
      !entries.get(id)?.leaving && belt(id, out),
    tracerMeshes(): AbstractMesh[] {
      return tracers.map((t) => t.mesh);
    },
    /**
     * Beam clip matching the server's character test (connected, alive bodies as 0.3 m discs at
     * their displayed position): the local laser sight stops at a crewmate like the shot will,
     * and passes over one who is crouched below it.
     */
    beamClip(
      origin: Vector3,
      direction: Vector3,
      range: number,
      deckId?: string,
      deckElevationM?: number,
    ) {
      const inverse = Matrix.Invert(shipRoot.computeWorldMatrix(true));
      const o = Vector3.TransformCoordinates(origin, inverse);
      const d = Vector3.TransformNormal(direction, inverse).normalize();
      const horizontal = Math.hypot(d.x, d.z);
      if (horizontal < 1e-6) return undefined;
      const shooterFeetZ = o.y - MUZZLE_HEIGHT_M;
      const targets = [...entries.entries()]
        .filter(
          ([, e]) =>
            e.state.connected &&
            !e.state.dead &&
            !e.leaving &&
            e.motion.last &&
            (!deckId || !e.state.deckId || e.state.deckId === deckId),
        )
        .map(([id, e]) =>
          characterBeamTarget(
            id,
            e.motion.last!.x,
            e.motion.last!.y,
            BODY_HEIGHT_M[
              e.state.crouched && !e.state.aimActive ? "crouched" : "standing"
            ],
            e.motion.last!.z,
            shooterFeetZ,
            deckElevationM,
          ),
        );
      if (!targets.length) return undefined;
      const hit = castCharacterBeam(
        [o.x, -o.z],
        Math.atan2(d.x, -d.z),
        range * horizontal,
        targets,
        undefined,
        d.y / horizontal,
      );
      return hit ? hit.distanceM / horizontal : undefined;
    },
    /** Everybody whose lamp shines, also far away where only a simple body is drawn. */
    /** Who puts out a fire now. */
    setSprays(ids: ReadonlySet<string>) {
      spraying = ids;
    },
    /** The end of what somebody holds, in the scene. */
    muzzleOf: (id: string) => entries.get(id)?.held?.muzzle(),
    *lampBearers(): Generator<LampBearer> {
      for (const [id, { state, crew, held, marker }] of entries) {
        const { lamps } = state.appearance,
          root = crew?.root ?? marker;
        if (lamps?.length && !state.dead && root?.isEnabled())
          yield {
            ...{ id, lamps, root },
            head: crew?.joints.get("head"),
            gun: held?.lamp(),
          };
      }
    },
    /** Review diagnostics: loaded bodies and their current clip selection. */
    diagnostics() {
      return [...entries.entries()].map(([id, e]) => ({
        id,
        name: e.state.name,
        tier: e.tier,
        loaded: !!e.crew,
        enabled: !!(e.crew?.root.isEnabled() || e.marker?.isEnabled()),
        clips: e.crew?.activeClips ?? [],
        position: e.motion.last
          ? [e.motion.last.x, e.motion.last.y, e.motion.last.z]
          : undefined,
        item: e.held?.itemId ?? null,
        itemPhase: e.held?.phase ?? null,
        armour: e.outfit?.armour ?? {},
        dead: e.state.dead,
      }));
    },
    /** Every represented body (full and marker tiers). */
    get count() {
      return entries.size;
    },
    /** Bodies per presentation tier (review diagnostics). */
    tiers() {
      let full = 0,
        marker = 0;
      for (const e of entries.values())
        if (e.tier === "full") full++;
        else marker++;
      return { full, marker };
    },
    dispose() {
      if (disposed) return;
      all.delete(self);
      for (const id of [...entries.keys()]) destroy(id);
      disposed = true;
      for (const t of tracers) t.mesh.dispose();
      tracers.length = 0;
      tracerMaterial?.dispose();
      markerSource?.dispose();
      markerMaterial?.dispose();
      group.dispose();
    },
  };
}
