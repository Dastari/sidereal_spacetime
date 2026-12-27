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
import { loadFreight } from "../ship-cargo";
import { createHands, type Hands, type Side } from "../station-people/hands";
import { createReach } from "./crew-work";

/** What somebody has in the arms, as the server says it. */
export interface CrewLoadState {
  kind: "crate" | "item";
  /** The size of the crate, or the definition of the goods. */
  look: string;
  /** 1: on the left arm. 2: in both. */
  arms: 1 | 2;
  /** Another one for each lift. */
  key: string;
  /** The colours of the ship the crate belongs to. */
  paint?: string;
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
  /** Into a storage: so long, and so far ahead of the chest, metres. */
  STOW_S = 0.5,
  STOW_M = 0.55;
/** Somebody comes into sight who has carried it for a while. */
const OLD_M = 3;
const smooth = (n: number) => {
  const c = Math.min(1, Math.max(0, n));
  return c * c * (3 - 2 * c);
};
interface Model {
  size: LoadSize;
  meshes: AbstractMesh[];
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
    const crate = await loadFreight(scene, kind, load.paint ?? "", signal);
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

type Phase = "wait" | "take" | "hold" | "put" | "stow";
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
  bearer?: LoadBearer;
  /** It slips out of the hands instead of being put down. */
  falls?: boolean;
  /** For so long the server has had it elsewhere, seconds. */
  gone: number;
  /** The deck may draw it from the next picture on. Until then it stays in this one. */
  over?: boolean;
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
  let visible = true,
    now: Carried | undefined,
    /** Between the turns of a quarter circle, the one that is nearest to how it lay. */
    yaw = 0;

  const clear = (c: Carried) => {
    c.abort.abort();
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
      phase: "wait",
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
        c.hold = holdOf(model.size, load.arms);
        for (const mesh of model.meshes) {
          mesh.isPickable = false;
          mesh.metadata = { ...mesh.metadata, partId: "crew-load" };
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
  const held = (c: Carried) => {
    const [x, y, z] = c.hold!.at,
      // It goes up and down with the chest: over a step, and into the knees.
      sink = Math.max(-0.3, Math.min(0.1, chestY() - stands));
    holdAt.set(x, y + sink, z);
    Quaternion.RotationYawPitchRollToRef(yaw, 0, 0, holdTurn);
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
  function gripsOn(c: Carried): Hands {
    const [w, d, h] = c.model!.size,
      { how } = c.hold!;
    // The side of the box that shows most to the right of the body, and half its size that way.
    const x = Vector3.Right().rotateByQuaternionToRef(turn, new Vector3()),
      z = Vector3.Forward(true).rotateByQuaternionToRef(turn, new Vector3()),
      wide = Math.abs(x.x) >= Math.abs(z.x);
    const right = wide ? x.scale(Math.sign(x.x) || 1) : z.scale(Math.sign(z.x)),
      back = wide ? z.scale(Math.sign(z.z) || 1) : x.scale(Math.sign(x.z)),
      half = (wide ? w : d) / 2,
      deep = (wide ? d : w) / 2;
    const place = (side: number, up: number, toMe: number) =>
      at
        .add(right.scale(side))
        .addInPlace(back.scale(toMe))
        .addInPlaceFromFloats(0, up, 0);
    const dir = (side: number, up: number, ahead: number) =>
      right
        .scale(side)
        .addInPlace(back.scale(-ahead))
        .addInPlaceFromFloats(0, up, 0)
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
              Math.max(-0.05, deep - 0.16),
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

  return {
    /** The hands are at it or on their way back. */
    get busy() {
      return !!now || hands.part("R") > 0 || hands.part("L") > 0;
    },
    /** Down on the knees for it: at the start of a lift, and at the end of putting it down. */
    get bends() {
      const c = now;
      if (!c?.from || c.falls) return false;
      const low = c.from.m[13]! - root.getAbsolutePosition().y < 0.4;
      return (
        low &&
        (c.phase === "take"
          ? c.t < DOWN_S + UP_S * 0.35
          : c.phase === "put" && c.t > PUT_S * 0.2)
      );
    },
    /** How it is held, once its size is known. */
    get how() {
      return now?.hold?.how;
    },
    step(
      dt: number,
      load: CrewLoadState | undefined,
      state: { falls: boolean; still: boolean },
    ) {
      if (load && load.key !== now?.load.key) {
        if (now) clear(now);
        start(load);
      }
      const c = now;
      if (!c) return hands.step(dt, {}, undefined);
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
            c.phase === "hold" &&
            c.load.kind === "item" &&
            !state.falls &&
            !state.still
          )
            [c.phase, c.t] = ["stow", 0];
          else if (c.phase !== "stow") {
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
      }
      // The deck may say a picture later that it is gone there.
      if (!c.model || !c.hold || (c.phase === "wait" && !c.from && c.t < 0.05))
        return hands.step(dt, {}, undefined);
      if (c.phase === "wait") {
        if (c.from) toBody(c.from, startAt, startTurn);
        else startTurn.set(0, 0, 0, 1);
        settle(c);
        c.phase =
          c.from && !state.still && startAt.length() < OLD_M ? "take" : "hold";
        c.t = 0;
        c.drawn?.();
      }
      held(c);
      let lead: Hands | undefined,
        lets = false;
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
        if (c.phase === "stow") {
          const k = c.t / STOW_S;
          if (k >= 1 || state.still) {
            clear(c);
            return hands.step(dt, {}, undefined);
          }
          at.z -= STOW_M * smooth(k);
        }
      }
      if (!c.falls && !lets) lead = gripsOn(c);
      Matrix.ComposeToRef(one, turn, at, local);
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
    },
  };
}
