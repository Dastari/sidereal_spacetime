import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { WALK_SPEED_MPS } from "@sidereal/sim";
import { blendProgress } from "./animation";

/**
 * Analytic two-bone IK for the voxel crew, solved in the rig-root space (free of the glTF
 * handedness flip on the loader's __root__). Presentation only: used after animations to pin the
 * support hand onto a held item's support socket every frame and to plant feet on the deck.
 */
export type TwoBoneChain = {
  root: TransformNode; // armature root (any ancestor with unit, non-mirrored scale below it)
  upper: TransformNode;
  lower: TransformNode;
  end: TransformNode;
  /** socket node that must land on the target (child of `end`), or `end` itself */
  effector: TransformNode;
};

const rel = (node: TransformNode, rootInv: Matrix) =>
  node.computeWorldMatrix(true).multiply(rootInv);

function setRel(node: TransformNode, desiredRel: Matrix, rootInv: Matrix) {
  const parent = node.parent as TransformNode | null;
  const parentRel = parent ? rel(parent, rootInv) : Matrix.Identity();
  const local = desiredRel.multiply(parentRel.invert());
  const s = new Vector3();
  const q = new Quaternion();
  const t = new Vector3();
  local.decompose(s, q, t);
  node.rotationQuaternion = q;
  node.computeWorldMatrix(true);
}

function rotationBetween(a: Vector3, b: Vector3) {
  const u = a.normalizeToNew();
  const v = b.normalizeToNew();
  const d = Vector3.Dot(u, v);
  if (d > 0.999999) return Quaternion.Identity();
  if (d < -0.999999) {
    let axis = Vector3.Cross(Vector3.Right(), u);
    if (axis.lengthSquared() < 1e-6) axis = Vector3.Cross(Vector3.Up(), u);
    return Quaternion.RotationAxis(axis.normalize(), Math.PI);
  }
  const axis = Vector3.Cross(u, v).normalize();
  return Quaternion.RotationAxis(axis, Math.acos(d));
}

/** Turns by `q` about the point `at`, in root space. */
function turnAbout(at: Vector3, q: Quaternion) {
  const rot = Matrix.Identity();
  q.toRotationMatrix(rot);
  return Matrix.Translation(-at.x, -at.y, -at.z)
    .multiply(rot)
    .multiply(Matrix.Translation(at.x, at.y, at.z));
}
/** Writes only the rotation of `node`, whose parent is at `parentRel`. */
function setRotation(
  node: TransformNode,
  desiredRel: Matrix,
  parentRel: Matrix,
) {
  const q = new Quaternion();
  desiredRel
    .multiply(parentRel.clone().invert())
    .decompose(new Vector3(), q, new Vector3());
  node.rotationQuaternion = q;
}

/** Rotate `node` (in root space) by quaternion `q` about its own origin. */
function rotateRel(node: TransformNode, q: Quaternion, rootInv: Matrix) {
  const m = rel(node, rootInv);
  const pos = m.getTranslation();
  const rot = Matrix.Identity();
  q.toRotationMatrix(rot);
  const toOrigin = Matrix.Translation(-pos.x, -pos.y, -pos.z);
  const back = Matrix.Translation(pos.x, pos.y, pos.z);
  setRel(node, m.multiply(toOrigin).multiply(rot).multiply(back), rootInv);
}

/** Presentation-only joint adjustment in the visible model frame, after clip evaluation. */
export function leanSeatSpine(
  model: TransformNode,
  spine: TransformNode,
  radians: number,
) {
  rotateRel(
    spine,
    Quaternion.RotationAxis(Vector3.Right(), radians),
    model.computeWorldMatrix(true).clone().invert(),
  );
}

/**
 * Move the chain so `effector` reaches `targetWorld` (position and orientation). The elbow keeps
 * its current bend plane by default. A verified operator hand may supply its measured root-space
 * pole direction; ordinary support hands and feet never supply that override.
 * Returns the remaining effector error in metres (0 when reachable).
 */
export function solveTwoBone(
  chain: TwoBoneChain,
  targetWorld: Matrix,
  matchRotation = true,
  poleDirectionRoot?: Vector3,
): number {
  if (
    poleDirectionRoot &&
    (!poleDirectionRoot.asArray().every(Number.isFinite) ||
      poleDirectionRoot.lengthSquared() < 1e-8 ||
      !Array.from(targetWorld.m).every(Number.isFinite) ||
      Math.abs(targetWorld.determinant()) < 1e-8)
  )
    throw new Error("Operator hand contact unavailable");
  const rootInv = chain.root.computeWorldMatrix(true).clone().invert();
  const target = targetWorld.multiply(rootInv);
  // A forced matrix forces everything above it, up to the station. So that
  // happens once here and once at the end; in between the joints below a turn
  // are carried along by the same turn (#877).
  chain.effector.computeWorldMatrix(true);
  const fresh = (node: TransformNode) =>
    node.getWorldMatrix().multiply(rootInv);
  const above = (node: TransformNode) =>
    node.parent ? fresh(node.parent as TransformNode) : Matrix.Identity();
  // desired end transform = target * inverse(end->effector)
  const endRel = fresh(chain.end);
  const effRel = fresh(chain.effector);
  const endToEff = effRel.multiply(endRel.clone().invert());
  const desiredEnd = endToEff.clone().invert().multiply(target);
  const upperRel = fresh(chain.upper);
  const lowerRel = fresh(chain.lower);
  const S = upperRel.getTranslation();
  const E = lowerRel.getTranslation();
  const W = endRel.getTranslation();
  const Wt = desiredEnd.getTranslation();
  const l1 = Vector3.Distance(S, E);
  const l2 = Vector3.Distance(E, W);
  const toT = Wt.subtract(S);
  const dist = Math.max(1e-4, Math.min(toT.length(), (l1 + l2) * 0.9995));
  const dir = toT.normalizeToNew();
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  let pole = poleDirectionRoot?.clone() ?? E.subtract(S);
  pole = pole.subtract(dir.scale(Vector3.Dot(pole, dir)));
  if (poleDirectionRoot && pole.lengthSquared() < 1e-8)
    throw new Error("Operator hand contact degenerate");
  if (pole.lengthSquared() < 1e-8)
    pole = new Vector3(0, 0, 1).subtract(dir.scale(dir.z));
  pole.normalize();
  const Et = S.add(dir.scale(a)).add(pole.scale(h));
  // All of these before anything turns.
  const aboveUpper = above(chain.upper),
    aboveLower = above(chain.lower),
    aboveEnd = above(chain.end);
  const first = turnAbout(S, rotationBetween(E.subtract(S), Et.subtract(S)));
  setRotation(chain.upper, upperRel.multiply(first), aboveUpper);
  const lower2 = lowerRel.multiply(first);
  const end2 = endRel.multiply(first);
  const E2 = lower2.getTranslation();
  const second = turnAbout(
    E2,
    rotationBetween(end2.getTranslation().subtract(E2), Wt.subtract(E2)),
  );
  setRotation(chain.lower, lower2.multiply(second), aboveLower.multiply(first));
  if (matchRotation) {
    const q = new Quaternion();
    desiredEnd.decompose(new Vector3(), q, new Vector3());
    const m = Matrix.Identity();
    Matrix.ComposeToRef(
      Vector3.One(),
      q,
      end2.multiply(second).getTranslation(),
      m,
    );
    setRotation(chain.end, m, aboveEnd.multiply(first).multiply(second));
  }
  const reached = rel(chain.effector, rootInv).getTranslation();
  return Vector3.Distance(reached, target.getTranslation());
}

/**
 * The six study boot styles share the same sole and cuff shape. Project
 * their bind-pose corners once into ankle, toe and shin space. Only joint
 * transforms are needed at runtime, never the animated vertex buffers.
 */
export function studyBootContact(skeleton: Skeleton) {
  const scratch = Matrix.Identity();
  const pads = (side: "L" | "R") =>
    ["foot", "toe", "shin"].map((name) => {
      const bone = skeleton.bones.find((b) => b.name === name + "." + side)!;
      const joint = bone.getTransformNode()!;
      // Wide fit dimensions in Blender's 32-unit grid enclose the narrow
      // soles as well (0.1 grid unit difference at the outer corners).
      const xs = name === "toe" ? [1.35, 5.35] : [1.05, 5.65];
      const zs =
        name === "foot"
          ? [-2.75, 2.75]
          : name === "shin"
            ? [-3.2, 3.2]
            : [-4.85, -3.3];
      const corners = xs.flatMap((x) =>
        zs.map((z) =>
          Vector3.TransformCoordinates(
            new Vector3(
              (side === "R" ? x : -x) / 32,
              name === "shin" ? 1.16 / 32 : 0,
              z / 32,
            ),
            bone.getAbsoluteInverseBindMatrix(),
          ),
        ),
      );
      return { joint, corners };
    });
  const left = pads("L"),
    right = pads("R");
  return (leg: TwoBoneChain, modelInv: Matrix) => {
    let min = Infinity;
    for (const pad of leg.end === left[0].joint ? left : right) {
      pad.joint.computeWorldMatrix(true).multiplyToRef(modelInv, scratch);
      const m = scratch.m;
      for (const p of pad.corners)
        min = Math.min(min, p.x * m[1] + p.y * m[5] + p.z * m[9] + m[13]);
    }
    return min;
  };
}

/**
 * Presentation-only foot planting on a flat deck (the body model's y = 0 plane), run after the
 * animations every frame:
 * - ground clamp: an ankle never drops below its rest height, so soles never sink into the deck;
 * - stance lock: when a foot comes down (the lower foot, within `stanceBand` of the ground) its
 *   position is pinned in the parent (ship) frame, and a two-bone solve (thigh -> shin -> foot, knee
 *   in its animated bend plane, animated foot rotation kept) holds it there while the body moves on.
 *   The lock releases when the animated foot lifts (blended out over `releaseSeconds`) or drifts
 *   more than `maxDrift` (turns, speed changes), so residual stride error never becomes a stretch.
 */
export type FootPlantingOptions = {
  restAnkle: number;
  soleHeight?: (leg: TwoBoneChain, modelInverse: Matrix) => number | undefined;
  stanceBand?: number;
  maxDrift?: number;
  releaseSeconds?: number;
};

type FootState = {
  lock?: Vector3;
  weight: number;
  from?: Vector3;
  contact?: Vector3;
  origin?: Vector3;
};
type DeckTransfer = "walk" | "run" | "stop";
// The two authored forward clips begin on opposite support legs. Hold each
// planted boot, then ease into its swing over a short toe-off arc (seconds, m).
const toeOff = {
  walk: [
    { hold: 0.072, end: 0.13, lift: 0.04 },
    { hold: 0, end: 0.087, lift: 0.04 },
  ],
  run: [
    { hold: 0, end: 0.109, lift: 0.056 },
    { hold: 0.032, end: 0.132, lift: 0.08 },
  ],
  stop: [
    { hold: 0.028, end: 0.109, lift: 0.034 },
    { hold: 0.092, end: 0.179, lift: 0.034 },
  ],
};

export function createFootPlanting(
  model: TransformNode,
  frame: TransformNode,
  legs: TwoBoneChain[],
  options: FootPlantingOptions,
) {
  const band = options.stanceBand ?? 0.012;
  const maxDrift = options.maxDrift ?? 0.12;
  // Release within 0.25 m at deck walking speed so a swinging leg can reach its target.
  const release = options.releaseSeconds ?? 0.25 / WALK_SPEED_MPS;
  const feet: FootState[] = legs.map(() => ({ weight: 0 }));
  let maxSlip = 0;
  let transfer: DeckTransfer | undefined,
    elapsed = 0;
  let support = 0;
  const reset = (next?: DeckTransfer) => {
    maxSlip = 0;
    transfer = next;
    support = next === "stop" ? feet.findIndex((f) => !!f.contact) : -1;
    elapsed = 0;
    for (const f of feet) {
      f.origin = next ? f.contact : undefined;
      f.contact = undefined;
      f.lock = undefined;
      f.from = undefined;
      f.weight = 0;
    }
  };
  return {
    get inContact() {
      return feet.some((foot) => foot.contact !== undefined);
    },
    /** Largest remaining planted-foot error (m) in the last frame (diagnostics). */
    get error() {
      return maxSlip;
    },
    reset,
    step(dt: number, plant = true, trackContact = false) {
      if (transfer) {
        elapsed += dt;
        if (elapsed >= 0.2) transfer = undefined;
      }
      maxSlip = 0;
      // animated locals are fresh, cached world matrices may not be: recompute top-down
      for (const leg of legs) {
        const chain: TransformNode[] = [];
        for (
          let n: TransformNode | null = leg.end;
          n;
          n = n.parent as TransformNode | null
        )
          chain.unshift(n);
        for (const n of chain) n.computeWorldMatrix(true);
      }
      const modelInv = model.computeWorldMatrix(true).clone().invert();
      const frameWorld = frame.computeWorldMatrix(true);
      const frameInv = frameWorld.clone().invert();
      const heights = legs.map(
        (leg) =>
          Vector3.TransformCoordinates(
            leg.end.computeWorldMatrix(true).getTranslation(),
            modelInv,
          ).y,
      );
      legs.forEach((leg, i) => {
        const state = feet[i];
        const endWorld = leg.end.computeWorldMatrix(true).clone();
        const animated = endWorld.getTranslation();
        const animatedModel = Vector3.TransformCoordinates(animated, modelInv);
        const lowest = heights.every(
          (h, j) => j === i || heights[i] <= h + 1e-4,
        );
        const planted =
          plant && lowest && animatedModel.y < options.restAnkle + band;
        // ground clamp target (model frame) -> world
        const clamped = animatedModel.clone();
        clamped.y = Math.max(clamped.y, options.restAnkle);
        const sole =
          animatedModel.y < options.restAnkle + 0.1
            ? options.soleHeight?.(leg, modelInv)
            : undefined;
        if (sole !== undefined) {
          clamped.y = Math.max(clamped.y, animatedModel.y - sole);
        }
        let target = Vector3.TransformCoordinates(
          clamped,
          model.getWorldMatrix(),
        );
        const here = Vector3.TransformCoordinates(target, frameInv);
        // A stop can begin in mid-air. Catch the first touchdown rather than
        // dragging a stale anchor from the previous stride across the deck.
        if (
          transfer === "stop" &&
          !state.origin &&
          elapsed < 0.105 &&
          clamped.y < options.restAnkle + 0.023
        ) {
          state.origin = here.clone();
          if (support < 0) support = i;
        }
        if (transfer && state.origin) {
          const stop = transfer === "stop";
          const schedule = stop ? (i === support ? 1 : 0) : i;
          const { hold, end, lift } = toeOff[transfer][schedule];
          const phase = Math.min(
            1,
            Math.max(0, (elapsed - hold) / (end - hold)),
          );
          const distance = Vector3.Distance(state.origin, here);
          // Reject relocations even during the short release. A swinging
          // foot may move faster than the body relative to the deck.
          if (phase >= 1 || distance > (stop ? 0.4 : elapsed * 8 + 0.24))
            state.origin = undefined;
          else {
            const release = blendProgress(phase, 1);
            const height = stop ? lift * Math.min(1, distance / 0.09) : lift;
            clamped.y += height * Math.sin(Math.PI * phase);
            const at = Vector3.TransformCoordinates(state.origin, frameWorld);
            const pinned = Vector3.TransformCoordinates(at, modelInv);
            pinned.y = clamped.y;
            Vector3.LerpToRef(pinned, clamped, release, clamped);
            Vector3.TransformCoordinatesToRef(
              clamped,
              model.getWorldMatrix(),
              target,
            );
            Vector3.TransformCoordinatesToRef(target, frameInv, here);
          }
        }
        const previousPin = state.lock ?? state.from;
        // A warp or excessive animated drift invalidates even an airborne pin that is still
        // blending out. Otherwise the release can pull the leg toward a pre-relocation anchor.
        if (previousPin && Vector3.Distance(previousPin, here) > maxDrift) {
          state.lock = state.from = undefined;
          state.weight = 0;
        }
        if (planted) {
          state.lock ??= here;
          state.weight = 1;
          state.from = undefined;
        } else if (state.lock) {
          state.from ??= state.lock;
          state.weight = Math.max(0, state.weight - dt / release);
          if (state.weight === 0) state.lock = state.from = undefined;
        }
        const pin = state.lock ?? state.from;
        if (pin && state.weight > 0) {
          const pinned = Vector3.TransformCoordinates(pin, frameWorld);
          // keep the animated / clamped height; pin only the ground-plane position
          const pinnedModel = Vector3.TransformCoordinates(pinned, modelInv);
          pinnedModel.y = clamped.y;
          const pinWorld = Vector3.TransformCoordinates(
            pinnedModel,
            model.getWorldMatrix(),
          );
          target = Vector3.Lerp(target, pinWorld, state.weight);
        }
        if (Vector3.Distance(target, animated) < 1e-4) {
          state.contact =
            trackContact && clamped.y < options.restAnkle + 0.043
              ? here
              : undefined;
          return;
        }
        const goal = endWorld.clone();
        goal.setTranslation(target);
        let error = solveTwoBone(leg, goal);
        // A deeply bent knee can roll the rigid front of the boot cuff below
        // the sole. Only that contact needs one bounded correction.
        if (options.soleHeight && sole !== undefined) {
          const residual = options.soleHeight(leg, modelInv);
          if (residual !== undefined && residual < -0.001) {
            const final = Vector3.TransformCoordinates(target, modelInv);
            final.y -= residual;
            goal.setTranslation(
              Vector3.TransformCoordinates(final, model.getWorldMatrix()),
            );
            error = solveTwoBone(leg, goal);
          }
        }
        if (trackContact) {
          // Transfer the actual contact, including the boot-cuff correction,
          // never an unreachable request from the preceding frame.
          leg.end.getWorldMatrix().getTranslationToRef(target);
          Vector3.TransformCoordinatesToRef(target, modelInv, clamped);
          Vector3.TransformCoordinatesToRef(target, frameInv, here);
          state.contact =
            clamped.y < options.restAnkle + 0.043 ? here : undefined;
          if (state.origin && error > 0.003 && state.contact)
            state.origin = state.contact;
        }
        maxSlip = Math.max(maxSlip, error);
      });
    },
  };
}

const shoulderAt = new Vector3(),
  elbowAt = new Vector3(),
  wristAt = new Vector3(),
  wristGoal = new Matrix(),
  gripInverse = new Matrix();
/**
 * Slides a hand's goal along a direction, in the world, just far enough for a short arm to reach it,
 * and no further than `most` metres. A hand does the same on a fore-end that is too far away.
 */
export function slideWithinReach(
  chain: TwoBoneChain,
  goal: Matrix,
  along: Vector3,
  most: number,
) {
  chain.upper.computeWorldMatrix(true).getTranslationToRef(shoulderAt);
  chain.lower.computeWorldMatrix(true).getTranslationToRef(elbowAt);
  const end = chain.end.computeWorldMatrix(true);
  end.getTranslationToRef(wristAt);
  const reach =
    (Vector3.Distance(shoulderAt, elbowAt) +
      Vector3.Distance(elbowAt, wristAt)) *
    0.9995;
  // Where the wrist would be with the hand on its goal.
  chain.effector.computeWorldMatrix(true).invertToRef(gripInverse);
  end.multiplyToRef(gripInverse, wristGoal);
  wristGoal.multiplyToRef(goal, wristGoal);
  wristGoal.getTranslationToRef(wristAt);
  wristAt.subtractInPlace(shoulderAt);
  const over = wristAt.lengthSquared() - reach * reach;
  if (over <= 0) return 0;
  const near = -Vector3.Dot(wristAt, along);
  const slid = Math.min(
    most,
    Math.max(0, near - Math.sqrt(Math.max(0, near * near - over))),
  );
  goal.addAtIndex(12, along.x * slid);
  goal.addAtIndex(13, along.y * slid);
  goal.addAtIndex(14, along.z * slid);
  return slid;
}
