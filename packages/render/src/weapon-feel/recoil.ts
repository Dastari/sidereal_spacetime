import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { RecoilFeel } from "@sidereal/content/weapon-feel";
import { solveTwoBone } from "../crew/voxel-ik";
import { createImpulse, createRandom } from "./impulse";
import { weaponFeelSettings } from "./settings";

/** Layers recover at different speeds, so the gun comes back before the body does. */
const LAYER = {
  back: 0.7,
  rise: 1,
  yaw: 1,
  roll: 0.8,
  shoulder: 1.25,
  chest: 1.6,
};
const REDUCED_MOTION = 0.25;

export interface RecoilRig {
  joints: ReadonlyMap<string, TransformNode>;
  /** Where the free hand should be holding the weapon now, if it is holding it. */
  support?: () => TransformNode | null | undefined;
}

/**
 * Recoil on top of the finished pose. It runs after every other joint pass, moves the weapon away
 * from where the pose put it, and re-solves both arms so the grip holds. With no shot recovering it
 * does nothing, so the aim is exactly the pose's aim. Pelvis, spine and legs are never touched:
 * feet cannot slide.
 */
export function createWeaponRecoil(scene: Scene, rig: RecoilRig) {
  const j = (name: string) => rig.joints.get(name);
  const chest = j("chest"),
    neck = j("neck"),
    shoulder = j("shoulder.R"),
    root = j("root") ?? (j("pelvis")?.parent as TransformNode | undefined);
  const arm = (side: "R" | "L") => {
    const upper = j(`upper_arm.${side}`),
      lower = j(`forearm.${side}`),
      end = j(`hand.${side}`),
      effector = j(`prop.${side}`);
    return root && upper && lower && end && effector
      ? { root, upper, lower, end, effector }
      : undefined;
  };
  const right = arm("R"),
    left = arm("L");
  const layers = {
    back: createImpulse(),
    rise: createImpulse(),
    yaw: createImpulse(),
    roll: createImpulse(),
    shoulder: createImpulse(),
    chest: createImpulse(),
  };
  const random = createRandom(7);
  const saved: { node: TransformNode; rotation: Quaternion | null }[] = [];
  const moved = [
    chest,
    neck,
    shoulder,
    ...[right, left].flatMap((a) => (a ? [a.upper, a.lower, a.end] : [])),
  ].filter((n): n is TransformNode => !!n);
  let disposed = false;

  const rotation = new Quaternion(),
    turned = new Quaternion(),
    scratch = new Matrix(),
    scratch2 = new Matrix(),
    local = new Matrix(),
    pivot = new Vector3();
  /** `world` turned about `axis` through `at`, then shifted. */
  const turnAbout = (
    world: Matrix,
    at: Vector3,
    axis: Vector3,
    angle: number,
    out: Matrix,
  ) => {
    Quaternion.RotationAxisToRef(axis, angle, rotation);
    rotation.toRotationMatrix(scratch);
    Vector3.TransformNormalToRef(at, scratch, pivot);
    scratch.setTranslationFromFloats(
      at.x - pivot.x,
      at.y - pivot.y,
      at.z - pivot.z,
    );
    world.multiplyToRef(scratch, out);
  };
  const turnJoint = (node: TransformNode, axis: Vector3, angle: number) => {
    const parent = node.parent as TransformNode | null;
    if (!parent || Math.abs(angle) < 1e-5) return;
    const world = node.computeWorldMatrix(true);
    turnAbout(world, world.getTranslation(), axis, angle, scratch2);
    parent.computeWorldMatrix(true).invertToRef(local);
    scratch2.multiplyToRef(local, scratch2);
    scratch2.decompose(undefined, turned);
    node.rotationQuaternion = turned.clone();
    node.computeWorldMatrix(true);
  };

  function restore() {
    for (const { node, rotation: r } of saved) node.rotationQuaternion = r;
    saved.length = 0;
  }
  function apply(dt: number) {
    const back = layers.back.step(dt),
      rise = layers.rise.step(dt),
      yaw = layers.yaw.step(dt),
      roll = layers.roll.step(dt),
      twist = layers.shoulder.step(dt),
      lean = layers.chest.step(dt);
    if (
      Math.abs(back) + Math.abs(rise) + Math.abs(yaw) + Math.abs(roll) <
        0.0002 &&
      Math.abs(twist) + Math.abs(lean) < 0.0002
    )
      return;
    if (!right || right.effector.isDisposed() || !root!.isEnabled()) return;
    const held = right.effector.computeWorldMatrix(true).clone();
    const grip = held.getTranslation();
    const forward = Vector3.TransformNormal(
      new Vector3(0, 0, -1),
      held,
    ).normalize();
    const lifted = Vector3.TransformNormal(Vector3.Up(), held).normalize();
    const side = Vector3.Cross(forward, lifted).normalize();
    // Follow the weapon with the free hand only if it was on the weapon.
    const socket = left ? rig.support?.() : undefined;
    let hold: Matrix | undefined;
    if (left && socket && !socket.isDisposed()) {
      const hand = left.effector.computeWorldMatrix(true);
      if (
        Vector3.DistanceSquared(
          hand.getTranslation(),
          socket.computeWorldMatrix(true).getTranslation(),
        ) < 0.0256
      )
        hold = hand.multiply(Matrix.Invert(held));
    }
    for (const node of moved)
      saved.push({ node, rotation: node.rotationQuaternion });
    if (chest) {
      turnJoint(chest, side, lean);
      turnJoint(chest, Vector3.UpReadOnly, -twist * 0.55);
    }
    // The eyes stay on the target.
    if (neck) {
      turnJoint(neck, Vector3.UpReadOnly, twist * 0.5);
      turnJoint(neck, side, -lean * 0.8);
    }
    if (shoulder) turnJoint(shoulder, Vector3.UpReadOnly, -twist * 0.45);
    const goal = held.clone();
    turnAbout(goal, grip, side, rise, goal);
    turnAbout(goal, grip, lifted, yaw, goal);
    turnAbout(goal, grip, forward, roll, goal);
    goal.setTranslationFromFloats(
      grip.x - forward.x * back,
      grip.y - forward.y * back + Math.max(0, rise) * 0.05,
      grip.z - forward.z * back,
    );
    solveTwoBone(right, goal);
    if (left && hold)
      solveTwoBone(
        left,
        hold.multiply(right.effector.computeWorldMatrix(true)),
      );
  }
  // First in, so the crew's own passes restore on top of what they left.
  const before = scene.onBeforeAnimationsObservable.add(
    () => restore(),
    undefined,
    true,
  );
  const after = scene.onAfterAnimationsObservable.add(() => {
    if (disposed) return;
    if (right?.effector.isDisposed()) return dispose();
    apply(Math.min(0.1, scene.getEngine().getDeltaTime() / 1000));
  });
  function dispose() {
    if (disposed) return;
    restore();
    disposed = true;
    scene.onBeforeAnimationsObservable.remove(before);
    scene.onAfterAnimationsObservable.remove(after);
  }
  return {
    /** One accepted shot. */
    kick(r: RecoilFeel) {
      if (disposed) return;
      const k = weaponFeelSettings(scene).reducedMotion ? REDUCED_MOTION : 1;
      // Never two identical kicks: size and side drift a little.
      const size = k * (0.88 + random() * 0.24);
      const swing = (random() * 2 - 1) * k;
      const push = (layer: keyof typeof layers, amount: number) =>
        layers[layer].push(
          amount,
          r.attackS,
          r.settleS * LAYER[layer],
          r.buildUp,
        );
      push("back", r.backM * size);
      push("rise", r.riseRad * size);
      push("yaw", r.yawRad * swing);
      push("roll", r.rollRad * (0.4 + 0.6 * swing) * k);
      push("shoulder", r.shoulderRad * size);
      push("chest", r.chestRad * size);
    },
    get disposed() {
      return disposed;
    },
    /** Current travel back along the barrel, metres. */
    get travel() {
      return layers.back.value;
    },
    dispose,
  };
}
export type WeaponRecoil = ReturnType<typeof createWeaponRecoil>;
