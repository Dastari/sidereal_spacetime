import { handheldPalette } from "../equipment/handheld-style";
import { studyCrewPalette } from "./crew-study-materials";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/loaders/glTF";
import {
  CREW_ITEM_CATALOG,
  crewArmedClass,
  crewArmedClipInfo,
  crewItem,
  type CrewItemDefinition,
  type CrewItemHolster,
} from "@sidereal/content/crew-items";
import {
  createVoxelItemVisual,
  crewItemHandSocketRotation,
} from "../equipment/voxel-items";
import type { createVoxelCrewVisual } from "./voxel-crew";
import type { VoxelCrewAction } from "@sidereal/content/crew-voxel-bundle";
import { CREW_STUDY } from "@sidereal/content/crew-study";

type VoxelCrew = Awaited<ReturnType<typeof createVoxelCrewVisual>>;
export type HeldItemVisual = Awaited<ReturnType<typeof createVoxelItemVisual>>;

/** The shared tool motion was captured with a repair tool. The slate extends
 * across the palm instead. Seat its narrow edge one study unit forward in the
 * glove and turn the screen up, clear of the thigh through the stride. */
export function fitStudyDataPad(root: TransformNode) {
  root.position.set(0, 0, -1 / 32);
  root.rotationQuaternion = Quaternion.RotationYawPitchRoll(
    -1.43,
    -1.155,
    -0.94,
  );
}

/** Keep the display legible at deck scale. Personal colours still take
 * precedence, including a custom light colour on the original screen marks. */
export function studyItemPalette(
  appearance: VoxelCrew["appearance"],
  item: CrewItemDefinition,
) {
  const palette = handheldPalette(item, sourceItem(item)?.palette);
  return studyCrewPalette(
    appearance,
    item.id === "data-pad"
      ? {
          ...palette,
          suit_primary: "#40527b",
          suit_secondary: "#6087af",
          emit: "#54e1ff",
        }
      : palette,
  );
}

const sourceItem = (item: CrewItemDefinition) =>
  CREW_STUDY.items[
    `item.${item.id === "medkit" ? "med_kit" : item.id.replace(/-/g, "_")}`
  ];

/** Ready/aim/fire grips follow the item; authored reload/draw/holster and seated poses release it. */
export function crewUsesSupportGrip(clips: readonly string[]) {
  return (
    clips.some((name) =>
      /\.(idle_armed|walk_armed|run_armed|aim|shoot)(:|$)/.test(name),
    ) && !clips.some((name) => /\.(reload|draw|holster)(:|$)/.test(name))
  );
}

const armedClipsLoaded = new WeakMap<object, Promise<void>>();
/** Register CHAR-WEAPONS armed-actions.glb clips (`<class>.<clip>`) on a voxel crew once. */
export function loadArmedClips(scene: Scene, crew: VoxelCrew) {
  if (crew.study) return Promise.resolve();
  let promise = armedClipsLoaded.get(crew);
  if (!promise) {
    promise = SceneLoader.LoadAssetContainerAsync(
      CREW_ITEM_CATALOG.assetBase,
      "armed-actions.glb",
      scene,
      undefined,
      ".glb",
    ).then((armed) => {
      crew.addClips(armed);
      armed.dispose();
    });
    armedClipsLoaded.set(crew, promise);
  }
  return promise;
}

/**
 * Local transform of an item riding its holster, in the same socket convention as the hand
 * (crewItemHandSocketRotation): the catalogue's socket-local rotation and offset.
 */
export function holsterTransform(holster: CrewItemHolster) {
  const [w, x, y, z] = holster.rotationWXYZ;
  const [ox, oy, oz] = holster.offset;
  return {
    rotation: new Quaternion(x, z, -y, w).normalize(),
    position: new Vector3(ox, oz, -oy),
  };
}

export function studyItemLod(
  distanceM: number,
  current: "lod0" | "lod1" = "lod0",
) {
  return distanceM > 24 ? "lod1" : distanceM < 18 ? "lod0" : current;
}

/** Source rest-frame holster carried by its socket's bone; offsets are in rig metres. */
export function studyHolsterTransform(crew: VoxelCrew, name: string) {
  const h = CREW_STUDY.holsters[name];
  const socket =
    h && crew.socketNodes[h.socket as keyof typeof crew.socketNodes];
  const joint = socket?.parent;
  const bone = crew.skeleton?.bones.find((b) => b.name === joint?.name);
  if (!h || !(joint instanceof TransformNode) || !socket || !bone) return;
  const rest = bone.getAbsoluteInverseBindMatrix().clone().invert();
  const inverse = rest.clone().invert();
  // The socket catalogue stores Blender rest vectors (+Z up), but inverse
  // binds are glTF (+Y up). Apply the conversion before entering bone space.
  const gltf = ([x, y, z]: number[]) => new Vector3(x, z, -y);
  const z = gltf(h.itemForward).normalize().scale(-1);
  const up = gltf(h.itemUp);
  const y = up.subtract(z.scale(Vector3.Dot(up, z))).normalize();
  const x = Vector3.Cross(y, z).normalize();
  const frame = Matrix.FromValues(
    x.x,
    x.y,
    x.z,
    0,
    y.x,
    y.y,
    y.z,
    0,
    z.x,
    z.y,
    z.z,
    0,
    0,
    0,
    0,
    1,
  );
  const restRotation = new Quaternion();
  rest.decompose(undefined, restRotation);
  return {
    parent: joint,
    position: socket.position.add(
      Vector3.TransformNormal(gltf(h.offsetM), inverse),
    ),
    rotation: Quaternion.Inverse(restRotation).multiply(
      Quaternion.FromRotationMatrix(frame),
    ),
  };
}

/** Fit the larger study models to the stylised short arms and wide head.
 * Keep the display and stowed versions at their original authored size. */
export function fitStudyHeldProp(root: TransformNode, cls: string | null) {
  if (cls && /^(smg|carbine|rifle|shotgun|heavy|beam|rail)$/.test(cls))
    root.scaling.setAll(0.68);
}

const VOX = 1 / 32;
/** Highest point of a slung weapon, beside the neck. */
const TOP = 44 * VOX;
/** A pack this deep holds a weapon clear of the arms, which swing behind the body. */
const PACK = 10.5 * VOX;
/** With no pack it hangs by its muzzle end from here, steeper and leaning away from the head. */
const BARE = { slant: 0.17, lean: -0.26, from: 7 * VOX, right: 1.25 * VOX };

/** Where a long weapon hangs: centred on the spine with the authored slant,
 * resting on the pack being worn. The authored frame alone leaves it beside
 * the right arm and partly inside the pack. */
export function studySlingTransform(
  crew: VoxelCrew,
  root: TransformNode,
  depth: number,
) {
  const h = CREW_STUDY.holsters.back;
  const joint = crew.joints.get("chest");
  const bone = crew.skeleton?.bones.find((b) => b.name === "chest");
  if (!h || !joint || !bone) return;
  const packed = depth > PACK;
  const slant = packed
    ? Math.atan2(-h.itemForward[0], -h.itemForward[2])
    : BARE.slant;
  const lean = packed ? 0 : BARE.lean;
  const z = new Vector3(
    Math.sin(slant),
    Math.cos(slant) * Math.cos(lean),
    -Math.cos(slant) * Math.sin(lean),
  );
  const y = new Vector3(
    Math.cos(slant),
    -Math.sin(slant) * Math.cos(lean),
    Math.sin(slant) * Math.sin(lean),
  );
  const x = Vector3.Cross(y, z).normalize();
  const low = new Vector3(Infinity, Infinity, Infinity),
    high = low.scale(-1),
    p = new Vector3(),
    q = new Vector3();
  const inverse = root.computeWorldMatrix(true).clone().invert();
  for (const mesh of root.getChildMeshes()) {
    const at = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!at) continue;
    const m = mesh.computeWorldMatrix(true).multiply(inverse);
    for (let i = 0; i < at.length; i += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(
        at[i],
        at[i + 1],
        at[i + 2],
        m,
        p,
      );
      q.set(
        p.x * x.x + p.y * y.x + p.z * z.x,
        p.x * x.y + p.y * y.y + p.z * z.y,
        p.x * x.z + p.y * y.z + p.z * z.z,
      );
      low.minimizeInPlace(q);
      high.maximizeInPlace(q);
    }
  }
  if (!Number.isFinite(low.x)) return;
  const at = new Vector3(
    (packed ? 0 : BARE.right) - (low.x + high.x) / 2,
    TOP - high.y,
    (packed ? depth + 0.5 * VOX : Math.max(depth, BARE.from)) - low.z,
  );
  const bind = bone.getAbsoluteInverseBindMatrix();
  const frame = new Quaternion();
  Quaternion.RotationQuaternionFromAxisToRef(x, y, z, frame);
  const rest = new Quaternion();
  bind.decompose(undefined, rest);
  return {
    parent: joint,
    position: Vector3.TransformCoordinates(at, bind),
    rotation: rest.multiply(frame),
  };
}

type Phase = "held" | "stowed";
interface Held {
  item: CrewItemDefinition;
  visual: HeldItemVisual;
  cls: string | null;
  phase: Phase;
  lod: "lod0" | "lod1";
  /** Back it was last slung against. */
  against?: number;
}

/** Presentation only. The selected item moves directly between the two
 * attachment points. Only loading a different model is asynchronous. */
export function createVoxelHeldItem(
  scene: Scene,
  crew: VoxelCrew,
  options: {
    /** Item meshes were added or removed (lighting, glow occlusion). */
    onChange?: () => void;
    distance?: () => number;
    loadVisual?: typeof createVoxelItemVisual;
    /** Unarmed/seated presentation: weapons ride their authored holster, tools remain carried. */
    resting?: () => boolean;
  } = {},
) {
  let wanted: string | null = null;
  let held: Held | undefined;
  let loading = 0;
  let disposed = false;
  let paintedAppearance: VoxelCrew["appearance"] | undefined;
  let stowed = false;
  let lodGeneration = 0;
  let lodPending = false;
  const createVisual = options.loadVisual ?? createVoxelItemVisual;
  const distance =
    options.distance ??
    (() =>
      scene.activeCamera
        ? Vector3.Distance(
            scene.activeCamera.globalPosition,
            crew.root.getAbsolutePosition(),
          )
        : 0);
  const holsters = crew.study
    ? new Map(
        Object.keys(CREW_STUDY.holsters).map((name) => [
          name,
          studyHolsterTransform(crew, name),
        ]),
      )
    : undefined;
  const syncPalette = () => {
    if (!held || !crew.study || paintedAppearance === crew.appearance) return;
    paintedAppearance = crew.appearance;
    held.visual.setPalette(studyItemPalette(crew.appearance, held.item));
  };
  const hand = () =>
    crew.study ? crew.joints.get("prop.R")! : crew.socketNodes["socket.hand.R"];
  const toHand = (visual: HeldItemVisual) => {
    visual.root.parent = hand();
    if (crew.study && visual.item.id === "data-pad")
      return fitStudyDataPad(visual.root);
    visual.root.rotationQuaternion = crew.study
      ? Quaternion.Identity()
      : crewItemHandSocketRotation();
    visual.root.position.setAll(0);
  };
  /** Rest a slung weapon on the outfit worn now. */
  const sling = (h: Held) => {
    const depth = crew.backDepth;
    if (h.against === depth) return;
    h.against = depth;
    const seat = studySlingTransform(crew, h.visual.root, depth);
    if (!seat) return;
    h.visual.root.position.copyFrom(seat.position);
    h.visual.root.rotationQuaternion = seat.rotation;
  };
  const attach = (h: Held) => {
    h.against = undefined;
    const name = sourceItem(h.item)?.holster;
    const rest = stowed && name && holsters?.get(name);
    if (rest) {
      h.visual.root.scaling.setAll(1);
      h.phase = "stowed";
      h.visual.root.parent = rest.parent;
      h.visual.root.position.copyFrom(rest.position);
      h.visual.root.rotationQuaternion = rest.rotation.clone();
      if (name === "back") sling(h);
      crew.setArmedClass(null);
    } else {
      h.phase = "held";
      toHand(h.visual);
      if (crew.study) fitStudyHeldProp(h.visual.root, h.cls);
      crew.setArmedClass(h.cls);
    }
    updateSupport();
    options.onChange?.();
  };
  const resting = (item: CrewItemDefinition) =>
    !!options.resting?.() && ["ballistic", "energy"].includes(item.category);

  const load = async () => {
    if (disposed || held) return;
    const id = wanted;
    const generation = ++loading;
    if (!id) return;
    const item = crewItem(id);
    const cls = crewArmedClass(item);
    const lod = crew.study ? studyItemLod(distance()) : "lod0";
    const [visual] = await Promise.all([
      createVisual(scene, hand(), id, {
        localRotation: crew.study
          ? Quaternion.Identity()
          : crewItemHandSocketRotation(),
        study: crew.study,
        lod,
      }),
      cls ? loadArmedClips(scene, crew) : undefined,
    ]);
    if (disposed || generation !== loading || wanted !== id || held) {
      visual.dispose();
      return;
    }
    held = { item, visual, cls, phase: "held", lod };
    paintedAppearance = undefined;
    syncPalette();
    if (options.resting) stowed = resting(item);
    attach(held);
  };
  const observer = scene.onBeforeRenderObservable.add(updateLod);
  function updateLod() {
    if (!crew.study || !held || lodPending || disposed) return;
    const lod = studyItemLod(distance(), held.lod);
    if (lod === held.lod) return;
    const current = held;
    const generation = ++lodGeneration;
    lodPending = true;
    void createVisual(scene, hand(), current.item.id, {
      study: true,
      lod,
      localRotation: Quaternion.Identity(),
    })
      .then((visual) => {
        if (disposed || held !== current || generation !== lodGeneration)
          return visual.dispose();
        visual.root.parent = current.visual.root.parent;
        visual.root.position.copyFrom(current.visual.root.position);
        visual.root.scaling.copyFrom(current.visual.root.scaling);
        visual.root.rotationQuaternion =
          current.visual.root.rotationQuaternion?.clone() ??
          Quaternion.Identity();
        visual.setPalette(studyItemPalette(crew.appearance, current.item));
        current.visual.dispose();
        current.visual = visual;
        current.lod = lod;
        updateSupport();
        options.onChange?.();
      })
      .catch((error) =>
        console.warn(`Crew item LOD unavailable: ${current.item.id}`, error),
      )
      .finally(() => {
        lodPending = false;
      });
  }
  // The solver runs onAfterAnimations: select/release its target before that frame animates.
  const supportObserver = scene.onBeforeAnimationsObservable.add(() => {
    step();
    updateSupport();
  });
  function updateSupport() {
    // The study rig applies its own animated contact windows after clip evaluation.
    if (crew.study) {
      held?.visual.setSightDeployed(crew.raisedSight);
      crew.setSupportTarget(
        held?.phase === "held" ? held.visual.supportTarget : null,
      );
      return;
    }
    // Reload/draw/holster author the free hand reaching a magazine or holster. Keep those
    // choreographed tracks free; solve the foregrip in ready/aim/fire and locomotion poses.
    crew.setSupportTarget(
      held?.phase === "held" &&
        held.item.twoHanded &&
        crewUsesSupportGrip(crew.activeClips)
        ? held.visual.supportTarget
        : null,
    );
  }
  function step() {
    if (crew.study && held && options.resting) setStowed(resting(held.item));
    if (held?.against !== undefined) sling(held);
    syncPalette();
  }
  function setStowed(on: boolean) {
    if (disposed || !crew.study || stowed === on) return;
    stowed = on;
    if (held) attach(held);
  }
  return {
    step,
    /** Presentation of the owned hand item at rest; never grants another carried item. */
    setStowed,
    get lod() {
      return held?.lod;
    },
    /** The r001 item that should be in hand (null = empty hand). */
    set(itemId: string | null) {
      if (disposed || itemId === wanted) return;
      wanted = itemId;
      if (held) {
        lodGeneration++;
        crew.setSupportTarget(null);
        held.visual.dispose();
        held = undefined;
        crew.setArmedClass(null);
        options.onChange?.();
      }
      void load();
    },
    get itemId() {
      return held?.item.id ?? null;
    },
    get phase(): Phase | null {
      return held?.phase ?? null;
    },
    get visual() {
      return held?.visual;
    },
    /** Muzzle (or emitter) of the held item in world space, while it is in the hand. */
    muzzle() {
      if (!held || held.phase !== "held") return undefined;
      return held.visual.getMuzzleWorld();
    },
    /** Play the held item's part clip for an accepted action (slide, pump, barrel spin, cell). */
    playItem(action: "fire" | "reload" | "use") {
      return held?.visual.play(action);
    },
    /** Armed reload clip with the item's reload part clip (magazine drop / cell swap). */
    reload() {
      if (!held || held.phase !== "held") return false;
      const info = held.cls ? crewArmedClipInfo(held.item, "reload") : null;
      if (info) crew.play(info.animation as VoxelCrewAction);
      held.visual.play("reload");
      return !!info;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      lodGeneration++;
      scene.onBeforeRenderObservable.remove(observer);
      scene.onBeforeAnimationsObservable.remove(supportObserver);
      crew.setSupportTarget(null);
      held?.visual.dispose();
      held = undefined;
      crew.setArmedClass(null);
    },
  };
}
export type VoxelHeldItem = ReturnType<typeof createVoxelHeldItem>;
