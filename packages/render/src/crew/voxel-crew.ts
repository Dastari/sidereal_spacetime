import { skipCoveredGaitTracks } from "../render-quality";
import { rigWorld } from "../shadow-transform-refresh";
import { studyCrewPalette, studyMaterials } from "./crew-study-materials";
import { BATON } from "@sidereal/content/weapon-feel";
import {
  CREW_STUDY,
  CREW_STUDY_SCALE,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import { vaultSeconds } from "@sidereal/sim/vault";
import {
  loadAllStudyAnimations,
  loadFirstStudyAnimations,
  loadStudyGaits,
} from "./crew-study-assets";
import { parseGaitSet, type GaitSet, type GaitStance } from "./crew-gait";
import {
  headProfile,
  type HeadProfile,
  type StockProfile,
} from "./crew-worn-profile";
import { createFlightNeck } from "./crew-flight-neck";
import { wornBack, type SlungPose, type WornBack } from "./crew-sling";
import { createSlingArms } from "./crew-sling-arms";
import { bootProfiles, type BootProfile } from "./crew-boot-profile";
import { createCrewGaze } from "./crew-gaze";
import { createHeadCut } from "./crew-visor";
import { createCrewStride, type StrideInput } from "./crew-stride";
import { clipRestOf } from "./crew-clip-rest";
import {
  createMedkitClip,
  isMedkitClip,
  medkitClipSeconds,
} from "./crew-medkit-clips";
import { createCrewFlinch } from "./crew-flinch";
import { createLimpArms } from "./crew-limp-arms";
import { createCrewFloat } from "./crew-float";
import { createCrewUse } from "./crew-use";
import { createCrewLadder } from "./crew-ladder";
import { createCrewVault, type VoxelCrewVault } from "./crew-vault";
import { createSpaceHands } from "../eva/eva-hands";
import { createCrewLoad } from "./crew-load";
import { createCrewWork } from "./crew-work";
import { CREW_GAITS } from "@sidereal/content/crew-gaits";
import { setPbrLightBudget, GAME_PBR_LIGHT_LIMIT } from "../pbr-light-budget";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { dotsPerMetre } from "../screen-detail";
import { registerSceneWatcher, sceneWatchDistance } from "../scene-watchers";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import "@babylonjs/loaders/glTF";
import {
  VOXEL_CREW_ANKLE_HEIGHT_M,
  VOXEL_CREW_DEFAULT_OUTFIT,
  voxelCrewOutfitFor,
  VOXEL_CREW_SOCKETS,
  VOXEL_CREW_UPPER_BONES,
  type VoxelCrewAction,
  type VoxelCrewOutfit,
  type VoxelCrewRegion,
  type VoxelCrewSocket,
  type VoxelCrewVariant,
  VOXEL_CREW_CLIP_FALLBACK,
} from "@sidereal/content/crew-voxel-bundle";
import { hexToRgb } from "@sidereal/content/crew-voxel-face";
import { createVoxelFace } from "./voxel-face";
import {
  createFootPlanting,
  slideWithinReach,
  solveTwoBone,
  leanSeatSpine,
  studyBootContact,
} from "./voxel-ik";
import { setMeshRole } from "../mesh-roles";
import { resolveCrewAppearance, type CrewAppearance } from "./appearance";
import { createStudyBaseCoverage } from "./voxel-crew-regions";
import {
  atWork,
  holdsOn,
  inUse,
  isStudyStride,
  selectVoxelCrewLayers,
  studyTravelClip,
  studyStridePhase,
  voxelCrewActionLayer,
  voxelCrewBlendDuration,
  voxelCrewLoops,
  voxelCrewSpeedRatio,
  voxelCrewWeapon,
  type VoxelCrewLayers,
  type VoxelCrewMotion,
} from "./voxel-crew-clips";
import { wornMeshes } from "./joined-body";
import { createHairMotion } from "./crew-hair-motion";
import { flightlineMotion } from "./crew-flightline-motion";
import { createHeldMotion } from "./crew-held-motion";
import { studyGripWorld } from "./crew-study-grip";
import { blendProgress } from "./animation";
import {
  instantiateSharedCrewBody,
  type CrewBodyAssets,
} from "./crew-asset-cache";

type Mask = "full" | "upper" | "lower";
/** How far the supporting hand may slide back on a fore-end that is out of reach, metres. */
const GRIP_SLIDE = 0.045;
const fallenBy = (way: "back" | "front" | undefined) =>
  (way ? `death_${way}` : "death") as VoxelCrewAction;
/** Clips of the study that the first library did not have. */
const SIT_DOWN = "sit_down" as VoxelCrewAction,
  STAND_UP = "stand_up" as VoxelCrewAction,
  GET_UP = "get_up" as VoxelCrewAction;
/** How hard a shot pushes the body that fires it, beside a blow of strength 1. */
const KICK: Record<string, number> = {
  pistol: 0.2,
  pistol1h: 0.25,
  smg: 0.13,
  carbine: 0.21,
  rifle: 0.22,
  shotgun: 0.6,
  rail: 0.7,
  heavy: 0.3,
};
/** Where a hand should be in the world, and how firmly it is taken there. */
export type HandGuide = () => { goal: Matrix; weight: number } | undefined;

export type VoxelCrewBodyRegion = VoxelCrewRegion;
type Track = {
  group: AnimationGroup;
  weight: number;
  from: number;
  target: number;
  /** Of a body that is drawn now and then: how far the clip has come. */
  asideFrames?: number;
};

const UPPER = new Set<string>([
  ...VOXEL_CREW_UPPER_BONES,
  "hair.1",
  "hair.2",
  ...["L", "R"].flatMap((side) =>
    ["thumb", "index", "fingers", "prop"].map((bone) => `${bone}.${side}`),
  ),
]);
/**
 * Legacy crew emission cap. Study materials preserve their exported ratios through
 * STUDY_EMISSIVE_SCALE instead.
 */
export const CREW_EMISSIVE_INTENSITY = 0.9;

/** A body parsed for one crew only (previews, tests, in-memory assets). */
async function loadOwnedCrewBody(
  scene: Scene,
  assetUrl: string | ArrayBufferView,
): Promise<CrewBodyAssets> {
  const container: AssetContainer = await SceneLoader.LoadAssetContainerAsync(
    "",
    assetUrl,
    scene,
    undefined,
    ".glb",
  );
  container.addAllToScene();
  return {
    meshes: container.meshes,
    materials: container.materials,
    transformNodes: container.transformNodes,
    rootNodes: container.rootNodes as TransformNode[],
    animationGroups: container.animationGroups,
    skeletons: container.skeletons,
    dispose: () => container.dispose(),
  };
}

export function voxelCrewVariant(appearance: CrewAppearance): VoxelCrewVariant {
  const body = resolveCrewAppearance(appearance).bodyType as string;
  return body === "female" || body === "neutral" ? body : "male";
}

/** Length of the bundle's `melee.shoot`. */
const MELEE_CLIP_S = 25 / 24;

/** Extra visibility checks (e.g. live remote security cameras) so off-screen people seen on a screen keep posing. */
export type CrewCameraWatch = (
  root: TransformNode,
  worldPos: Vector3,
) => boolean;
export function registerCrewCameraWatch(
  scene: Scene,
  watch: CrewCameraWatch,
): () => void {
  return registerSceneWatcher(scene, {
    active: () => true,
    watchesAllShadows: false,
    watchesPoint: (worldPos, _radiusM, root) => !!root && watch(root, worldPos),
  });
}

/** Generous wake sphere around a person's centre (m) so arms, held items and cast shadows never pop at the viewport edge. */
const CREW_WAKE_RADIUS_M = 3.5;
/** Below this screen density (px/m) a still, non-combat person steps idle poses on alternating frames. */
const CREW_FAR_DOTS_PER_M = 32;

const crewWorldPosScratch = new Vector3();

/**
 * Returns `Infinity` when no active camera or registered watcher can see `root`;
 * otherwise returns the nearest active camera distance in metres (or `0` when watched externally).
 */
function crewVisibleDistance(scene: Scene, root: TransformNode): number {
  const world = root.computeWorldMatrix(true);
  world.getTranslationToRef(crewWorldPosScratch);
  crewWorldPosScratch.y += 0.9;
  return sceneWatchDistance(
    scene,
    crewWorldPosScratch,
    CREW_WAKE_RADIUS_M,
    root,
  );
}

/**
 * Presentation only: pinned crew-study v2 body, with source animations retargeted onto the
 * gameplay state mapper.
 */
export async function createVoxelCrewVisual(
  scene: Scene,
  parent: TransformNode,
  assetUrl: string | ArrayBufferView = crewStudyUrl(CREW_STUDY.body.file),
  options: {
    /** Ignored legacy option kept for test call sites; face textures come from the study composer. */
    faceAtlas?: false;
    random?: () => number;
    /**
     * Clone the body from one per-scene parsed GLB (shared vertex/index buffers; per-body skeleton,
     * clips and tinted materials). Used by the game for the local character and every crewmate.
     * Requires a URL; an in-memory asset always loads its own copy.
     */
    shared?: boolean;
    /** Hold the first standing pose even as new outfits bind to this rig. */
    mannequin?: boolean;
    /** In-memory test/review animation bytes; URL loads share a scene cache. */
    studyAnimation?: ArrayBufferView;
    /** In-memory gait set; `false` keeps the first library's strides. */
    gaitAnimation?: Uint8Array | false;
    /** A load in its arms has come into the scene; it hangs beside the body, not on it. */
    onLoad?: (
      meshes: import("@babylonjs/core/Meshes/abstractMesh").AbstractMesh[],
    ) => void;
  } = {},
) {
  // The game's bodies: everything they need comes at once instead of one after the other.
  if (options.shared && !options.studyAnimation) {
    loadFirstStudyAnimations(scene).catch(() => undefined);
    if (options.gaitAnimation === undefined) void loadStudyGaits(scene);
  }
  const container: CrewBodyAssets =
    options.shared && typeof assetUrl === "string"
      ? await instantiateSharedCrewBody(scene, assetUrl)
      : await loadOwnedCrewBody(scene, assetUrl);
  const root = new TransformNode("crew-placement", scene);
  root.parent = parent;
  const visual = new TransformNode("crew-model", scene);
  visual.parent = root;
  const modelScale = CREW_STUDY_SCALE;
  visual.scaling.setAll(modelScale);
  // crew_rig faces Blender +Y, exported as glTF -Z, which is already gameplay forward.
  for (const mesh of container.meshes) setMeshRole(mesh, "crew");
  for (const node of container.rootNodes) node.parent = visual;
  const nodes = new Map(container.transformNodes.map((n) => [n.name, n]));
  const clips = new Map<string, AnimationGroup>(
    container.animationGroups.map((g) => [g.name, g]),
  );
  for (const g of clips.values()) g.stop();

  // ------------------------------------------------------------------ sockets
  const socketNodes = {} as Record<VoxelCrewSocket, TransformNode>;
  for (const name of VOXEL_CREW_SOCKETS) {
    const node = nodes.get(name);
    if (node) socketNodes[name] = node;
  }
  /** Legacy equipment grips: the r008 hand frame is this rig's hand frame turned PI about the bone. */
  const legacyHand = (side: "R" | "L") => {
    const turn = new TransformNode(`crew-socket-legacy-turn-${side}`, scene);
    turn.parent = nodes.get(`hand.${side}`) ?? visual;
    turn.rotation.y = Math.PI;
    const socket = new TransformNode(`crew-socket-hand${side}`, scene);
    socket.parent = turn;
    socket.rotation.x = Math.PI / 2;
    socket.position.y = 0.055;
    return socket;
  };
  const sockets = {
    handR: legacyHand("R"),
    handL: legacyHand("L"),
    back: socketNodes["socket.back"] ?? visual,
    hip: socketNodes["socket.hip.R"] ?? visual,
  };
  /** CHAR-WEAPONS item frame (origin grip, Blender +Y barrel, +Z up) -> socket.hand.* (+X barrel). */
  const itemSocket = (side: "R" | "L") => {
    const node = new TransformNode(`crew-item-socket-${side}`, scene);
    node.parent = socketNodes[`socket.hand.${side}`] ?? visual;
    node.rotationQuaternion = Quaternion.RotationAxis(
      Vector3.Up(),
      -Math.PI / 2,
    );
    return node;
  };
  const itemSockets = { R: itemSocket("R"), L: itemSocket("L") };
  /** Joint nodes by crew_rig bone name (armour / heads re-link their skins to these). */
  const joints = new Map<string, TransformNode>();
  for (const bone of container.skeletons[0]?.bones ?? []) {
    const node = bone.getTransformNode();
    if (node) joints.set(bone.name, node);
  }
  // Shape the entire head branch at the neck. Hair, helmet skins and
  // face sockets inherit the fit without changing the shoulders or limbs.
  const studyHead = joints.get("head");
  studyHead?.scaling.set(0.86, 0.95, 0.9);
  let studyAnimationSource: AssetContainer | undefined;
  let gaitSet: GaitSet | undefined;
  visual.setEnabled(false);
  try {
    studyAnimationSource = options.studyAnimation
      ? await SceneLoader.LoadAssetContainerAsync(
          "",
          options.studyAnimation,
          scene,
          undefined,
          ".glb",
        )
      : await loadFirstStudyAnimations(scene);
    gaitSet = options.gaitAnimation
      ? parseGaitSet(options.gaitAnimation, CREW_GAITS)
      : options.gaitAnimation === false || options.studyAnimation
        ? undefined
        : await loadStudyGaits(scene);
  } catch (error) {
    container.dispose();
    root.dispose();
    throw error;
  }
  const attached = new Set<AssetContainer>();
  // support-hand IK: after animations, pin socket.hand.L onto the held item's support socket
  let supportTarget: TransformNode | null = null;
  let supportError = 0;
  let gripping = false;
  const gripScratch = new Matrix();
  const gripGoal = new Matrix();
  const gripBack = new Vector3();
  let gripDriver: Track | undefined;
  let gripClip: VoxelCrewAction | undefined;
  const rigRoot = nodes.get("crew_rig") ?? visual;
  // foot planting on the deck (presentation only): ground clamp + stance lock in the ship frame
  const legChain = (side: "L" | "R") =>
    joints.get(`thigh.${side}`) &&
    joints.get(`shin.${side}`) &&
    joints.get(`foot.${side}`)
      ? {
          root: rigRoot,
          upper: joints.get(`thigh.${side}`)!,
          lower: joints.get(`shin.${side}`)!,
          end: joints.get(`foot.${side}`)!,
          effector: joints.get(`foot.${side}`)!,
        }
      : undefined;
  const legs = [legChain("L"), legChain("R")].filter((l) => !!l);
  const bootContact = studyBootContact(container.skeletons[0]);
  const footPlanting =
    legs.length === 2
      ? createFootPlanting(visual, parent, legs, {
          restAnkle: VOXEL_CREW_ANKLE_HEIGHT_M,
          maxDrift: 0.12 * modelScale,
          soleHeight: bootContact
            ? (leg, inv) =>
                studyCovered.has("feet") ? bootContact(leg, inv) : undefined
            : undefined,
        })
      : undefined;
  let seatContact:
    | { lift: number; lean: number; footSupport: number; footForward?: number }
    | undefined;
  let footIk = true;
  let footSettleS = 0;
  let seatSpineOriginal: Quaternion | undefined;
  let operatorPose:
    | {
        token: symbol;
        frozen?: Map<
          TransformNode,
          {
            position: Vector3;
            scaling: Vector3;
            rotation: Vector3;
            quaternion: Quaternion | null;
          }
        >;
        complete?: Map<
          TransformNode,
          {
            position: Vector3;
            scaling: Vector3;
            rotation: Vector3;
            quaternion: Quaternion | null;
          }
        >;
      }
    | undefined;
  // Footwear, headgear and packs are measured from the meshes being worn, once per outfit.
  let boots: Record<"L" | "R", BootProfile> | undefined;
  let headgear: HeadProfile | undefined;
  let back: WornBack | undefined,
    backStale = true;
  const forgetWorn = () => {
    boots = undefined;
    headgear = undefined;
    backStale = true;
    flightNeck?.forget();
  };
  const flightNeck = !options.mannequin
    ? createFlightNeck(joints, container.skeletons[0], () => wornMeshes(root))
    : undefined;
  let heldStock: StockProfile | undefined;
  const heldMotion = createHeldMotion(
    joints,
    rigRoot,
    visual,
    gaitSet && !options.mannequin
      ? () => (headgear ??= headProfile(wornMeshes(root)))
      : undefined,
    () => heldStock,
    () => gaze?.sight ?? 0,
    () => gaze?.braced ?? 0,
    gaitSet && !options.mannequin ? root : undefined,
  );
  let slungRoom: SlungPose["room"] | undefined;
  let gripGuide: HandGuide | undefined, freeHandGuide: HandGuide | undefined;
  let jobGuide: ((side: "R" | "L") => ReturnType<HandGuide>) | undefined;
  const using = !options.mannequin ? createCrewUse(root, visual) : undefined;
  const spineJoint = joints.get("spine");
  const pelvisJoint = joints.get("pelvis");
  const propR = joints.get("prop.R");
  const propL = joints.get("prop.L");
  const thighJoints = { L: joints.get("thigh.L"), R: joints.get("thigh.R") };
  const shinJoints = { L: joints.get("shin.L"), R: joints.get("shin.R") };
  const armChain = (side: "L" | "R") => ({
    root: rigRoot,
    upper: joints.get("upper_arm." + side)!,
    lower: joints.get("forearm." + side)!,
    end: joints.get("hand." + side)!,
    effector: joints.get("prop." + side)!,
  });
  const cachedArmChains = {
    L:
      joints.get("upper_arm.L") &&
      joints.get("forearm.L") &&
      joints.get("hand.L") &&
      joints.get("prop.L")
        ? armChain("L")
        : undefined,
    R:
      joints.get("upper_arm.R") &&
      joints.get("forearm.R") &&
      joints.get("hand.R") &&
      joints.get("prop.R")
        ? armChain("R")
        : undefined,
  };
  const supportChain =
    joints.get("upper_arm.L") && joints.get("forearm.L") && joints.get("hand.L")
      ? {
          root: rigRoot,
          upper: joints.get("upper_arm.L")!,
          lower: joints.get("forearm.L")!,
          end: joints.get("hand.L")!,
          effector: propL ?? joints.get("hand.L")!,
        }
      : undefined;
  const lapInv = new Matrix();
  const lapWorld = new Vector3();
  const lapHip = new Vector3();
  const lapKnee = new Vector3();
  const seatInv = new Matrix();
  const seatGoal = new Matrix();
  const seatAt = new Vector3();
  const seatWorld = new Vector3();
  const vaulting =
    !options.mannequin && legs.length === 2 && joints.has("prop.L")
      ? createCrewVault(
          root,
          visual,
          joints,
          { L: legs[0], R: legs[1] },
          { L: armChain("L"), R: armChain("R") },
        )
      : undefined;
  const climbs =
    vaulting &&
    createCrewLadder(
      root,
      visual,
      { L: legs[0], R: legs[1] },
      { L: armChain("L"), R: armChain("R") },
    );
  const flinch = options.mannequin ? undefined : createCrewFlinch(joints, root);
  const limpArms = options.mannequin
    ? undefined
    : createLimpArms(joints, root, rigRoot);
  const afloat = options.mannequin ? undefined : createCrewFloat(joints, root);
  const working = options.mannequin
    ? undefined
    : createCrewWork(root, joints, options.onLoad);
  const spaceHands = options.mannequin
    ? undefined
    : createSpaceHands(root, joints);
  const loaded = options.mannequin
    ? undefined
    : createCrewLoad(scene, root, joints, options.onLoad);
  let struckAt = -Infinity;
  /** A hand at the own helmet: standing, walking or floating, but not with a gun up. */
  const selfWork = (m: VoxelCrewMotion) => {
    if (!m.combat && !m.dead && !m.downed && !m.vault && !oneShot)
      return working?.own(m.moving);
    working?.forgetOwn();
    return undefined;
  };
  const slingArms = !options.mannequin
    ? createSlingArms(joints, container.skeletons[0])
    : undefined;
  let gripWeight = 0,
    proneWeight = 0;
  const hairMotion = !options.mannequin
    ? createHairMotion(joints, root)
    : undefined;
  const followThrough = flightlineMotion(joints);
  const stride =
    gaitSet && !options.mannequin
      ? createCrewStride(
          joints,
          rigRoot,
          parent,
          gaitSet,
          UPPER,
          () =>
            (boots ??= bootProfiles(
              wornMeshes(root),
              container.skeletons[0],
              joints,
            )),
        )
      : undefined;
  const gaze = stride && createCrewGaze(joints, root.uniqueId);
  const strideInput: StrideInput = {
    dt: 0,
    onDeck: false,
    upper: false,
    aiming: false,
    moving: false,
    speed: 0,
    travelYaw: 0,
  };
  const uprightHips = new Map<string, Quaternion | undefined>();
  /** The hips a clip's trunk was authored over. */
  const authoredHips = (clip: string) => {
    if (!uprightHips.has(clip))
      uprightHips.set(
        clip,
        ensureClip(clip)
          ?.targetedAnimations.find(
            (t) =>
              t.target === pelvisJoint &&
              t.animation.targetProperty === "rotationQuaternion",
          )
          ?.animation.getKeys()[0]?.value as Quaternion | undefined,
      );
    return uprightHips.get(clip);
  };
  const blendedHips = new Quaternion();
  /** The same for the trunk being shown, which between two clips is part one and part the other. */
  const shownHips = () => {
    let total = 0;
    for (const [key, { weight }] of tracks) {
      if (weight <= 0 || key.endsWith("|lower")) continue;
      const hips = authoredHips(key.slice(0, key.indexOf("|")));
      if (!hips) continue;
      total += weight;
      if (total === weight) blendedHips.copyFrom(hips);
      else
        Quaternion.SlerpToRef(blendedHips, hips, weight / total, blendedHips);
    }
    return total > 0 ? blendedHips : undefined;
  };
  /**
   * Where the legs' own program shows through a vault: all of a leap, and a climb's first and last
   * moments. In between the clip is steadier to climb with than a body that breathes and sways.
   */
  const underVault = (v: VoxelCrewVault | undefined) =>
    !!v &&
    (v.over.quick ||
      v.seconds < 0.1 ||
      v.seconds > vaultSeconds(v.over) - 0.25);
  const readStride = (m: VoxelCrewMotion, dt: number, onDeck: boolean) => {
    const base = layers && ("full" in layers ? layers.full : layers.lower);
    const stance: GaitStance | undefined =
      !base || oneShot?.layer === "full"
        ? undefined
        : base.startsWith("crouch")
          ? "crouch"
          : base.startsWith("carry")
            ? "carry"
            : /^(idle|walk|run|strafe)/.test(base) || base.endsWith(".aim")
              ? "stand"
              : undefined;
    const input = strideInput;
    input.dt = dt;
    input.onDeck = onDeck && !m.reducedMotion;
    input.stance = stance;
    input.upper =
      !!layers &&
      "full" in layers &&
      !oneShot &&
      stance !== "carry" &&
      !base?.endsWith(".aim");
    input.upperHips = input.upper ? undefined : shownHips();
    input.aiming = !!m.combat;
    input.steady = !!m.attentive;
    input.moving = m.moving;
    input.speed =
      (m.sprinting ? SPRINT_SPEED_MPS : WALK_SPEED_MPS) *
      (Number.isFinite(m.speed) ? m.speed! : 1) *
      // What slows down a loaded body is in its speed already.
      (stance === "crouch" || (stance === "carry" && !m.load) ? 0.6 : 1);
    input.travelYaw = m.travelYaw ?? 0;
    input.carried = !!m.vault && !m.vault.over.quick;
    input.ground = m.ground;
    input.ducked = stance === "crouch" && !m.combat;
    return input;
  };
  /** The other hand, on the weapon or tool that the right one holds. */
  function placeSupportHand() {
    if (!gripping) gripWeight = 0;
    gripping = false;
    supportError = 0;
    if (!supportTarget || !supportChain) return;
    const item = propR;
    const hand = propL;
    if (
      !item ||
      !hand ||
      !gripClip ||
      !gripDriver ||
      !studyGripWorld(
        CREW_STUDY.clips[gripClip],
        gripDriver.group,
        item,
        supportTarget,
        gripScratch,
        gripGoal,
      )
    )
      return;
    gripping = true;
    // A mask or gait swap changes the driver, but both clips can still
    // own the same contact. Never drop a planted hand on that first frame.
    // The raise itself brings the hand there from wherever it was.
    gripWeight = heldMotion?.rising
      ? 1
      : Math.max(gripWeight, gripDriver.weight);
    Vector3.TransformNormalFromFloatsToRef(
      0,
      0,
      1,
      item.getWorldMatrix(),
      gripBack,
    );
    slideWithinReach(supportChain, gripGoal, gripBack.normalize(), GRIP_SLIDE);
    // Keep authored motion as the starting point of a blend. Once settled,
    // skip the expensive solve when the baked grip is already on target.
    const current = rigWorld(hand);
    supportError = Vector3.Distance(
      current.getTranslation(),
      gripGoal.getTranslation(),
    );
    if (supportError < 0.00025) return;
    if (gripWeight < 1) {
      Matrix.DecomposeLerpToRef(current, gripGoal, gripWeight, gripScratch);
      gripGoal.copyFrom(gripScratch);
    }
    supportError = solveTwoBone(supportChain, gripGoal) * modelScale;
  }
  /** Lead a hand towards a resolved world target without allocating closures or chains. */
  function leadHandTo(
    side: "R" | "L",
    led: { goal: Matrix; weight: number } | undefined,
  ) {
    const chain = cachedArmChains[side];
    if (!led || led.weight <= 0 || !chain) return;
    if (led.weight < 1)
      Matrix.DecomposeLerpToRef(
        rigWorld(chain.effector),
        led.goal,
        led.weight,
        gripScratch,
      );
    else gripScratch.copyFrom(led.goal);
    solveTwoBone(chain, gripScratch, true, undefined, false);
  }
  /** Lead a hand towards something that moves by itself. */
  function leadHand(side: "R" | "L", guide: HandGuide | undefined) {
    if (!guide) return;
    leadHandTo(side, guide());
  }
  /** A hand on its own thigh while sitting. */
  function onLap(side: "R" | "L") {
    const hip = thighJoints[side],
      knee = shinJoints[side];
    if (!using?.sitting || !hip || !knee) return;
    rigWorld(root).invertToRef(lapInv);
    rigWorld(hip).getTranslationToRef(lapWorld);
    Vector3.TransformCoordinatesToRef(lapWorld, lapInv, lapHip);
    rigWorld(knee).getTranslationToRef(lapWorld);
    Vector3.TransformCoordinatesToRef(lapWorld, lapInv, lapKnee);
    return using.lap(side, lapHip, lapKnee);
  }
  // A display has no frame callbacks, including procedural sway, IK and blinking.
  const animationScene = options.mannequin ? undefined : scene;
  // Pause owned clip tracks and skip frame observers while hidden (e.g. flight view),
  // outside all cameras/screens (when cullable), or on distant alternating hold frames (#766).
  let sleeping = false;
  let cullable = false;
  let culled = false;
  let heldFrame = false;
  let heldDt = 0;
  let heldFaceDt = 0;
  let culledDt = 0;
  let oneShotCulledS = 0;
  let posedOnce = false;
  let activeClipsCache: string[] | undefined;
  const sleepTracks = () => {
    if (sleeping) return;
    sleeping = true;
    for (const t of tracks.values()) {
      if (t.group.isPlaying) t.group.pause();
    }
  };
  const wakeTracks = () => {
    if (!sleeping) return;
    sleeping = false;
    if (lastMotion.reducedMotion) return;
    for (const t of tracks.values()) {
      if (t.group.isStarted && !t.group.isPlaying) t.group.restart();
    }
  };
  const advanceTracksBy = (deltaS: number) => {
    if (deltaS <= 0 || lastMotion.reducedMotion) return;
    const scale = scene.animationTimeScale ?? 1;
    for (const t of tracks.values()) {
      const g = t.group;
      const span = g.to - g.from;
      if (span <= 0) continue;
      const fps = g.targetedAnimations[0]?.animation.framePerSecond ?? 60;
      const cur = g.animatables[0]?.masterFrame ?? g.from;
      const step = deltaS * fps * g.speedRatio * scale;
      const next = g.loopAnimation
        ? g.from + ((((cur - g.from + step) % span) + span) % span)
        : Math.min(g.to, cur + step);
      g.goToFrame(next);
    }
  };
  const advanceCulledOneShot = (rawS: number) => {
    if (!oneShot) {
      oneShotCulledS = 0;
      return;
    }
    const g = oneShot.group;
    const fps = g.targetedAnimations[0]?.animation.framePerSecond ?? 60;
    const cur = g.animatables[0]?.masterFrame ?? g.from;
    const remS = Math.max(
      0,
      (g.to - cur) / Math.max(1e-3, fps * oneShot.speed),
    );
    oneShotCulledS += rawS;
    if (oneShotCulledS >= remS) {
      oneShot = undefined;
      oneShotCulledS = 0;
      apply(lastMotion);
    }
  };
  const enabledObserver = animationScene
    ? root.onEnabledStateChangedObservable.add((enabled) => {
        if (!disposed) loaded?.show(enabled && root.isEnabled());
        if (disposed || operatorPose?.frozen) return;
        if (!enabled) {
          culled = false;
          heldFrame = false;
          heldDt = 0;
          heldFaceDt = 0;
          culledDt = 0;
          oneShotCulledS = 0;
          sleepTracks();
        } else if (root.isEnabled() && !culled && !heldFrame) wakeTracks();
      })
    : undefined;
  const onFoot = (m: VoxelCrewMotion) =>
    footIk &&
    !disposed &&
    !m.eva &&
    !m.seated &&
    !m.dead &&
    !m.downed &&
    !m.climbing &&
    !m.hovering &&
    !m.vault &&
    !(sitsDown || (using?.sitting && !m.moving));
  // The stand gait owns the whole rotation layer, including its own idle pose.
  // Only a single settled loop can give those channels up. The clip still
  // drives the face, root, pelvis and sockets, and keeps time for transitions.
  const trimGait =
    stride &&
    skipCoveredGaitTracks(new URLSearchParams(globalThis.location?.search));
  type ConstantChannel = {
    index: number;
    target: TransformNode;
    prop: "position" | "rotationQuaternion";
    value: Vector3 | Quaternion;
  };
  const constantChannelCache = new WeakMap<AnimationGroup, ConstantChannel[]>();
  const constantChannelsOf = (group: AnimationGroup): ConstantChannel[] => {
    let cached = constantChannelCache.get(group);
    if (cached) return cached;
    cached = [];
    const tas = group.targetedAnimations;
    for (let i = 1; i < tas.length; i++) {
      const { target, animation } = tas[i]!;
      const prop = animation.targetProperty;
      if (prop !== "rotationQuaternion" && prop !== "position") continue;
      if (!(target instanceof TransformNode)) continue;
      const keys = animation.getKeys();
      if (keys.length === 0) continue;
      const first = keys[0]!.value;
      if (!first) continue;
      let constant = true;
      if (prop === "rotationQuaternion") {
        const fq = first as Quaternion;
        for (let k = 1; k < keys.length; k++) {
          const q = keys[k]!.value as Quaternion;
          if (q.x !== fq.x || q.y !== fq.y || q.z !== fq.z || q.w !== fq.w) {
            constant = false;
            break;
          }
        }
        if (constant)
          cached.push({ index: i, target, prop, value: fq.clone() });
      } else {
        const fv = first as Vector3;
        for (let k = 1; k < keys.length; k++) {
          const v = keys[k]!.value as Vector3;
          if (v.x !== fv.x || v.y !== fv.y || v.z !== fv.z) {
            constant = false;
            break;
          }
        }
        if (constant)
          cached.push({ index: i, target, prop, value: fv.clone() });
      }
    }
    constantChannelCache.set(group, cached);
    return cached;
  };
  let covered: Track | undefined;
  let coveredGait = false;
  let coveredConstants: ConstantChannel[] | undefined;
  const restoreCoveredConstants = () => {
    if (!coveredConstants) return;
    for (let i = 0; i < coveredConstants.length; i++) {
      const ch = coveredConstants[i]!;
      if (ch.prop === "rotationQuaternion") {
        const v = ch.value as Quaternion;
        const cur = ch.target.rotationQuaternion;
        if (!cur) ch.target.rotationQuaternion = v.clone();
        else if (
          cur.x !== v.x ||
          cur.y !== v.y ||
          cur.z !== v.z ||
          cur.w !== v.w
        )
          ch.target.rotationQuaternion = cur.copyFrom(v);
      } else {
        const v = ch.value as Vector3;
        const cur = ch.target.position;
        if (cur.x !== v.x || cur.y !== v.y || cur.z !== v.z) cur.copyFrom(v);
      }
    }
  };
  const sampleGait = (m: VoxelCrewMotion) => {
    const singleSettled =
      tracks.size === 1 &&
      blendElapsed >= blendDuration &&
      !oneShot &&
      !operatorPose &&
      !m.reducedMotion &&
      m.asideS === undefined
        ? tracks.get(lastKey)
        : undefined;
    const next =
      singleSettled?.weight === 1 &&
      singleSettled.group.isPlaying &&
      singleSettled.group.loopAnimation
        ? singleSettled
        : undefined;
    const wantGait =
      !!trimGait &&
      !!gaitSet &&
      !!next &&
      !!layers &&
      "full" in layers &&
      !oneShot &&
      (layers.full === "idle" ||
        layers.full === "walk" ||
        layers.full === "run") &&
      onFoot(m) &&
      !inUse(m) &&
      !using?.sitting &&
      !using?.rising;
    if (covered === next && coveredGait === wantGait) return;
    if (covered) covered.group.setWeightForAllAnimatables(covered.weight);
    covered = next;
    coveredGait = wantGait;
    coveredConstants = undefined;
    if (!next) return;
    const { animatables, targetedAnimations } = next.group;
    if (animatables.length <= 1) return;
    const master = animatables[0]!;
    // Babylon skips evaluation after two zero-weight samples. Synchronise
    // with the first channel so speed changes still land on the same frame
    // when the next blend brings back the full clip.
    if (wantGait && gaitSet) {
      for (let i = 1; i < animatables.length; i++) {
        const { target, animation } = targetedAnimations[i]!;
        if (
          animation.targetProperty !== "rotationQuaternion" ||
          target === pelvisJoint ||
          !gaitSet.joints.includes(target.name) ||
          joints.get(target.name) !== target
        )
          continue;
        const channel = animatables[i]!;
        if (channel.syncRoot !== master) channel.syncWith(master);
        channel.weight = 0;
      }
    }
    const constants = constantChannelsOf(next.group);
    if (constants.length > 0) {
      coveredConstants = constants;
      for (let i = 0; i < constants.length; i++) {
        const channel = animatables[constants[i]!.index];
        if (!channel || channel.weight === 0) continue;
        if (channel.syncRoot !== master) channel.syncWith(master);
        channel.weight = 0;
      }
    }
  };
  const restoreBeforeAnimate = () => {
    heldMotion?.restore();
    slingArms?.restore();
    flinch?.restore();
    afloat?.restore();
    if (spineJoint && seatSpineOriginal)
      spineJoint.rotationQuaternion = seatSpineOriginal;
    seatSpineOriginal = undefined;
    hairMotion?.restore();
    gaze?.restore();
    flightNeck?.restore();
    followThrough?.restore();
    stride?.restore();
    if (trimGait) sampleGait(lastMotion);
  };
  const seatResetObserver = animationScene?.onBeforeAnimationsObservable.add(
    () => {
      if (operatorPose?.frozen) return;
      if (!root.isEnabled()) {
        culled = false;
        heldFrame = false;
        heldDt = 0;
        heldFaceDt = 0;
        culledDt = 0;
        oneShotCulledS = 0;
        sleepTracks();
        return;
      }
      if (cullable) {
        const dist = crewVisibleDistance(scene, root);
        if (dist === Infinity) {
          const rawS = scene.getEngine().getDeltaTime() / 1000;
          culled = true;
          heldFrame = false;
          heldDt = 0;
          culledDt += rawS;
          heldFaceDt += rawS;
          advanceCulledOneShot(rawS);
          sleepTracks();
          return;
        }
        culled = false;
        const canHold =
          posedOnce &&
          dist > 0 &&
          culledDt === 0 &&
          dotsPerMetre(scene, dist) < CREW_FAR_DOTS_PER_M &&
          !lastMotion.moving &&
          !lastMotion.combat &&
          !lastMotion.reducedMotion &&
          !lastMotion.vault &&
          !lastMotion.climbing &&
          !lastMotion.eva &&
          !oneShot &&
          blendElapsed >= blendDuration;
        if (canHold && ((scene.getFrameId() + root.uniqueId) & 1) === 1) {
          const rawS = scene.getEngine().getDeltaTime() / 1000;
          heldFrame = true;
          heldDt += rawS;
          heldFaceDt += rawS;
          sleepTracks();
          return;
        }
        heldFrame = false;
      }
      if (sleeping) wakeTracks();
      if (culledDt > 0) {
        advanceTracksBy(culledDt);
        culledDt = 0;
        oneShotCulledS = 0;
      } else if (heldDt > 0) {
        // Carry skipped alternating-frame time forward so idle clips play at 100% speed.
        advanceTracksBy(heldDt);
      }
      restoreBeforeAnimate();
    },
  );
  const runPostAnimatePass = (frameS: number) => {
    if (trimGait) restoreCoveredConstants();
    posedOnce = true;
    const m = lastMotion;
    using?.set(inUse(m), !!m.moving);
    using?.step(frameS, !!m.reducedMotion);
    const onDeck = onFoot(m);
    if (stride) {
      // A seat turns the body its own way: the legs must not remember how it stood before.
      if (m.reducedMotion || using?.settled) stride.reset();
      stride.pose(readStride(m, frameS, onDeck || underVault(m.vault)));
      strideInput.onDeck &&= onDeck;
    }
    hairMotion?.update(m, frameS);
    followThrough?.update(
      m,
      frameS,
      !gaze && !!layers && "full" in layers && layers.full === "idle",
      oneShot?.layer === "full",
      stride?.ownsUpper ? 0 : tracks.get("run|full")?.weight,
      proneWeight,
      // The stride's own lean already sits near the limit of the neck; packs rise behind the head.
      stride ? 0.2 : undefined,
    );
    flightNeck?.update(
      m.eva?.phase === "free" &&
        !(m.eva.cycling || m.eva.upright || m.dead || m.downed),
    );
    if (gaze)
      gaze.update({
        dt: frameS,
        free:
          onDeck &&
          !m.reducedMotion &&
          !m.combat &&
          (!oneShot || !!(m.attentive && m.lookPoint)),
        nod: m.nod,
        idle: !m.moving && !stride?.travelling,
        ahead: stride?.ahead ?? 0,
        point: working?.eyesOn(atWork(m)) ?? m.lookPoint,
        level:
          !!m.vault || (onDeck && (!!m.combat || (!oneShot && !m.crouching))),
        aiming: !!m.combat,
        aim: m.aimPoint,
        stock: /^(smg|carbine|rifle|shotgun|beam|rail)$/.test(armedClass ?? "")
          ? 1
          : armedClass === "heavy"
            ? 0.3
            : 0,
      });
    if (m.seated && seatContact && !m.dead) {
      if (spineJoint && seatContact.lean) {
        seatSpineOriginal =
          spineJoint.rotationQuaternion?.clone() ??
          Quaternion.FromEulerVector(spineJoint.rotation);
        leanSeatSpine(visual, spineJoint, seatContact.lean);
      }
      rigWorld(root).invertToRef(seatInv);
      const rootWorld = root.getWorldMatrix();
      for (const leg of legs) {
        seatGoal.copyFrom(rigWorld(leg.end));
        seatGoal.getTranslationToRef(seatWorld);
        Vector3.TransformCoordinatesToRef(seatWorld, seatInv, seatAt);
        seatAt.y =
          VOXEL_CREW_ANKLE_HEIGHT_M * modelScale +
          seatContact.footSupport -
          seatContact.lift;
        if (seatContact.footForward !== undefined)
          seatAt.z = -seatContact.footForward;
        Vector3.TransformCoordinatesToRef(seatAt, rootWorld, seatWorld);
        seatGoal.setTranslation(seatWorld);
        solveTwoBone(leg, seatGoal, true, undefined, false);
      }
    }
    if (using?.bend) {
      if (spineJoint) {
        seatSpineOriginal =
          spineJoint.rotationQuaternion?.clone() ??
          Quaternion.FromEulerVector(spineJoint.rotation);
        leanSeatSpine(visual, spineJoint, -using.bend);
      }
    }
    if (using?.sitting && !m.moving) {
      rigWorld(root).invertToRef(seatInv);
      const rootWorld = root.getWorldMatrix();
      for (const leg of legs) {
        seatGoal.copyFrom(rigWorld(leg.end));
        seatGoal.getTranslationToRef(seatWorld);
        Vector3.TransformCoordinatesToRef(seatWorld, seatInv, seatAt);
        const to = using.foot(seatAt.x, seatAt.z);
        if (!to) continue;
        const sole = VOXEL_CREW_ANKLE_HEIGHT_M * modelScale;
        const blend = to.hold < 1;
        const ownUpper = blend
          ? leg.upper.rotationQuaternion?.clone()
          : undefined;
        const ownLower = blend
          ? leg.lower.rotationQuaternion?.clone()
          : undefined;
        const ownEnd = blend ? leg.end.rotationQuaternion?.clone() : undefined;
        // The step the clip takes on the way down stays; the seat's own height does not lift it.
        seatAt.y = Math.max(sole, seatAt.y - using.lift);
        seatAt.y += (sole + to.y - seatAt.y) * to.weight;
        seatAt.x += (to.x - seatAt.x) * to.weight;
        seatAt.z += (to.z - seatAt.z) * to.weight;
        Vector3.TransformCoordinatesToRef(seatAt, rootWorld, seatWorld);
        seatGoal.setTranslation(seatWorld);
        solveTwoBone(leg, seatGoal, true, undefined, false);
        // Mixed as turns of the bones: a knee would flip on the way to a leg that lies flat.
        if (blend) {
          if (ownUpper && leg.upper.rotationQuaternion)
            Quaternion.SlerpToRef(
              ownUpper,
              leg.upper.rotationQuaternion,
              to.hold,
              leg.upper.rotationQuaternion,
            );
          if (ownLower && leg.lower.rotationQuaternion)
            Quaternion.SlerpToRef(
              ownLower,
              leg.lower.rotationQuaternion,
              to.hold,
              leg.lower.rotationQuaternion,
            );
          if (ownEnd && leg.end.rotationQuaternion)
            Quaternion.SlerpToRef(
              ownEnd,
              leg.end.rotationQuaternion,
              to.hold,
              leg.end.rotationQuaternion,
            );
        }
      }
    }
    if (stride && !m.reducedMotion) {
      footPlanting?.reset();
      stride.plant(strideInput);
    } else if (footPlanting) {
      if (onDeck) {
        footSettleS = Math.max(0, footSettleS - frameS);
        if (m.reducedMotion) footPlanting.reset();
        footPlanting.step(
          frameS,
          !m.reducedMotion && footSettleS === 0,
          !m.reducedMotion,
        );
      } else footPlanting.reset();
    }
    const work = atWork(m) ?? selfWork(m);
    const leans = Math.max(working?.lean ?? 0, loaded?.lean ?? 0);
    if (leans && !seatSpineOriginal && spineJoint) {
      seatSpineOriginal =
        spineJoint.rotationQuaternion?.clone() ??
        Quaternion.FromEulerVector(spineJoint.rotation);
      leanSeatSpine(visual, spineJoint, -leans);
    }
    afloat?.step(
      frameS,
      m.eva?.phase === "free" &&
        !(m.eva.cycling || m.reducedMotion || m.dead || m.downed)
        ? m.eva
        : undefined,
      !poseClass(m) && !m.combat,
    );
    flinch?.step(frameS, !!m.reducedMotion, !!(m.dead || m.downed));
    slingArms?.update(
      onDeck && !m.reducedMotion ? slungRoom : undefined,
      frameS,
    );
    heldMotion?.update(m, poseClass(m), gripClip, frameS, gripDriver?.group);
    placeSupportHand();
    leadHand("R", gripGuide);
    leadHand("L", freeHandGuide);
    vaulting?.step(m.reducedMotion ? undefined : m.vault);
    if (climbs) {
      const armed = !!poseClass(m);
      climbs.step(m.dead || m.downed ? undefined : m.ladder, {
        R: !armed && !m.load,
        L: !m.load && !m.combat && !m.secondaryHandOccupied,
      });
    }
    if (using) {
      const busy = !!poseClass(m);
      leadHandTo("R", using.guide("R", busy) ?? onLap("R"));
      leadHandTo("L", using.guide("L", busy) ?? onLap("L"));
    }
    if (working && (work || working.busy)) {
      const holds = !!poseClass(m),
        tool = work && /^(mend|pick|cut)$/.test(work.kind);
      working.step(
        frameS,
        m.secondaryHandOccupied && !tool ? undefined : work,
        tool
          ? m.secondaryHandOccupied
            ? "R"
            : undefined
          : holds
            ? "L"
            : undefined,
        !!m.reducedMotion,
        !!m.eva,
      );
      leadHandTo("R", working.guide("R"));
      leadHandTo("L", working.guide("L"));
    }
    const hold = work || oneShot ? undefined : holdsOn(m);
    if (spaceHands && (hold || spaceHands.busy)) {
      spaceHands.step(
        frameS,
        hold,
        m.secondaryHandOccupied ? "R" : poseClass(m) ? "L" : undefined,
        !!m.reducedMotion,
      );
      leadHandTo("R", spaceHands.guide("R"));
      leadHandTo("L", spaceHands.guide("L"));
    }
    if (jobGuide) {
      leadHandTo("R", jobGuide("R"));
      leadHandTo("L", jobGuide("L"));
    }
    loaded?.step(frameS, m.load, {
      outside: !!m.eva,
      falls:
        !!(m.dead || m.downed || m.sprinting) ||
        performance.now() - struckAt < 500,
      still: !!m.reducedMotion,
      place: m.vault || m.dead || m.downed ? undefined : m.work,
      oneHand: !!poseClass(m),
    });
    if (loaded?.busy) {
      leadHandTo("R", loaded.guide("R"));
      leadHandTo("L", loaded.guide("L"));
    }
    limpArms?.step(
      frameS,
      !!(m.dead || m.downed) && !m.eva && !m.seated,
      !!m.reducedMotion,
    );
    heldMotion?.finish(frameS);
    working?.follow();
  };
  const ikObserver = animationScene?.onAfterAnimationsObservable.add(() => {
    if (operatorPose?.frozen) {
      for (const [node, saved] of operatorPose.frozen) {
        node.position.copyFrom(saved.position);
        node.scaling.copyFrom(saved.scaling);
        node.rotation.copyFrom(saved.rotation);
        node.rotationQuaternion = saved.quaternion?.clone() ?? null;
      }
      return;
    }
    if (sleeping || culled || heldFrame || !root.isEnabled()) return;
    const rawS = scene.getEngine().getDeltaTime() / 1000;
    const frameS = heldDt > 0 ? Math.min(0.1, rawS + heldDt) : rawS;
    heldDt = 0;
    runPostAnimatePass(frameS);
  });
  /**
   * Attach a part container exported with a copy of crew_rig (rigid per-bone skin): its skeleton
   * bones are re-linked to this body's joints so it follows every action. Unskinned roots are
   * parented to `socket` (default: the visual root).
   */
  const attachPart = (part: AssetContainer, socket?: VoxelCrewSocket) => {
    part.addAllToScene();
    for (const skeleton of part.skeletons)
      for (const bone of skeleton.bones) {
        const joint = joints.get(bone.name);
        if (joint) bone.linkTransformNode(joint);
      }
    for (const mesh of part.meshes) setMeshRole(mesh, "crew");
    for (const rootNode of part.rootNodes)
      rootNode.parent = socket ? (socketNodes[socket] ?? visual) : visual;
    attached.add(part);
    forgetWorn();
    return () => {
      if (!attached.delete(part)) return;
      forgetWorn();
      part.dispose();
    };
  };

  // ------------------------------------------------------------------ layered playback
  const masked = new Map<string, AnimationGroup>();
  const owned: AnimationGroup[] = [];
  const studyClips = new Map<
    string,
    { group: AnimationGroup; from: AssetContainer }
  >();
  const addStudyClips = (from: AssetContainer) => {
    for (const group of from.animationGroups)
      if (!studyClips.has(group.name))
        studyClips.set(group.name, { group, from });
  };
  if (studyAnimationSource) addStudyClips(studyAnimationSource);
  /** Only the clips for the first picture are here yet. */
  let awaitingClips = !options.studyAnimation && !options.mannequin;
  const hasClip = (name: string) =>
    clips.has(name) || studyClips.has(name) || isMedkitClip(name);
  const ensureClip = (name: string): AnimationGroup | undefined => {
    const existing = clips.get(name);
    if (existing) return existing;
    if (isMedkitClip(name)) {
      const built = createMedkitClip(name, ensureClip("idle")!);
      clips.set(name, built);
      owned.push(built);
      return built;
    }
    const found = studyClips.get(name);
    if (!found) return undefined;
    const source = clipRestOf(found.from).complete(found.group);
    const clone = source.clone(
      source.name,
      (target: { name?: string }) =>
        (target?.name && (joints.get(target.name) ?? nodes.get(target.name))) ||
        target,
    );
    clone.stop();
    // The pinned export bakes unit head scales into every pose. Drop only
    // that constant channel from the actor's copy, before masking or blending.
    const scale = clone.targetedAnimations.find(
      (track) =>
        track.target === studyHead &&
        track.animation.targetProperty === "scaling",
    );
    if (scale) clone.removeTargetedAnimation(scale.animation);
    clips.set(name, clone);
    owned.push(clone);
    return clone;
  };
  const groupFor = (clip: VoxelCrewAction, mask: Mask) => {
    const source = ensureClip(clip);
    if (!source) return undefined;
    if (mask === "full") return source;
    const key = `${clip}|${mask}`;
    let g = masked.get(key);
    if (!g) {
      g = new AnimationGroup(`${clip}:${mask}`, scene);
      for (const ta of source.targetedAnimations) {
        const name = (ta.target as { name?: string })?.name ?? "";
        if (UPPER.has(name) === (mask === "upper"))
          g.addTargetedAnimation(ta.animation, ta.target);
      }
      g.normalize(source.from, source.to);
      masked.set(key, g);
      owned.push(g);
    }
    return g;
  };
  const resolveClip = (clip: VoxelCrewAction): VoxelCrewAction =>
    hasClip(clip) ? clip : (VOXEL_CREW_CLIP_FALLBACK[clip] ?? clip);
  /** Much the same pose, held until the other clips are here. */
  const standIn = (clip: VoxelCrewAction): VoxelCrewAction =>
    /^(ZeroG|jetpack)/.test(clip)
      ? "ZeroG_Prone"
      : clip.startsWith("Maglock")
        ? "Maglock_Idle"
        : clip.startsWith("pilot")
          ? "sit_idle"
          : /crouch|prone/.test(clip)
            ? "crouch_idle"
            : "idle";
  const tracks = new Map<string, Track>();
  let blendElapsed = 0;
  let blendDuration = 0.2;
  let lastKey = "";
  let footPoseKey = "";
  let footClip: VoxelCrewAction | undefined;
  const setDesired = (
    wanted: {
      clip: VoxelCrewAction;
      mask: Mask;
      loop: boolean;
      speed: number;
      restart?: boolean;
    }[],
    reducedMotion: boolean,
    /** Seconds since this body was drawn last, when it is drawn only now and then:
     * its clips stand still between two pictures and no pose fades into another. */
    aside?: number,
  ) => {
    const still = reducedMotion || aside !== undefined;
    // EVA clips authored in parallel: play the fallback while the bundle lacks one.
    wanted = wanted.map((w) => ({
      ...w,
      clip:
        awaitingClips && !hasClip(w.clip)
          ? standIn(w.clip)
          : resolveClip(w.clip),
    }));
    const keys = new Set(wanted.map((w) => `${w.clip}|${w.mask}`));
    const signature = [...keys].sort().join(",");
    for (const w of wanted) {
      const g = groupFor(w.clip, w.mask);
      if (!g) continue;
      const key = `${w.clip}|${w.mask}`;
      let t = tracks.get(key);
      const fresh = !t;
      if (!t) {
        t = { group: g, weight: 0, from: 0, target: 1 };
        tracks.set(key, t);
      }
      // Babylon ignores start() on a paused group. Resume the same track
      // when leaving reduced motion, even if the pose signature is unchanged.
      const visible = root.isEnabled() && !culled && !heldFrame;
      if (!still && visible && g.isStarted && !g.isPlaying) g.restart();
      // Non-looping base clips (death) play once and hold; loops restart if something stopped them.
      if (
        fresh ||
        w.restart ||
        (aside === undefined && w.loop && visible && !g.isPlaying)
      ) {
        g.start(w.loop, w.speed, g.from, g.to);
        if (fresh && w.loop && w.mask !== "upper" && !still) {
          const previous = tracks.get(footPoseKey)?.group;
          const at = previous?.animatables[0]?.masterFrame;
          if (
            footClip &&
            previous &&
            at !== undefined &&
            previous.to > previous.from
          ) {
            const phase = studyStridePhase(
              footClip,
              w.clip,
              (at - previous.from) / (previous.to - previous.from),
            );
            if (phase !== undefined)
              g.goToFrame(g.from + phase * (g.to - g.from));
          }
        }
        g.setWeightForAllAnimatables(t.weight);
      }
      if (w.mask !== "lower") {
        gripDriver = t;
        gripClip = w.clip;
      }
      g.speedRatio = w.speed;
      if (aside !== undefined && !reducedMotion) {
        const length = g.to - g.from,
          fps = g.targetedAnimations[0]?.animation.framePerSecond ?? 60;
        t.asideFrames = (t.asideFrames ?? 0) + aside * fps * w.speed;
        g.goToFrame(
          g.from +
            (w.loop
              ? t.asideFrames % Math.max(1, length)
              : Math.min(length, t.asideFrames)),
        );
        g.pause();
      } else if (reducedMotion) {
        g.goToFrame(g.from);
        g.pause();
      } else if (!visible) {
        sleeping = true;
        g.pause();
      }
    }
    if (signature === lastKey) {
      if (still && blendElapsed < blendDuration) {
        blendElapsed = blendDuration;
        applyBlend(1);
      }
      return;
    }
    activeClipsCache = undefined;
    const next = wanted.map((w) => w.clip).join("+");
    blendDuration =
      still || !lastKey ? 0 : voxelCrewBlendDuration(lastKey, next);
    // A moving gesture swaps full and lower masks on the same phase-matched
    // gait. That leaves the planted foot unchanged, including its deck anchor.
    const legs = wanted.find((w) => w.mask !== "upper");
    const nextFootPose = legs ? `${legs.clip}|${legs.mask}` : "";
    if (nextFootPose !== footPoseKey) {
      const stride = footClip && isStudyStride(footClip);
      const arriving = legs?.clip;
      if (!stride || footClip !== arriving || still) {
        const forward = !still;
        const start =
          forward &&
          footClip === "idle" &&
          (arriving === "walk" || arriving === "run");
        const stop =
          forward &&
          arriving === "idle" &&
          (footClip === "walk" || footClip === "run");
        // Fade the last supported stride instead of playing one more step
        // under a stopped body. If airborne let the clip land first.
        if (stop && footPlanting?.inContact) {
          const gait = tracks.get(footPoseKey)?.group;
          if (gait) gait.speedRatio = 0;
        }
        footSettleS = blendDuration;
        if (stride && arriving === "idle") footSettleS *= 0.75;
        if (start && arriving === "walk")
          footSettleS = Math.min(0.096, blendDuration);
        footPlanting?.reset(start ? arriving : stop ? "stop" : undefined);
      }
      footPoseKey = nextFootPose;
      footClip = legs?.clip;
    }
    lastKey = signature;
    blendElapsed = 0;
    for (const [key, t] of tracks) {
      t.from = t.weight;
      t.target = keys.has(key) ? 1 : 0;
    }
    if (blendDuration === 0) applyBlend(1);
  };
  const applyBlend = (progress: number) => {
    // Track the actual blend, including interrupted transitions between two
    // different thrust directions. A full-body EVA clip already owns its arms.
    proneWeight = 0;
    for (const [key, t] of tracks) {
      t.weight = t.from + (t.target - t.from) * progress;
      if (key.startsWith("ZeroG_") && key.endsWith("|lower"))
        proneWeight += t.weight;
      t.group.setWeightForAllAnimatables(t.weight);
      if (t.weight <= 0.0001 && t.target === 0) {
        t.group.stop();
        tracks.delete(key);
        activeClipsCache = undefined;
      }
    }
  };
  const blendObserver = animationScene?.onBeforeRenderObservable.add(() => {
    if (operatorPose?.frozen || !root.isEnabled()) return;
    if (blendElapsed < blendDuration) {
      // Keep pace with wall time even while culled off-camera so completed
      // blends settle cleanly and never replay when turned toward.
      const frameMs = Math.max(
        scene.getEngine().getDeltaTime(),
        (scene.deltaTime ?? 0) * (scene.animationTimeScale ?? 1),
      );
      blendElapsed += Math.min(Scene.MaxDeltaTime, frameMs) / 1000;
      applyBlend(blendProgress(blendElapsed, blendDuration));
    }
    // Re-check after camera.update() so a quick turn (ArcRotateCamera inertia,
    // FreeCamera cameraRotation, mouse-guided flight) wakes and poses the body
    // synchronously on THIS frame before anything is drawn.
    if (cullable && culled) {
      const dist = crewVisibleDistance(scene, root);
      if (dist < Infinity) {
        const rawS = scene.getEngine().getDeltaTime() / 1000;
        const skipS = culledDt + heldDt;
        culled = false;
        heldFrame = false;
        culledDt = 0;
        heldDt = 0;
        oneShotCulledS = 0;
        wakeTracks();
        restoreBeforeAnimate();
        advanceTracksBy(rawS + skipS);
        runPostAnimatePass(Math.min(0.1, rawS + skipS));
      }
    }
  });

  // ------------------------------------------------------------------ state
  let disposed = false;
  let appearance: CrewAppearance = {};
  let lastMotion: VoxelCrewMotion = { moving: false, seated: false };
  let lastShot: number | bigint | undefined;
  let lastAction: number | undefined;
  let oneShot:
    | {
        clip: VoxelCrewAction;
        layer: "upper" | "full";
        group: AnimationGroup;
        speed: number;
      }
    | undefined;
  let layers: VoxelCrewLayers | undefined;
  let variant: VoxelCrewVariant = "male";
  let armedClass: string | null = null;
  // Compact props have an authored alternate one-handed arm track.
  const poseClass = (motion: VoxelCrewMotion) =>
    motion.secondaryHandOccupied && armedClass === "pistol"
      ? "pistol1h"
      : armedClass;
  const armedLoops = (clip: string) =>
    /\.(idle_armed|walk_armed|run_armed|aim)$/.test(clip);
  const loops = (clip: VoxelCrewAction) =>
    CREW_STUDY.clips[clip]?.loop ??
    (clip.includes(".") ? armedLoops(clip) : voxelCrewLoops(clip));
  let outfit: VoxelCrewOutfit = { ...VOXEL_CREW_DEFAULT_OUTFIT };
  // Review harnesses may force a layer; the game derives the outfit from equipment.
  let outfitOverride: Partial<VoxelCrewOutfit> = {};
  const studyCoverage = createStudyBaseCoverage(container.meshes);
  let studyCovered = new Set<string>();
  const face = createVoxelFace(
    scene,
    container.materials.find(
      (m): m is PBRMaterial =>
        m instanceof PBRMaterial && /^crew\.face(\.\d+)?$/.test(m.name),
    ),
    options.random,
    { flipRows: false },
  );

  const studyRegistry = studyMaterials(container.materials);
  const customize = (next: CrewAppearance) => {
    if (operatorPose) return;
    if (disposed) return;
    // As with the outfit and face composer, this is a complete look. Missing
    // fields use the new character's defaults when the world reuses a body.
    appearance = { ...next };
    const colors = studyCrewPalette(appearance);
    studyRegistry.setPalette(colors);
    for (const material of container.materials) {
      if (!(material instanceof PBRMaterial)) continue;
      setPbrLightBudget(material, GAME_PBR_LIGHT_LIMIT);
    }
    face.setTints({ skin: hexToRgb(colors.skin), hair: hexToRgb(colors.hair) });
    variant = voxelCrewVariant(appearance);
    const r = resolveCrewAppearance(appearance);
    outfit = {
      ...voxelCrewOutfitFor(appearance.equippedComponents),
      ...outfitOverride,
    };
    forgetWorn();
    const hairHidden = r.hairStyle === "none" || !!r.equippedComponents?.helmet;
    refreshRegions(hairHidden);
  };
  const hiddenRegions = new Set<VoxelCrewBodyRegion>();
  // the runtime bundle ships masculine + feminine meshes; neutral renders the masculine build
  const hasNeutral = container.meshes.some((m) => m.name.includes("-neutral"));
  const meshVariant = () =>
    variant === "neutral" && !hasNeutral ? "male" : variant;
  const headCut = createHeadCut(container.meshes);
  let hairHiddenByLook = false;
  const refreshRegions = (hairHidden = hairHiddenByLook) => {
    if (disposed || root.isDisposed()) return;
    hairHiddenByLook = hairHidden;
    for (const mesh of container.meshes) {
      const match =
        /^GEO-crew-(base|hands|head_low|head|suit|gear|hair-default)-(male|female|neutral)/.exec(
          mesh.name,
        );
      if (!match) continue;
      const region = (
        match[1] === "hair-default" ? "hair" : match[1]
      ) as VoxelCrewBodyRegion;
      const hidden =
        ((region as string) === "head_low" && !studyCovered.has("scalp")) ||
        (region === "head" && studyCovered.has("scalp")) ||
        ((region as string) === "head_low" && hiddenRegions.has("head")) ||
        hiddenRegions.has(region) ||
        (region === "hair" && (hairHidden || hiddenRegions.has("head")));
      mesh.setEnabled(match[2] === meshVariant() && !hidden);
    }
    studyCoverage.refresh(meshVariant(), studyCovered);
  };
  // face: the driving clip's expression track each frame, plus the blink timer
  const faceObserver = animationScene?.onBeforeRenderObservable.add(() => {
    if (
      operatorPose?.frozen ||
      sleeping ||
      culled ||
      heldFrame ||
      !root.isEnabled()
    )
      return;
    const rawDt = Math.min(0.1, scene.getEngine().getDeltaTime() / 1000);
    const dt = Math.min(0.25, rawDt + heldFaceDt);
    heldFaceDt = 0;
    const driver =
      oneShot?.clip ??
      (layers ? ("full" in layers ? layers.full : layers.upper) : undefined);
    if (driver) {
      const g = oneShot?.group ?? clips.get(driver);
      const frame = g?.animatables[0]?.masterFrame ?? 0;
      const authoredFrame =
        ((frame - (g?.from ?? 0)) * 24) /
        (g?.targetedAnimations[0]?.animation.framePerSecond ?? 60);
      const track = CREW_STUDY.clips[driver]?.expressionTrack;
      let expression:
        | (typeof track extends
            readonly (readonly [number, infer E])[] | undefined
            ? E
            : never)
        | undefined;
      if (track) {
        for (let i = track.length - 1; i >= 0; i--) {
          const [at, id] = track[i]!;
          if (at <= authoredFrame && id !== "blink") {
            expression = id;
            break;
          }
        }
      }
      face.setTrackExpression(expression);
    }
    face.tick(dt);
  });

  let override: Partial<VoxelCrewMotion> | undefined;
  let lastInput: VoxelCrewMotion = { moving: false, seated: false };
  let sitsDown = false,
    openSeat = false,
    fell: VoxelCrewAction | undefined;
  const update = (
    input: VoxelCrewMotion,
    owningToken?: symbol,
    fired = false,
  ) => {
    if (operatorPose && operatorPose.token !== owningToken) return;
    if (options.mannequin || disposed) return;
    let motion = override ? { ...input, ...override } : input;
    // Under a vault: the run goes on below a leap, a climb starts and ends low, with bent knees.
    if (motion.vault) {
      const { quick } = motion.vault.over;
      motion = {
        ...motion,
        moving: quick,
        sprinting: quick,
        combat: false,
        crouching: !quick,
      };
    }
    if (
      !motion.moving &&
      !motion.seated &&
      (loaded?.bends || (!motion.eva && working?.kneels(atWork(motion))))
    )
      motion = { ...motion, crouching: true };
    else if (motion.load?.arms === 2)
      motion = { ...motion, carrying: true, crouching: false, combat: false };
    else if (motion.load) motion = { ...motion, secondaryHandOccupied: true };
    const wasDown = lastMotion.dead || lastMotion.downed;
    lastInput = input;
    lastMotion = motion;
    const fallback = resolveCrewAppearance(appearance).weapon;
    const weapon = voxelCrewWeapon(
      motion,
      fallback === "pistol" || fallback === "rifle" ? fallback : "none",
    );
    const previous = layers && ("full" in layers ? layers.full : layers.lower);
    layers = selectVoxelCrewLayers(motion, weapon);
    const base = "full" in layers ? layers.full : layers.lower;
    const travel = studyTravelClip(base, motion, previous);
    if (travel !== base && hasClip(travel)) {
      if ("full" in layers) layers.full = travel;
      else layers.lower = travel;
      layers.speedRatio = voxelCrewSpeedRatio(travel, motion);
    }
    // Struck down, it falls the way the blow went, and stays as it fell.
    if (!motion.dead) fell = undefined;
    else if ("full" in layers && layers.full === "death") {
      fell ??= fallenBy(flinch?.falls);
      if (hasClip(fell)) layers.full = fell;
    }
    const activeClass = poseClass(motion);
    if (
      activeClass &&
      !motion.eva?.cycling &&
      !motion.seated &&
      !motion.dead &&
      !motion.downed &&
      !motion.climbing &&
      !motion.carrying &&
      !motion.hovering
    ) {
      const has = (c: string) => hasClip(`${activeClass}.${c}`);
      const name = (c: string) => `${activeClass}.${c}` as VoxelCrewAction;
      const aimClip = motion.combat && has("aim") ? name("aim") : undefined;
      if (motion.eva) {
        // Keep the zero-g or maglock root and legs, even when drifting at rest.
        const upper =
          aimClip ?? (has("idle_armed") ? name("idle_armed") : undefined);
        if (upper)
          layers = {
            lower: "lower" in layers ? layers.lower : layers.full,
            upper,
            speedRatio: layers.speedRatio,
          };
      } else if (motion.moving) {
        const loco =
          motion.sprinting && has("run_armed")
            ? name("run_armed")
            : has("walk_armed")
              ? name("walk_armed")
              : undefined;
        // The armed clips' own legs take short strides (0.8 m/s walk, 2.5 m/s run authored): at
        // gameplay speed they slid. The base walk/run legs, rate-matched to ground speed, carry the
        // armed upper body (weapon, support hand); the upper layer keeps the legs' cycle period.
        const legs: VoxelCrewAction =
          "lower" in layers ? layers.lower : layers.full;
        const speedRatio = voxelCrewSpeedRatio(legs, motion);
        const period = (c: VoxelCrewAction) => {
          const g = ensureClip(c);
          return g ? g.to - g.from : 0;
        };
        const upperSpeedRatio =
          loco && period(legs) > 0
            ? (speedRatio * period(loco)) / period(legs)
            : 1;
        if (loco)
          layers = aimClip
            ? { lower: legs, upper: aimClip, speedRatio }
            : { lower: legs, upper: loco, speedRatio, upperSpeedRatio };
      } else if (has("idle_armed"))
        // Item-bundle ready poses carry different leg rest heights. Retain the body bundle's
        // grounded idle legs while their weapon-specific upper pose and hand IK remain active.
        layers =
          aimClip && !motion.crouching
            ? { full: aimClip, speedRatio: 1 }
            : {
                lower: motion.crouching ? "crouch_idle" : "idle",
                upper: aimClip ?? name("idle_armed"),
                speedRatio: 1,
              };
    }
    const seat = using && inUse(motion);
    const sits =
      seat?.kind === "bench" ||
      seat?.kind === "bed" ||
      (!!using?.rising && !motion.moving && !motion.dead);
    if (seat) openSeat = seat.kind === "bench" && !seat.backrest;
    if (sits)
      layers = { full: using?.lying ? "idle" : "sit_idle", speedRatio: 1 };
    // Seated / downed / dead / climbing bodies cancel any gesture or shot in progress.
    const locked =
      motion.seated ||
      motion.dead ||
      motion.downed ||
      motion.climbing ||
      motion.eva?.cycling ||
      sits;
    if (
      locked
        ? oneShot?.clip !== SIT_DOWN || !sits
        : oneShot?.clip === SIT_DOWN ||
          ((oneShot?.clip === STAND_UP || oneShot?.clip === GET_UP) &&
            motion.moving)
    )
      oneShot = undefined;
    if (sits !== sitsDown) {
      sitsDown = sits;
      const clip = sits ? SIT_DOWN : STAND_UP;
      if (
        hasClip(clip) &&
        !motion.reducedMotion &&
        (sits || (!locked && !motion.moving && !motion.eva))
      )
        startOneShot(clip, motion);
    }
    // Whoever comes to again gets up from the floor.
    if (
      wasDown &&
      !locked &&
      !motion.moving &&
      !motion.eva &&
      !motion.reducedMotion &&
      hasClip(GET_UP)
    )
      startOneShot(GET_UP, motion);
    // Starting to walk mid-gesture hands the legs back to locomotion. Keep
    // the sampled action frame so the arms never replay the opening pose.
    if (
      oneShot?.layer === "full" &&
      (motion.moving || motion.eva) &&
      !motion.reducedMotion &&
      voxelCrewActionLayer(oneShot.clip, true) === "upper"
    ) {
      const frame = oneShot.group.getCurrentFrame();
      startOneShot(oneShot.clip, motion, oneShot.speed);
      oneShot.group.goToFrame(frame);
    }
    // one-shot triggers
    if (
      (fired ||
        (motion.shotSequence !== undefined &&
          lastShot !== undefined &&
          motion.shotSequence !== lastShot)) &&
      (weapon !== "none" || !!armedClass) &&
      !locked
    ) {
      flinch?.kick(KICK[activeClass ?? ""] ?? 0);
      startOneShot(
        activeClass && hasClip(`${activeClass}.shoot`)
          ? (`${activeClass}.shoot` as VoxelCrewAction)
          : weapon === "rifle"
            ? "shoot_rifle"
            : "shoot_pistol",
        motion,
        // The clip's blow lands after half a second, long after the hit it shows.
        activeClass === "melee" ? MELEE_CLIP_S / BATON.swingS : 1,
      );
    }
    lastShot = motion.shotSequence;
    if (
      !locked &&
      motion.action &&
      motion.action.sequence !== lastAction &&
      lastAction !== undefined
    )
      startOneShot(motion.action.name, motion);
    lastAction = motion.action?.sequence ?? lastAction ?? -1;
    apply(motion);
  };

  const startOneShot = (
    clip: VoxelCrewAction,
    motion: VoxelCrewMotion,
    speed = 1,
  ) => {
    if (motion.asideS !== undefined) return;
    clip = resolveClip(clip);
    if (poseClass(motion) === "pistol1h" && clip.startsWith("pistol."))
      clip = clip.replace("pistol.", "pistol1h.") as VoxelCrewAction;
    const layer = voxelCrewActionLayer(clip, motion.moving || !!motion.eva);
    const group = groupFor(clip, layer === "upper" ? "upper" : "full");
    if (!group) return;
    // Babylon does not start a group again that is still fading out from being broken off.
    if (group.isStarted && isMedkitClip(clip)) group.goToFrame(group.from);
    oneShot = { clip, layer, group, speed };
    oneShotCulledS = 0;
    group.onAnimationGroupEndObservable.addOnce(() => {
      if (oneShot?.group === group) {
        oneShot = undefined;
        apply(lastMotion);
      }
    });
    apply(motion, true);
  };

  const apply = (motion: VoxelCrewMotion, restartOneShot = false) => {
    if (!layers) return;
    const reduced = !!motion.reducedMotion;
    const wanted: {
      clip: VoxelCrewAction;
      mask: Mask;
      loop: boolean;
      speed: number;
      restart?: boolean;
    }[] = [];
    const shot = oneShot;
    if (shot?.layer === "full") {
      wanted.push({
        clip: shot.clip,
        mask: "full",
        loop: false,
        speed: shot.speed,
        restart: restartOneShot,
      });
    } else if ("full" in layers) {
      if (shot?.layer === "upper") {
        wanted.push({
          clip: layers.full,
          mask: "lower",
          loop: loops(layers.full),
          speed: layers.speedRatio,
        });
        wanted.push({
          clip: shot.clip,
          mask: "upper",
          loop: false,
          speed: shot.speed,
          restart: restartOneShot,
        });
      } else
        wanted.push({
          clip: layers.full,
          mask: "full",
          loop: loops(layers.full),
          speed: layers.speedRatio,
        });
    } else {
      wanted.push({
        clip: layers.lower,
        mask: "lower",
        loop: true,
        speed: layers.speedRatio,
      });
      if (shot && shot.layer === "upper")
        wanted.push({
          clip: shot.clip,
          mask: "upper",
          loop: false,
          speed: shot.speed,
          restart: restartOneShot,
        });
      else
        wanted.push({
          clip: layers.upper,
          mask: "upper",
          loop: loops(layers.upper),
          speed: layers.upperSpeedRatio ?? 1,
        });
    }
    for (const request of wanted) {
      if (CREW_STUDY.clips[request.clip]?.nominalSpeed)
        request.speed /= modelScale;
    }
    setDesired(wanted, reduced, motion.asideS);
  };

  customize(appearance);
  if (options.mannequin) {
    // Sample the actor's own retargeted clip once, leaving no running tracks.
    const idle = ensureClip("idle");
    idle?.start(false).goToFrame(idle.from).stop(true);
  } else update({ moving: false, seated: false });
  visual.setEnabled(true);
  if (awaitingClips)
    void loadAllStudyAnimations(scene).then((source) => {
      if (disposed) return;
      awaitingClips = false;
      if (!source) return;
      addStudyClips(source);
      update(lastInput);
    });
  const disposeListeners = new Set<() => void>();
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (!root.isDisposed()) {
      root.onDisposeObservable.remove(rootDisposeObserver);
    }
    for (const listener of [...disposeListeners]) listener();
    disposeListeners.clear();
    loaded?.dispose();
    working?.dispose();
    operatorPose = undefined;
    enabledObserver?.remove();
    blendObserver?.remove();
    faceObserver?.remove();
    seatResetObserver?.remove();
    ikObserver?.remove();
    face.dispose();
    for (const g of owned) g.dispose();
    if (options.studyAnimation) studyAnimationSource?.dispose();
    for (const part of attached) part.dispose();
    attached.clear();
    studyCoverage.dispose();
    headCut(false);
    container.dispose();
    if (!root.isDisposed()) root.dispose();
  };
  const rootDisposeObserver = root.onDisposeObservable.addOnce(dispose);
  return {
    /** Presentation choices used by linked held-item colours. */
    get appearance(): Readonly<CrewAppearance> {
      return appearance;
    },
    root,
    /** Parent of the body's glTF root; armour parts attach beside it. */
    model: visual,
    bundle: "voxel" as const,
    modelScale,
    update,
    customize(next: CrewAppearance) {
      customize(next);
      update(lastInput);
    },
    sockets,
    socketNodes,
    skeleton: container.skeletons[0],
    itemSockets,
    joints,
    attachPart,
    /** The back or pack a slung weapon lies on; a new object only when its shape changes. */
    get wornBack() {
      if (backStale || !back) back = wornBack(wornMeshes(root), back);
      backStale = false;
      return back;
    },
    /** How far back the arms may swing in front of a slung weapon. */
    setSlungRoom(room: SlungPose["room"] | undefined) {
      slungRoom = room;
    },
    /** Keeps the right hand on a weapon that is being put away. */
    setGripGuide(guide: HandGuide | undefined) {
      gripGuide = guide;
    },
    /** Hands at some work of their own, also of a body that sits. */
    /** Where the safety line runs through its gloves, and how firmly: 0 to 1. */
    lineGrip: (out: Vector3) => spaceHands?.grip(out) ?? 0,
    setJobGuide(guide: typeof jobGuide) {
      jobGuide = guide;
    },
    /** Takes the left hand to something it handles beside the weapon. */
    setFreeHandGuide(guide: HandGuide | undefined) {
      freeHandGuide = guide;
    },
    /** The action being shown and how long it has been, seconds. */
    get acting() {
      if (!oneShot) return;
      const { clip, group } = oneShot;
      const fps = group.targetedAnimations[0]?.animation.framePerSecond || 60;
      return { clip, seconds: (group.getCurrentFrame() - group.from) / fps };
    },
    /** How far it is down behind cover, 0 to 1. */
    get ducked() {
      return stride?.ducked ?? 0;
    },
    /** Lies on the floor of a deck, or is on the way down to it. */
    get down() {
      const m = lastMotion;
      return !!(m.dead || m.downed) && !m.eva && !m.seated;
    },
    /** On its feet, with both arms free to put something away. */
    get upright() {
      const m = lastMotion;
      return !(
        m.reducedMotion ||
        m.eva ||
        m.seated ||
        m.dead ||
        m.downed ||
        m.climbing ||
        m.hovering ||
        sitsDown
      );
    },
    /** In a seat, with its back rest right behind the spine. */
    get seated() {
      return lastMotion.seated || (sitsDown && !openSeat);
    },
    /** Sitting with nothing behind it: whatever it wears on its back stays there. */
    get openSeat() {
      return sitsDown && openSeat;
    },
    /** Hide regions replaced by attached parts (heads, gloves, boots, armour); see bodyMeshRegions. */
    /** End the head at the chin seal of an open helmet. */
    setHeadCut: headCut,
    setStudyCoverage(regions: Iterable<string>) {
      if (disposed || root.isDisposed()) return;
      studyCovered = new Set(regions);
      forgetWorn();
      refreshRegions();
    },
    setHiddenRegions(regions: Iterable<VoxelCrewBodyRegion>) {
      if (disposed || root.isDisposed()) return;
      hiddenRegions.clear();
      for (const r of regions) hiddenRegions.add(r);
      refreshRegions();
    },
    /** Wardrobe: a suit replaces the underwear base body; gear gloves replace the bare hands. */
    setOutfit(next: Partial<VoxelCrewOutfit>) {
      outfitOverride = { ...outfitOverride, ...next };
      outfit = { ...outfit, ...next };
      refreshRegions();
    },
    get outfit() {
      return { ...outfit };
    },
    /** Animatable pixel face: setExpression / setViseme / blink / setLook / setAtlas / setTints. */
    face,
    /**
     * Support-hand IK: every frame after animations, socket.hand.L is solved onto `target`
     * (the held item's support socket: same axes as socket.hand.L). null releases the hand.
     */
    setSupportTarget(target: TransformNode | null) {
      if (operatorPose) return;
      supportTarget = target;
      if (!target) {
        supportError = 0;
        gripping = false;
      }
    },
    /** Exact authored support relative to the standing floor; never writes actor state. */
    setSeatContact(
      contact:
        | {
            lift: number;
            lean: number;
            footSupport: number;
            forward?: number;
            footForward?: number;
          }
        | undefined,
    ) {
      if (operatorPose) return;
      // Source pelvis rests within the authored chair pan. The accepted actor root stays put.
      // Without a chair the place belongs to who floats outside.
      if (contact || seatContact) visual.position.z = -(contact?.forward ?? 0);
      seatContact = contact;
    },
    setHairMotion(style: string | undefined, packed: boolean) {
      hairMotion?.fit(style, packed);
    },
    /** Only the independent qualified operator ensemble owns this reversible presentation token. */
    claimOperatorPose(token: symbol) {
      if (disposed || operatorPose)
        throw new Error("Operator pose already owned");
      supportTarget = null;
      operatorPose = { token };
      const capture = () =>
        new Map(
          [
            ...new Set([
              root,
              ...joints.values(),
              ...Object.values(socketNodes),
            ]),
          ].map((node) => [
            node,
            {
              position: node.position.clone(),
              scaling: node.scaling.clone(),
              rotation: node.rotation.clone(),
              quaternion: node.rotationQuaternion?.clone() ?? null,
            },
          ]),
        );
      return {
        setReducedMotion(reducedMotion: boolean) {
          if (operatorPose?.token === token && !operatorPose.frozen)
            update(
              {
                ...lastInput,
                moving: false,
                seated: true,
                dead: false,
                combat: false,
                reducedMotion,
              },
              token,
            );
        },
        checkpoint() {
          if (operatorPose?.token === token && !operatorPose.frozen)
            operatorPose.complete = capture();
        },
        freeze() {
          if (operatorPose?.token !== token || operatorPose.frozen) return;
          operatorPose.frozen = operatorPose.complete ?? capture();
          for (const group of new Set([...clips.values(), ...owned]))
            group.pause();
        },
        get frozen() {
          return operatorPose?.token === token && !!operatorPose.frozen;
        },
        release() {
          if (operatorPose?.token !== token) return;
          operatorPose = undefined;
        },
      };
    },
    /** Foot planting on the deck (default on; review harnesses compare with it off). */
    setFootIk(enabled: boolean) {
      if (operatorPose) return;
      footIk = enabled;
    },
    /** Remaining planted-foot error (m) from the last solve. */
    /** Playback rate of the travelling legs relative to their authored cycle. */
    get playbackRate() {
      if (stride?.travelling) return stride.playback;
      return tracks.get(footPoseKey)?.group.speedRatio ?? 0;
    },
    get footError() {
      return stride ? stride.error : (footPlanting?.error ?? 0);
    },
    /** Whether a held item currently owns the support-hand target (review diagnostics). */
    get supportActive() {
      return gripping;
    },
    /** Remaining support-hand error (m) from the last solve (0 when the grip is reachable). */
    get supportError() {
      return supportError;
    },
    /** Current full/lower/upper clip selection (diagnostics and tests). */
    get layers() {
      return layers;
    },
    get variant() {
      return variant;
    },
    get reducedMotion() {
      return !!lastMotion.reducedMotion;
    },
    /** Whether the loaded bundle has this clip (EVA clips arrive in parallel). */
    hasClip(clip: string) {
      // On its way counts: a stand-in shows the same posture until then.
      return hasClip(clip) || (awaitingClips && clip in CREW_STUDY.clips);
    },
    /** Lazily retarget a source clip for deterministic review without playing it. */
    prepareClip(name: string) {
      return ensureClip(name);
    },
    /** A single visual state for the live and preview versions of a held prop. */
    get raisedSight() {
      return (
        lastMotion.combat === true &&
        (lastMotion.holdPose ?? "scoped") === "scoped" &&
        !!gripClip &&
        CREW_STUDY.clips[gripClip]?.sight === "deployed"
      );
    },
    /** Masked clip keys currently blending toward full weight. */
    get activeClips() {
      if (!activeClipsCache) {
        activeClipsCache = [...tracks]
          .filter(([, t]) => t.target === 1)
          .map(([k]) => k.replace("|full", "").replace("|", ":"))
          .sort();
      }
      return activeClipsCache;
    },
    /** Whether this crew's pose updates are paused (hidden, off-camera, or distant hold frame). */
    get posePaused() {
      return sleeping || culled || heldFrame;
    },
    /** Allow pausing pose/animation updates when outside every active camera and remote screen. */
    setCullable(enabled: boolean) {
      cullable = enabled;
      if (!enabled) {
        culled = false;
        heldFrame = false;
        heldDt = 0;
        if (!disposed && !operatorPose?.frozen && root.isEnabled())
          wakeTracks();
      }
    },
    /** Play a one-shot action (emote, reload, interact ...) over the current state. */
    /**
     * Presentation-only state override (review harnesses; future crouch/carry/climb hooks until
     * those states are authoritative). Merged over every incoming motion until cleared.
     */
    setMotionOverride(next: Partial<VoxelCrewMotion> | undefined) {
      if (operatorPose) return;
      override = next;
      update(lastInput);
    },
    /**
     * Register clips baked on a copy of crew_rig (e.g. CHAR-WEAPONS armed-actions.glb): each group is
     * retargeted onto this body's joints by bone name. Returns the registered clip names.
     */
    addClips(source: AssetContainer) {
      if (operatorPose) return [];
      const names: string[] = [];
      for (const group of source.animationGroups) {
        const clone = group.clone(
          group.name,
          (target: { name?: string }) =>
            (target?.name &&
              (joints.get(target.name) ?? nodes.get(target.name))) ||
            target,
        );
        clone.stop();
        clips.set(group.name, clone);
        owned.push(clone);
        names.push(group.name);
      }
      return names;
    },
    /** Armed class ("rifle", "pistol", ...) whose `<class>.<clip>` clips drive idle/walk/run/aim/shoot; null = base set. */
    setArmedClass(cls: string | null, stock?: StockProfile) {
      heldStock = stock;
      // An old prop's action must not survive a stow or replacement.
      if (armedClass !== cls && oneShot?.clip.includes("."))
        oneShot = undefined;
      armedClass = cls;
      update(lastInput);
    },
    /** Deck combat has already identified a live shot, independently of the equipped item's counter. */
    shoot() {
      update(lastInput, undefined, true);
    },
    /** Play a gesture once. Late joiners seek into it and keep the original speed. */
    play(action: VoxelCrewAction, leftS?: number, elapsedS = 0) {
      if (operatorPose || options.mannequin) return;
      const clip = resolveClip(action);
      const studyClip = CREW_STUDY.clips[clip];
      const ownS = isMedkitClip(clip)
        ? medkitClipSeconds(clip)
        : studyClip && studyClip.frames / studyClip.fps;
      const duration = leftS && leftS + elapsedS;
      startOneShot(clip, lastMotion, duration && ownS ? ownS / duration : 1);
      if (duration && elapsedS > 0 && oneShot?.clip === clip) {
        const { group } = oneShot;
        group.goToFrame(
          group.from + ((group.to - group.from) * elapsedS) / duration,
        );
      }
    },
    /** Struck by something that goes this way in the world. 1 is a shot of a rifle. */
    flinch(way: Vector3, strength?: number) {
      if (disposed || operatorPose || !root.isEnabled()) return;
      struckAt = performance.now();
      flinch?.hit(way, strength);
    },
    /** The visor starts to move, or something was put on: the hands go to it. */
    reachOwn(what: "visor" | "visor-up" | "helmet" | "suit") {
      if (!lastMotion.reducedMotion) working?.toOwn(what);
    },
    /** Break an action off. The body goes back to what it was doing. */
    stop(action: VoxelCrewAction) {
      if (oneShot?.clip !== resolveClip(action)) return;
      oneShot = undefined;
      apply(lastMotion);
    },
    /** The r002/r003 equipment pose controller targets the legacy 16-bone rig; not available here. */
    createPoseController: undefined,
    bindHeldEquipment(_value: unknown) {
      // Held items follow socket.hand.R through the authored aim/idle actions.
    },
    get disposed() {
      return disposed || root.isDisposed();
    },
    onDispose(fn: () => void) {
      if (disposed || root.isDisposed()) {
        fn();
        return () => {};
      }
      disposeListeners.add(fn);
      return () => {
        disposeListeners.delete(fn);
      };
    },
    dispose,
  };
}
