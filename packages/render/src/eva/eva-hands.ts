import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { createReach } from "../crew/crew-work";
import type { VoxelCrewEva } from "../crew/voxel-crew-clips";
import { createHands, type Hands, type Side } from "../station-people/hands";

/**
 * What the hands of a body outside hold on to, in render space: its safety line, or the hull it
 * floats beside; or what its own tractor beam goes to, out of the open hand. Presentation only:
 * nothing of it moves the body.
 */
export interface SpaceHold {
  kind: "line" | "hull" | "beam";
  /** The other end of the line, or the point of the hull at the height of the deck. */
  to: Vector3;
  /** The line is being shortened: hand over hand. */
  pulls?: boolean;
}
/** The nearest point of a hull within reach of a body that floats still, in metres of the ship
 * whose frame it is drawn in. */
export interface HullPoint {
  x: number;
  y: number;
}
export const hullHold = (
  { hull }: { hull?: HullPoint },
  ship: TransformNode,
): SpaceHold | undefined =>
  hull && {
    kind: "hull",
    to: Vector3.TransformCoordinates(
      new Vector3(hull.x, 0, -hull.y),
      ship.computeWorldMatrix(),
    ),
  };
/**
 * How a body outside is drawn. It floats flat, and rights itself for what its hands do: beside a
 * hull, at work and along its line. Then it also turns to that, unless the jets push it elsewhere.
 * `at` and the answer are in the frame of the ship.
 */
export function poseOutside<
  T extends VoxelCrewEva & { localHeading: number; hull?: HullPoint },
>(
  eva: T,
  at: Vector3,
  ship: TransformNode,
  does: {
    hold?: SpaceHold;
    work?: { at: Vector3; kind?: string };
    aims?: boolean;
  },
): T {
  if (eva.phase !== "free" || eva.cycling || does.aims) return eva;
  const { hold, work } = does,
    still = Math.max(Math.abs(eva.forward), Math.abs(eva.strafe)) < 0.05,
    pulls = hold?.kind === "line" && hold.pulls,
    to = still || pulls ? (work?.at ?? hold?.to) : undefined,
    upright = !!eva.hull || !!work || pulls || (still && hold?.kind === "beam");
  if (!upright) return eva;
  /** What is done to a thing begins with a pull on it, from as far as one reaches it. */
  const near = !!eva.hull || !!work;
  let { localHeading } = eva,
    hangs: number | undefined;
  if (to && Math.abs(eva.turn) < 0.05) {
    const there = Vector3.TransformCoordinates(
        to,
        Matrix.Invert(ship.computeWorldMatrix()),
      ),
      x = there.x - at.x,
      z = there.z - at.z;
    const far = Math.hypot(x, z),
      aside = near && still ? (ASIDE[work?.kind ?? ""] ?? 0) : 0;
    if (far > 0.1) localHeading = Math.atan2(-x, -z) + aside;
    // Armour stands out below the plates that the hands hold: the legs stay clear of it.
    if (near && still)
      hangs = Math.max(
        -GOES_M,
        Math.min(
          work ? PULLS_M : GOES_M,
          far * Math.cos(aside) - (HANGS_M[work?.kind ?? ""] ?? HANGS_M.hold),
        ),
      );
  }
  return { ...eva, upright, localHeading, hangs };
}
/** Radians a second at most: a body that takes hold or lets go swings round, it does not snap. */
const SWINGS = 5;
/** What a body outside turns by in this picture, of the angle that is missing. */
export function turnOutside(missing: number, dt: number) {
  const most = SWINGS * dt;
  return Math.max(-most, Math.min(most, missing * -Math.expm1(-dt * 16)));
}
/** Where the line is held: so far before the shoulders and below them, metres. */
const BEFORE = 0.1,
  BELOW = 0.1;
/** A hand takes hold of the line at the far end and lets go at the near one, metres from there. */
const FAR = 0.34,
  NEAR = 0.08,
  STROKE = FAR - NEAR;
/** Strokes of one hand in a second, at most: a fast line runs through the gloves. */
const FASTEST = 1.3;
/** How far a hand may miss what it holds before it lets go, metres. */
const MISS = 0.07,
  MISS_HULL = 0.12;
/** The chest of a body that hangs at a hull stays so far from what it holds, further with a tool
 * before its hand, and goes no further than the last to get there. */
const HANGS_M: Partial<Record<string, number>> & { hold: number } = {
    hold: 0.4,
    mend: 0.44,
    cut: 0.44,
  },
  GOES_M = 0.36,
  /** From here a body pulls itself to a button or a seam, as far as those can be used. */
  PULLS_M = 1.4;
/** What the right hand does lies before that shoulder, and never behind the own helmet: the body
 * turns so far to the left of it, radians. */
const ASIDE: Partial<Record<string, number>> = {
  touch: 0.5,
  mend: 0.35,
  cut: 0.35,
};

/** Where both hands are after so many strokes. A hand that goes back for more is off the line. */
export function lineHand(strokes: number) {
  const at = ((strokes % 1) + 1) % 1;
  if (at < 0.6) return { along: FAR - STROKE * (at / 0.6), off: 0 };
  const back = (at - 0.6) / 0.4;
  return {
    along: NEAR + STROKE * back * back * (3 - 2 * back),
    off: Math.sin(Math.PI * back) * 0.07,
  };
}

export function createSpaceHands(
  root: TransformNode,
  joints: ReadonlyMap<string, TransformNode>,
) {
  const right = joints.get("prop.R"),
    left = joints.get("prop.L"),
    shoulders = [joints.get("upper_arm.R"), joints.get("upper_arm.L")];
  if (!right || !left || !shoulders[0] || !shoulders[1]) return;
  const hands = createHands(root, { R: right, L: left }, 0.35),
    reach = createReach(joints);
  const inverse = new Matrix(),
    chest = new Vector3(),
    to = new Vector3(),
    held = new Vector3();
  let strokes = 0,
    length: number | undefined,
    speed = 0,
    onLine = 0;
  const middle = () =>
    Vector3.LerpToRef(
      shoulders[0]!.computeWorldMatrix(true).getTranslation(),
      shoulders[1]!.computeWorldMatrix(true).getTranslation(),
      0.5,
      chest,
    );
  const step = (
    dt: number,
    hold: SpaceHold | undefined,
    one: Side | undefined,
    still: boolean,
  ) => {
    const goal: Hands = {};
    let far: number | undefined;
    if (hold) {
      root.computeWorldMatrix(true).invertToRef(inverse);
      Vector3.TransformCoordinatesToRef(middle(), inverse, chest);
      Vector3.TransformCoordinatesToRef(hold.to, inverse, to);
      const sides = one ? [one] : (["R", "L"] as const);
      const put = (
        side: Side,
        at: Vector3,
        fingers: Vector3,
        palm: Vector3,
      ) => {
        const got = reach(side, at, inverse);
        if (
          Math.hypot(got[0] - at.x, got[1] - at.y, got[2] - at.z) <
          (hold.kind === "hull" ? MISS_HULL : MISS)
        )
          goal[side] = {
            at: got,
            fingers: [fingers.x, fingers.y, fingers.z],
            palm: [palm.x, palm.y, palm.z],
          };
      };
      if (hold.kind === "line") {
        const way = to.subtract(chest);
        far = way.length();
        way.scaleInPlace(1 / Math.max(far, 1e-3));
        // Never through the own back: it runs round the side that it leads to.
        held.copyFrom(chest).addInPlace(way.scale(BEFORE));
        held.y -= BELOW;
        held.z = Math.min(held.z, chest.z - BEFORE);
        const across = new Vector3(-way.z, 0, way.x);
        if (across.lengthSquared() < 1e-4) across.x = 1;
        across.normalize();
        for (const side of sides) {
          const s = side === "R" ? 1 : -1,
            { along, off } = hold.pulls
              ? lineHand(strokes + (s > 0 ? 0 : 0.5))
              : { along: s > 0 ? 0.24 : 0.12, off: 0 };
          put(
            side,
            held
              .add(way.scale(along))
              .addInPlace(across.scale(s * (0.02 + off * 0.5)))
              .addInPlaceFromFloats(0, off, 0),
            way.scale(0.75).addInPlaceFromFloats(0, 0.45, 0),
            across.scale(-s),
          );
        }
      } else if (hold.kind === "beam") {
        // An open hand on a stretched arm.
        const side = one ?? (to.x < chest.x - 0.1 ? "L" : "R"),
          s = side === "R" ? 1 : -1,
          way = to.subtract(chest).normalize();
        held.copyFrom(chest).addInPlace(way.scale(0.42));
        held.x += s * 0.1;
        put(side, held, new Vector3(-s * 0.2, 1, 0), way);
        held.addInPlace(way.scale(0.06));
      } else {
        // Flat against the plates, as wide as the shoulders, and a little above them.
        const way = new Vector3(to.x - chest.x, 0, to.z - chest.z),
          gap = way.length();
        if (gap > 1e-3) {
          way.scaleInPlace(1 / gap);
          const across = new Vector3(-way.z, 0, way.x);
          for (const side of sides) {
            const s = side === "R" ? 1 : -1;
            put(
              side,
              chest
                .add(way.scale(gap - 0.03))
                .addInPlace(across.scale(s * 0.15))
                .addInPlaceFromFloats(0, s > 0 ? 0.03 : -0.05, 0),
              new Vector3(-across.x * s * 0.25, 1, -across.z * s * 0.25),
              way,
            );
          }
        }
      }
    }
    if (far !== undefined && length !== undefined && dt > 0)
      speed +=
        (Math.max(0, (length - far) / dt) - speed) * (1 - Math.exp(-dt / 0.15));
    else speed = 0;
    length = far;
    if (hold?.pulls && !still)
      strokes += dt * Math.min(FASTEST, (0.6 * speed) / STROKE);
    const line = !!hold && hold.kind !== "hull" && !!(goal.R || goal.L);
    onLine = Math.min(1, Math.max(0, onLine + ((line ? 1 : -1) * dt) / 0.35));
    hands.step(dt, goal, undefined);
  };
  return {
    /** `one`: the only hand that is free. */
    step,
    get busy() {
      return hands.part("R") > 0 || hands.part("L") > 0;
    },
    guide: (side: Side) => hands.guide(side),
    /** Where the line runs through the gloves, or the beam leaves the hand, and how firmly it is held: 0 to 1. */
    grip(out: Vector3) {
      if (onLine > 0)
        Vector3.TransformCoordinatesToRef(
          held,
          root.computeWorldMatrix(true),
          out,
        );
      return onLine * onLine * (3 - 2 * onLine);
    },
  };
}
