import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { blendProgress } from "./animation";

/**
 * Puts the magazine in the hand that changes it. The item clips of the pinned study slide it out,
 * leave it hanging under the weapon and slide it back while the hand is still at the belt. The body
 * clips reach for the belt and back again, so the magazine follows the hand, and the hand is led
 * the last bit of the way to it. An item whose own clip takes as long as the hand does carries its
 * magazine itself and is left alone.
 */
const VOX = 1 / 32;
/** Moments of the body's reload clips, all families, in frames of 1/24 s. */
const F = {
  touch: 3,
  out: 7,
  off: 10,
  pouch: 13,
  back: 17,
  under: 21.5,
  home: 25,
  let: 26,
  gone: 30,
} as const;
/** The empty one of a compact weapon is let go and falls. */
const FALL = 3,
  SPIN = 3.5;
/** Seconds after an accepted reload that a full magazine is home. */
export const MAGAZINE_HOME_S = F.home / 24;

export type ReloadHand = NonNullable<ReturnType<typeof createReloadHand>>;

/** Undefined when the item changes its magazine by itself, or has none. */
export function createReloadHand(
  item: TransformNode,
  clip: AnimationGroup | undefined,
  cls: string | null,
  /** The game leads the magazine, however long the item's own clip is. */
  led = false,
) {
  if (!clip || !cls) return;
  const fps = clip.targetedAnimations[0]?.animation.framePerSecond ?? 24;
  if (!led && ((clip.to - clip.from) * 24) / fps >= F.home - 1) return;
  const moved = clip.targetedAnimations.find(
    ({ target, animation }) =>
      animation.targetProperty === "position" &&
      /^part\.(mag|cell|canister)$/.test((target as TransformNode).name),
  );
  const shells = !moved && cls === "shotgun";
  if (!moved && !shells) return;
  let part: TransformNode, shell: AbstractMesh | undefined;
  const slide = new Vector3();
  if (moved) {
    part = moved.target as TransformNode;
    const keys = moved.animation.getKeys();
    let far = 0;
    for (const { value } of keys) {
      const off = (value as Vector3).subtract(keys[0].value as Vector3);
      if (off.length() > far) {
        far = off.length();
        slide.copyFrom(off);
      }
    }
  } else {
    // One shell, pushed up into the port behind the pump, in the weapon's own accent. It is as long
    // as it has to be to show from the game camera with a glove round its rear end.
    shell = CreateBox(
      "reload-shell",
      { width: 2.4 * VOX, height: 2.4 * VOX, depth: 8 * VOX },
      item.getScene(),
    );
    const like = item
      .getChildMeshes()
      .find((m) => m !== shell && /accent/.test(m.material?.name ?? ""));
    if (like) {
      shell.material = like.material;
      shell.metadata = like.metadata;
    }
    shell.isPickable = false;
    const nodes = item.getChildTransformNodes(false);
    shell.parent = nodes.find((n) => /^item\./.test(n.name)) ?? item;
    // Into the gate the gun has for it, from that side; else from below.
    const gate = nodes.find((n) => n.name === "socket.load");
    if (gate) {
      shell.position.copyFrom(gate.position);
      slide.set(Math.sign(gate.position.x) * 4 * VOX, 0, 0);
    } else {
      shell.position.set(0, -0.6 * VOX, -8.2 * VOX);
      slide.set(0, -4 * VOX, 0);
    }
    shell.setEnabled(false);
    part = shell;
  }
  part.rotationQuaternion ??= Quaternion.FromEulerVector(part.rotation);
  const rest = part.position.clone(),
    turned = part.rotationQuaternion.clone();
  const falls = !!moved && /^(pistol|smg)/.test(cls);

  // Where it is held: below a magazine, beside a cell that comes out upwards, and a shell by the
  // rear end, so that the rest of it sticks out of the hand.
  const low = new Vector3(Infinity, Infinity, Infinity),
    high = low.negate();
  for (const mesh of [
    part as AbstractMesh,
    ...part.getChildMeshes(),
  ] as AbstractMesh[]) {
    const box = mesh.getBoundingInfo?.().boundingBox;
    if (!box) continue;
    const into = Matrix.Identity();
    for (let n: TransformNode = mesh; n !== part; n = n.parent as TransformNode)
      into.multiplyToRef(n.computeWorldMatrix(true) && localOf(n), into);
    for (const c of box.vectors) {
      const p = Vector3.TransformCoordinates(c, into);
      low.minimizeInPlace(p);
      high.maximizeInPlace(p);
    }
  }
  if (!(low.x < high.x)) return;
  const held = low.add(high).scaleInPlace(0.5);
  if (shell) held.set(held.x, low.y - 2.5 * VOX, held.z + 5 * VOX);
  else if (slide.y > 0) held.x = low.x - 0.8 * VOX;
  else held.y = low.y - 0.6 * VOX;

  const out = rest.add(slide);
  const pose = new Matrix(),
    aim = new Matrix(),
    up = new Matrix(),
    inHand = new Matrix(),
    worldNow = new Matrix(),
    scratch = new Matrix();
  const one = new Vector3(1, 1, 1),
    p = new Vector3(),
    q = new Quaternion(),
    size = new Vector3();
  let frame = -1,
    carrying = false,
    falling = -1;
  const drop = {
    at: new Vector3(),
    turn: new Quaternion(),
    size: new Vector3(),
  };
  const wellAt = (share: number, into: Matrix) => {
    Vector3.LerpToRef(rest, out, share, p);
    return Matrix.ComposeToRef(one, turned, p, into);
  };
  const parent = () => part.parent as TransformNode;
  const put = (local: Matrix) => {
    local.decompose(size, q, p);
    part.position.copyFrom(p);
    part.rotationQuaternion!.copyFrom(q);
  };
  const reset = () => {
    part.position.copyFrom(rest);
    part.rotationQuaternion!.copyFrom(turned);
    if (shell) shell.setEnabled(false);
    else part.setEnabled(true);
    carrying = false;
    falling = -1;
  };
  /** How far out of the well it is, while it is lined up with it. */
  const drawn = (f: number) =>
    f < F.back
      ? blendProgress(f - F.touch, F.out - F.touch)
      : 1 - blendProgress(f - F.under, F.home - F.under);
  return {
    get active() {
      return frame >= 0;
    },
    /** This far into the body's clip, frames; undefined once that has ended or was cut short. */
    at(now: number | undefined) {
      if (now === undefined) {
        if (frame >= 0) reset();
        frame = -1;
        return;
      }
      if (now < frame) reset();
      frame = now;
    },
    /** Where the hand has to be to have hold of it, and how firmly it is led there. */
    guide(hand: TransformNode) {
      if (frame < 0) return;
      const taking = !falls && !shells;
      const weight =
        frame < F.back
          ? taking
            ? blendProgress(frame, F.touch) *
              (1 - blendProgress(frame - F.out, F.off - F.out))
            : 0
          : blendProgress(frame - F.back, F.under - F.back) *
            (1 - blendProgress(frame - F.let, F.gone - F.let));
      if (weight <= 0) return;
      wellAt(drawn(frame), pose).multiplyToRef(
        parent().computeWorldMatrix(true),
        aim,
      );
      Vector3.TransformCoordinatesToRef(held, aim, p);
      aim.copyFrom(hand.computeWorldMatrix(true));
      aim.setTranslation(p);
      return { goal: aim, weight };
    },
    /** The hand has been placed: put the magazine where it belongs. */
    apply(hand: TransformNode, dt: number) {
      if (frame < 0) return;
      const root = parent().computeWorldMatrix(true);
      root.invertToRef(up);
      if (falls && frame >= FALL && frame < F.pouch) {
        if (falling < 0) {
          falling = 0;
          wellAt(1, pose).multiplyToRef(root, worldNow);
          worldNow.decompose(drop.size, drop.turn, drop.at);
        } else falling += dt;
        // Gone through the deck well before the hand comes back with a full one.
        drop.at.y -= dt * (1.1 + 9.8 * falling);
        Quaternion.RotationYawPitchRollToRef(0, SPIN * falling, 0, q);
        drop.turn.multiplyToRef(q, q);
        Matrix.ComposeToRef(drop.size, q, drop.at, worldNow);
        put(worldNow.multiplyToRef(up, scratch));
        part.setEnabled(falling < 0.32);
        return;
      }
      if (falls && frame < FALL) {
        put(wellAt(blendProgress(frame - 1, FALL - 1), pose));
        return;
      }
      if (shells && (frame < F.pouch || frame >= F.home)) {
        shell!.setEnabled(false);
        return;
      }
      if (frame < F.out && !falls && !shells) {
        put(wellAt(drawn(frame), pose));
        return;
      }
      if (frame >= F.under) {
        put(wellAt(drawn(frame), pose));
        part.setEnabled(true);
        return;
      }
      const palm = hand.computeWorldMatrix(true);
      if (!carrying) {
        carrying = true;
        part.setEnabled(true);
        // It keeps the angle it has here, with the palm where it takes hold.
        wellAt(1, pose).multiplyToRef(root, worldNow);
        if (falls || shells) {
          Vector3.TransformCoordinatesToRef(held, worldNow, p);
          palm.getTranslation().subtractToRef(p, p);
          worldNow.setTranslation(worldNow.getTranslation().addInPlace(p));
        }
        palm.invertToRef(scratch);
        worldNow.multiplyToRef(scratch, inHand);
      }
      inHand.multiplyToRef(palm, worldNow);
      worldNow.multiplyToRef(up, scratch);
      const lined = blendProgress(frame - F.back, F.under - F.back);
      if (lined > 0) {
        Matrix.DecomposeLerpToRef(scratch, wellAt(1, pose), lined, aim);
        put(aim);
      } else put(scratch);
    },
    dispose() {
      reset();
      shell?.dispose();
    },
  };
}

function localOf(node: TransformNode) {
  return Matrix.Compose(
    node.scaling,
    node.rotationQuaternion ?? Quaternion.FromEulerVector(node.rotation),
    node.position,
  );
}
