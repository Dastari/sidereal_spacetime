import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  vaultAlong,
  vaultCurve,
  vaultLengthM,
  vaultSeconds,
  vaultSteps,
  vaultSwings,
  type Vault,
} from "@sidereal/sim/vault";
import {
  leanSeatSpine as lean,
  solveTwoBone,
  type TwoBoneChain,
} from "./voxel-ik";

/** A vault being shown: the way over, and how long ago it began. The owner moves the body along. */
export type VoxelCrewVault = { over: Vault; seconds: number };

type Curve = (u: number) => number;
/** Along the way over, height, distance out to its own side, and how far the toes point down. */
type Limb = { along: Curve; up: Curve; out: Curve; tip: Curve };
type Moves = {
  /** The hips: height, and how far ahead of the body's own place. */
  hips: Curve;
  lead: Curve;
  /** Turns of the whole body: over forward, and over to its left. */
  pitch: Curve;
  roll: Curve;
  feet: Record<"R" | "L", Limb>;
  /** Hands that are led; `on` is how firmly. */
  hands: Partial<
    Record<"R" | "L", { along: Curve; up: Curve; out: number; on: Curve }>
  >;
  /** Where the knees point: ahead and up. */
  knees: [ahead: number, up: number];
};

/** Ankle over the sole, and grip over the palm, metres. */
const ANKLE = 0.085,
  PALM = 0.045,
  /** From the ankle to the ball of the foot. */
  TOES = 0.13;
/** Goods on a belt reach this far above its rails, less the sole that is over the ankle's way. */
const GOODS_M = 0.15;
/** Seconds to go from the clip into the vault and back into the clip. */
const BLEND_S = 0.1;
const ACROSS = Vector3.Right();
const c = vaultCurve;
const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/** Both hands on the edge, up onto the top in a crouch, and down on the other side. */
function climb(v: Vault): Moves {
  const h = v.heightM,
    length = vaultLengthM(v),
    deep = v.highFarM - v.highNearM,
    top = v.highNearM + Math.min(0.42, deep / 2),
    // Sloping sides and rounded edges: the palms are flat a little further in.
    grip = v.highNearM + Math.min(0.2, deep * 0.28);
  const foot = (late: number, side: number): Limb => ({
    along: c([
      [0, 0.02 + late * 2],
      [0.26 + late, 0.02 + late * 2],
      [0.35 + late, v.nearM - 0.2],
      [0.44 + late, top + side * 0.04],
      [0.6 + late, top + side * 0.04],
      [0.71 + late, v.farM + 0.12],
      // Set down as a body stands: the left foot a little ahead.
      [0.87 + late, length - side * 0.05],
      [1, length - side * 0.05],
    ]),
    up: c([
      [0, ANKLE],
      [0.24 + late, ANKLE],
      [0.36 + late, h + ANKLE + 0.08],
      [0.44 + late, h + ANKLE],
      [0.6 + late, h + ANKLE],
      [0.66 + late, h + ANKLE + 0.06],
      [0.72 + late, h + ANKLE - 0.02],
      [0.87 + late, ANKLE],
      [1, ANKLE],
    ]),
    out: c([
      [0, 0.1],
      [0.38, 0.17],
      [0.7, 0.15],
      [1, 0.1],
    ]),
    tip: c([
      [0, 0],
      [0.24 + late, 0.1],
      [0.32 + late, 0.6],
      [0.44 + late, 0],
      [0.64 + late, 0],
      [0.76 + late, 0.35],
      [0.86 + late, 0],
      [1, 0],
    ]),
  });
  const on = c([
    [0, 0],
    [0.16, 1],
    [0.42, 1],
    [0.56, 0],
    [1, 0],
  ]);
  // Up in front of the obstacle first, then onto its edge.
  const hold = {
    along: c([
      [0, v.nearM - 0.16],
      [0.11, v.nearM - 0.13],
      [0.18, grip],
      [1, grip],
    ]),
    up: c([
      [0, h],
      [0.11, h + 0.13],
      [0.18, h + PALM],
      [1, h + PALM],
    ]),
    out: 0.24,
    on,
  };
  return {
    hips: c([
      [0, 0.5],
      [0.16, 0.39],
      [0.36, h + 0.14],
      [0.5, h + 0.31],
      [0.65, h + 0.31],
      [0.75, h + 0.13],
      [0.85, h * 0.45 + 0.2],
      [0.93, 0.38],
      [1, 0.5],
    ]),
    lead: c([
      [0, 0],
      [0.16, -0.17],
      [0.27, -0.14],
      [0.38, -0.06],
      [0.55, -0.08],
      [0.73, 0.12],
      [0.88, 0],
      [1, 0],
    ]),
    pitch: c([
      [0, 0.05],
      [0.16, 0.05],
      [0.26, 0.12],
      [0.38, 0.75],
      [0.5, 0.5],
      [0.64, 0.45],
      [0.86, 0.35],
      [1, 0],
    ]),
    roll: () => 0,
    feet: { R: foot(0, 1), L: foot(0.04, -1) },
    hands: { R: hold, L: hold },
    knees: [1, 0.4],
  };
}

/** Up on both hands, one step across the top, and down running out. */
function stride(v: Vault): Moves {
  const h = v.heightM,
    length = vaultLengthM(v),
    first = v.highNearM + 0.22,
    second = Math.max(first + 0.15, v.highFarM - 0.2),
    base = climb(v),
    top = h + ANKLE;
  return {
    ...base,
    hips: c([
      [0, 0.5],
      [0.15, 0.4],
      [0.33, h + 0.2],
      [0.48, h + 0.4],
      [0.6, h + 0.42],
      [0.74, h + 0.2],
      [0.88, 0.45],
      [1, 0.5],
    ]),
    lead: c([
      [0, 0],
      [0.15, -0.15],
      [0.3, -0.08],
      [0.5, 0],
      [0.88, -0.02],
      [1, 0],
    ]),
    pitch: c([
      [0, 0.05],
      [0.15, 0.08],
      [0.3, 0.65],
      [0.46, 0.4],
      [0.62, 0.2],
      [0.86, 0.3],
      [1, 0],
    ]),
    feet: {
      R: {
        ...base.feet.R,
        along: c([
          [0, 0.02],
          [0.18, 0.02],
          [0.28, v.nearM - 0.16],
          [0.38, first],
          [0.55, first],
          [0.68, second + 0.15],
          [0.77, v.farM + 0.16],
          [0.88, length - 0.05],
          [1, length - 0.05],
        ]),
        up: c([
          [0, ANKLE],
          [0.14, ANKLE],
          [0.3, top + 0.08],
          [0.38, top],
          [0.55, top],
          [0.64, top + 0.12],
          [0.77, top - 0.05],
          [0.88, ANKLE],
          [1, ANKLE],
        ]),
        tip: c([
          [0, 0],
          [0.16, 0.1],
          [0.26, 0.5],
          [0.38, 0],
          [0.5, 0],
          [0.6, 0.5],
          [0.8, 0.1],
          [0.88, 0],
          [1, 0],
        ]),
      },
      L: {
        ...base.feet.L,
        along: c([
          [0, 0.02],
          [0.27, 0.02],
          [0.37, v.nearM - 0.16],
          [0.52, second],
          [0.68, second],
          [0.79, v.farM + 0.14],
          [0.91, length + 0.05],
          [1, length + 0.05],
        ]),
        up: c([
          [0, ANKLE],
          [0.25, ANKLE],
          [0.38, top + 0.1],
          [0.52, top],
          [0.67, top],
          [0.73, top + 0.04],
          [0.8, top * 0.75],
          [0.91, ANKLE],
          [1, ANKLE],
        ]),
        tip: c([
          [0, 0],
          [0.25, 0.2],
          [0.34, 0.6],
          [0.5, 0],
          [0.62, 0],
          [0.72, 0.6],
          [0.94, 0],
          [1, 0],
        ]),
      },
    },
  };
}

/**
 * Off one foot, over on one hand with the legs out to the side, and running on. The same without a
 * run goes over what is too thin to stand on; its curves are over the way then, not over the time.
 */
function leap(v: Vault): Moves {
  const runs = v.quick,
    thick = v.highFarM - v.highNearM,
    // Behind a mere rail lies what a belt carries: low until the hand is on the rail, then higher.
    rail = thick < 0.15 && v.farM - v.nearM > thick + 0.3,
    h = v.heightM + (rail ? GOODS_M : 0),
    length = vaultLengthM(v),
    // Up before the chest reaches the obstacle, and not down until the back has left it.
    a = Math.max(0.12, (v.nearM - 0.3) / length),
    b = Math.min(0.88, (v.farM + 0.14) / length),
    mid = (a + b) / 2,
    /** The second foot is down here. */
    land = b + (1 - b) * 0.8,
    centre = (v.nearM + v.farM) / 2,
    grip = (v.highNearM + v.highFarM) / 2,
    push = v.nearM - Math.min(0.36, v.nearM * 0.6);
  /** A hand stays before the obstacle until it is above it. */
  const clear = (u: number) =>
    v.nearM - 0.14 + Math.max(0, u - a * 0.7) * length * 4;
  return {
    hips: c([
      [0, 0.5],
      [a * 0.55, 0.45],
      [a, rail ? v.heightM + 0.06 : h + 0.12],
      [mid, h + 0.31],
      [b, h + 0.16],
      [b + (1 - b) * 0.7, 0.42],
      [1, 0.47],
    ]),
    lead: c([
      [0, runs ? 0.02 : 0],
      [a, runs ? -0.02 : -0.12],
      // Carry the pack past the far edge before dropping into the landing crouch.
      [b, 0.25],
      [b + (1 - b) * 0.7, runs ? 0 : 0.12],
      [1, 0],
    ]),
    pitch: c([
      [0, runs ? 0.15 : 0],
      [a * 0.6, runs ? 0.3 : 0.05],
      [a, runs ? 0.4 : 0.2],
      [mid, 0.5],
      [b, 0.5],
      [1, runs ? 0.15 : 0],
    ]),
    roll: c([
      [0, 0],
      [a * 0.5, 0.05],
      ...(rail ? ([[a, runs ? 0.75 : 0.6]] as [number, number][]) : []),
      [mid, 0.85],
      [b, 0.5],
      [1, 0],
    ]),
    feet: {
      // The outer leg swings up first and lands first.
      R: {
        along: c([
          [0, runs ? -0.25 : 0.02],
          [a * 0.5, push * 0.6],
          [a, v.nearM - 0.22],
          [mid, centre + 0.12],
          [b, v.farM + 0.24],
          [b + (1 - b) * 0.6, length + (runs ? 0.02 : -0.05)],
          [1, length + (runs ? 0.02 : -0.05)],
        ]),
        up: c([
          [0, ANKLE + (runs ? 0.12 : 0)],
          [a * 0.5, ANKLE + 0.2],
          [a, h + 0.16],
          [mid, h + 0.26],
          [b, h + 0.02],
          [b + (1 - b) * 0.6, ANKLE],
          [1, ANKLE],
        ]),
        out: c([
          [0, 0.09],
          [a * 0.6, 0.12],
          [mid, 0.52],
          [b, 0.3],
          [1, 0.08],
        ]),
        tip: c([
          [0, runs ? 0.3 : 0],
          [a, 0],
          [mid, 0.2],
          [b, 0.1],
          [1, 0],
        ]),
      },
      L: {
        along: c([
          [0, runs ? push : Math.min(0.02, push)],
          [a * 0.75, push],
          [a, v.nearM - 0.34],
          [mid, centre - 0.1],
          [b, v.farM + 0.04],
          ...(runs ? [] : ([[land, length + 0.05]] as [number, number][])),
          [1, length + (runs ? 0.3 : 0.05)],
        ]),
        up: c([
          [0, ANKLE],
          [a * 0.75, ANKLE],
          [a, h * 0.7],
          [mid, h + 0.17],
          [b, h + 0.15],
          ...(runs ? [] : ([[land, ANKLE]] as [number, number][])),
          [1, ANKLE + (runs ? 0.05 : 0)],
        ]),
        out: c([
          [0, 0.09],
          [a * 0.75, 0.05],
          [mid, -0.3],
          [b, -0.2],
          [1, 0.08],
        ]),
        tip: c([
          [0, 0],
          [a * 0.75, 0.5],
          [mid, 0.4],
          [b, 0.3],
          [1, runs ? -0.1 : 0],
        ]),
      },
    },
    hands: {
      L: {
        along: (u) => Math.min(grip - (runs ? 0.1 : 0), clear(u)),
        up: c([
          [0, v.heightM + 0.2],
          [a, v.heightM + 0.14],
          [a + (mid - a) * (rail ? 0.2 : 0.5), v.heightM + PALM],
          [1, v.heightM + PALM],
        ]),
        out: 0.2,
        on: c([
          [0, 0],
          [a * 0.6, 0.9],
          [a + (mid - a) * (rail ? 0.2 : 0.5), 1],
          [mid + (b - mid) * 0.35, 1],
          [b, 0],
          [1, 0],
        ]),
      },
      // The other arm is held up and out for balance.
      R: {
        along: (u) => Math.min(length * u + 0.22, clear(u)),
        up: () => v.heightM + 0.42,
        out: 0.36,
        on: c([
          [0, 0],
          [a * 0.5, 0.85],
          [mid, 0.85],
          [b, 0.4],
          [1, 0],
        ]),
      },
    },
    knees: [1, 0.7],
  };
}

/** Shows a body going over an obstacle. Presentation only: the owner moves the body's place. */
export function createCrewVault(
  root: TransformNode,
  visual: TransformNode,
  joints: ReadonlyMap<string, TransformNode>,
  legs: { R: TwoBoneChain; L: TwoBoneChain },
  arms: { R: TwoBoneChain; L: TwoBoneChain },
) {
  const pelvis = joints.get("pelvis")!,
    neck = joints.get("neck")!,
    head = joints.get("head")!;
  let shown: Vault | undefined,
    moves: Moves | undefined,
    moved = false;
  const turn = new Quaternion(),
    one = Vector3.One(),
    at = new Vector3(),
    knee = new Vector3(),
    inverse = new Matrix(),
    goal = new Matrix(),
    mixed = new Matrix();
  /** How the foot joints are turned when the feet stand flat, from the pose the body is built in. */
  const flat = { R: new Quaternion(), L: new Quaternion() };
  root.computeWorldMatrix(true).invertToRef(inverse);
  for (const side of ["R", "L"] as const)
    legs[side].end
      .computeWorldMatrix(true)
      .multiply(inverse)
      .decompose(undefined, flat[side]);
  const reach = (
    chain: TwoBoneChain,
    weight: number,
    x: number,
    y: number,
    z: number,
    pole?: Vector3,
  ) => {
    at.set(x, y, z);
    Matrix.ComposeToRef(one, turn, at, goal);
    goal.multiplyToRef(root.getWorldMatrix(), goal);
    if (weight < 1) {
      Matrix.DecomposeLerpToRef(
        chain.effector.computeWorldMatrix(true),
        goal,
        weight,
        mixed,
      );
      solveTwoBone(chain, mixed, true, pole);
    } else solveTwoBone(chain, goal, true, pole);
  };
  return {
    /** Over the hips and into place, before anything else is put on the body. */
    step(vault: VoxelCrewVault | undefined) {
      if (moved) {
        visual.position.setAll(0);
        visual.rotationQuaternion?.copyFromFloats(0, 0, 0, 1);
        moved = false;
      }
      if (!vault) {
        shown = moves = undefined;
        return;
      }
      if (vault.over !== shown || !moves) {
        shown = vault.over;
        moves =
          shown.quick || vaultSwings(shown)
            ? leap(shown)
            : vaultSteps(shown)
              ? stride(shown)
              : climb(shown);
      }
      const whole = vaultSeconds(shown),
        t = Math.min(whole, Math.max(0, vault.seconds)),
        s = vaultAlong(shown, t / whole),
        // How far it is into its moves: by the way, or by the clock where it waits on the top.
        u = vaultSwings(shown) ? s / vaultLengthM(shown) : t / whole,
        w = smooth(t / BLEND_S) * smooth((whole - t) / BLEND_S);
      // ------------------------------------------------ the body, turned about its hips
      visual.rotationQuaternion ??= new Quaternion();
      root.computeWorldMatrix(true).invertToRef(inverse);
      visual.computeWorldMatrix(true);
      const hips = Vector3.TransformCoordinates(
        pelvis.computeWorldMatrix(true).getTranslation(),
        inverse,
      );
      Quaternion.RotationYawPitchRollToRef(
        0,
        -moves.pitch(u) * w,
        moves.roll(u) * w,
        turn,
      );
      visual.rotationQuaternion.copyFrom(turn);
      hips.rotateByQuaternionToRef(turn, visual.position);
      visual.position.set(
        hips.x * (1 - w) - visual.position.x + hips.x * w,
        hips.y + (moves.hips(u) - hips.y) * w - visual.position.y,
        hips.z + (-moves.lead(u) - hips.z) * w - visual.position.z,
      );
      moved = true;
      visual.computeWorldMatrix(true);
      // The eyes stay on the way ahead.
      const up = moves.pitch(u) * w;
      lean(root, neck, up * 0.4);
      lean(root, head, up * 0.6);
      // ------------------------------------------------ feet and hands
      Vector3.TransformNormalToRef(
        at.set(0, moves.knees[1], -moves.knees[0]),
        root.getWorldMatrix(),
        knee,
      );
      Vector3.TransformNormalToRef(
        knee,
        legs.R.root.computeWorldMatrix(true).invertToRef(goal),
        knee,
      );
      for (const side of ["R", "L"] as const) {
        const limb = moves.feet[side],
          sign = side === "R" ? 1 : -1;
        // Flat, and pointing ahead, but for its tip.
        Quaternion.RotationAxisToRef(ACROSS, -limb.tip(u), turn);
        turn.multiplyInPlace(flat[side]);
        reach(
          legs[side],
          w,
          sign * limb.out(u),
          // On its toes the ankle is higher.
          limb.up(u) + Math.max(0, Math.sin(limb.tip(u))) * TOES,
          s - limb.along(u),
          knee,
        );
      }
      for (const side of ["R", "L"] as const) {
        const hand = moves.hands[side];
        if (!hand) continue;
        const on = hand.on(u) * w;
        if (on < 0.01) continue;
        palm(side === "R" ? 1 : -1);
        reach(
          arms[side],
          on,
          (side === "R" ? 1 : -1) * hand.out,
          hand.up(u),
          s - hand.along(u),
        );
      }
    },
    get active() {
      return moved;
    },
  };
  /** Palm down, fingers ahead and a little outward. */
  function palm(side: number) {
    const back = new Vector3(-side * 0.25, 0, 1).normalize(),
      up = new Vector3(-side, 0, 0);
    up.subtractInPlace(back.scale(Vector3.Dot(up, back))).normalize();
    Quaternion.RotationQuaternionFromAxisToRef(
      Vector3.Cross(up, back),
      up,
      back,
      turn,
    );
  }
}
