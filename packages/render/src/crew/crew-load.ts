import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import {
  cargoContainerSpec,
  isCargoContainerSizeClass,
} from "@sidereal/sim/cargo-containers";
import { layDown, loadGroundItem } from "../ground-items";
import { loadHandover, type LoadBearer } from "../load-handover";
import { dressFreight } from "../freight-paint";
import { staysSolid } from "../see-player";
import { loadFreight } from "../ship-cargo";
import { createHands, type Hands, type Side } from "../station-people/hands";
import { openings, type OpenedHere } from "../openings";
import {
  blendPose,
  wayInto,
  wayOnto,
  type LoadPose,
  type WayIn,
} from "./crew-stow";
import { createReach, type VoxelCrewWork } from "./crew-work";

/** What somebody has in the arms, as the server says it. */
export interface CrewLoadState {
  kind: "crate" | "item";
  /** The size of the crate, or the definition of the goods. */
  look: string;
  /** 1: on the left arm. 2: in both. */
  arms: 1 | 2;
  /** Another one for each lift. */
  key: string;
  /** Which crate it is, if that is known: it has its colours from there. */
  id?: string;
}

/** Width, depth and height of a load, metres. */
export type LoadSize = readonly [w: number, d: number, h: number];
export interface Hold {
  how: "clasp" | "under" | "shoulder" | "arm";
  /** The middle of its underside in the frame of the body: x to its right, y up, z negative ahead. */
  at: readonly [x: number, y: number, z: number];
  /** Its long side goes ahead instead of across. */
  along: boolean;
}
/** The front of the chest, and as low as the arms hang with a load in them. */
const CHEST = 0.2,
  LOW = 0.36;

/** How one carries a thing of this size. A long one lies on the shoulder, so that it fits through doors. */
export function holdOf([w, d, h]: LoadSize, arms: 1 | 2): Hold {
  const long = Math.max(w, d),
    thin = Math.min(w, d);
  if (arms === 1)
    return {
      how: "arm",
      at: [-0.17, 0.6, -(CHEST + thin / 2)],
      along: false,
    };
  if (long > 0.9 && long > 2.2 * Math.max(thin, h))
    return {
      how: "shoulder",
      at: [0.34 + thin / 2 - 0.1, 0.985, -0.1],
      along: true,
    };
  // Low things lie on the forearms. Tall ones hang lower, so that one sees over them.
  if (h <= 0.62 && long > 0.62)
    return { how: "under", at: [0, 0.6, -(CHEST + thin / 2)], along: false };
  return {
    how: "clasp",
    at: [0, Math.max(LOW, 0.78 - h / 2), -(CHEST + 0.02 + thin / 2)],
    along: false,
  };
}

/** Seconds: down to it, up with it, and down to the deck again. */
const DOWN_S = 0.24,
  UP_S = 0.42,
  PUT_S = 0.44,
  FALL_S = 0.26,
  /** So long it stays in the picture at most, until the deck has its model. */
  LATE_S = 2,
  /** Into a storage that nobody knows the place of: so long, and so far ahead of the chest, metres. */
  AWAY_S = 0.5,
  AWAY_M = 0.55;
/** Into a crate, seconds from the start: over its edge, down, and the hands off it. Out of it the same
 * way back, once the lid is up. */
const STOW = { over: [0.14, 0.6], down: [0.66, 1.16], off: 1.2 } as const,
  FETCH = { up: [0.34, 0.86], back: [0.86, 1.28], shut: 0.98 } as const;
/** The same through an open front: in, and only then down to its floor. */
const SHELVE = { down: [0.66, 1.5], off: 1.54 } as const,
  UNSHELVE = { up: [0.4, 1.2], back: [1.2, 1.62], shut: 1.36 } as const,
  /** The part of the way that is through the front. */
  IN = 0.62;
/** One goes down only while it is behind the front, seconds. */
const INSIDE = { stow: 1, fetch: 0.74 } as const;
/** The way from before the storage to its place there. */
const passing = ({ over, inside, held }: WayIn, k: number, to: LoadPose) =>
  !held
    ? blendPose(over, inside, smooth(k), to)
    : k < IN
      ? blendPose(over, held, smooth(k / IN), to)
      : blendPose(held, inside, smooth((k - IN) / (1 - IN)), to);
/** So far the lid must be open before anything goes through. */
const CLEAR_OF_LID = 0.8;
/** A lid that was opened for a load which never came shuts again after this, seconds. */
const IN_VAIN_S = 1.8;
/** Whoever is further from where it began than this has walked away, metres. */
const LEFT_M = 0.35;
/** An edge below this over the floor is reached from one knee, metres. */
const KNEEL_M = 0.62;
const along = (t: number, [from, to]: readonly [number, number]) =>
    Math.min(1, Math.max(0, (t - from) / (to - from))),
  part = (t: number, over: readonly [number, number]) => smooth(along(t, over));
/** Somebody comes into sight who has carried it for a while. */
const OLD_M = 3;
const smooth = (n: number) => {
  const c = Math.min(1, Math.max(0, n));
  return c * c * (3 - 2 * c);
};
interface Model {
  size: LoadSize;
  meshes: AbstractMesh[];
  /** Gives a crate its own colours. */
  dress?(id: string): void;
  dispose(): void;
}

async function loadModel(
  scene: Scene,
  load: CrewLoadState,
  node: TransformNode,
  signal: AbortSignal,
): Promise<Model | undefined> {
  let asset: AssetContainer | undefined;
  if (load.kind === "crate") {
    const kind = load.look,
      spec = cargoContainerSpec(kind);
    if (!spec || !isCargoContainerSizeClass(kind)) return;
    const crate = await loadFreight(scene, kind, signal);
    if (!crate) return;
    asset = crate.asset;
    asset.addAllToScene();
    for (const root of asset.rootNodes) root.parent = node;
    for (const mesh of crate.meshes)
      mesh.thinInstanceSetBuffer(
        "matrix",
        new Float32Array(crate.fit.asArray()),
        16,
        true,
      );
    return {
      size: [spec.footprintCellsX, spec.footprintCellsY, spec.heightM],
      meshes: crate.meshes,
      dress: (id) => {
        for (const mesh of crate.meshes) dressFreight(mesh, [id]);
      },
      dispose: () => crate.asset.dispose(),
    };
  }
  const d = itemDefinitionOf({ definitionId: load.look });
  if (!d) return;
  const { asset: goods, root } = await loadGroundItem(scene, d);
  if (signal.aborted) {
    root.dispose();
    goods.dispose();
    return;
  }
  layDown(root, d);
  for (const mesh of root.getChildMeshes()) mesh.computeWorldMatrix(true);
  root.computeWorldMatrix(true);
  const box = root.getHierarchyBoundingVectors(true),
    size = box.max.subtract(box.min);
  root.parent = node;
  return {
    size: [size.x, size.z, size.y],
    meshes: root.getChildMeshes(),
    dispose() {
      root.dispose();
      goods.dispose();
    },
  };
}

type Phase = "wait" | "take" | "hold" | "put" | "away" | "stow" | "fetch";
interface Carried {
  load: CrewLoadState;
  abort: AbortController;
  node: TransformNode;
  model?: Model;
  hold?: Hold;
  phase: Phase;
  /** Seconds in this phase. */
  t: number;
  /** Where it comes from, or goes to, in render space. */
  from?: Matrix;
  drawn?: () => void;
  /** Which crate it is. Without that it has some colours, always the same. */
  id: string;
  bearer?: LoadBearer;
  /** It slips out of the hands instead of being put down. */
  falls?: boolean;
  /** For so long the server has had it elsewhere, seconds. */
  gone: number;
  /** The deck may draw it from the next picture on. Until then it stays in this one. */
  over?: boolean;
  /** The way into a storage or out of it, the lid, and where the body was when it began. */
  way?: WayIn;
  opened?: OpenedHere;
  stood?: Vector3;
}

/**
 * A crate or a part in the arms of one body: up from where it stood, before the chest or on the
 * shoulder, and down to where it goes. The hands are on it all the way.
 */
export function createCrewLoad(
  scene: Scene,
  root: TransformNode,
  joints: ReadonlyMap<string, TransformNode>,
  shown?: (meshes: AbstractMesh[]) => void,
) {
  const grips = { R: joints.get("prop.R"), L: joints.get("prop.L") },
    chest = joints.get("chest");
  if (!grips.R || !grips.L || !chest) return;
  const hands = createHands(root, { R: grips.R, L: grips.L }, DOWN_S);
  const reach = createReach(joints),
    handover = loadHandover(scene);
  const inverse = new Matrix(),
    local = new Matrix(),
    scale = new Vector3(),
    at = new Vector3(),
    turn = new Quaternion(),
    startAt = new Vector3(),
    startTurn = new Quaternion(),
    holdAt = new Vector3(),
    holdTurn = new Quaternion(),
    one = Vector3.One();
  const chestY = () =>
    Vector3.TransformCoordinates(
      chest.computeWorldMatrix(true).getTranslation(),
      root.computeWorldMatrix(true).invertToRef(inverse),
    ).y;
  const stands = chestY();
  const here = (): LoadPose => ({
      at: new Vector3(),
      turn: new Quaternion(),
      scale: 1,
    }),
    inHands = here(),
    between = here();
  /** The storage that the hands go to next, opened before the load is on its way. */
  let ahead:
    | { work: VoxelCrewWork; opened?: OpenedHere; s: number; used?: boolean }
    | undefined;
  let lean = 0;
  let visible = true,
    now: Carried | undefined,
    /** Between the turns of a quarter circle, the one that is nearest to how it lay. */
    yaw = 0;

  const clear = (c: Carried) => {
    c.abort.abort();
    c.opened?.release();
    c.bearer?.release();
    c.drawn?.();
    c.model?.dispose();
    c.node.dispose();
    if (now === c) now = undefined;
  };
  function start(load: CrewLoadState) {
    const node = new TransformNode("crew-load", scene);
    node.parent = root.parent;
    node.rotationQuaternion = new Quaternion();
    node.setEnabled(false);
    const c: Carried = {
      load,
      abort: new AbortController(),
      node,
      ...{ phase: "wait", id: load.id ?? load.key },
      t: 0,
      gone: 0,
    };
    c.bearer = handover.bear(load.kind, load.look, () =>
      root.getAbsolutePosition(),
    );
    now = c;
    void loadModel(scene, load, node, c.abort.signal)
      .then((model) => {
        if (!model) return;
        if (now !== c || c.abort.signal.aborted) return model.dispose();
        c.model = model;
        model.dress?.(c.id);
        c.hold = holdOf(model.size, load.arms);
        for (const mesh of model.meshes) {
          mesh.isPickable = false;
          mesh.metadata = { ...mesh.metadata, partId: "crew-load" };
          // Held between the body and the camera it does not hide the body, and stays whole.
          if (load.kind === "crate") staysSolid(mesh);
        }
        shown?.(model.meshes);
      })
      .catch(() => undefined);
  }
  /** From render space into the frame of the body. */
  const toBody = (world: Matrix, to: Vector3, as: Quaternion) => {
    root.computeWorldMatrix(true).invertToRef(inverse);
    world.multiplyToRef(inverse, local);
    local.decompose(scale, as, to);
  };
  const pelvis = joints.get("pelvis"),
    pitch = new Quaternion(),
    vertical = new Vector3(),
    back = new Vector3();
  let outside = false;
  const held = (c: Carried) => {
    const [x, y, z] = c.hold!.at,
      // It goes up and down with the chest: over a step, and into the knees.
      sink = Math.max(-0.3, Math.min(0.1, chestY() - stands));
    holdAt.set(x, y + sink, z);
    Quaternion.RotationYawPitchRollToRef(yaw, 0, 0, holdTurn);
    // The placement node stays level in EVA. Both the authored float and the
    // fallback pitch move the trunk within it. Follow the actual trunk axis.
    if (outside && pelvis) {
      const centre = Vector3.TransformCoordinates(
          chest.getAbsolutePosition(),
          inverse,
        ),
        hips = Vector3.TransformCoordinates(
          pelvis.computeWorldMatrix(true).getTranslation(),
          inverse,
        );
      Quaternion.RotationYawPitchRollToRef(
        0,
        Math.atan2(centre.z - hips.z, centre.y - hips.y),
        0,
        pitch,
      );
      holdAt
        .set(x, y - stands, z)
        .rotateByQuaternionToRef(pitch, holdAt)
        .addInPlace(centre);
      pitch.multiplyToRef(holdTurn, holdTurn);
    }
  };
  /** The turn in which its long side lies as it is held, and which is nearest to the present one. */
  const settle = (c: Carried) => {
    const [w, d] = c.model!.size,
      lies = startTurn.toEulerAngles().y,
      quarter = Math.PI / 2,
      across = w >= d === !c.hold!.along,
      base = across ? 0 : quarter,
      half = Math.PI,
      // As deep as wide: any quarter will do.
      step = Math.abs(w - d) < 0.05 ? quarter : half;
    yaw = base + Math.round((lies - base) / step) * step;
  };

  /** The grips on the box where it is now. */
  function gripsOn(c: Carried, how = c.hold!.how): Hands {
    const [w, d, h] = c.model!.size;
    // The side of the box that shows most to the right of the body, and half its size that way.
    const x = Vector3.Right().rotateByQuaternionToRef(turn, new Vector3()),
      z = Vector3.Forward(true).rotateByQuaternionToRef(turn, new Vector3()),
      wide = Math.abs(x.x) >= Math.abs(z.x);
    const right = wide ? x.scale(Math.sign(x.x) || 1) : z.scale(Math.sign(z.x)),
      half = (wide ? w : d) / 2,
      deep = (wide ? d : w) / 2;
    Vector3.Up().rotateByQuaternionToRef(turn, vertical);
    // The long axis can pitch right through vertical while floating.
    Vector3.CrossToRef(right, vertical, back);
    const place = (side: number, up: number, toMe: number) =>
      at
        .add(right.scale(side))
        .addInPlace(back.scale(toMe))
        .addInPlace(vertical.scale(up));
    const dir = (side: number, up: number, ahead: number) =>
      right
        .scale(side)
        .addInPlace(back.scale(-ahead))
        .addInPlace(vertical.scale(up))
        .asArray() as unknown as [number, number, number];
    const low = at.y < 0.12;
    const hold = (side: Side): Hands[Side] => {
      const s = side === "R" ? 1 : -1;
      if (how === "shoulder")
        return side === "R"
          ? // Over it and a little ahead of the shoulder.
            {
              at: reach(
                "R",
                place(half + 0.03, h * 0.45, deep - 0.62),
                inverse,
              ),
              fingers: dir(-0.35, 0.75, 0.55),
              palm: dir(-1, 0, 0),
            }
          : {
              at: reach("L", place(-half * 0.4, -0.03, deep - 0.72), inverse),
              fingers: dir(1, 0.25, 0.4),
              palm: dir(0, 1, 0),
            };
      if (how === "clasp" || low)
        return {
          at: reach(
            side,
            place(
              s * (half + 0.035),
              low ? Math.min(h * 0.6, 0.3) : h * 0.42,
              // Into a front it is pushed by its near end.
              c.way?.held && c.phase !== "hold"
                ? deep - 0.03
                : Math.max(-0.05, deep - 0.16),
            ),
            inverse,
          ),
          fingers: dir(-s * 0.1, -0.25, 1),
          palm: dir(-s, 0.12, 0),
        };
      return {
        at: reach(
          side,
          place(
            how === "arm" ? 0 : s * Math.min(half * 0.7, 0.2),
            -0.035,
            deep - Math.min(0.2, deep),
          ),
          inverse,
        ),
        fingers: dir(-s * 0.15, 0.1, 1),
        palm: dir(0, 1, -0.05),
      };
    };
    return how === "arm" ? { L: hold("L") } : { R: hold("R"), L: hold("L") };
  }

  /** Opens what the hands are going to, at once: a lid takes its time. */
  function lookAhead(dt: number, place: VoxelCrewWork | undefined) {
    const kind = place?.kind;
    if (kind !== "stow" && kind !== "fetch") place = undefined;
    if (place && place.key !== ahead?.work.key) {
      ahead?.opened?.release();
      ahead = {
        work: place,
        opened: openings(scene).open(place.at, root.getAbsolutePosition()),
        s: 0,
      };
    }
    if (!ahead) return;
    // It may still be on its way into the picture.
    if (place && !ahead.opened && !ahead.used && ahead.s < 0.3)
      ahead.opened = openings(scene).open(place.at, root.getAbsolutePosition());
    ahead.s += dt;
    if (!place || ahead.s > IN_VAIN_S) {
      ahead.opened?.release();
      ahead.opened = undefined;
      if (!place) ahead = undefined;
    }
  }
  const leftFrom = (stood: Vector3) =>
    Vector3.Distance(stood, root.getAbsolutePosition()) > LEFT_M;
  /** The load where the hands have it now, by its middle. */
  function fromHands() {
    held(now!);
    Matrix.ComposeToRef(one, holdTurn, holdAt, local);
    local.multiplyToRef(root.computeWorldMatrix(true), local);
    local.decompose(scale, inHands.turn, inHands.at);
    const up = Vector3.Up().scale(now!.model!.size[2] / 2);
    inHands.at.addInPlace(up.rotateByQuaternionToRef(inHands.turn, up));
    return inHands;
  }
  /** Into the storage that was named last, or out of it. */
  function begin(c: Carried, phase: "stow" | "fetch") {
    c.t = 0;
    const goal =
      ahead?.work.kind === phase && !ahead.used && ahead.s < 4
        ? ahead
        : undefined;
    if (!goal) {
      c.phase = phase === "stow" ? "away" : "hold";
      return;
    }
    goal.used = true;
    const body = root.getAbsolutePosition(),
      { turn: as } = fromHands();
    // The lid may have shut again while the word of the server was on its way.
    c.opened?.release();
    c.opened = goal.opened ?? openings(scene).open(goal.work.at, body);
    goal.opened = undefined;
    c.way = c.opened
      ? wayInto(c.opened.opening, c.model!.size, body, as)
      : wayOnto(goal.work.at, c.model!.size[2], body, as);
    c.stood = body.clone();
    c.phase = phase;
  }
  /** One step on the way in or out. True when it is over. */
  function through(c: Carried, dt: number) {
    const { over, held } = c.way!,
      { down, off } = held ? SHELVE : STOW,
      { up, back, shut } = held ? UNSHELVE : FETCH,
      opening = c.opened?.opening,
      left = leftFrom(c.stood!),
      clear = !opening || opening.part() > CLEAR_OF_LID;
    // Whoever walks away does not leave it hanging in the air.
    if (left) c.t += dt * 2;
    let of: LoadPose;
    if (c.phase === "stow") {
      if (!clear && c.t <= down[0] + dt) c.t = Math.min(c.t, down[0]);
      of =
        c.t < down[0]
          ? blendPose(fromHands(), over, part(c.t, STOW.over), between)
          : passing(c.way!, along(c.t, down), between);
      if (c.t >= off) {
        c.opened?.release();
        // It lies in there until the lid is over it.
        if (!opening || opening.part() < 0.02 || c.t > off + 1) return true;
      }
    } else {
      if (!clear && c.t <= up[0] + dt) c.t = Math.min(c.t, up[0]);
      of =
        c.t < up[1]
          ? passing(c.way!, 1 - along(c.t, up), between)
          : blendPose(over, fromHands(), part(c.t, back), between);
      if (c.t > shut) c.opened?.release();
      if (c.t >= back[1]) {
        c.phase = "hold";
        c.way = c.stood = c.opened = undefined;
      }
    }
    // Back to the middle of its underside, in the frame of the body.
    const foot = Vector3.Down().scale((c.model!.size[2] / 2) * of.scale);
    foot.rotateByQuaternionToRef(of.turn, foot);
    Matrix.ComposeToRef(one, of.turn, of.at.add(foot), local);
    toBody(local.clone(), at, turn);
    return false;
  }
  const leaning = (c: Carried) => {
    const shelf = !!c.way?.held,
      busy =
        c.phase === "stow"
          ? c.t > (shelf ? SHELVE.down[0] - 0.1 : STOW.over[0]) &&
            c.t < (shelf ? SHELVE : STOW).off
          : c.phase === "fetch" &&
            c.t < (shelf ? UNSHELVE.up[1] - 0.12 : FETCH.back[0]);
    if (!busy || !c.way || leftFrom(c.stood!)) return 0;
    const { x, z } = c.way.inside.at,
      p = root.getAbsolutePosition();
    return Math.min(
      shelf ? 0.62 : 0.42,
      Math.max(0.12, (Math.hypot(x - p.x, z - p.z) - 0.3) * 0.8),
    );
  };

  return {
    /** The hands are at it or on their way back. */
    get busy() {
      return !!now || hands.part("R") > 0 || hands.part("L") > 0;
    },
    /** Down on the knees for it: at the start of a lift, and at the end of putting it down. */
    get bends() {
      const c = now;
      if (c?.way && (c.phase === "stow" || c.phase === "fetch"))
        return (
          c.way.edgeY - root.getAbsolutePosition().y < KNEEL_M &&
          (c.phase === "stow"
            ? c.t > (c.way.held ? INSIDE.stow : STOW.over[0]) &&
              c.t < (c.way.held ? SHELVE : STOW).off
            : c.t < (c.way.held ? INSIDE.fetch : FETCH.back[0]))
        );
      if (!c?.from || c.falls) return false;
      const low = c.from.m[13]! - root.getAbsolutePosition().y < 0.4;
      return (
        low &&
        (c.phase === "take"
          ? c.t < DOWN_S + UP_S * 0.35
          : c.phase === "put" && c.t > PUT_S * 0.2)
      );
    },
    /** How far the trunk leans over a crate, radians. */
    get lean() {
      return lean;
    },
    /** How it is held, once its size is known. */
    get how() {
      return now?.hold?.how;
    },
    step(
      dt: number,
      load: CrewLoadState | undefined,
      state: {
        falls: boolean;
        outside?: boolean;
        still: boolean;
        /** The storage it goes into or comes out of. */
        place?: VoxelCrewWork;
        /** One hand has something else. */
        oneHand?: boolean;
      },
    ) {
      outside = !!state.outside;
      lookAhead(dt, state.still ? undefined : state.place);
      const leans = now?.way ? leaning(now) : 0;
      lean += (leans - lean) * (1 - Math.exp((-Math.LN2 * dt) / 0.1));
      if (lean < 0.002 && !leans) lean = 0;
      if (load && load.key !== now?.load.key) {
        if (now) clear(now);
        start(load);
      }
      const c = now;
      if (!c) return hands.step(dt, {}, undefined);
      if (!load && outside) {
        clear(c);
        return hands.step(dt, {}, undefined);
      }
      if (!load && c.phase !== "put") {
        if (c.bearer?.target && c.model) {
          c.phase = "put";
          c.t = 0;
          c.from = c.bearer.target.clone();
          c.falls = state.falls;
        } else if (!c.model || (c.gone += dt) > 0.1) {
          // Goods that are nowhere on the deck went into the storage before the body.
          if (
            c.model &&
            (c.phase === "hold" || c.phase === "fetch") &&
            c.load.kind === "item" &&
            !state.falls &&
            !state.still
          )
            begin(c, "stow");
          else if (c.phase !== "stow" && c.phase !== "away") {
            // Nothing of it was drawn yet.
            clear(c);
            return hands.step(dt, {}, undefined);
          }
        }
      }
      c.t += dt;
      if (c.phase === "wait" && !c.from) {
        // At once, so that the deck draws it for as long as the model loads.
        const taken = handover.take(
          c.load.kind,
          c.load.look,
          root.getAbsolutePosition(),
        );
        c.drawn = taken?.drawn;
        c.from = taken?.at.clone();
        if (taken?.id) {
          c.id = taken.id;
          c.model?.dress?.(c.id);
        }
      }
      // The deck may say a picture later that it is gone there.
      if (!c.model || !c.hold || (c.phase === "wait" && !c.from && c.t < 0.05))
        return hands.step(dt, {}, undefined);
      if (c.phase === "wait") {
        if (c.from) toBody(c.from, startAt, startTurn);
        else startTurn.set(0, 0, 0, 1);
        settle(c);
        c.phase =
          c.from && !outside && !state.still && startAt.length() < OLD_M
            ? "take"
            : "hold";
        c.t = 0;
        c.drawn?.();
        if (!c.from && !state.still && ahead?.work.kind === "fetch")
          begin(c, "fetch");
      }
      held(c);
      let lead: Hands | undefined,
        lets = false,
        sized = 1;
      if (c.phase === "take") {
        toBody(c.from!, startAt, startTurn);
        const k = (c.t - DOWN_S) / UP_S;
        if (k >= 1) {
          c.phase = "hold";
          c.t = 0;
        }
        Vector3.LerpToRef(startAt, holdAt, smooth(k), at);
        // First up and then to the chest, so that it does not go through the knees.
        at.y = startAt.y + (holdAt.y - startAt.y) * smooth(k * 1.35);
        Quaternion.SlerpToRef(startTurn, holdTurn, smooth(k), turn);
      } else if (c.phase === "put") {
        toBody(c.from!, startAt, startTurn);
        const way = c.t / (c.falls ? FALL_S : PUT_S),
          k = Math.min(1, way);
        lets = way >= 1;
        if (
          state.still ||
          (lets && (c.t > LATE_S || (c.bearer?.ready?.() ?? true)))
        ) {
          if (c.over) {
            clear(c);
            return hands.step(dt, {}, undefined);
          }
          c.over = true;
          c.bearer?.release();
        }
        Vector3.LerpToRef(holdAt, startAt, c.falls ? k : smooth(k * 1.2), at);
        at.y =
          holdAt.y +
          (startAt.y - holdAt.y) *
            (c.falls ? k * k : smooth((k - 0.15) / 0.85));
        Quaternion.SlerpToRef(holdTurn, startTurn, smooth(k * 1.2), turn);
      } else {
        at.copyFrom(holdAt);
        turn.copyFrom(holdTurn);
        if (c.phase === "away") {
          const k = c.t / AWAY_S;
          if (k >= 1 || state.still) {
            clear(c);
            return hands.step(dt, {}, undefined);
          }
          at.z -= AWAY_M * smooth(k);
        } else if (c.way) {
          if (through(c, dt)) {
            clear(c);
            return hands.step(dt, {}, undefined);
          }
          lets = c.phase === "stow" && c.t >= (c.way?.held ? SHELVE : STOW).off;
          if (!lets && !(c.stood && leftFrom(c.stood)))
            lead = gripsOn(
              c,
              c.phase === "hold" || state.oneHand ? c.hold.how : "clasp",
            );
          lets ||= !lead;
          sized = between.scale;
        }
      }
      if (!c.falls && !lets) lead ??= gripsOn(c);
      Matrix.ComposeToRef(one.scale(sized), turn, at, local);
      local.multiplyToRef(root.getWorldMatrix(), local);
      const parent = c.node.parent as TransformNode | null;
      if (parent) {
        parent.computeWorldMatrix(true).invertToRef(inverse);
        local.multiplyToRef(inverse, local);
      }
      local.decompose(
        c.node.scaling,
        c.node.rotationQuaternion!,
        c.node.position,
      );
      c.node.setEnabled(visible);
      hands.step(dt, lead ?? {}, undefined);
    },
    guide: (side: Side) => hands.guide(side),
    /** Hides with the body. */
    show(on: boolean) {
      visible = on;
      if (!on) now?.node.setEnabled(false);
    },
    dispose() {
      if (now) clear(now);
      ahead?.opened?.release();
      ahead = undefined;
    },
  };
}
