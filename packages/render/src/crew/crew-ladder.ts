import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { solveTwoBone, type TwoBoneChain } from "./voxel-ik";

/** A body on a ladder. The owner puts it at its height; hands and feet follow from that alone. */
export type VoxelCrewLadder = {
  /** Metres of the soles over the foot of the ladder. */
  up: number;
  /** Metres from the middle of the body to the rungs. */
  ahead: number;
  /** 0 to 1: how far it has the ladder in its hands. */
  grip: number;
};

/** The rungs of the caged ladder (scripts/art_library/station_furnish/gantry.py), metres. */
export const RUNG_M = 0.32;
const RUNGS = 9,
  RUNG_HALF_M = 0.032,
  /** Above its last rung the hands have its two rails. */
  RAIL_OUT_M = 0.3,
  HAND_OUT_M = 0.17,
  FOOT_OUT_M = 0.1,
  /** Ankle over the sole, palm over the rung, ankle to ball. */
  ANKLE_M = 0.085,
  PALM_M = 0.03,
  TOES_M = 0.1,
  /** Where the hands hold, over the soles, on the average. */
  REACH_M = 1.1;
const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
/** The rung that a hand or foot is at, or on the way to: half of each rung's height it rests, half it moves. */
export function ladderStep(up: number, late: number) {
  const at = up / RUNG_M + late,
    rung = Math.floor(at),
    go = Math.max(0, (at - rung) * 2 - 1);
  return { rung: rung + smooth(go), lift: Math.sin(Math.PI * go) };
}

/** Puts hands and feet of a body on the rungs before it. Presentation only. */
export function createCrewLadder(
  root: TransformNode,
  visual: TransformNode,
  legs: { R: TwoBoneChain; L: TwoBoneChain },
  arms: { R: TwoBoneChain; L: TwoBoneChain },
) {
  let moved = false;
  const one = Vector3.One(),
    at = new Vector3(),
    knee = new Vector3(),
    turn = new Quaternion(),
    inverse = new Matrix(),
    goal = new Matrix(),
    mixed = new Matrix(),
    flat = { R: new Quaternion(), L: new Quaternion() };
  root.computeWorldMatrix(true).invertToRef(inverse);
  for (const side of ["R", "L"] as const)
    legs[side].end
      .computeWorldMatrix(true)
      .multiply(inverse)
      .decompose(undefined, flat[side]);
  const reach = (chain: TwoBoneChain, weight: number, pole?: Vector3) => {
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
    /** `free`: the hands that hold nothing else. */
    step(
      ladder: VoxelCrewLadder | undefined,
      free: { R: boolean; L: boolean } = { R: true, L: true },
    ) {
      if (moved) {
        visual.position.setAll(0);
        moved = false;
      }
      if (!ladder || ladder.grip < 0.01) return;
      const { up, ahead } = ladder,
        w = smooth(ladder.grip);
      // It hangs a little lower than it stands, and comes up as a foot pushes.
      const push = Math.sin((up / RUNG_M) * 4 * Math.PI);
      visual.position.set(0, (-0.05 + push * 0.012) * w, 0);
      moved = true;
      root.computeWorldMatrix(true);
      visual.computeWorldMatrix(true);
      // Knees to the sides of the ladder, so that they do not go through its rungs.
      for (const side of ["R", "L"] as const) {
        const sign = side === "R" ? 1 : -1,
          foot = ladderStep(up + 0.08, side === "R" ? 0 : 0.5);
        Vector3.TransformNormalToRef(
          at.set(sign * 0.75, 0.25, -1),
          root.getWorldMatrix(),
          knee,
        );
        Vector3.TransformNormalToRef(
          knee,
          legs[side].root.computeWorldMatrix(true).invertToRef(goal),
          knee,
        );
        turn.copyFrom(flat[side]);
        at.set(
          sign * FOOT_OUT_M,
          Math.max(0, foot.rung * RUNG_M + (foot.rung > 0 ? RUNG_HALF_M : 0)) -
            up +
            ANKLE_M +
            foot.lift * 0.03,
          TOES_M - ahead + foot.lift * 0.07,
        );
        reach(legs[side], w, knee);
      }
      for (const side of ["R", "L"] as const) {
        if (!free[side]) continue;
        const sign = side === "R" ? 1 : -1,
          // Hand and foot of opposite sides go together.
          hand = ladderStep(up + REACH_M, side === "R" ? 0.5 : 0),
          past = Math.min(1, Math.max(0, hand.rung - RUNGS));
        palm(sign);
        at.set(
          sign * (HAND_OUT_M + (RAIL_OUT_M - HAND_OUT_M) * past),
          hand.rung * RUNG_M + RUNG_HALF_M + PALM_M - up + hand.lift * 0.05,
          0.02 - ahead + hand.lift * 0.08,
        );
        reach(arms[side], w);
      }
    },
  };
  /** Palm down, fingers ahead over the rung. */
  function palm(side: number) {
    const back = new Vector3(-side * 0.1, 0.25, 1).normalize(),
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
