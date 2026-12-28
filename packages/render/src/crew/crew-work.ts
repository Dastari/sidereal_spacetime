import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { openings, type OpenedHere } from "../openings";
import { createHands, type Hands, type Side } from "../station-people/hands";
import {
  createPassingThing,
  LOW_M,
  PASS_LOW,
  passingHand,
  type PassingThing,
} from "./crew-thing";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

export { readPassing } from "./crew-thing";

/**
 * Hands at work on a thing in the world: a push on a button, typing, going through a crate,
 * mending, picking a lock, cutting. The hands go to where the thing is, as far as the arms reach.
 * Presentation only: the body's place is never moved.
 */
export const CREW_WORK_KINDS = [
  /** One push or grab, over by itself. */
  "touch",
  "type",
  "search",
  /** A tool in the right hand at work, the left one steadies. */
  "mend",
  "pick",
  "cut",
  /** A load goes into a storage or comes out of it: the arms do that by themselves. */
  "stow",
  "fetch",
  /** One hand takes a small thing up or puts it there. */
  "take",
  "give",
  /** Out of the bag and to the mouth or to the suit. */
  "use",
  /** On one knee before the bench of the field, putting something together. */
  "build",
  /** With somebody, with a hand that talks along. */
  "talk",
  /** Before something to read: a finger goes along with it. */
  "read",
] as const;
export type CrewWorkKind = (typeof CREW_WORK_KINDS)[number];
type OwnWork = "visor" | "visor-up" | "helmet" | "suit";
export interface VoxelCrewWork {
  /** The body's own: along with the visor of its helmet, or closing what it just put on. */
  kind: CrewWorkKind | OwnWork;
  /** Another one for each start. */
  key: string;
  /** What the hands go to, in render space. */
  at: Vector3;
  /** A small thing that passes through one hand meanwhile. */
  thing?: PassingThing;
}
/** The same as the server says it: ship-local metres, and metres over the floor. */
export interface CrewWorkState {
  kind: CrewWorkKind;
  key: string;
  x: number;
  y: number;
  heightM: number;
  thing?: PassingThing;
}
/** Where these are, the body itself says: its own mouth, and what it has put down before it. */
export const isBodyWork = (kind: string) => /^(use|build)$/.test(kind);
/** From the body to its work, as a renderer yaw. Nothing for what it stands on. */
export const workFacing = (
  work: CrewWorkState | undefined,
  at: { x: number; y: number },
) => {
  if (work && isBodyWork(work.kind)) return undefined;
  const dx = (work?.x ?? at.x) - at.x,
    dy = (work?.y ?? at.y) - at.y;
  return Math.hypot(dx, dy) > 0.12 ? -Math.atan2(dx, dy) : undefined;
};
/** For the body's motion: `ship` is the node that ship-local places hang on. */
export function shownWork(
  work: CrewWorkState | undefined,
  floorM: number,
  ship: TransformNode,
): VoxelCrewWork | undefined {
  return (
    work && {
      kind: work.kind,
      key: work.key,
      thing: work.thing,
      at: Vector3.TransformCoordinates(
        new Vector3(work.x, floorM + work.heightM, -work.y),
        ship.computeWorldMatrix(),
      ),
    }
  );
}
/** Over by itself: a push, and what is put away or taken out. */
export const isShortWork = (kind: string) =>
  /^(touch|stow|fetch|take|give|use)$/.test(kind);
/** What was over before this body came into sight is not shown again. */
export function createWorkSight() {
  let first = true,
    old: string | undefined,
    passed: string | undefined;
  return (work: CrewWorkState | undefined) => {
    if (first && work) {
      if (isShortWork(work.kind)) old = work.key;
      passed = work.thing?.key;
    }
    first = false;
    if (work?.key === old) return undefined;
    return work?.thing && work.thing.key === passed
      ? { ...work, thing: undefined }
      : work;
  };
}
/** For so many pictures one waits for a crate to open. */
const ASKS = 240;
/** What lies on the floor is lower than this over it, metres. */
const LYING_M = 0.1;
/** So far below the edge of an open crate the hands go through it, metres. */
const INTO_M = 0.17;
/** Below this height over the floor it is done on one knee, metres. */
const KNEEL_M = 0.5;
/** The hand is on the thing for so long in one touch, and gets there and back in so long. */
const TOUCH_S = 0.5,
  /** So long, and to so near by, a body afloat comes first. Metres and seconds. */
  COMES_S = 1.2,
  NEAR_BY_M = 0.62,
  TAKE_S = 0.42;
/** The middle of the bench is this far ahead of a body on one knee, and hands are over its near half. */
const BENCH_AHEAD_M = 0.47,
  /** Over this height a thing goes to the mouth, below it to the chest of the suit. */
  MOUTH_M = 1.1;
/** From the grip to the finger tips, and to the working end of a hand tool. */
const TIP = 0.09,
  TOOL = 0.24;
/** The trunk leans to what is further ahead than this, radians for each metre and at most. */
const NEAR_M = 0.34,
  LEAN = 0.7,
  LEAN_MOST = 0.34;
/** Further round than this the thing is behind the body. */
const BEHIND = 0.12;

/** How long the hands are at the body's own things, and where those are: over a joint and ahead of it. */
const OWN: Readonly<
  Record<OwnWork, { s: number; joint: string; up: number; ahead: number }>
> = {
  visor: { s: 0.55, joint: "head", up: 0.17, ahead: 0.15 },
  "visor-up": { s: 0.55, joint: "head", up: 0.17, ahead: 0.15 },
  helmet: { s: 0.85, joint: "head", up: 0.17, ahead: 0.02 },
  suit: { s: 1, joint: "chest", up: 0.1, ahead: 0.2 },
};
const ownOf = ({ kind }: VoxelCrewWork) =>
  kind in OWN ? OWN[kind as OwnWork] : undefined;

type Point = readonly [x: number, y: number, z: number];
const smooth = (n: number) => {
  const c = Math.min(1, Math.max(0, n));
  return c * c * (3 - 2 * c);
};

/**
 * Where the hands are, `t` seconds into it. `to` is the thing in the frame of the body: x to its
 * right, y up, z negative ahead. `reach` brings a grip within the arm's length.
 */
function workHands(
  kind: VoxelCrewWork["kind"],
  t: number,
  to: Vector3,
  one: Side | undefined,
  reach: (side: Side, at: Vector3) => Point,
): Hands {
  const ahead =
    kind in OWN ? Vector3.Forward(true) : new Vector3(to.x, 0, to.z);
  if (ahead.lengthSquared() < 1e-4) ahead.z = -1;
  ahead.normalize();
  // Nothing says where it is but the body itself: right before it.
  if (!(kind in OWN) && Math.hypot(to.x, to.z) < 0.1)
    to = new Vector3(0, to.y, -NEAR_M);
  const across = new Vector3(-ahead.z, 0, ahead.x);
  /** A place beside, above and before the thing. */
  const near = (side: number, up: number, before: number) =>
    to
      .add(across.scale(side))
      .addInPlaceFromFloats(0, up, 0)
      .subtractInPlace(ahead.scale(before));
  const dir = (side: number, up: number, fore: number): Point => {
    const d = across.scale(side).addInPlace(ahead.scale(fore));
    return [d.x, up, d.z];
  };
  const sides = one ? [one] : (["R", "L"] as const);
  const hands: Hands = {};
  switch (kind) {
    case "touch": {
      const side = one ?? (to.x < -0.05 ? "L" : "R"),
        push = Math.sin(Math.PI * smooth((t - 0.25) / 0.3)) * 0.03;
      hands[side] = {
        at: reach(side, near(0, 0, TIP + 0.02 - push)),
        fingers: dir(0, 0.3, 1),
        palm: dir(side === "R" ? -0.25 : 0.25, -0.9, 0.3),
      };
      return hands;
    }
    case "visor":
    case "visor-up": {
      const side = one ?? "L",
        s = side === "R" ? 1 : -1,
        way = smooth((t - 0.12) / 0.4) * 2 - 1;
      hands[side] = {
        // Beside the rim, and along with it.
        at: reach(
          side,
          near(s * 0.2, 0.02 + (kind === "visor" ? -way : way) * 0.06, 0),
        ),
        fingers: dir(-s * 0.35, 0.95, 0.1),
        palm: dir(-s, -0.1, -0.35),
      };
      return hands;
    }
    case "helmet": {
      // Down over the head with both hands, and one firm push at the end.
      const down = smooth((t - 0.2) / 0.35),
        push = smooth((t - 0.6) / 0.12) - smooth((t - 0.72) / 0.12);
      for (const side of sides) {
        const s = side === "R" ? 1 : -1;
        hands[side] = {
          at: reach(side, near(s * 0.21, 0.1 - down * 0.12 - push * 0.03, 0)),
          fingers: dir(-s * 0.3, 0.9, 0.25),
          palm: dir(-s, -0.15, 0),
        };
      }
      return hands;
    }
    case "suit": {
      // The right hand runs the seal down, the left one holds the collar.
      const down = smooth((t - 0.3) / 0.55);
      for (const side of sides) {
        const s = side === "R" ? 1 : -1;
        hands[side] = {
          at: reach(side, near(s * 0.06, s > 0 ? 0.08 - down * 0.3 : 0.1, 0)),
          fingers: dir(-s * 0.9, 0.25, 0.1),
          palm: dir(0, 0, -1),
        };
      }
      return hands;
    }
    case "type": {
      const burst = smooth(Math.sin(t * 0.9) * 3 + 1.4);
      for (const side of sides) {
        const s = side === "R" ? 1 : -1,
          tap =
            Math.max(0, Math.sin(t * 11 + (s > 0 ? 0 : Math.PI))) *
            0.02 *
            burst;
        hands[side] = {
          at: reach(
            side,
            near(
              s * 0.1 + Math.sin(t * 2.3 + s * 2) * 0.018 * burst,
              0.05 + tap,
              TIP - 0.01,
            ),
          ),
          fingers: dir(-s * 0.2, -0.3, 1),
          palm: dir(0, -1, 0.1),
        };
      }
      return hands;
    }
    case "search":
      for (const side of sides) {
        // One hand goes deep while the other pushes things aside; now and then both stop to look.
        const s = side === "R" ? 1 : -1,
          turn = t * 3.1 + (s > 0 ? 0 : Math.PI),
          look = smooth(Math.sin(t * 0.8) * 2 + 1.3);
        hands[side] = {
          at: reach(
            side,
            near(
              s * 0.13 + Math.sin(turn * 0.7) * 0.05 * look,
              0.06 + Math.sin(turn) * 0.055 * look,
              0.05 + Math.cos(turn) * 0.045 * look,
            ),
          ),
          fingers: dir(-s * 0.15, -0.75, 0.8),
          palm: dir(-s, -0.25, 0),
        };
      }
      return hands;
    case "mend":
    case "cut": {
      const slow = kind === "cut",
        side = slow ? Math.sin(t * 0.55) * 0.09 : Math.cos(t * 2.6) * 0.022,
        up = slow ? Math.sin(t * 1.1) * 0.012 : Math.sin(t * 2.6) * 0.022,
        // A mender takes the tool off now and then to look.
        off = slow ? 0 : smooth(Math.sin(t * 0.7) * 6 - 4.6) * 0.09;
      hands.R = {
        at: reach("R", near(0.03 + side, 0.02 + up + off * 0.4, TOOL + off)),
        fingers: dir(-0.12, -0.12, 1),
        palm: dir(-1, -0.1, -0.1),
      };
      if (one !== "R")
        hands.L = {
          at: reach("L", near(-0.17, 0.05, TIP)),
          fingers: dir(0.35, 0.25, 1),
          palm: dir(0.3, -0.5, 0.9),
        };
      return hands;
    }
    case "build": {
      // One hand holds the part and turns it now and then; the other fits something in, and taps it home.
      const beat = t % 3.1,
        taps =
          beat > 2 ? Math.abs(Math.sin((beat - 2) * Math.PI * 2.7)) * 0.075 : 0,
        fits = beat < 2 ? smooth(beat / 0.3) * smooth((2 - beat) / 0.3) : 0,
        turned = smooth(Math.sin(t * 0.62) * 4) * 0.06;
      hands.R = {
        at: reach(
          "R",
          near(
            0.07 + Math.cos(t * 5.2) * 0.014 * fits,
            0.075 + taps + Math.sin(t * 5.2) * 0.01 * fits,
            0.03 - Math.sin(t * 2.6) * 0.012 * fits,
          ),
        ),
        fingers: dir(-0.45, -0.55, 0.8),
        palm: dir(-0.8, -0.5, 0.1),
      };
      if (one !== "R")
        hands.L = {
          at: reach("L", near(-0.1, 0.06, 0.02 - turned)),
          fingers: dir(0.5, -0.35 + turned * 4, 0.8),
          palm: dir(0.85, -0.45, 0),
        };
      if (one === "L") delete hands.R;
      return hands;
    }
    case "pick": {
      // Two thin tools: one holds, the other feels its way in small jerks.
      const jerk = Math.sin(t * 7.3) * Math.sin(t * 2.1),
        twist = Math.sin(t * 1.3) * 0.25;
      hands.R = {
        at: reach(
          "R",
          near(0.045, 0.02 + jerk * 0.009, TIP + 0.05 + jerk * 0.008),
        ),
        fingers: dir(-0.3, 0.1, 1),
        palm: dir(-1, -0.35 + twist, 0.1),
      };
      if (one !== "R")
        hands.L = {
          at: reach("L", near(-0.05, -0.03, TIP + 0.03)),
          fingers: dir(0.35, 0.15, 1),
          palm: dir(0.9, -0.3, 0.2),
        };
      return hands;
    }
    case "talk": {
      // A few beats with an open hand, then it hangs and one listens.
      const side = one ?? "R",
        s = side === "R" ? 1 : -1,
        phrase = t % 5.2;
      if (phrase > 2.9) return hands;
      const beat = Math.abs(Math.sin(phrase * 3.3)),
        wide = smooth(Math.sin(phrase * 1.1));
      hands[side] = {
        at: reach(
          side,
          new Vector3(s * (0.2 + wide * 0.1), 0.86 + beat * 0.055, -0.27),
        ),
        fingers: [-s * 0.25 + wide * s * 0.35, 0.25 + beat * 0.2, -1],
        palm: [-s * 0.55, 0.8, 0],
      };
      return hands;
    }
    case "read": {
      // Along a line, then the next one; now and then only the eyes go on.
      const side = one ?? "R",
        line = t % 1.7,
        row = Math.floor(t / 1.7) % 4,
        // Below the eyes, or the hand is before the face.
        low = Math.min(0, 1 - to.y);
      if (row === 3) return hands;
      hands[side] = {
        at: reach(
          side,
          near(
            -0.1 + 0.2 * smooth(line / 1.4),
            0.08 + low - row * 0.07,
            TIP + 0.02,
          ),
        ),
        fingers: dir(0, 0.35, 1),
        palm: dir(side === "R" ? -0.2 : 0.2, -0.9, 0.3),
      };
      return hands;
    }
    case "stow":
    case "fetch":
    case "take":
    case "give":
    case "use":
      return hands;
  }
}

/** Brings a grip within the length of the arm. `inverse`: from the world into the frame of `at`. */
export function createReach(joints: ReadonlyMap<string, TransformNode>) {
  const node = (name: string) => joints.get(name);
  const from = (a?: TransformNode, b?: TransformNode) =>
    a && b
      ? Vector3.Distance(a.getAbsolutePosition(), b.getAbsolutePosition())
      : 0;
  const length = (side: Side) =>
    0.95 *
    (from(node("upper_arm." + side), node("forearm." + side)) +
      from(node("forearm." + side), node("hand." + side)) +
      from(node("hand." + side), node("prop." + side)));
  const arm = { R: length("R"), L: length("L") };
  return (side: Side, at: Vector3, inverse: Matrix): Point => {
    const shoulder = node("upper_arm." + side);
    if (!shoulder) return [at.x, at.y, at.z];
    const s = Vector3.TransformCoordinates(
      shoulder.computeWorldMatrix(true).getTranslation(),
      inverse,
    );
    const away = at.subtract(s),
      far = away.length();
    if (far > arm[side]) away.scaleInPlace(arm[side] / far);
    away.addInPlace(s);
    return [away.x, away.y, away.z];
  };
}

export function createCrewWork(
  root: TransformNode,
  joints: ReadonlyMap<string, TransformNode>,
  shown?: (meshes: AbstractMesh[]) => void,
) {
  const node = (name: string) => joints.get(name);
  const grips = { R: node("prop.R"), L: node("prop.L") };
  if (!grips.R || !grips.L) return;
  const hands = createHands(root, { R: grips.R, L: grips.L }, TAKE_S);
  const reach = createReach(joints),
    passes = createPassingThing(root, { R: grips.R, L: grips.L }, shown);
  const inverse = new Matrix(),
    to = new Vector3();
  let key: string | undefined,
    clock = 0,
    coming = 0,
    lean = 0;
  /** The crate that is searched, open for as long as that. */
  let opened: { key: string; asks: number; here?: OpenedHere } | undefined;
  const over = (work: VoxelCrewWork) =>
    work.key === key &&
    clock >
      (work.kind === "touch"
        ? TOUCH_S
        : /^(take|give|use)$/.test(work.kind)
          ? PASS_LOW.over
          : (ownOf(work)?.s ?? Infinity));
  const openFor = (work: VoxelCrewWork | undefined) => {
    // Also for one thing out of a storage, but not for one that lies beside it.
    const goesIn =
      work?.kind === "search" ||
      (!!work &&
        /^(take|give)$/.test(work.kind) &&
        work.at.y - root.getAbsolutePosition().y > LYING_M);
    const searched = goesIn && work && !over(work) ? work : undefined;
    if (opened?.key !== searched?.key) {
      opened?.here?.release();
      opened = searched && { key: searched.key, asks: 0 };
    }
    if (!searched || !opened || opened.here || opened.asks >= ASKS) return;
    // It may still be on its way into the picture.
    if (opened.asks++ % 8 === 0)
      opened.here = openings(root.getScene()).open(
        searched.at,
        root.getAbsolutePosition(),
      );
  };
  const place = (work: VoxelCrewWork) => {
    root.computeWorldMatrix(true).invertToRef(inverse);
    Vector3.TransformCoordinatesToRef(work.at, inverse, to);
    if (work.kind === "build") to.set(0, to.y, -BENCH_AHEAD_M);
    if (work.kind !== "use") return;
    const mouth = to.y > MOUTH_M,
      joint = node(mouth ? "head" : "chest");
    if (!joint) return;
    Vector3.TransformCoordinatesToRef(
      joint.computeWorldMatrix(true).getTranslation(),
      inverse,
      to,
    );
    to.addInPlaceFromFloats(0, mouth ? 0.07 : 0.08, -0.2);
    atMouth = mouth;
    to.addInPlace(passes.hold);
  };
  /** Into what is open: over the edge of a crate, or to a hatch in the side of something large. */
  const reachIn = () => {
    const opening = opened?.here?.opening;
    if (opening?.hands)
      Vector3.TransformCoordinatesToRef(
        Vector3.FromArray(opening.hands),
        opening.frame().multiply(inverse),
        to,
      );
    if (opening?.way === "lid") to.y -= INTO_M * opening.part();
  };
  /** From the shoulders, over the floor. */
  const awayFrom = (at: Vector3) => {
    const from = node("upper_arm.R")?.computeWorldMatrix(true).getTranslation();
    return from ? Math.hypot(at.x - from.x, at.z - from.z) : 0;
  };
  let reaches = 0,
    atMouth = false;
  /** What the hands still do by themselves, one after the other. */
  let mine: VoxelCrewWork[] = [];
  return {
    /** The hands go to something of the body's own; the helmet comes after the suit. */
    toOwn(kind: OwnWork) {
      if (kind.startsWith("visor")) mine = [];
      else if (mine.some((work) => work.kind === kind)) return;
      const work = { kind, key: `own-${++reaches}`, at: new Vector3() };
      if (kind === "suit" && mine[0]?.key !== key) mine.unshift(work);
      else mine.push(work);
    },
    /** What the hands do by themselves now. Clothes are closed on the spot, a visor also on the way. */
    own(moving: boolean): VoxelCrewWork | undefined {
      if (moving) mine = mine.filter((work) => work.kind.startsWith("visor"));
      if (mine[0] && over(mine[0])) mine.shift();
      const work = mine[0],
        place = work && ownOf(work),
        joint = place && node(place.joint);
      if (!work || !joint) return undefined;
      Vector3.TransformNormalToRef(
        Vector3.Forward(true),
        root.computeWorldMatrix(true),
        work.at,
      );
      work.at
        .normalize()
        .scaleInPlace(place.ahead)
        .addInPlace(joint.computeWorldMatrix(true).getTranslation());
      work.at.y += place.up;
      return work;
    },
    forgetOwn() {
      mine = [];
    },
    /** Low things are worked on from one knee. */
    kneels(work: VoxelCrewWork | undefined) {
      if (!work || ownOf(work)) return false;
      if (/^(take|give)$/.test(work.kind)) {
        const pass = passes.passing;
        return !!pass?.low && pass.t < pass.times.holds;
      }
      if (/^(talk|read)$/.test(work.kind) || isShortWork(work.kind))
        return false;
      place(work);
      return to.y < KNEEL_M;
    },
    /** What the eyes are on meanwhile. */
    eyesOn(work: VoxelCrewWork | undefined) {
      if (!work || !isBodyWork(work.kind)) return work?.at;
      if (work.kind === "use") return undefined;
      place(work);
      return Vector3.TransformCoordinates(to, root.getWorldMatrix());
    },
    /** How far the trunk leans ahead, radians. */
    get lean() {
      return lean;
    },
    /** The hands are on their way to a thing or at it. */
    get busy() {
      return (
        !!opened ||
        !!passes.passing ||
        hands.part("R") > 0 ||
        hands.part("L") > 0
      );
    },
    /** `one`: the only hand that is free, or the one with the tool. `afloat`: no feet on the
     * floor to lean from. */
    step(
      dt: number,
      work: VoxelCrewWork | undefined,
      one: Side | undefined,
      still: boolean,
      afloat = false,
    ) {
      if (work && work.key !== key) {
        key = work.key;
        clock = coming = 0;
      }
      // Afloat the hand pushes once the body has come near enough.
      const comes =
        !!work &&
        afloat &&
        work.kind === "touch" &&
        clock < TOUCH_S / 2 &&
        coming < COMES_S &&
        awayFrom(work.at) > NEAR_BY_M;
      if (comes) coming += dt;
      else clock += dt;
      openFor(still ? undefined : work);
      let goal: Hands = {},
        leans = 0;
      if (work && !over(work)) {
        place(work);
        reachIn();
        if (to.z < BEHIND) {
          goal = workHands(work.kind, still ? 0 : clock, to, one, (side, at) =>
            reach(side, at, inverse),
          );
          leans = Math.min(
            LEAN_MOST,
            Math.max(0, Math.hypot(to.x, to.z) - NEAR_M) * LEAN +
              (work.kind === "touch" ? 0 : 0.06),
          );
          if (
            afloat ||
            ownOf(work) ||
            /^(stow|fetch|use|build)$/.test(work.kind)
          )
            leans = 0;
        }
      }
      // One hand leaves what it does for the thing that goes through it.
      const place3 = work && !afloat ? work.at : undefined;
      if (work) place(work);
      reachIn();
      passes.step(
        dt,
        still ? undefined : work?.thing,
        one ?? "R",
        place3,
        Math.max(0, to.y),
        atMouth,
      );
      const pass = passes.passing,
        goes = pass && passingHand(pass, to);
      if (pass && goes) {
        const s = pass.side === "R" ? 1 : -1;
        goal[pass.side] = {
          at: reach(pass.side, goes.at, inverse),
          fingers: !goes.there
            ? [-s * 0.3, -0.75, -0.6]
            : pass.way === "use"
              ? [-s * 0.35, 0.9, -0.2]
              : pass.low
                ? [0, -0.8, -0.6]
                : [0, -0.15, -1],
          palm:
            !goes.there || pass.low
              ? [-s, -0.4, 0.2]
              : pass.way === "use"
                ? [-s, -0.2, 0.15]
                : [-s * 0.4, 0.9, 0],
        };
        if (goes.there && pass.way !== "use")
          leans = Math.max(
            leans,
            Math.min(
              LEAN_MOST,
              Math.max(0, Math.hypot(to.x, to.z) - NEAR_M) * LEAN +
                (pass.low ? 0.3 : 0.08),
            ),
          );
      }
      lean += (leans - lean) * (1 - Math.exp((-Math.LN2 * dt) / 0.12));
      if (lean < 0.002 && !leans) lean = 0;
      hands.step(dt, goal, undefined);
    },
    guide: (side: Side) => hands.guide(side),
    /** Once the arms are where they go. */
    follow: () => passes.follow(),
    dispose() {
      openFor(undefined);
      passes.stop();
    },
  };
}
