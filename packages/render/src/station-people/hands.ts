import { rigWorld } from "../shadow-transform-refresh";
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
  | "shelf"
  /** Talking with the hands. */
  | "explain"
  /** One hand at the radio by the ear, listening and answering. */
  | "radio"
  /** A look at the watch. */
  | "wrist"
  /** Hand over the eyes, looking far. */
  | "peer"
  /** Counts things with a finger, the other hand keeps the tally. */
  | "count"
  /** Now and then a mouthful. */
  | "drink"
  | "snack"
  /** A glass or a small part, with a cloth. */
  | "polish"
  /** On a board with paper. */
  | "write"
  /** A screwdriver at a small box. */
  | "repair"
  | "book"
  /** At the back of the head. */
  | "scratch"
  /** Cold or eager hands. */
  | "rub";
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
/** Something in the right hand that goes to the mouth each `every` seconds, for `lasts` of them. */
function toMouth(t: number, every: number, lasts: number, tips: number): Hand {
  const at = (t % every) - every * 0.35,
    up = smooth(at / 0.55) * (1 - smooth((at - lasts) / 0.6)),
    tip =
      tips * smooth((at - 0.35) / 0.4) * (1 - smooth((at - lasts + 0.3) / 0.3));
  return {
    at: [
      0.17 - up * 0.08,
      0.83 + up * 0.235 + Math.sin(t * 1.3) * 0.003,
      -0.25 - Math.sin(Math.PI * up) * 0.06 - up * 0.045,
    ],
    fingers: [-0.3 - up * 0.15, tip, -1],
    palm: [-1, 0, 0.25],
  };
}
/** A bar goes to the mouth from the side, end first. */
function bite(t: number): Hand {
  const at = (t % 3.4) - 1.1,
    up = smooth(at / 0.5) * (1 - smooth((at - 0.95) / 0.5));
  return {
    at: [0.17 + up * 0.03, 0.83 + up * 0.25, -0.25 - up * 0.055],
    fingers: [-0.3 - up * 0.7, up * 0.12, -1 + up],
    palm: [-1 + up, 0, 0.25 + up * 0.75],
  };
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
    case "explain": {
      // Both hands open, then one after the other makes its point; never twice the same way.
      const beat = (side: 1 | -1): Hand => {
        const turn = t * 2.7 + (side > 0 ? 0 : 2.1),
          up = Math.sin(turn) * Math.sin(t * 0.9 + side),
          wide = 0.5 + 0.5 * Math.sin(t * 1.15 + side * 0.6);
        return {
          at: [
            side * (0.15 + wide * 0.09),
            0.83 + up * 0.075 + wide * 0.02,
            -0.25 - Math.cos(turn) * 0.025,
          ],
          fingers: [side * (wide * 0.5 - 0.35), 0.28 + up * 0.3, -1],
          palm: [-side * (1.1 - wide * 0.8), 0.25 + wide * 0.7, 0],
        };
      };
      return { R: beat(1), L: beat(-1) };
    }
    case "radio": {
      const press = smooth(Math.sin(t * 0.9) * 3) * 0.01;
      return {
        L: {
          at: [-0.225 + press, 1.16, -0.075],
          fingers: [0.15, 0.95, 0.15],
          palm: [1, -0.1, 0.1],
        },
      };
    }
    case "wrist":
      return {
        L: {
          at: [0.05, 0.9 + Math.sin(t * 1.7) * 0.004, -0.27],
          fingers: [1, 0.12, -0.15],
          palm: [0, -1, 0.35],
        },
      };
    case "peer":
      return {
        R: {
          at: [0.15, 1.33, -0.27],
          fingers: [-1, 0.12, 0.05],
          palm: [0, -0.95, 0.25],
        },
      };
    case "count": {
      // From one thing to the next, a small nod of the finger at each.
      const n = t * 1.35,
        step = Math.floor(n) + smooth((n % 1) * 2.2),
        tap = Math.max(0, Math.sin((n % 1) * Math.PI * 2 - Math.PI)) * 0.03;
      return {
        R: {
          at: [0.24 - ((step % 5) / 5) * 0.2, 0.97 - tap, -0.36],
          fingers: [0.35 - ((step % 5) / 5) * 0.6, 0.02 - tap * 3, -1],
          palm: [-0.35, -1, 0],
        },
        L: {
          at: [-0.1, 0.8, -0.22],
          fingers: [0.55, 0.25, -0.8],
          palm: [0.3, 0.9, 0.2],
        },
      };
    }
    case "drink":
      return { R: toMouth(t, 6.4, 2.1, 0.75) };
    case "snack":
      return { R: bite(t) };
    case "polish": {
      const round = t * 5.2;
      return {
        L: {
          at: [-0.1, 0.83 + Math.sin(t * 0.8) * 0.02, -0.26],
          fingers: [0.35, 0.1, -1],
          palm: [1, 0.15, 0.25],
        },
        R: {
          at: [
            0.09,
            0.9 + Math.cos(round) * 0.035 + Math.sin(t * 0.8) * 0.02,
            -0.285 + Math.sin(round) * 0.028,
          ],
          fingers: [-0.45, 0.15, -1],
          palm: [-1, 0, 0.1],
        },
      };
    }
    case "write": {
      // Along a line, back to the next one, and a look at what it is about.
      const writes = smooth(Math.sin(t * 0.7) * 4 + 1.6),
        line = (t * 0.55) % 1;
      return {
        L: {
          at: [-0.08, 0.8, -0.26],
          fingers: [0.72, 0.05, -0.68],
          palm: [0, 0.82, 0.55],
        },
        R: {
          at: [
            0.02 + line * 0.1,
            0.9 + (1 - writes) * 0.045 + Math.sin(t * 17) * 0.004 * writes,
            -0.25 + Math.sin(t * 13) * 0.005 * writes,
          ],
          fingers: [-0.55, -0.55, -0.6],
          palm: [-0.75, -0.55, 0.1],
        },
      };
    }
    case "repair": {
      // A few turns, take a new hold, a few turns more.
      const hold = (t * 1.1) % 1,
        turns = hold < 0.7 ? hold / 0.7 : 1 - (hold - 0.7) / 0.3,
        off = Math.sin(Math.PI * between((hold - 0.7) / 0.3, 0, 1)) * 0.02,
        roll = -0.7 + turns * 1.5;
      return {
        L: {
          at: [-0.08, 0.79, -0.25],
          fingers: [0.55, 0, -0.85],
          palm: [0, 0.95, 0.3],
        },
        R: {
          at: [0.07, 1.005 + off, -0.24],
          fingers: [-0.45, -0.8, -0.35],
          palm: [-Math.cos(roll), 0, Math.sin(roll)],
        },
      };
    }
    case "book": {
      // One leaf over every few seconds.
      const leaf = (t % 5.5) - 4.3,
        over = smooth(leaf / 0.35) * (1 - smooth((leaf - 0.75) / 0.4));
      return {
        L: {
          at: [-0.03, 0.83, -0.27],
          fingers: [0.35, 0.15, -0.95],
          palm: [0, 0.86, 0.5],
        },
        R: {
          at: [
            0.17 - Math.sin(Math.PI * smooth(leaf / 1.1)) * 0.1 * over,
            0.83 + over * 0.075,
            -0.27,
          ],
          fingers: [-0.7, -0.1, -0.7],
          palm: [-0.55, 0.5, 0.4],
        },
      };
    }
    case "scratch":
      return {
        R: {
          at: [
            0.25 + Math.sin(t * 9) * 0.008,
            1.26 + Math.sin(t * 9 + 1) * 0.016,
            0.03,
          ],
          fingers: [-0.5, 0.75, 0.35],
          palm: [-0.9, -0.35, 0.1],
        },
      };
    case "rub": {
      const slide = Math.sin(t * 7) * 0.028 * smooth(Math.sin(t * 0.9) * 3 + 2);
      const hand = (side: 1 | -1): Hand => ({
        at: [side * 0.036, 0.86 + side * slide * 0.4, -0.25 - side * slide],
        fingers: [-side * 0.15, 0.35, -1],
        palm: [-side, 0, 0],
      });
      return { R: hand(1), L: hand(-1) };
    }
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
      const world = rigWorld(root);
      const { goal } = hand.goal;
      if (hand.part >= 1) Matrix.ComposeToRef(one, hand.turn, hand.at, goal);
      else {
        world.invertToRef(inverse);
        rigWorld(grips[side]).multiplyToRef(inverse, local);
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
