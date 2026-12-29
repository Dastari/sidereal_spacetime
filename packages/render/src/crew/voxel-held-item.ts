import { rigWorld } from "../shadow-transform-refresh";
import { handheldPalette } from "../equipment/handheld-style";
import { studyCrewPalette } from "./crew-study-materials";
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createPackClips, createSlingStrap } from "./crew-sling-strap";
import { stockProfile, type StockProfile } from "./crew-worn-profile";
import { wornMeshes } from "./joined-body";
import { createGunFall } from "./crew-gun-fall";
import { createGunTravel } from "./crew-gun-travel";
import { createReloadHand, type ReloadHand } from "./crew-reload-hand";
import { itemTriangles, slingWeapon, type WornBack } from "./crew-sling";
import {
  crewArmedClass,
  crewArmedClipInfo,
  crewItem,
  type CrewItemDefinition,
  type CrewItemHolster,
} from "@sidereal/content/crew-items";
import {
  createExtinguisherHold,
  isExtinguisher,
  SPRAY_CLASS,
} from "./extinguisher-hold";
import { createVoxelItemVisual } from "../equipment/voxel-items";
import type { createVoxelCrewVisual } from "./voxel-crew";
import type { VoxelCrewAction } from "@sidereal/content/crew-voxel-bundle";
import {
  CREW_STUDY,
  crewStudyItem,
  type StudyItem,
} from "@sidereal/content/crew-study";
import { createLampLight, type LampLight } from "../weapon-feel/lamp-light";
import { staysSolid } from "../see-player";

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

/** An item has its own colours whoever carries it, as in the bag, in a shop and on the floor. */
export function studyItemPalette(
  { skin, hair, eyes }: VoxelCrew["appearance"],
  item: CrewItemDefinition,
) {
  return studyCrewPalette(
    { skin, hair, eyes },
    handheldPalette(item, sourceItem(item)?.palette),
  );
}

const sourceItem = (item: CrewItemDefinition): StudyItem | undefined =>
  crewStudyItem(item);

/**
 * Local transform of an item riding its holster: the catalogue's socket-local rotation and offset.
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
/** So far away a hand that draws a gun or changes its magazine is still seen. On foot the camera of
 * the game stands 27 to 47 m from the body, and up to 70 when it is drawn far back. */
const HANDS_SEEN_M = 75;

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
    /** Towards the body from there. */
    inward: Vector3.TransformNormal(
      new Vector3(name.endsWith(".L") ? 1 : -1, 0, 0),
      inverse,
    ).normalize(),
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
  contact?: Float32Array,
): StockProfile | undefined {
  const sidearm = /^pistol/.test(cls ?? "");
  if (
    !cls ||
    !(sidearm || /^(smg|carbine|rifle|shotgun|heavy|beam|rail)$/.test(cls))
  )
    return;
  const item =
    contact ??
    itemTriangles(root, root.computeWorldMatrix(true).clone().invert());
  if (sidearm) return stockProfile(item, root.scaling.x);
  const { longest, top } = stockProfile(item);
  const scale = Math.min(
    wanted,
    HELD.stock / Math.max(longest, 1e-6),
    HELD.top / Math.max(top, 1e-6),
  );
  root.scaling.setAll(scale);
  return stockProfile(item, scale);
}

/**
 * Where the same weapon goes on a body that ducks. Its head looks up from a trunk that is bent
 * over, and would go through a gun beside the neck: so the gun slides down, and one on a strap
 * turns across the small of the back.
 */
function duckedSling(
  item: ArrayLike<number>,
  position: Vector3,
  rotation: Quaternion,
  bind: Matrix,
  clipped: boolean,
) {
  const low = new Vector3(Infinity, Infinity, Infinity),
    high = low.scale(-1),
    p = new Vector3();
  for (let i = 0; i < item.length; i += 3) {
    p.set(item[i]!, item[i + 1]!, item[i + 2]!);
    low.minimizeInPlace(p);
    high.maximizeInPlace(p);
  }
  const down = Vector3.TransformNormal(Vector3.Down(), bind),
    back = Vector3.TransformNormal(new Vector3(0, 0, 1), bind),
    along = new Vector3(0, 0, 1).applyRotationQuaternion(rotation),
    middle = low.add(high).scaleInPlace(0.5).applyRotationQuaternion(rotation);
  if (Vector3.Dot(along, down) < 0) along.scaleInPlace(-1);
  const slide = clipped ? DUCKED.clipped : DUCKED.strap;
  // The shorter way round to level.
  const side = Math.sign(Vector3.Dot(Vector3.Cross(down, along), back)) || 1,
    turn = Quaternion.RotationAxis(back, clipped ? 0 : side * DUCKED.turn);
  return {
    position: position
      .add(middle)
      .addInPlace(along.scale(slide))
      .subtractInPlace(middle.applyRotationQuaternion(turn)),
    rotation: turn.multiply(rotation),
  };
}

/** Where a long weapon hangs on this crew member's back, the size it is in the hand. */
export function studySlingTransform(
  crew: VoxelCrew,
  root: TransformNode,
  back: WornBack,
  scale = 1,
  contact?: Float32Array,
) {
  const joint = crew.joints.get("chest");
  const bone = crew.skeleton?.bones.find((b) => b.name === "chest");
  if (!joint || !bone) return;
  const item = (
    contact ??
    itemTriangles(root, root.computeWorldMatrix(true).clone().invert())
  ).map((v) => v * scale);
  const pose = slingWeapon(item, back);
  if (!pose) return;
  const bind = bone.getAbsoluteInverseBindMatrix();
  const frame = new Quaternion(),
    at = new Vector3(),
    rest = new Quaternion();
  pose.frame.decompose(undefined, frame, at);
  bind.decompose(undefined, rest);
  const position = Vector3.TransformCoordinates(at, bind),
    rotation = rest.multiply(frame);
  return {
    parent: joint,
    position,
    rotation,
    ducked: duckedSling(item, position, rotation, bind, !!pose.clips),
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

/** How far a weapon carried on the leg has to move in, in its joint's frame, once it is shown at
 * this scale, to touch what its full size did. */
function holsterGap(
  root: TransformNode,
  { rotation, inward }: { rotation: Quaternion; inward: Vector3 },
  scale: number,
  contact?: Float32Array,
) {
  const item =
    contact ??
    itemTriangles(root, root.computeWorldMatrix(true).clone().invert());
  const facing = inward.applyRotationQuaternion(Quaternion.Inverse(rotation));
  let reach = 0;
  for (let i = 0; i < item.length; i += 3)
    reach = Math.max(
      reach,
      item[i] * facing.x + item[i + 1] * facing.y + item[i + 2] * facing.z,
    );
  return inward.scale(reach * (1 - scale));
}

/** How far a slung gun slides down the back of a body that ducks, metres, and turns, radians. */
const DUCKED = { clipped: 0.2, strap: 0.25, turn: 1.1 };

/** So long the hand of a body that goes down still holds on, seconds. */
const HOLDS_ON_S = 0.12;
/** A body that gets up reaches for what it dropped this long after it begins, while it is low. */
const PICKS_UP_S = 0.45;
type Phase = "held" | "stowed" | "dropped";
const contacts = new Map<string, Float32Array>();
interface Held {
  /** What was asked for: its id, with its look. */
  key: string;
  item: CrewItemDefinition;
  visual: HeldItemVisual;
  cls: string | null;
  phase: Phase;
  lod: "lod0" | "lod1";
  /** Its size and shape as held, measured once. */
  fit?: { scale: number; stock?: StockProfile };
  /** Where it belongs, in the hand or on the body; on its way there it is shown elsewhere. */
  place?: { position: Vector3; rotation: Quaternion };
  contact?: Float32Array;
  /** Back it was last slung against, and how, going by which of its models. */
  against?: WornBack;
  slung?: NonNullable<ReturnType<typeof studySlingTransform>>;
  /** Changes its magazine by hand; null when it does that by itself. */
  reload?: ReloadHand | null;
  /** What brings a weapon shown smaller back against the leg it is carried on. */
  gap?: Vector3;
  slungLod?: Held["lod"];
  strap?: ReturnType<typeof createSlingStrap>;
  /** Lamps that follow what the gun does, for items that come with light keys. */
  lamp?: LampLight;
  /** Tips up and swings its horn out while it sprays. */
  extinguisher?: ReturnType<typeof createExtinguisherHold>;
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
  /** Of an extinguisher: whether it sprays, and what is left in it. */
  let spraying = false,
    left = { amount: 1, broken: false };
  const loadVisual = options.loadVisual ?? createVoxelItemVisual;
  const createVisual: typeof createVoxelItemVisual = async (...args) => {
    const visual = await loadVisual(...args);
    // Part of the person: the circle that opens walls around them leaves it.
    for (const mesh of visual.root.getChildMeshes()) staysSolid(mesh);
    return visual;
  };
  const distance =
    options.distance ??
    (() =>
      scene.activeCamera
        ? Vector3.Distance(
            scene.activeCamera.globalPosition,
            crew.root.getAbsolutePosition(),
          )
        : 0);
  const holsters = new Map(
    Object.keys(CREW_STUDY.holsters).map((name) => [
      name,
      studyHolsterTransform(crew, name),
    ]),
  );
  const syncPalette = () => {
    if (!held || paintedAppearance === crew.appearance) return;
    paintedAppearance = crew.appearance;
    held.visual.setPalette(studyItemPalette(crew.appearance, held.item));
  };
  const hand = () => crew.joints.get("prop.R")!;
  const toHand = (visual: HeldItemVisual) => {
    visual.root.parent = hand();
    if (["data-pad", "key-card", "card-copier"].includes(visual.item.id))
      return fitStudyDataPad(visual.root);
    visual.root.rotationQuaternion = Quaternion.Identity();
    visual.root.position.setAll(0);
  };
  // It takes a short way between the hand and the body instead of jumping there.
  const travel = createGunTravel();
  const fall = createGunFall();
  /** Seconds the body has been going down with it still in the hand. */
  let slipping = 0;
  const chest = crew.joints.get("chest"),
    chestBind = crew.skeleton?.bones
      .find((b) => b.name === "chest")
      ?.getAbsoluteInverseBindMatrix();
  const frame = new Matrix(),
    inverse = new Matrix(),
    shown = new Matrix(),
    turned = new Quaternion(),
    led = { goal: new Matrix(), weight: 0 },
    /** Where the last frame showed it: by the time it sets out, the arms are being posed anew. */
    last = new Matrix();
  let seen = false;
  /** Remember where it belongs now. */
  const settle = (h: Held) => {
    const { position, rotationQuaternion } = h.visual.root;
    h.place = {
      position: position.clone(),
      rotation: rotationQuaternion?.clone() ?? Quaternion.Identity(),
    };
  };
  const putInPlace = (h: Held) => {
    if (!h.place) return;
    h.visual.root.position.copyFrom(h.place.position);
    h.visual.root.rotationQuaternion = h.place.rotation.clone();
  };
  /** Where it is now, in the chest's rest frame. Leaves that frame's own place in `frame`. */
  const fromChest = (h: Held) => {
    chestBind!.multiplyToRef(rigWorld(chest!), frame);
    frame.invertToRef(inverse);
    return rigWorld(h.visual.root).multiplyToRef(inverse, shown);
  };
  /** Where it is on its way, in the world. It has to be in its place when this is asked. */
  const onTheWay = (h: Held) =>
    travel.pose(fromChest(h)).multiplyToRef(frame, led.goal);
  const show = (h: Held, world: Matrix) => {
    const parent = h.visual.root.parent as TransformNode;
    rigWorld(parent).invertToRef(inverse);
    world.multiplyToRef(inverse, shown);
    shown.decompose(undefined, turned, h.visual.root.position);
    h.visual.root.rotationQuaternion = turned.clone();
  };
  /** The hand goes along with a weapon it puts away until it lets go. */
  const gripGuide = () => {
    if (!held || !travel.active) return;
    led.weight = travel.grip;
    if (led.weight <= 0) return;
    onTheWay(held);
    return led;
  };
  /** The left hand is led to the magazine it takes out or brings. */
  const magazineGuide = () => {
    const hand = crew.joints.get("prop.L");
    if (hand && held?.phase === "held") return held.reload?.guide(hand);
  };
  crew.setGripGuide(gripGuide);
  crew.setFreeHandGuide(magazineGuide);
  const travelObserver = scene.onAfterAnimationsObservable.add(() => {
    seen = false;
    if (held?.phase === "dropped") {
      fall.step(scene.getEngine().getDeltaTime() / 1000);
      fall.pose().multiplyToRef(rigWorld(crew.root), led.goal);
      show(held, led.goal);
      return;
    }
    // Travel still advances before animation. Read the handover pose again
    // on the first frame back in the room.
    if (!held || !chest || !chestBind || !crew.root.isEnabled(false)) return;
    if (distance() > HANDS_SEEN_M) return;
    if (travel.active) show(held, onTheWay(held));
    else if (held.slung) {
      const { position, rotation, ducked } = held.slung,
        { root } = held.visual;
      Vector3.LerpToRef(position, ducked.position, crew.ducked, root.position);
      Quaternion.SlerpToRef(
        rotation,
        ducked.rotation,
        crew.ducked,
        root.rotationQuaternion!,
      );
    }
    const hand = held.reload?.active && crew.joints.get("prop.L");
    if (hand) held.reload!.apply(hand, scene.getEngine().getDeltaTime() / 1000);
    last.copyFrom(fromChest(held));
    seen = held.visual.root.isEnabled(false);
  });
  /** Look at it where it belongs, whatever it is shown at. */
  const inPlace = <T>(h: Held, look: () => T): T => {
    if (!travel.active) return look();
    const { position, rotationQuaternion } = h.visual.root;
    const at = position.clone(),
      turn = rotationQuaternion?.clone() ?? null;
    putInPlace(h);
    const seen = look();
    position.copyFrom(at);
    h.visual.root.rotationQuaternion = turn;
    return seen;
  };
  const wearStrap = (h: Held, seat?: Held["slung"]) => {
    h.strap?.dispose();
    h.strap = seat
      ? seat.pose.clips
        ? createPackClips(wornMeshes(crew.root), seat.pose.clips)
        : createSlingStrap(wornMeshes(crew.root), seat.pose.slant)
      : undefined;
    h.strap?.mesh.setEnabled(!crew.seated);
    crew.setSlungRoom(seat?.pose.room);
  };
  /** Rest a slung weapon on the outfit worn now. */
  const sling = (h: Held) => {
    const back = crew.wornBack;
    if (h.against === back) return;
    h.against = back;
    const seat = studySlingTransform(
      crew,
      h.visual.root,
      back,
      h.fit?.scale,
      h.contact,
    );
    if (!seat) return;
    h.slung = seat;
    h.slungLod = h.lod;
    h.visual.root.position.copyFrom(seat.position);
    h.visual.root.rotationQuaternion = seat.rotation;
    settle(h);
    if (!travel.active) wearStrap(h, seat);
    else crew.setSlungRoom(seat.pose.room);
  };
  const unsling = (h: Held) => {
    h.against = h.slung = h.slungLod = undefined;
    wearStrap(h);
  };
  const attach = (h: Held) => {
    if (!h.fit) {
      const stock = fitStudyHeldProp(
        h.visual.root,
        h.cls,
        studyHandScale(h.item),
        h.contact,
      );
      h.fit = { scale: h.visual.root.scaling.x, stock };
    }
    const name = sourceItem(h.item)?.holster;
    const rest = stowed && name && holsters?.get(name);
    if (h.place && name && seen && crew.upright)
      travel.begin(
        last,
        name === "back" ? name : name.endsWith(".L") ? "hip.L" : "hip.R",
        !rest,
      );
    else travel.end();
    unsling(h);
    h.visual.root.setEnabled(true);
    if (rest) {
      const scale = h.fit?.scale ?? 1;
      h.visual.root.scaling.setAll(scale);
      h.phase = "stowed";
      h.visual.root.parent = rest.parent;
      h.visual.root.position.copyFrom(rest.position);
      h.visual.root.rotationQuaternion = rest.rotation.clone();
      if (name !== "back" && scale !== 1)
        h.visual.root.position.addInPlace(
          (h.gap ??= holsterGap(h.visual.root, rest, scale, h.contact)),
        );
      const hip = sourceItem(h.item)?.hip;
      if (hip) hangAtHip(h.visual.root, hip);
      settle(h);
      if (name === "back") sling(h);
      crew.setArmedClass(null);
    } else {
      h.phase = "held";
      toHand(h.visual);
      if (h.fit) h.visual.root.scaling.setAll(h.fit.scale);
      settle(h);
      crew.setArmedClass(h.cls, h.fit?.stock);
    }
    updateSupport();
    options.onChange?.();
  };
  /** It slips out of the hand of a body that goes down, and lies there until that gets up. */
  const letFall = (h: Held) => {
    travel.end();
    unsling(h);
    const { root } = h.visual;
    root.computeWorldMatrix(true).invertToRef(inverse);
    const shape = itemTriangles(root, inverse);
    crew.root.computeWorldMatrix(true).invertToRef(inverse);
    root.getWorldMatrix().multiplyToRef(inverse, shown);
    fall.begin(shown, shape);
    h.phase = "dropped";
    crew.setArmedClass(null);
    updateSupport();
    options.onChange?.();
  };
  const resting = (item: CrewItemDefinition) =>
    !!options.resting?.() && ["ballistic", "energy"].includes(item.category);

  // The reference surface is independent of the crew and look. Read it once per
  // base model, on demand, and keep only the local-space contact triangles.
  const reference = async (item: CrewItemDefinition) => {
    const cached = contacts.get(item.id);
    if (cached) return cached;
    const base = await createVisual(scene, hand(), item.id, { lod: "lod0" });
    try {
      const points = itemTriangles(
        base.root,
        base.root.computeWorldMatrix(true).clone().invert(),
      );
      contacts.set(item.id, points);
      return points;
    } finally {
      base.dispose();
    }
  };
  const load = async () => {
    if (disposed || held) return;
    const id = wanted;
    const generation = ++loading;
    if (!id) return;
    const item = crewItem(id);
    const cls = crewArmedClass(item);
    const lod = studyItemLod(distance());
    const contact = sourceItem(item)?.technology
      ? await reference(item)
      : undefined;
    if (disposed || generation !== loading || wanted !== id || held) return;
    const visual = await createVisual(scene, hand(), id, {
      localRotation: Quaternion.Identity(),
      lod,
    });
    if (disposed || generation !== loading || wanted !== id || held) {
      visual.dispose();
      return;
    }
    held = { key: id, item, visual, cls, phase: "held", lod, contact };
    paintedAppearance = undefined;
    syncPalette();
    const lights = sourceItem(item)?.lights;
    if (lights) {
      held.lamp = createLampLight(scene, lights);
      held.lamp.setEmpty(spent);
      held.lamp.bind(visual.root);
    }
    bindExtinguisher(held);
    if (options.resting) stowed = resting(item);
    attach(held);
  };
  function bindExtinguisher(h: Held) {
    if (!isExtinguisher(h.item.id)) return;
    h.extinguisher = createExtinguisherHold(h.visual.root);
    h.extinguisher.fill(left.amount, left.broken);
  }
  function stepExtinguisher(h: Held) {
    if (!h.extinguisher || h.phase !== "held" || travel.active) return;
    const cls = spraying ? SPRAY_CLASS : null;
    if (h.cls !== cls) crew.setArmedClass((h.cls = cls), h.fit?.stock);
    h.extinguisher.step(
      spraying,
      Math.min(0.1, scene.getEngine().getDeltaTime() / 1000),
      h.place?.rotation ?? Quaternion.Identity(),
    );
  }
  const observer = scene.onBeforeRenderObservable.add(updateLod);
  function updateLod() {
    if (
      !held ||
      lodPending ||
      disposed ||
      !crew.root.isEnabled() ||
      crew.posePaused
    )
      return;
    const lod = studyItemLod(distance(), held.lod);
    if (lod === held.lod) return;
    const current = held;
    const generation = ++lodGeneration;
    lodPending = true;
    void createVisual(scene, hand(), current.key, {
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
        current.reload?.dispose();
        current.reload = undefined;
        current.lamp?.bind(visual.root);
        current.visual.dispose();
        current.visual = visual;
        current.lod = lod;
        bindExtinguisher(current);
        if (against && slung && (lod === "lod1" || slungLod === "lod0")) {
          // Coming nearer or going away must not shift it on the back.
          Object.assign(current, { against, slung, slungLod });
          if (travel.active) crew.setSlungRoom(slung.pose.room);
          else wearStrap(current, slung);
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
    if (!crew.root.isEnabled() || crew.posePaused) return;
    if (held && travel.active) {
      putInPlace(held);
      if (crew.upright || crew.down)
        travel.step(scene.getEngine().getDeltaTime() / 1000);
      else travel.end();
      if (!travel.active) {
        if (held.slung && !held.strap) wearStrap(held, held.slung);
        options.onChange?.();
      }
    }
    step();
    if (held) {
      stepReload(held);
      stepExtinguisher(held);
    }
    updateSupport();
  });
  function updateSupport() {
    // The rig applies its own animated contact windows after clip evaluation.
    held?.visual.setSightDeployed(crew.raisedSight);
    crew.setSupportTarget(
      held?.phase === "held" && (held.extinguisher?.raised ?? 1) > 0.4
        ? held.visual.supportTarget
        : null,
    );
  }
  /** How far the body is into changing the magazine. */
  function stepReload(h: Held) {
    if (!h.reload) return;
    const acting = h.phase === "held" ? crew.acting : undefined;
    h.reload.at(
      acting?.clip.endsWith(".reload") ? acting.seconds * 24 : undefined,
    );
  }
  function step() {
    if (held && crew.down) {
      if (held.phase === "held" || (travel.active && !travel.drawing)) {
        slipping += scene.getEngine().getDeltaTime() / 1000;
        if (slipping >= HOLDS_ON_S) letFall(held);
      }
    } else {
      slipping = 0;
      if (held?.phase === "dropped") {
        const rise = crew.acting;
        if (
          (rise?.clip as string) === "get_up" &&
          rise!.seconds < PICKS_UP_S &&
          (options.resting?.() ?? true)
        )
          return;
        if (options.resting) stowed = resting(held.item);
        if (chest && chestBind && distance() <= HANDS_SEEN_M) {
          last.copyFrom(fromChest(held));
          seen = true;
        }
        attach(held);
      } else if (held && options.resting) setStowed(resting(held.item));
    }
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
    if (disposed || stowed === on) return;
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
        travel.end();
        crew.setSupportTarget(null);
        unsling(held);
        held.reload?.dispose();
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
      const { visual } = held;
      return inPlace(held, () => visual.getMuzzleWorld());
    },
    /** The glass of its lamp and where that shines, while the gun is in the hand. */
    lamp() {
      return held?.phase === "held" ? held.visual.getLampWorld() : undefined;
    },
    /** Play the held item's part clip for an accepted action (slide, pump, barrel spin, cell). */
    playItem(action: "fire" | "reload" | "use") {
      if (action === "fire" && held && travel.active) {
        // A shot does not wait for it: from here on it comes from the hand.
        putInPlace(held);
        travel.hurry();
      }
      held?.lamp?.play(action);
      return held?.visual.play(action);
    },
    /** The magazine of the held gun is known to be spent, or holds a shot again. */
    setEmpty(empty: boolean) {
      spent = empty;
      held?.lamp?.setEmpty(empty);
    },
    /** An extinguisher sprays, and so much is left in it, 0 to 1. */
    setExtinguisher(sprays: boolean, amount = 1, broken = false) {
      spraying = sprays;
      if (left.amount === amount && left.broken === broken) return;
      left = { amount, broken };
      held?.extinguisher?.fill(amount, broken);
    },
    /** Armed reload clip with the item's reload part clip (magazine drop / cell swap). */
    reload() {
      if (!held || held.phase !== "held") return false;
      const info = held.cls ? crewArmedClipInfo(held.item, "reload") : null;
      if (distance() <= HANDS_SEEN_M)
        held.reload ??=
          createReloadHand(
            held.visual.root,
            held.visual.partClip("reload"),
            held.cls,
            sourceItem(held.item)?.handReload,
          ) ?? null;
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
      scene.onAfterAnimationsObservable.remove(travelObserver);
      crew.setGripGuide(undefined);
      crew.setFreeHandGuide(undefined);
      crew.setSupportTarget(null);
      if (held) unsling(held);
      held?.reload?.dispose();
      held?.lamp?.dispose();
      held?.visual.dispose();
      held = undefined;
      crew.setArmedClass(null);
    },
  };
}
export type VoxelHeldItem = ReturnType<typeof createVoxelHeldItem>;
