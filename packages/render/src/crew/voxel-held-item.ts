import { handheldPalette } from "../equipment/handheld-style";
import { studyCrewPalette } from "./crew-study-materials";
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createSlingStrap } from "./crew-sling-strap";
import { stockProfile, type StockProfile } from "./crew-worn-profile";
import { itemTriangles, slingWeapon, type WornBack } from "./crew-sling";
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
import { createLampLight, type LampLight } from "../weapon-feel/lamp-light";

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
  const source = sourceItem(item);
  const palette = handheldPalette(item, source?.palette);
  return studyCrewPalette(
    // A one-of-a-kind item keeps its colours and its light whoever carries it.
    source?.ownColours
      ? {
          ...appearance,
          suit: undefined,
          trim: undefined,
          insignia: undefined,
          accent: undefined,
          light: undefined,
          visor: undefined,
        }
      : appearance,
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

/** The size the catalogue wants an item to be in the hand, if it says. */
export const studyHandScale = (item: CrewItemDefinition) =>
  (sourceItem(item) as { handScale?: number } | undefined)?.handScale;

/** Size of a two-handed weapon beside the crew unless its catalogue entry gives another, and the
 * longest and the tallest stock their short arms can still hold clear of the face, rig metres. */
const HELD = { scale: 0.68, stock: 0.24, top: 0.31 };

/** Fit the larger study models to the stylised short arms and wide head. One with a longer
 * stock is shown smaller. Tools and sidearms keep their authored size. */
export function fitStudyHeldProp(
  root: TransformNode,
  cls: string | null,
  wanted = HELD.scale,
): StockProfile | undefined {
  if (!cls || !/^(smg|carbine|rifle|shotgun|heavy|beam|rail)$/.test(cls))
    return;
  const item = itemTriangles(
    root,
    root.computeWorldMatrix(true).clone().invert(),
  );
  const { longest, top } = stockProfile(item);
  const scale = Math.min(
    wanted,
    HELD.stock / Math.max(longest, 1e-6),
    HELD.top / Math.max(top, 1e-6),
  );
  root.scaling.setAll(scale);
  return stockProfile(item, scale);
}

/** Where a long weapon hangs on this crew member's back, the size it is in the hand. */
export function studySlingTransform(
  crew: VoxelCrew,
  root: TransformNode,
  back: WornBack,
  scale = 1,
) {
  const joint = crew.joints.get("chest");
  const bone = crew.skeleton?.bones.find((b) => b.name === "chest");
  if (!joint || !bone) return;
  const item = itemTriangles(
    root,
    root.computeWorldMatrix(true).clone().invert(),
  ).map((v) => v * scale);
  const pose = slingWeapon(item, back);
  if (!pose) return;
  const bind = bone.getAbsoluteInverseBindMatrix();
  const frame = new Quaternion(),
    at = new Vector3(),
    rest = new Quaternion();
  pose.frame.decompose(undefined, frame, at);
  bind.decompose(undefined, rest);
  return {
    parent: joint,
    position: Vector3.TransformCoordinates(at, bind),
    rotation: rest.multiply(frame),
    pose,
  };
}

/** A holstered barrel points down and the item's top faces forward: raise it along the barrel, and turn a
 * blade, which stands on that top, down and back. */
export function hangAtHip(
  root: TransformNode,
  hip: { liftM: number; slantDeg?: number },
) {
  const rest = root.rotationQuaternion!;
  root.position.addInPlace(
    new Vector3(0, 0, hip.liftM).applyRotationQuaternion(rest),
  );
  if (hip.slantDeg)
    root.rotationQuaternion = rest.multiply(
      Quaternion.RotationAxis(
        Vector3.Right(),
        -Math.PI / 2 - (hip.slantDeg * Math.PI) / 180,
      ),
    );
}

type Phase = "held" | "stowed";
interface Held {
  item: CrewItemDefinition;
  visual: HeldItemVisual;
  cls: string | null;
  phase: Phase;
  lod: "lod0" | "lod1";
  /** Its size and shape as held, measured once. */
  fit?: { scale: number; stock?: StockProfile };
  /** Back it was last slung against, and how, going by which of its models. */
  against?: WornBack;
  slung?: NonNullable<ReturnType<typeof studySlingTransform>>;
  slungLod?: Held["lod"];
  strap?: ReturnType<typeof createSlingStrap>;
  /** Lamps that follow what the gun does, for items that come with light keys. */
  lamp?: LampLight;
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
  let spent = false;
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
  const wearStrap = (h: Held, seat?: Held["slung"]) => {
    h.strap?.dispose();
    h.strap = seat
      ? createSlingStrap(crew.root.getChildMeshes(), seat.pose.slant)
      : undefined;
    h.strap?.mesh.setEnabled(!crew.seated);
    if (crew.study) crew.setSlungRoom(seat?.pose.room);
  };
  /** Rest a slung weapon on the outfit worn now. */
  const sling = (h: Held) => {
    const back = crew.wornBack;
    if (h.against === back) return;
    h.against = back;
    const seat = studySlingTransform(crew, h.visual.root, back, h.fit?.scale);
    if (!seat) return;
    wearStrap(h, seat);
    h.slung = seat;
    h.slungLod = h.lod;
    h.visual.root.position.copyFrom(seat.position);
    h.visual.root.rotationQuaternion = seat.rotation;
  };
  const unsling = (h: Held) => {
    h.against = h.slung = h.slungLod = undefined;
    wearStrap(h);
  };
  const attach = (h: Held) => {
    if (crew.study && !h.fit) {
      const stock = fitStudyHeldProp(
        h.visual.root,
        h.cls,
        studyHandScale(h.item),
      );
      h.fit = { scale: h.visual.root.scaling.x, stock };
    }
    unsling(h);
    h.visual.root.setEnabled(true);
    const name = sourceItem(h.item)?.holster;
    const rest = stowed && name && holsters?.get(name);
    if (rest) {
      const hip = sourceItem(h.item)?.hip;
      h.visual.root.scaling.setAll(
        name === "back" || hip ? (h.fit?.scale ?? 1) : 1,
      );
      h.phase = "stowed";
      h.visual.root.parent = rest.parent;
      h.visual.root.position.copyFrom(rest.position);
      h.visual.root.rotationQuaternion = rest.rotation.clone();
      if (hip) hangAtHip(h.visual.root, hip);
      if (name === "back") sling(h);
      crew.setArmedClass(null);
    } else {
      h.phase = "held";
      toHand(h.visual);
      if (h.fit) h.visual.root.scaling.setAll(h.fit.scale);
      crew.setArmedClass(h.cls, h.fit?.stock);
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
    const lights = crew.study && sourceItem(item)?.lights;
    if (lights) {
      held.lamp = createLampLight(scene, lights);
      held.lamp.setEmpty(spent);
      held.lamp.bind(visual.root);
    }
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
        visual.root.setEnabled(current.visual.root.isEnabled(false));
        const { against, slung, slungLod } = current;
        unsling(current);
        current.lamp?.bind(visual.root);
        current.visual.dispose();
        current.visual = visual;
        current.lod = lod;
        if (against && slung && (lod === "lod1" || slungLod === "lod0")) {
          // Coming nearer or going away must not shift it on the back.
          Object.assign(current, { against, slung, slungLod });
          wearStrap(current, slung);
        } else if (against) sling(current);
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
    if (held?.against) {
      sling(held);
      // No seat has room for it behind the spine: put it away until they stand up.
      if (held.visual.root.isEnabled(false) === crew.seated) {
        held.visual.root.setEnabled(!crew.seated);
        held.strap?.mesh.setEnabled(!crew.seated);
        options.onChange?.();
      }
    }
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
        unsling(held);
        held.lamp?.dispose();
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
      held?.lamp?.play(action);
      return held?.visual.play(action);
    },
    /** The magazine of the held gun is known to be spent, or holds a shot again. */
    setEmpty(empty: boolean) {
      spent = empty;
      held?.lamp?.setEmpty(empty);
    },
    /** Armed reload clip with the item's reload part clip (magazine drop / cell swap). */
    reload() {
      if (!held || held.phase !== "held") return false;
      const info = held.cls ? crewArmedClipInfo(held.item, "reload") : null;
      if (info) crew.play(info.animation as VoxelCrewAction);
      held.lamp?.play("reload");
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
      if (held) unsling(held);
      held?.lamp?.dispose();
      held?.visual.dispose();
      held = undefined;
      crew.setArmedClass(null);
    },
  };
}
export type VoxelHeldItem = ReturnType<typeof createVoxelHeldItem>;
