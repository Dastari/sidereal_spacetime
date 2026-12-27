/**
 * The small jobs of station people (#877) as places for their hands. The study
 * has no clip for most of them. Distances are metres from the middle of the
 * body on the floor: x to its right, y up, z negative ahead.
 */
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { seatMoves, type VoxelCrewUse } from "../crew/crew-use";

export type Side = "R" | "L";
export type Job =
  /** Arms down. */
  | "rest"
  | "lean"
  | "type"
  | "wipe"
  | "tablet"
  | "fold"
  | "hips"
  | "chin"
  | "stretch"
  /** Turned to a shelf, reading it. */
  | "shelf";
type Point = readonly [x: number, y: number, z: number];
interface Hand {
  at: Point;
  fingers: Point;
  palm: Point;
}
export type Hands = Partial<Record<Side, Hand>>;

/** The counter before somebody who stepped up to it. */
export interface Counter {
  topM: number;
  /** From the middle of the body to its near edge. */
  aheadM: number;
}
/** How close they step up: arms are short, half a metre with the hand. */
export const AT_COUNTER_M = 0.23;
/** From the grip to the skin below the palm. */
const PALM = 0.045;

const mirror = ([x, y, z]: Point): Point => [-x, y, z];
const both = (hand: Hand): Hands => ({
  R: hand,
  L: {
    at: mirror(hand.at),
    fingers: mirror(hand.fingers),
    palm: mirror(hand.palm),
  },
});
const between = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
const smooth = (n: number) => {
  const c = between(n, 0, 1);
  return c * c * (3 - 2 * c);
};
export const STRETCH_S = 3.4;
const COUNTER_JOBS: ReadonlySet<Job> = new Set(["lean", "type", "wipe"]);
export const needsCounter = (job: Job) => COUNTER_JOBS.has(job);

/** Where the hands are, `t` seconds into a job. Who sits does it lower down. */
export function jobHands(
  job: Job,
  t: number,
  counter?: Counter,
  seat?: Extract<VoxelCrewUse, { kind: "bench" }>,
): Hands {
  const hands = standingHands(job, t, counter);
  if (!seat) return hands;
  const { up, back } = seatMoves(seat);
  return Object.fromEntries(
    Object.entries(hands).map(([side, hand]) => [
      side,
      { ...hand, at: [hand.at[0], hand.at[1] + up, hand.at[2] + back] },
    ]),
  );
}
function standingHands(job: Job, t: number, counter?: Counter): Hands {
  const top = (counter?.topM ?? 0.9) + PALM,
    edge = -(counter?.aheadM ?? AT_COUNTER_M);
  const resting = (side: 1 | -1): Hand => ({
    at: [
      side * 0.2 + Math.sin(t * 0.5 + side) * 0.006,
      top,
      edge - (side > 0 ? 0.075 : 0.055),
    ],
    fingers: [-side * 0.25, 0, -1],
    palm: [0, -1, 0],
  });
  switch (job) {
    case "lean":
      return { R: resting(1), L: resting(-1) };
    case "type": {
      // Bursts of taps, and a moment to read what came of them.
      const burst = smooth(Math.sin(t * 0.9) * 3 + 1.4);
      const key = (side: 1 | -1): Hand => {
        const beat = t * 11 + (side > 0 ? 0 : Math.PI);
        return {
          at: [
            side * 0.105 + Math.sin(t * 2.3 + side * 2) * 0.014 * burst,
            top + 0.004 + Math.max(0, Math.sin(beat)) * 0.018 * burst,
            edge - 0.085 + Math.sin(t * 1.7 + side) * 0.008 * burst,
          ],
          fingers: [-side * 0.2, -0.3, -1],
          palm: [0, -1, 0.1],
        };
      };
      return { R: key(1), L: key(-1) };
    }
    case "wipe": {
      const round = t * 3.4,
        far = Math.sin(t * 0.45) * 0.055;
      return {
        R: {
          at: [
            0.13 + far + Math.cos(round) * 0.055,
            top,
            edge - 0.09 + Math.sin(round) * 0.03,
          ],
          fingers: [-0.35, 0, -1],
          palm: [0, -1, 0],
        },
        L: resting(-1),
      };
    }
    case "tablet": {
      const tap =
        Math.max(0, Math.sin(t * 5.2)) * smooth(Math.sin(t * 0.8) * 3);
      return {
        L: {
          at: [-0.06, 0.8, -0.27],
          fingers: [0.75, 0, -0.65],
          palm: [0, 0.86, 0.5],
        },
        R: {
          at: [
            0.1 + Math.sin(t * 1.1) * 0.015,
            0.885 - tap * 0.022,
            -0.27 + Math.sin(t * 0.7) * 0.012,
          ],
          fingers: [-0.75, -0.45, -0.45],
          palm: [-0.2, -0.9, 0],
        },
      };
    }
    case "fold":
      return {
        R: {
          at: [-0.125, 0.825, -0.205],
          fingers: [-1, 0.25, 0.3],
          palm: [0, 0, 1],
        },
        L: {
          at: [0.1, 0.765, -0.175],
          fingers: [1, 0.05, 0.3],
          palm: [0, 0, 1],
        },
      };
    case "hips":
      return both({
        at: [0.235, 0.655, -0.075],
        fingers: [-0.45, -0.25, -0.85],
        palm: [-0.85, -0.2, 0.45],
      });
    case "chin":
      return {
        R: {
          at: [0.06, 1.0 + Math.sin(t * 1.4) * 0.004, -0.235],
          fingers: [-0.45, 0.85, 0.1],
          palm: [0, 0.1, 1],
        },
        L: {
          at: [0.05, 0.755, -0.21],
          fingers: [1, 0, 0],
          palm: [0, 0.5, 0.8],
        },
      };
    case "stretch": {
      const up = smooth(t / 1.1) * (1 - smooth((t - 2.3) / 1));
      if (up <= 0) return {};
      const wide = Math.sin(Math.PI * between(up, 0, 1)) * 0.1;
      return both({
        at: [
          0.35 + wide,
          0.72 + up * 0.7,
          -0.12 + up * 0.08 - Math.sin(Math.PI * up) * 0.1,
        ],
        fingers: [0.1, 1, -0.2],
        palm: [-0.4, 0.1, -1],
      });
    }
    default:
      return {};
  }
}

/** Decay rate of a critically damped move with this half-life, seconds. */
const glide = (halfLifeS: number, dt: number) =>
  1 - Math.exp((-Math.LN2 * dt) / halfLifeS);
/** Seconds for a hand to leave the body's own movement, or to go back to it. */
const TAKE_S = 0.55;

/** Leads the hands of one body from job to job, never in a jump. */
export function createHands(
  root: TransformNode,
  grips: Readonly<Record<Side, TransformNode>>,
  takeS = TAKE_S,
) {
  const one = Vector3.One(),
    axes = [new Vector3(), new Vector3(), new Vector3()] as const,
    wanted = new Vector3(),
    turn = new Quaternion(),
    own = new Vector3(),
    ownTurn = new Quaternion(),
    scale = new Vector3(),
    inverse = new Matrix(),
    local = new Matrix();
  const make = () => ({
    at: new Vector3(),
    turn: new Quaternion(),
    /** 0: with the clip, 1: at its job. */
    part: 0,
    held: false,
    goal: { goal: new Matrix(), weight: 1 },
  });
  const hands = { R: make(), L: make() };
  function frame(side: Side, hand: Hand) {
    // The hand's own axes: -Z along the fingers, X out of the back of the
    // right hand and out of the palm of the left.
    const [x, y, z] = axes;
    z.set(-hand.fingers[0], -hand.fingers[1], -hand.fingers[2]).normalize();
    x.set(...hand.palm).scaleInPlace(side === "R" ? -1 : 1);
    x.subtractInPlace(z.scale(Vector3.Dot(x, z))).normalize();
    Vector3.CrossToRef(z, x, y);
    Quaternion.RotationQuaternionFromAxisToRef(x, y, z, turn);
    wanted.set(...hand.at);
  }
  return {
    /** `free`: hands that a gesture uses now. */
    step(dt: number, goal: Hands, free: Side | "both" | undefined) {
      for (const side of ["R", "L"] as const) {
        const hand = hands[side],
          to = free === "both" || free === side ? undefined : goal[side];
        hand.held = !!to;
        if (to) {
          frame(side, to);
          const k = hand.part === 0 ? 1 : glide(0.07, dt);
          Vector3.LerpToRef(hand.at, wanted, k, hand.at);
          Quaternion.SlerpToRef(hand.turn, turn, k, hand.turn);
        }
        hand.part = between(hand.part + ((to ? 1 : -1) * dt) / takeS, 0, 1);
      }
    },
    /** For the body's own hand solver, after its clips. */
    guide(side: Side) {
      const hand = hands[side];
      if (hand.part <= 0) return;
      const world = root.computeWorldMatrix(true);
      const { goal } = hand.goal;
      if (hand.part >= 1) Matrix.ComposeToRef(one, hand.turn, hand.at, goal);
      else {
        world.invertToRef(inverse);
        grips[side].computeWorldMatrix(true).multiplyToRef(inverse, local);
        local.decompose(scale, ownTurn, own);
        // Up first and then ahead, so that a hand comes over the edge of a
        // counter and not through it; and the same way back.
        const rise = smooth(hand.part * 1.7),
          reach = smooth((hand.part - 0.35) / 0.65);
        own.set(
          own.x + (hand.at.x - own.x) * smooth(hand.part),
          own.y + (hand.at.y - own.y) * rise,
          own.z + (hand.at.z - own.z) * reach,
        );
        Quaternion.SlerpToRef(ownTurn, hand.turn, smooth(hand.part), ownTurn);
        Matrix.ComposeToRef(one, ownTurn, own, goal);
      }
      goal.multiplyToRef(world, goal);
      return hand.goal;
    },
    /** How far a hand is at its job. */
    part: (side: Side) => hands[side].part,
  };
}
