import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { blendProgress } from "./animation";

/**
 * The short way a weapon takes between the hand and where it is carried. Presentation only: a shot
 * never waits for it and the muzzle is always where the hand has it.
 *
 * Poses are in the chest's rest frame, rig metres: +X right, +Y up, +Z behind the spine.
 */
const VOX = 1 / 32;
/** Seconds to come up with the arms, and to be put away. */
export const DRAW_S = 0.24,
  STOW_S = 0.38;
/** Once a shot has been fired, the rest of the way takes no longer than this. */
const SHOT_S = 0.032;
/** A drawn weapon keeps closer to the body than one that is put away. */
const CLOSE = 0.7;
/** The hand lets go of a weapon that is put away between these shares of the way. */
const LET_GO = [0.36, 0.62] as const;

export type CarriedAt = "back" | "hip.R" | "hip.L";
const v = (x: number, y: number, z: number) =>
  new Vector3(x * VOX, y * VOX, z * VOX);
/** How the way leaves the hand, and from where it comes in to its place on the body: round the
 * outside of the right arm to the back, along the leg to the right thigh, past the belt to the left. */
const WAYS: Record<CarriedAt, { hand: Vector3; body: Vector3 }> = {
  back: { hand: v(23, -4, 12), body: v(12, 2, 11) },
  "hip.R": { hand: v(5, -4, 5), body: v(5, 7, -3) },
  "hip.L": { hand: v(-4, -7, 1), body: v(0, 6, -9) },
};
/** Half way to the back the barrel hangs down beside the body. */
const BESIDE = Quaternion.RotationAxis(
  new Vector3(1, 0, 0),
  (-68 * Math.PI) / 180,
);

export function createGunTravel() {
  const from = { at: new Vector3(), turn: new Quaternion() },
    to = { at: new Vector3(), turn: new Quaternion() };
  const at = new Vector3(),
    turn = new Quaternion(),
    half = new Quaternion(),
    scale = new Vector3(1, 1, 1),
    shown = new Matrix();
  let place: CarriedAt = "back",
    drawing = false,
    lasts = 0,
    since = 0;
  const share = () => (lasts > 0 ? Math.min(1, since / lasts) : 1);
  return {
    get active() {
      return since < lasts;
    },
    get drawing() {
      return drawing && since < lasts;
    },
    /** Set out from where the weapon is shown now. */
    begin(now: Matrix, where: CarriedAt, draw: boolean) {
      now.decompose(undefined, from.turn, from.at);
      place = where;
      drawing = draw;
      lasts = draw ? DRAW_S : STOW_S;
      since = 0;
    },
    step(dt: number) {
      since += Math.max(0, dt);
    },
    hurry() {
      if (since < lasts - SHOT_S) {
        now(share()).decompose(undefined, from.turn, from.at);
        lasts = SHOT_S;
        since = 0;
      }
    },
    end() {
      since = lasts;
    },
    /** Where the weapon is on its way to `goal`, which may still move. */
    pose(goal: Matrix) {
      goal.decompose(undefined, to.turn, to.at);
      return now(share());
    },
    /** How much of a weapon being put away the hand still holds. */
    get grip() {
      return drawing || since >= lasts
        ? 0
        : 1 - blendProgress(share() - LET_GO[0], LET_GO[1] - LET_GO[0]);
    },
  };
  function now(t: number) {
    // Quick off its place when drawn, and gentle onto it when put away.
    const p = blendProgress(t, 1),
      q = 1 - p;
    const way = WAYS[place];
    const [a, b] = drawing ? [way.body, way.hand] : [way.hand, way.body];
    const near = drawing ? CLOSE : 1;
    const w0 = q * q * q,
      w1 = 3 * q * q * p,
      w2 = 3 * q * p * p,
      w3 = p * p * p;
    for (const k of ["x", "y", "z"] as const)
      at[k] =
        w0 * from.at[k] +
        w1 * (from.at[k] + a[k] * near) +
        w2 * (to.at[k] + b[k] * near) +
        w3 * to.at[k];
    if (place === "back") {
      Quaternion.SlerpToRef(from.turn, BESIDE, p, turn);
      Quaternion.SlerpToRef(BESIDE, to.turn, p, half);
      Quaternion.SlerpToRef(turn, half, p, turn);
    } else Quaternion.SlerpToRef(from.turn, to.turn, p, turn);
    return Matrix.ComposeToRef(scale, turn, at, shown);
  }
}
