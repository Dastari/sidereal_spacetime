import { rigWorld } from "../shadow-transform-refresh";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { BootProfile } from "./crew-boot-profile";
import {
  createGaitSpace,
  createPoseMix,
  type GaitBlend,
  type GaitSet,
  type GaitStance,
} from "./crew-gait";

/**
 * Movement of one crew member's body over the deck, run on the study rig after Babylon's clips.
 *
 * `pose` picks the authored gait for the measured travel, turns the hips toward it and carries any
 * change of source across without a jump. `plant` then owns the feet: a standing foot is held to
 * the deck where it landed, rolling about its heel or toe hinge, and a foot that has drifted away
 * from where the body wants it takes a step. Presentation only; nothing here moves the character.
 */
export type StrideInput = {
  dt: number;
  /** Standing on a deck under foot control; otherwise the clips keep the whole body. */
  onDeck: boolean;
  /** The travel set that owns the legs, or undefined while a clip does. */
  stance?: GaitStance;
  /** The travel set owns the arms, trunk and head as well. */
  upper: boolean;
  /** The hips the current upper clip was authored over (its own pelvis rotation). */
  upperHips?: Quaternion;
  /** Keep the chest on the actor's facing while the hips follow the feet. */
  aiming: boolean;
  /** Faces the same way whatever way it steps, with free arms. */
  steady?: boolean;
  moving: boolean;
  /** Metres per second the owner reports, used only while the body is not carried along (previews). */
  speed: number;
  travelYaw: number;
  /** Height of the floor under a point of the deck frame, where it is not level (stairs). */
  ground?: (x: number, z: number) => number;
  /** Down behind cover: hips low, trunk over the knees, eyes ahead. */
  ducked?: boolean;
  /** Something else moves the body along; it takes no steps of its own. */
  carried?: boolean;
};

/** Thighs and shins hinge about their own x. */
const ACROSS = new Vector3(1, 0, 0);
const LEGS = ["R", "L"] as const;
/** Decay rate of a critically damped spring from its half-life in seconds. */
const rate = (halfLife: number) => (2 * Math.LN2) / halfLife;
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const wrap01 = (n: number) => n - Math.floor(n);
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
const ease = (t: number) => t * t * t * (t * (6 * t - 15) + 10);

/** Critically damped value that keeps its velocity when the goal moves. */
class Spring {
  x = 0;
  v = 0;
  to(goal: number, halfLife: number, dt: number) {
    const y = rate(halfLife),
      d = this.x - goal,
      j = this.v + d * y,
      e = Math.exp(-y * dt);
    this.x = goal + (d + j * dt) * e;
    this.v = (this.v - j * y * dt) * e;
    return this.x;
  }
  set(x: number, v = 0) {
    this.x = x;
    this.v = v;
  }
}

/** Tuning, seconds and rig metres. */
const PACE_HALF_LIFE = 0.045;
const COURSE_HALF_LIFE = 0.055;
const TURN_HALF_LIFE = 0.075;
const SWITCH_HALF_LIFE = 0.075;
const UNTURNED = Quaternion.Identity();
const SWING_HALF_LIFE = 0.05;
const THROWN_HALF_LIFE = 0.03;
/** A planted foot this far from where the body wants it lets go early. */
const MAX_DRIFT = 0.26;
const MAX_TWIST = 0.7;
/** The hips come down this far for a planted foot that is nearly out of reach. */
const REACH_SLACK = 0.012;
/** A lifting foot stays on its spot until it is this far off the deck. */
const PEEL_CLEAR = 0.006,
  QUICK = 0.008;
/** For this long after a sharp turn, a foot must have reach left for this much more travel. */
const SWERVE = 0.2,
  OUTLOOK = 0.08;
const LAUNCH = 0.12,
  LAUNCH_DIP = 0.045;
/** A foot that has to let go early clears the deck by this much at once. */
const LET_GO = 0.012;
/** The last of a leg's length is given up gradually. */
const SOFT_REACH = 0.01;
/** Standing: errors that make a foot step at once, and small ones it tidies up after a moment. */
const STEP_DRIFT = 0.07;
const STEP_TWIST = 0.42;
const TIDY_DRIFT = 0.022;
const TIDY_TWIST = 0.14;
/** Least height of a sole half way through its swing. */
const CLEARANCE = 0.035;
/** The edge of the sole takes over from the toe hinge once it reaches this much further out. */
const EDGE = 0.022;
/** A body thrown into reverse has a foot under it again this soon, seconds, if its legs can move
 * this many times faster than the stride for that long. */
const CATCH = 0.13,
  RUSH = 1.7;
/** On stairs: how much shorter the steps get, how far the hips come down for the lower foot, how
 * far the trunk leans into the climb, all per metre of rise over a metre of run. */
const SHORTER = 0.75,
  SETTLE = 0.14,
  DOWN_SETTLE = 0.21,
  INTO = 0.16;
/** The lower of two feet may be this far down, moving and standing. */
const STAIR_GIVE = 0.13,
  DOWN_GIVE = 0.24,
  STAIR_STAND = 0.3;
/** How much further along the slope a foot lands than on the flat, metres per metre of rise. */
const LEAD = 0.15,
  ASIDE = 0.36;
/** Shortest a folded leg gets, of its length. */
const FOLDED = 0.46;
/** A foot is moved at most this far to stand whole on one step, this much inside its edges. */
const FOOTING = 0.24,
  SHY = 0.14,
  LEDGE = 0.03,
  OVERHANG = 0.08,
  SIGHT = 0.4;
/** Ducked down: how high the hips are and how far behind the feet, standing and
 * walking, and how far each part of the
 * trunk leans over the knees, radians. The arms take the weapon along by less. */
const DUCK = {
  hips: 0.26,
  back: 0.22,
  striding: 0.07,
  /** Least height of the middle of a knee: a lower one goes out to the side. */
  knee: 0.15,
  lean: {
    pelvis: 0.35,
    spine: 0.7,
    chest: 0.92,
    neck: 0.4,
    head: -0.12,
    arms: 0.3,
    elbows: -0.55,
  },
};
/** Aiming on the spot, one foot stands ahead of the other, apart, and the knees give a little. */
const GUARD = {
  R: { side: 0.03, ahead: -0.13 },
  L: { side: -0.03, ahead: 0.15 },
  sink: 0.03,
};
/** Closer to the deck than this counts as touching it. */
const TOUCH = 0.005;

class Foot {
  thigh: TransformNode;
  shin: TransformNode;
  foot: TransformNode;
  toe: TransformNode;
  l1: number;
  l2: number;
  /** Where the current source puts the ankle, rig space, and last frame's in deck space. */
  aim = Vector3.Zero();
  aimed = Vector3.Zero();
  /** Goal this frame, rig space. */
  ankle = Vector3.Zero();
  rotation = new Quaternion();
  toeRotation = new Quaternion();
  /** Knee axis, rig space, pointing to the character's right. */
  hinge = Vector3.Zero();
  /** What was last shown, deck space. */
  shown = Vector3.Zero();
  shownRate = Vector3.Zero();
  /** The source has just changed: its own speed is known one frame later. */
  fresh = false;
  locked = false;
  onHeel = false;
  anchor = Vector3.Zero();
  anchorYaw = 0;
  offX = new Spring();
  offZ = new Spring();
  twist = new Spring();
  lift = new Spring();
  /** How far the knee of a ducking body is turned out, radians. */
  splay = new Spring();
  /** Seconds into a standing step, or -1. */
  step = -1;
  stepTime = 0.2;
  stepX = 0;
  stepZ = 0;
  stepTwist = 0;
  /** Height above the deck the step began at. */
  stepGap = 0;
  /** Height of the sole above the deck as last shown. */
  gap = 0;
  /** Set when a stance had to let go before its time. */
  released = false;
  /** Just let go of the deck and not yet clear of it. */
  leaving = false;
  /** Cycle position, 0 as this foot lands. */
  phase = 0;
  /** Height in the deck frame of the floor this foot goes by, and from the rig's own, rig units. */
  level = 0;
  base = 0;
  /** Where it left the floor, and where it is going to land: x, height, z. */
  from = Vector3.Zero();
  land = Vector3.Zero();
  /** The step it lands on has been chosen; how far it goes out of its way to stand on it. */
  chosen = false;
  asideX = 0;
  asideZ = 0;
  /** How far in front of the hip it lands, going by its last landing. */
  before = -1;
  /** How far its ankle still travels over a planted heel until the foot is flat, likewise. */
  roll = 0;
  struck = Vector3.Zero();
  held = false;
  constructor(
    joints: ReadonlyMap<string, TransformNode>,
    public side: "L" | "R",
  ) {
    this.thigh = joints.get(`thigh.${side}`)!;
    this.shin = joints.get(`shin.${side}`)!;
    this.foot = joints.get(`foot.${side}`)!;
    this.toe = joints.get(`toe.${side}`)!;
    this.l1 = this.shin.position.length();
    this.l2 = this.foot.position.length();
  }
}

export function createCrewStride(
  joints: ReadonlyMap<string, TransformNode>,
  rig: TransformNode,
  /** The deck: positions are held in this frame. */
  deck: TransformNode,
  set: GaitSet,
  upperJoints: ReadonlySet<string>,
  boots: () => Record<"L" | "R", BootProfile>,
) {
  const spaces = {
    stand: createGaitSpace(set, "stand"),
    crouch: createGaitSpace(set, "crouch"),
    carry: createGaitSpace(set, "carry"),
  };
  const still = {
    stand: set.clips.get("gait.stand"),
    crouch: set.clips.get("gait.crouch"),
    carry: set.clips.get("gait.stand"),
  };
  const rootNode = joints.get("root"),
    pelvis = joints.get("pelvis"),
    spine = joints.get("spine");
  if (!spaces.stand || !still.stand || !rootNode || !pelvis || !spine) return;
  const mix = createPoseMix(set.joints.length);
  const layer = set.joints.flatMap((name, index) => {
    const joint = joints.get(name);
    if (!joint) return [];
    return [
      {
        joint,
        index,
        upper: upperJoints.has(name),
        hips: name === "pelvis",
        raw: null as Quaternion | null,
        pose: new Quaternion(),
        /** Last two poses before the feet were placed, for carrying speed across a switch. */
        last: new Quaternion(),
        before: new Quaternion(),
        /** Rotation still owed to the previous source, and its rate. */
        offset: Vector3.Zero(),
        offsetRate: Vector3.Zero(),
      },
    ];
  });
  const hips = layer.find((l) => l.hips)!;
  const trunk = ["spine", "chest", "neck", "head"].map((name) =>
    layer.find((l) => l.joint === joints.get(name))!,
  );
  const feet = LEGS.map((side) => new Foot(joints, side));
  /** The parts that lean when ducking, each with the part that carries it. */
  const leaning = (
    [
      ["spine", "pelvis", "spine"],
      ["chest", "spine", "chest"],
      ["neck", "chest", "neck"],
      ["head", "neck", "head"],
      ["shoulder.R", "chest", "arms"],
      ["shoulder.L", "chest", "arms"],
      ["upper_arm.R", "shoulder.R", "arms"],
      ["upper_arm.L", "shoulder.L", "arms"],
      ["forearm.R", "upper_arm.R", "elbows"],
      ["forearm.L", "upper_arm.L", "elbows"],
    ] as const
  ).flatMap(([name, parent, by]) => {
    const joint = joints.get(name);
    return joint && joint.parent === joints.get(parent)
      ? [
          {
            joint,
            parent,
            name,
            by,
            was: new Quaternion(),
            now: new Quaternion(),
          },
        ]
      : [];
  });
  const leant = new Map(leaning.map((l) => [l.name as string, l]));
  const legLayer = new Map(layer.map((l) => [l.joint, l]));
  const rootQ = rootNode.rotationQuaternion!.clone(),
    rootInv = rootQ.conjugate();
  /** A foot at rest, flat on the floor and pointing ahead. */
  const flatFoot = feet.map((f) =>
    [pelvis, f.thigh, f.shin, f.foot].reduce(
      (q, joint) => q.multiply(joint.rotationQuaternion!),
      rootQ.clone(),
    ),
  );

  const rigToDeck = new Matrix(),
    deckToRig = new Matrix(),
    scratchM = new Matrix();
  const q1 = new Quaternion(),
    q2 = new Quaternion(),
    q3 = new Quaternion(),
    q4 = new Quaternion(),
    pelvisQ = new Quaternion();
  const v1 = Vector3.Zero(),
    v2 = Vector3.Zero(),
    v3 = Vector3.Zero(),
    v4 = Vector3.Zero();
  const aimDeck = Vector3.Zero();
  const rawPelvis = Vector3.Zero(),
    pelvisGoal = Vector3.Zero(),
    lastPelvis = Vector3.Zero(),
    hipsRate = [0, 0, 0],
    pelvisOffset = [new Spring(), new Spring(), new Spring()];
  /** Rise of the floor per metre along the deck's x and z, and whether it is uneven at all. */
  const riseX = new Spring(),
    riseZ = new Spring();
  let uneven = false,
    ground: StrideInput["ground"],
    /** Rise along the travel, metres per metre. */
    climb = 0,
    pitch = 0;
  /** Speed over the deck, and the deck-frame direction of it. */
  const pace = new Spring(),
    course = new Spring(),
    /** The direction the steps are authored for. */
    heeding = new Spring(),
    hurry = new Spring();
  hurry.set(1);
  /** How much of the stride a held item's trunk takes on, and whether it turns with the hips. */
  const rides = new Spring(),
    turns = new Spring(),
    /** How much is left of the step from one stride's trunk to the next one's. */
    trailing = new Spring();
  const strides = trunk.map(() => ({
    last: new Quaternion(),
    step: new Quaternion(),
  }));
  let lending = false;
  const drop = new Spring(),
    ducking = new Spring(),
    /** How far the hips of a ducking body are behind its feet. */
    seated = new Spring(),
    /** How far the knees of an aiming body give. */
    guard = new Spring(),
    shift = new Spring(),
    facing = new Spring();
  const travelled = Vector3.Zero(),
    /** Last frame's travel, and how this frame's differs from it. */
    carriedLast = Vector3.Zero(),
    shove = Vector3.Zero(),
    was = Vector3.Zero();
  /** Travel of a body that walks on the spot (previews), added to its deck position. */
  const conveyor = Vector3.Zero();
  let applied = false,
    placed = false,
    history = 0,
    source = "",
    upperSource = "",
    owed = false,
    phase = 0,
    /** Seconds into the standing loop; everyone starts somewhere else in it. */
    idleTime = (rig.uniqueId % 11) * 1.09,
    playback = 0,
    moving = false,
    stillFor = 0,
    setOff = 0,
    halted = 0,
    awayFor = 0,
    aimlessFor = 1,
    leading = false,
    veered = false,
    /** Seconds since the body was sent back the way it came. */
    thrown = 9,
    /** Seconds since the travel last changed direction outright. */
    swerved = 9,
    settling = false,
    switched = false,
    lastCycles = 0,
    pausedFor = 0,
    lag = 0,
    speed = 0,
    blend: GaitBlend | undefined,
    worst = 0,
    planted = false;

  const toLog = (q: Quaternion, out: Vector3) => {
    const s = q.w < 0 ? -1 : 1,
      n = Math.hypot(q.x, q.y, q.z);
    const k = n < 1e-9 ? 2 * s : (2 * Math.atan2(n, q.w * s) * s) / n;
    return out.copyFromFloats(q.x * k, q.y * k, q.z * k);
  };
  const fromLog = (v: Vector3, out: Quaternion) => {
    const a = v.length();
    const k = a < 1e-9 ? 0.5 : Math.sin(a / 2) / a;
    return out.copyFromFloats(v.x * k, v.y * k, v.z * k, Math.cos(a / 2));
  };
  const aboutUp = (a: number, out: Quaternion) =>
    out.copyFromFloats(0, Math.sin(a / 2), 0, Math.cos(a / 2));
  const turn = (v: Vector3, q: Quaternion, out: Vector3) =>
    v.applyRotationQuaternionToRef(q, out);
  /** Yaw of a rig-space direction about up, zero along the facing (-Z). */
  const yawOf = (v: Vector3) => Math.atan2(-v.x, -v.z);
  const between = (a: Vector3, b: Vector3, out: Quaternion) => {
    const la = a.length(),
      lb = b.length();
    const w = la * lb + Vector3.Dot(a, b);
    if (w < 1e-9) return out.copyFromFloats(1, 0, 0, 0);
    Vector3.CrossToRef(a, b, v4);
    return out.copyFromFloats(v4.x, v4.y, v4.z, w).normalize();
  };
  const onDeckPoint = (p: Vector3, out: Vector3) => {
    Vector3.TransformCoordinatesToRef(p, rigToDeck, out);
    out.addInPlace(conveyor);
    return out;
  };
  const inRig = (p: Vector3, out: Vector3) => {
    p.subtractToRef(conveyor, out);
    return Vector3.TransformCoordinatesToRef(out, deckToRig, out);
  };

  /** Lowest point of the sole relative to the ankle. */
  const lowest = (shape: BootProfile, foot: Quaternion, toe: Quaternion) => {
    let low = Infinity;
    for (const p of shape.foot) low = Math.min(low, turn(p, foot, v4).y);
    turn(shape.toeJoint, foot, v3);
    for (const p of shape.toe) low = Math.min(low, turn(p, toe, v4).y + v3.y);
    return low;
  };

  /** Floor height under a point that may lie on the conveyor, in the deck frame. */
  const floorAt = (x: number, z: number) => {
    const h = ground?.(x - conveyor.x, z - conveyor.z);
    return Number.isFinite(h) ? h! : rigToDeck.m[13];
  };
  const toBase = (height: number) =>
    (height - rigToDeck.m[13]) / rigToDeck.m[5];
  /** Uneven floors: the slope under the body, and each foot's floor seen from where it now is. */
  const survey = (input: StrideInput, dt: number, afresh: boolean) => {
    ground = input.ground;
    if (!ground && !uneven) return;
    const x = was.x + conveyor.x,
      z = was.z + conveyor.z;
    let gx = 0,
      gz = 0;
    // Steps come in whole treads, so one distance alone would see too few or too many of them.
    for (const d of [0.32, 0.45, 0.6, 0.75]) {
      gx += (floorAt(x + d, z) - floorAt(x - d, z)) / d / 8;
      gz += (floorAt(x, z + d) - floorAt(x, z - d)) / d / 8;
    }
    if (afresh) {
      riseX.set(gx);
      riseZ.set(gz);
    } else {
      riseX.to(gx, 0.08, dt);
      riseZ.to(gz, 0.08, dt);
    }
    for (const f of feet) {
      if (afresh || !uneven) f.level = floorAt(f.shown.x, f.shown.z);
      f.base = toBase(f.level);
    }
    climb = moving
      ? riseX.x * Math.sin(course.x) + riseZ.x * Math.cos(course.x)
      : 0;
    uneven =
      !!ground ||
      Math.abs(riseX.x) + Math.abs(riseZ.x) > 0.004 ||
      feet.some((f) => Math.abs(f.base) > 0.0005);
    if (!uneven) for (const f of feet) f.base = f.asideX = f.asideZ = 0;
  };
  const steepness = () => Math.max(0.02, Math.hypot(riseX.x, riseZ.x));
  /** How far the floor stays level from here, up the slope or down it, metres. */
  const levelFor = (x: number, z: number, upX: number, upZ: number) => {
    const here = floorAt(x, z);
    const same = (d: number) =>
      Math.abs(floorAt(x + upX * d, z + upZ * d) - here) < 0.02;
    let near = 0,
      far = 0.04;
    while (same(far)) {
      if (far >= SIGHT) return SIGHT;
      near = far;
      far += 0.04;
    }
    for (let i = 0; i < 4; i++) {
      const mid = (near + far) / 2;
      if (same(mid)) near = mid;
      else far = mid;
    }
    return near;
  };
  /** The line along the edges of the steps here, on the way up or down them. */
  const edgesAt = (x: number, z: number) => {
    const upX = riseX.x / steepness(),
      upZ = riseZ.x / steepness();
    const here = floorAt(x, z),
      ahead = levelFor(x, z, upX, upZ);
    if (ahead >= SIGHT) return here;
    const behind = levelFor(x, z, -upX, -upZ),
      next = floorAt(x + upX * (ahead + 0.01), z + upZ * (ahead + 0.01));
    return here + (next - here) * (behind / (ahead + behind));
  };
  /** Highest floor under this foot with its ankle here, and what it covers along the slope. */
  const cover = { top: 0, back: 0, front: 0 };
  const under = (
    shape: BootProfile,
    f: Foot,
    x: number,
    z: number,
    upX = 0,
    upZ = 0,
    /** Standing flat there, whatever it is doing now. */
    flat = false,
  ) => {
    cover.top = -Infinity;
    cover.back = Infinity;
    cover.front = -Infinity;
    const see = (p: Vector3) => {
      Vector3.TransformNormalToRef(p, rigToDeck, v4);
      cover.top = Math.max(cover.top, floorAt(x + v4.x, z + v4.z));
      const along = v4.x * upX + v4.z * upZ;
      cover.back = Math.min(cover.back, along);
      cover.front = Math.max(cover.front, along);
    };
    if (flat) {
      turn(shape.forward, f.rotation, v3);
      aboutUp(yawOf(v3), q3).multiplyToRef(flatFoot[feet.indexOf(f)], q4);
    } else aboutUp(f.twist.x, q3).multiplyToRef(f.rotation, q4);
    for (const p of shape.foot) see(turn(p, q4, v4));
    turn(shape.toeJoint, q4, v3);
    if (!flat) q3.multiplyToRef(f.toeRotation, q4);
    for (const p of shape.toe) see(turn(p, q4, v4).addInPlace(v3));
    return cover;
  };
  /** Moves a landing so the whole foot stands on one step, if one is deep enough. */
  const footing = (shape: BootProfile, f: Foot, x: number, z: number) => {
    const steep = Math.hypot(riseX.x, riseZ.x);
    let aside = 0;
    if (steep > 0.15) {
      const upX = riseX.x / steep,
        upZ = riseZ.x / steep;
      const { back, front } = under(shape, f, x, z, upX, upZ, true);
      const mid = (back + front) / 2,
        half = (front - back) / 2 + LEDGE;
      const mx = x + upX * mid,
        mz = z + upZ * mid;
      const ahead = levelFor(mx, mz, upX, upZ),
        behind = levelFor(mx, mz, -upX, -upZ);
      const wall = half + (moving && climb < 0 ? 0.045 : 0);
      // The wall of the next step is always uphill; downhill the sole may reach out over the edge.
      aside =
        ahead < wall
          ? ahead - wall
          : behind < half - OVERHANG
            ? Math.min(half - OVERHANG - behind, ahead - wall)
            : 0;
      // Rather onto the next step than back from it, which would leave the leg behind.
      if (moving && climb > 0.15 && aside < -SHY) aside = ahead + half;
      aside = clamp(aside, -FOOTING, FOOTING);
      f.asideX = upX * aside;
      f.asideZ = upZ * aside;
    } else f.asideX = f.asideZ = 0;
    f.land.x = x + f.asideX;
    f.land.z = z + f.asideZ;
    f.land.y = under(shape, f, f.land.x, f.land.z, 0, 0, true).top;
  };

  const forget = () => {
    history = 0;
    uneven = false;
    climb = pitch = 0;
    placed = false;
    owed = false;
    moving = false;
    phase = lag = speed = 0;
    hurry.set(1);
    source = upperSource = "";
    for (const s of [pace, course, heeding, ...pelvisOffset, drop, shift])
      s.set(0);
    for (const l of layer) {
      l.offset.setAll(0);
      l.offsetRate.setAll(0);
    }
    for (const f of feet) {
      f.locked = f.released = f.leaving = f.held = f.chosen = false;
      f.base = f.asideX = f.asideZ = 0;
      f.before = -1;
      f.step = -1;
      f.offX.set(0);
      f.offZ.set(0);
      f.twist.set(0);
      f.lift.set(0);
    }
  };

  /** Where the body is on the deck and how it has moved since the last frame. */
  const measure = (input: StrideInput) => {
    // A moved parent needs a refresh even in the same Babylon render ID.
    // Forcing an unchanged deck invalidates every other person on it.
    const world = rigWorld(rig);
    rigWorld(deck).invertToRef(scratchM);
    world.multiplyToRef(scratchM, rigToDeck);
    rigToDeck.invertToRef(deckToRig);
    rigToDeck.getTranslationToRef(v1);
    v2.copyFromFloats(0, 0, -1);
    Vector3.TransformNormalToRef(v2, rigToDeck, v3);
    const heading = Math.atan2(v3.x, v3.z);
    const dt = input.dt;
    let afresh = !placed;
    if (!placed) {
      was.copyFrom(v1);
      facing.set(heading);
      placed = true;
    }
    v1.subtractToRef(was, travelled);
    was.copyFrom(v1);
    // Over an obstacle: the legs stay under the body as they are, wherever it is taken.
    if (input.carried) {
      conveyor.subtractInPlace(travelled);
      travelled.setAll(0);
    }
    // A relocation is not a step: keep the pose and plant the feet afresh.
    if (Math.hypot(travelled.x, travelled.z) > Math.max(0.5, dt * 14)) {
      travelled.setAll(0);
      afresh = true;
      for (const f of feet) {
        f.locked = false;
        f.offX.set(0);
        f.offZ.set(0);
      }
      facing.set(heading);
    }
    travelled.y = 0;
    travelled.subtractToRef(carriedLast, shove);
    carriedLast.copyFrom(travelled);
    const carried = travelled.length();
    pausedFor = input.moving && carried < 1e-6 ? pausedFor + dt : 0;
    if (input.moving && pausedFor > 0.12 && dt > 0) {
      // Rig-space travel direction, mapped to the deck.
      v2.copyFromFloats(
        Math.sin(input.travelYaw),
        0,
        -Math.cos(input.travelYaw),
      );
      Vector3.TransformNormalToRef(v2, rigToDeck, v3);
      v3.y = 0;
      v3.normalize().scaleToRef(input.speed * dt, travelled);
      conveyor.addInPlace(travelled);
    }
    if (dt > 0) {
      const now = travelled.length() / dt;
      // Bodies here reach full pace within a frame or two, and so must the first step.
      setOff = now < 0.15 ? 0 : setOff + dt;
      halted = now < 0.15 ? halted + dt : 0;
      const half = setOff > 0 && setOff < 0.1 ? 0.006 : PACE_HALF_LIFE;
      pace.to(now, half, dt);
      // Pace and direction ease separately: a body thrown into reverse keeps its stride length
      // and swings the direction round instead of stalling half way.
      if (now > 0.15) {
        const to = Math.atan2(travelled.x, travelled.z);
        if (!moving && pace.x < 0.3 + now * 0.5) course.set(to);
        course.x = to + wrapAngle(course.x - to);
        course.to(to, setOff < 0.05 ? 0.006 : COURSE_HALF_LIFE, dt);
        // Steps change direction at once when the body does; the pose change is carried across as
        // one move instead of flicking through every direction between.
        if (Math.abs(wrapAngle(to - heeding.x)) > 0.35) {
          // Thrown back the way it came, the body leaves any planted foot behind.
          if (moving && Math.abs(wrapAngle(to - heeding.x)) > 1.9) thrown = 0;
          heeding.set(to);
          veered = true;
          if (moving) swerved = 0;
        } else {
          heeding.x = to + wrapAngle(heeding.x - to);
          heeding.to(to, COURSE_HALF_LIFE, dt);
        }
      }
    }
    speed = Math.max(0, pace.x);
    thrown += dt;
    swerved += dt;
    // The hips follow the facing a moment late, so a turn passes through the legs.
    const astray = moving ? wrapAngle(course.x - heading) : 0;
    awayFor = Math.abs(astray) > 1.9 ? awayFor + dt : 0;
    // Free crew always turn to face where they go, so the hips lead into the new direction, round
    // the same way as the body. Aiming, or carried backwards for long, they step sideways instead.
    aimlessFor = input.aiming || input.steady ? 0 : aimlessFor + dt;
    leading = moving && aimlessFor > 0.06 && awayFor < 0.35;
    facing.x = heading + wrapAngle(facing.x - heading);
    facing.to(leading ? heading + astray : heading, TURN_HALF_LIFE, dt);
    v3.copyFromFloats(Math.sin(facing.x), 0, Math.cos(facing.x));
    Vector3.TransformNormalToRef(v3, deckToRig, v2);
    lag = wrapAngle(yawOf(v2));
    survey(input, dt, afresh);
  };

  /** Travel heading relative to the hips, clockwise. */
  const travelHeading = () => {
    if (leading) return 0;
    v3.copyFromFloats(Math.sin(heeding.x), 0, Math.cos(heeding.x));
    Vector3.TransformNormalToRef(v3, deckToRig, v2);
    return wrapAngle(-yawOf(v2) + lag);
  };

  const startStride = (heading: number, duty: number) => {
    // Lift the foot that is already in the air, or the one trailing the way we are leaving.
    const airborne = feet.findIndex((f) => f.step >= 0);
    let lead = airborne;
    if (lead < 0) {
      const a = heading - lag;
      const along = feet.map((f) => {
        inRig(f.shown, v1);
        return v1.x * Math.sin(a) - v1.z * Math.cos(a);
      });
      lead =
        Math.abs(along[0] - along[1]) < 0.02
          ? Math.sin(a) < 0
            ? 1
            : 0
          : along[0] < along[1]
            ? 0
            : 1;
    }
    // The other foot is under the body, so it is half way through its stance.
    phase = wrap01((lead === 0 ? 0.5 : 0) + duty / 2);
  };

  /** A standing foot steps to where it belongs. */
  const stepHome = (f: Foot) => {
    f.step = 0;
    f.locked = false;
    f.stepX = f.offX.x;
    f.stepZ = f.offZ.x;
    f.stepTwist = f.twist.x;
    f.stepGap = 0;
    f.chosen = false;
    f.stepTime =
      0.2 +
      0.3 * Math.min(0.3, Math.hypot(f.stepX, f.stepZ)) +
      0.04 * Math.abs(f.stepTwist);
  };

  /** The body has stopped: bring whatever is in the air down beneath it, the nearer foot first. */
  const settle = () => {
    const flying = feet
      .filter((f) => !f.locked)
      .sort((a, b) => b.phase - a.phase);
    flying.forEach((f, i) => {
      f.step = 0;
      f.stepTime = 0.2 + i * 0.12;
      f.stepX = f.offX.x;
      f.stepZ = f.offZ.x;
      f.stepTwist = f.twist.x;
      f.stepGap = f.gap;
      f.chosen = false;
    });
  };

  /** Uneven floor: the height a foot in the air goes by on its way to the step it will land on. */
  const approach = (
    f: Foot,
    shape: BootProfile,
    aimed: Vector3,
    hipsAt: Vector3,
    dt: number,
  ) => {
    if (f.locked) {
      f.held = true;
      if (moving && blend && f.phase > blend.duty * 0.35 && f.phase < 0.5) {
        const went =
          (f.shown.x - f.struck.x) * Math.sin(heeding.x) +
          (f.shown.z - f.struck.z) * Math.cos(heeding.x);
        f.roll += (clamp(went, -0.08, 0.08) - f.roll) * 0.3;
      }
      return;
    }
    if (f.held) {
      f.held = false;
      f.chosen = false;
      f.from.copyFromFloats(f.shown.x, f.level, f.shown.z);
    }
    let share: number;
    if (moving && blend) {
      const dx = Math.sin(heeding.x),
        dz = Math.cos(heeding.x);
      onDeckPoint(turn(f.thigh.position, pelvisQ, v2).addInPlace(hipsAt), v3);
      const ahead = (aimed.x - v3.x) * dx + (aimed.z - v3.z) * dz;
      // One that let go early is on its way to the next step already.
      const left = f.phase < (f.released ? 0.1 : blend.duty) ? 0 : 1 - f.phase;
      if (f.before < 0 || swerved < 0.02)
        [f.before, f.roll] = [
          blend.stride * blend.duty * 0.5,
          leading ? 0.025 : 0,
        ];
      // Straight on from here, it comes down this much further along.
      const more = left > 0 ? left * blend.stride + f.before - ahead : 0;
      if (left > 0 && left < 0.04) f.before += (ahead - f.before) * 0.5;
      const x = aimed.x + dx * more,
        z = aimed.z + dz * more;
      // Settled on one step half way there, unless the body goes somewhere else after all.
      if (
        !f.chosen ||
        Math.hypot(f.land.x - f.asideX - x, f.land.z - f.asideZ - z) > 0.12
      ) {
        // Further up on the way up and closer in on the way down, where the lower leg has to reach.
        const lead = clamp(Math.min(0, climb) * LEAD, -f.before, 0) + f.roll;
        footing(shape, f, x + dx * lead, z + dz * lead);
        f.land.x -= dx * f.roll;
        f.land.z -= dz * f.roll;
      }
      f.asideX = clamp(f.land.x - x, -ASIDE, ASIDE);
      f.asideZ = clamp(f.land.z - z, -ASIDE, ASIDE);
      f.chosen = left < 0.3;
      share = 1 - left / Math.max(0.05, 1 - blend.duty);
    } else {
      if (!f.chosen) footing(shape, f, aimed.x, aimed.z);
      f.chosen = true;
      share = f.step < 0 ? 1 : Math.min(1, f.step / f.stepTime / 0.8);
    }
    const x = f.land.x - f.from.x,
      z = f.land.z - f.from.z,
      far = x * x + z * z;
    if (far > 0.02)
      share = ((f.shown.x - f.from.x) * x + (f.shown.z - f.from.z) * z) / far;
    share = clamp(share, 0, 1);
    // In between it passes over the edges of the steps.
    const { front } = under(
      shape,
      f,
      f.shown.x,
      f.shown.z,
      riseX.x / steepness(),
      riseZ.x / steepness(),
    );
    const over = edgesAt(
      f.shown.x + (riseX.x / steepness()) * front + f.shownRate.x * dt * 0.4,
      f.shown.z + (riseZ.x / steepness()) * front + f.shownRate.z * dt * 0.4,
    );
    const off = Math.min(1, share * 8 + 0.4),
      down = Math.min(1, (1 - share) * 2.2);
    const goal =
      f.from.y + (f.land.y + (over - f.land.y) * down - f.from.y) * off;
    f.level += (goal - f.level) * (1 - Math.exp(-rate(0.008) * dt));
    f.base = toBase(f.level);
  };
  /** Uneven floor: never through a step on the way, and down on the one under the sole. */
  const touchDown = (
    f: Foot,
    shape: BootProfile,
    aimed: Vector3,
    authoredGap: number,
    dt: number,
  ) => {
    const x = aimed.x + f.offX.x,
      z = aimed.z + f.offZ.x;
    if (f.locked) {
      if (f.held) return;
      f.struck.copyFromFloats(x, 0, z);
      const roll = moving ? f.roll : 0;
      const top = under(
        shape,
        f,
        x + Math.sin(heeding.x) * roll,
        z + Math.cos(heeding.x) * roll,
        0,
        0,
        true,
      ).top;
      f.lift.x += f.base - toBase(top);
      f.level = top;
      f.base = toBase(top);
      if (authoredGap + f.lift.x < 0) f.lift.x = -authoredGap;
      return;
    }
    const over = (top: number) =>
      toBase(top) - f.base - (authoredGap + f.lift.x);
    // What it will be above a moment from now counts already, a little less.
    const now = over(under(shape, f, x, z).top),
      soon =
        over(
          under(
            shape,
            f,
            x + f.shownRate.x * dt * 2,
            z + f.shownRate.z * dt * 2,
          ).top,
        ) + 0.01;
    const up = Math.max(now, soon * 0.5);
    if (up > 0) f.lift.x += moving ? Math.min(up, dt * 5) : up;
  };

  /** Lean the trunk over the knees. The eyes stay on the way ahead. */
  const crouchDown = (weight: number) => {
    const { lean } = DUCK;
    const carried = (name: string) => leant.get(name)!;
    for (const l of leaning) {
      const parent = l.parent === "pelvis" ? pelvisQ : carried(l.parent).was;
      parent.multiplyToRef(l.joint.rotationQuaternion!, l.was);
    }
    const over = (angle: number, q: Quaternion, out: Quaternion) => {
      Quaternion.RotationAxisToRef(ACROSS, -angle * weight, q4);
      return q4.multiplyToRef(q, out);
    };
    over(lean.pelvis, pelvisQ, pelvisQ);
    rootInv.multiplyToRef(pelvisQ, pelvis.rotationQuaternion!);
    for (const l of leaning) {
      over(lean[l.by], l.was, l.now);
      const parent = l.parent === "pelvis" ? pelvisQ : carried(l.parent).now;
      parent.conjugateToRef(q3);
      q3.multiplyToRef(l.now, l.joint.rotationQuaternion!);
    }
  };

  return {
    /** Playback rate of the travelling legs relative to their authored cycle; 0 at rest. */
    get playback() {
      return moving ? playback : 0;
    },
    /** Cycle position: 0 as the right foot lands, 0.5 as the left foot lands. */
    get phase() {
      return phase;
    },
    /** How far the body is down behind cover, 0 to 1. */
    get ducked() {
      return clamp(ducking.x, 0, 1);
    },
    get travelling() {
      return moving;
    },
    /** How far the actor's facing is still ahead of the hips, radians left. */
    get ahead() {
      return moving && leading ? -lag : 0;
    },
    /** Whether the travel set is posing the arms and trunk this frame. */
    get ownsUpper() {
      return applied && upperSource === "gait";
    },
    /** Largest distance (m) between a held foot and where it is held. */
    get error() {
      return worst;
    },
    get inContact() {
      return planted;
    },
    restore() {
      if (!applied) return;
      applied = false;
      for (const l of layer) {
        if (l.raw && l.joint.rotationQuaternion === l.pose)
          l.joint.rotationQuaternion = l.raw;
        l.raw = null;
      }
      pelvis.position.copyFrom(rawPelvis);
    },
    reset: forget,
    pose(input: StrideInput) {
      const dt = clamp(input.dt, 0, 0.1);
      if (!input.onDeck && !history) return;
      if (input.onDeck || input.carried) measure({ ...input, dt });
      const stance = input.onDeck ? input.stance : undefined;
      const space = stance && spaces[stance];
      const nextUpper = stance && input.upper ? "gait" : "clip";
      for (const l of layer) {
        l.raw = l.joint.rotationQuaternion;
        if (l.raw) l.pose.copyFrom(l.raw);
      }
      rawPelvis.copyFrom(pelvis.position);
      pelvisGoal.copyFrom(rawPelvis);
      applied = true;

      // -------------------------------------------------- travel
      if (space && stance) {
        if (moving && halted > 0.024) {
          moving = false;
          stillFor = 0;
          settling = true;
        }
        // The frame that decides whether the body has stopped or only stuttered coasts along.
        const coasting = moving && halted > 0 && !!blend;
        const heading = travelHeading();
        // Up and down stairs the steps are shorter and there are more of them.
        const short = 1 - SHORTER * Math.min(0.8, Math.abs(climb));
        if (!coasting) blend = space(speed * short, heading);
        if (!moving && speed > 0.3 && setOff > 0) {
          moving = true;
          startStride(heading, blend!.duty);
        }
        const cycles = coasting
          ? lastCycles
          : travelled.length() / blend!.stride;
        lastCycles = cycles;
        // Sent back the way it came with both feet up, an aiming body needs one under it at once:
        // the foot that is nearer to landing hurries there, and the cycle goes on from that step.
        // Anyone else turns round, which their legs are busy with already.
        let rush = 1;
        if (
          moving &&
          cycles > 0 &&
          input.aiming &&
          thrown < 0.4 &&
          !feet.some((f) => f.locked)
        ) {
          const next = 1 - Math.max(phase, wrap01(phase + 0.5));
          rush = clamp(
            ((next / cycles) * dt) / Math.max(dt, CATCH - thrown),
            1,
            RUSH,
          );
        }
        hurry.to(rush, rush > hurry.x ? 0.02 : 0.03, dt);
        if (moving) phase = wrap01(phase + Math.min(0.2, cycles * hurry.x));
        playback = (blend!.playback / short) * hurry.x;
        const amplitude = moving ? blend!.amplitude : 0;
        idleTime += dt;
        const rest = still[stance];
        mix.begin();
        for (const part of blend!.parts)
          if (amplitude > 0) mix.add(part.clip, phase, part.weight * amplitude);
        if (rest && amplitude < 1)
          mix.add(rest, wrap01(idleTime / rest.seconds), 1 - amplitude);
        const share = rest ? 1 : amplitude;
        for (const l of layer) {
          if (l.upper && nextUpper !== "gait") continue;
          if (share <= 0) continue;
          mix.rotation(l.index, q1);
          if (share < 1) Quaternion.SlerpToRef(l.pose, q1, share, l.pose);
          else l.pose.copyFrom(q1);
        }
        if (share > 0) {
          mix.pelvis(v1);
          Vector3.LerpToRef(pelvisGoal, v1, share, pelvisGoal);
        }
        feet[0].phase = phase;
        feet[1].phase = wrap01(phase + 0.5);
      } else {
        moving = false;
        blend = undefined;
      }

      // Setting off and stopping are changes of source too: whole steps from the first one on.
      const nextSource = stance
        ? moving
          ? `${stance} ${leading ? "going" : "aside"}`
          : stance
        : "clip";

      // -------------------------------------------------- hips late into a turn
      if (input.onDeck && Math.abs(lag) > 1e-4) {
        // Pelvis motion lives under the root's fixed -90 degree turn.
        aboutUp(lag, q1);
        rootInv.multiplyToRef(q1, q2);
        q2.multiplyInPlace(rootQ);
        q2.multiplyToRef(hips.pose, hips.pose);
        turn(pelvisGoal, q2, pelvisGoal);
      }

      // -------------------------------------------------- where this source wants the ankles
      if (input.onDeck) {
        rootQ.multiplyToRef(hips.pose, pelvisQ);
        turn(pelvisGoal, rootQ, v1);
        for (const f of feet) {
          const pose = (joint: TransformNode) =>
            legLayer.get(joint)?.pose ?? joint.rotationQuaternion!;
          turn(f.thigh.position, pelvisQ, v2).addInPlace(v1);
          pelvisQ.multiplyToRef(pose(f.thigh), q1);
          v2.addInPlace(turn(f.shin.position, q1, v3));
          q1.multiplyInPlace(pose(f.shin));
          turn(f.foot.position, q1, f.aim).addInPlace(v2);
          // Set down with the body where it stands after the obstacle, and not where it stood before.
          if (input.carried) {
            onDeckPoint(f.aim, f.shown);
            f.shownRate.setAll(0);
            f.offX.set(0);
            f.offZ.set(0);
            f.twist.set(0);
            f.lift.set(0);
            f.locked = f.released = f.leaving = f.held = f.chosen = false;
            f.step = -1;
          }
        }
      }

      // -------------------------------------------------- change of source
      const legsSwitch =
        !!history && (nextSource !== source || (veered && moving && !leading));
      veered = false;
      const upperSwitch =
        !!history &&
        (nextUpper !== upperSource || (legsSwitch && nextUpper === "gait"));
      source = nextSource;
      upperSource = nextUpper;
      switched = legsSwitch;
      if (legsSwitch || upperSwitch) {
        for (const l of layer) {
          if (!(l.upper ? upperSwitch : legsSwitch)) continue;
          // Whatever still differs from the new source is owed, along with its current speed.
          l.pose.conjugateToRef(q1);
          l.last.multiplyToRef(q1, q2);
          toLog(q2, l.offset);
          if (history > 1 && dt > 0) {
            l.before.conjugateToRef(q1);
            l.last.multiplyToRef(q1, q2);
            toLog(q2, l.offsetRate).scaleInPlace(1 / dt);
            const n = l.offsetRate.length();
            if (n > 14) l.offsetRate.scaleInPlace(14 / n);
          } else l.offsetRate.setAll(0);
        }
        if (legsSwitch)
          [
            lastPelvis.x - pelvisGoal.x,
            lastPelvis.y - pelvisGoal.y,
            lastPelvis.z - pelvisGoal.z,
          ].forEach((d, i) =>
            pelvisOffset[i].set(
              d,
              history > 1 && dt > 0 ? clamp(hipsRate[i] / dt, -1.5, 1.5) : 0,
            ),
          );
        owed = true;
        // Feet are carried across by where they are, not by joint angles, which would swing them
        // through the deck.
        if (legsSwitch && input.onDeck)
          for (const f of feet) {
            f.shownRate.scaleToRef(f.locked ? 0 : dt, v1).addInPlace(f.shown);
            // A swinging foot belongs to the body: it is thrown back along with it.
            if (moving && !f.locked) v1.addInPlace(shove);
            onDeckPoint(f.aim, v2);
            v1.subtractInPlace(v2);
            f.offX.set(v1.x);
            f.offZ.set(v1.z);
            inRig(f.shown, v3);
            f.lift.set(v3.y - f.aim.y - f.base);
            f.twist.set(0);
            f.fresh = true;
            if (!f.locked) {
              // On to another step from wherever it has got to.
              f.from.copyFromFloats(f.shown.x, f.level, f.shown.z);
              f.chosen = false;
            }
          }
        if (settling) settle();
      }
      settling = false;
      if (owed) {
        const y = rate(SWITCH_HALF_LIFE),
          e = Math.exp(-y * dt);
        let left = 0;
        for (const l of layer) {
          const o = l.offset,
            r = l.offsetRate;
          if (o.lengthSquared() + r.lengthSquared() < 1e-10) continue;
          for (const k of ["x", "y", "z"] as const) {
            const j = r[k] + o[k] * y;
            o[k] = (o[k] + j * dt) * e;
            r[k] = (r[k] - j * y * dt) * e;
          }
          left = Math.max(left, o.length(), r.length() * 0.02);
          fromLog(o, q1).multiplyToRef(l.pose, l.pose);
        }
        for (const s of pelvisOffset) {
          s.to(0, SWITCH_HALF_LIFE, dt);
          left = Math.max(left, Math.abs(s.x));
        }
        pelvisGoal.addInPlaceFromFloats(
          pelvisOffset[0].x,
          pelvisOffset[1].x,
          pelvisOffset[2].x,
        );
        if (left < 0.0015) {
          owed = false;
          for (const l of layer) {
            l.offset.setAll(0);
            l.offsetRate.setAll(0);
          }
          for (const s of pelvisOffset) s.set(0);
        }
      }
      // Into the climb, and back from the way down.
      if (uneven || Math.abs(pitch) > 1e-4) {
        v3.copyFromFloats(0, 0, -1);
        Vector3.TransformNormalToRef(v3, rigToDeck, v4);
        const facingRise = uneven
          ? (riseX.x * v4.x + riseZ.x * v4.z) / v4.length()
          : 0;
        const goal =
          input.stance && !input.aiming
            ? facingRise * INTO * Math.min(1, speed / 2)
            : 0;
        pitch += (goal - pitch) * (1 - Math.exp(-rate(0.09) * dt));
        rootQ.multiplyToRef(hips.pose, q1);
        q1.conjugateToRef(q2);
        Quaternion.RotationAxisToRef(ACROSS, -pitch, q3);
        q2.multiplyInPlace(q3).multiplyInPlace(q1);
        q2.multiplyToRef(trunk[0].pose, trunk[0].pose);
      }
      for (const l of layer) {
        l.before.copyFrom(l.last);
        l.last.copyFrom(l.pose);
      }
      hipsRate[0] = pelvisGoal.x - lastPelvis.x;
      hipsRate[1] = pelvisGoal.y - lastPelvis.y;
      hipsRate[2] = pelvisGoal.z - lastPelvis.z;
      lastPelvis.copyFrom(pelvisGoal);
      history = Math.min(2, history + 1);

      // -------------------------------------------------- borrowed arms over these hips
      if (stance && nextUpper !== "gait") {
        // A held item's trunk was authored over quiet hips. An aim keeps those and lets only a
        // little of the stride through; ready arms ride on the trunk of the stride itself, so the
        // whole body walks while the hands keep their hold.
        rides.to(input.aiming ? 0.12 : moving ? 0.62 : 0.3, 0.07, dt);
        turns.to(input.aiming ? 0 : 1, 0.07, dt);
        rootQ.multiplyToRef(hips.pose, pelvisQ);
        rootQ.multiplyToRef(input.upperHips ?? hips.raw ?? hips.pose, q1);
        aboutUp(lag * turns.x, q2).multiplyToRef(q1, q1);
        // Down both trunks from the hips in rig space: q1 as held, q4 as striding, q3 as shown.
        q4.copyFrom(pelvisQ);
        q3.copyFrom(pelvisQ);
        if (!lending) trailing.set(0);
        else if (legsSwitch) trailing.set(1);
        else trailing.to(0, SWITCH_HALF_LIFE, dt);
        for (const [i, l] of trunk.entries()) {
          q1.multiplyInPlace(l.pose);
          mix.rotation(l.index, q2);
          const { last, step } = strides[i];
          if (lending && legsSwitch) {
            q2.conjugateToRef(step);
            last.multiplyToRef(step, step);
          }
          if (trailing.x > 0.001) {
            Quaternion.SlerpToRef(UNTURNED, step, trailing.x, last);
            last.multiplyToRef(q2, q2);
          }
          last.copyFrom(q2);
          q4.multiplyInPlace(q2);
          Quaternion.SlerpToRef(q1, q4, rides.x, q2);
          q3.conjugateInPlace().multiplyToRef(q2, l.pose);
          q3.copyFrom(q2);
          // The next change of source sets out from what was shown.
          l.last.copyFrom(l.pose);
        }
        lending = true;
      } else lending = false;
      for (const l of layer) if (l.raw) l.joint.rotationQuaternion = l.pose;
      pelvis.position.copyFrom(pelvisGoal);
      if (!input.onDeck && !input.carried && !owed) history = 0;
    },

    /** Hold the standing foot, clear the swinging one and seat both soles on the deck. */
    plant(input: StrideInput) {
      worst = 0;
      planted = false;
      if (!applied || !input.onDeck) {
        for (const f of feet) {
          f.locked = false;
          f.step = -1;
        }
        return;
      }
      const dt = clamp(input.dt, 0, 0.1);
      const boot = boots();
      const scale = Math.hypot(rigToDeck.m[0], rigToDeck.m[1], rigToDeck.m[2]);
      // -------------------------------------------------- authored feet under this pelvis
      rootQ.multiplyToRef(pelvis.rotationQuaternion!, pelvisQ);
      turn(pelvis.position, rootQ, v1);
      const pelvisAt = v1.clone();
      for (const f of feet) {
        turn(f.thigh.position, pelvisQ, v2).addInPlace(pelvisAt);
        pelvisQ.multiplyToRef(f.thigh.rotationQuaternion!, q1);
        // The knee's own axis; unlike the bend itself it is there on a straight leg too.
        turn(ACROSS, q1, f.hinge);
        v3.copyFromFloats(Math.cos(lag), 0, -Math.sin(lag));
        if (Vector3.Dot(v3, f.hinge) < 0) f.hinge.scaleInPlace(-1);
        q1.multiplyInPlace(f.shin.rotationQuaternion!);
        f.ankle.copyFrom(f.aim);
        q1.multiplyToRef(f.foot.rotationQuaternion!, f.rotation);
        f.rotation.multiplyToRef(f.toe.rotationQuaternion!, f.toeRotation);
      }

      // -------------------------------------------------- a firm stand to shoot from
      const guarded = input.aiming && input.stance === "stand" && !uneven;
      guard.to(guarded ? 1 : 0, 0.09, dt);
      if (guard.x > 1e-4) {
        pelvisAt.y -= GUARD.sink * guard.x;
        turn(pelvisAt, rootInv, pelvis.position);
      }
      if (guarded && !moving)
        for (const f of feet) {
          const { side, ahead } = GUARD[f.side];
          v3.copyFromFloats(side, 0, -ahead);
          Vector3.TransformNormalToRef(v3, rigToDeck, v4);
          f.asideX = v4.x;
          f.asideZ = v4.z;
        }

      // -------------------------------------------------- standing steps
      if (!moving) {
        stillFor += dt;
        const stepping = feet.some((f) => f.step >= 0);
        const loose = feet.some((f) => !f.locked && f.step < 0);
        if (!stepping && !loose && input.stance) {
          const tidy = stillFor > 0.14;
          let pick: Foot | undefined,
            most = 1;
          for (const f of feet) {
            const far = Math.hypot(f.offX.x - f.asideX, f.offZ.x - f.asideZ),
              turned = Math.abs(f.twist.x);
            const need = Math.max(
              far / (tidy ? TIDY_DRIFT : STEP_DRIFT),
              turned / (tidy ? TIDY_TWIST : STEP_TWIST),
            );
            if (need > most) [pick, most] = [f, need];
          }
          if (pick) stepHome(pick);
        }
      } else {
        for (const f of feet) f.step = -1;
      }

      // -------------------------------------------------- each foot over the deck
      // Setting off, the hips dip so the foot being pushed from can stay down a little longer.
      const give =
        (setOff < LAUNCH ? LAUNCH_DIP : REACH_SLACK) +
        (uneven
          ? (climb < 0 ? DOWN_GIVE : STAIR_GIVE) *
            Math.min(1, Math.abs(climb) * 2)
          : 0);
      // A body that has just turned away leaves its standing foot behind. That foot lets go, or
      // does not land, while its knee is still bent; held to the end of its reach it would be
      // pulled straight and snap back.
      const outlook =
        swerved < SWERVE && dt > 0 ? Math.max(1, OUTLOOK / dt) : 1;
      ducking.to(input.ducked ? 1 : 0, 0.07, dt);
      const low = clamp(ducking.x, 0, 1);
      if (low > 1e-4) {
        pelvisAt.y -= Math.max(0, pelvisAt.y - DUCK.hips) * low;
        seated.to(moving ? DUCK.striding : DUCK.back, 0.09, dt);
        pelvisAt.z += seated.x * low;
        crouchDown(low);
        turn(pelvisAt, rootInv, pelvis.position);
      }
      let sink = 0,
        side = 0;
      for (const f of feet) {
        const shape = boot[f.side];
        // Horizontal corrections live in the deck frame, so turning the body does not swing them.
        const toRig = (x: number, z: number, out: Vector3) => {
          v3.copyFromFloats(x, 0, z);
          return Vector3.TransformNormalToRef(v3, deckToRig, out);
        };
        v2.copyFrom(f.aim);
        v2.y += f.base;
        onDeckPoint(v2, aimDeck);
        const authoredGap =
          f.ankle.y + lowest(shape, f.rotation, f.toeRotation);
        const duty = blend?.duty ?? 1;
        const stancePhase = moving ? f.phase < duty : true;
        if (moving && !stancePhase) f.released = false;
        turn(shape.forward, f.rotation, v1);
        const tilt = v1.y;
        const authoredYaw = yawOf(v1);
        // Keep hold until the toe is clear of the deck, and take hold just before the heel lands.
        const near = authoredGap < TOUCH;
        const wants =
          f.step < 0 &&
          !f.released &&
          (moving
            ? stancePhase || (near && (f.locked || f.phase > 0.93))
            : input.stance
              ? true
              : near);
        if (uneven) approach(f, shape, aimDeck, pelvisAt, dt);
        const pivotOf = (onHeel: boolean) => (onHeel ? shape.heel : shape.ball);
        const solve = () => {
          // Correction that puts the current pivot back on its anchor.
          inRig(f.anchor, v2);
          toRig(Math.sin(f.anchorYaw), Math.cos(f.anchorYaw), v1);
          const twist = wrapAngle(yawOf(v1) - authoredYaw);
          aboutUp(twist, q1).multiplyToRef(f.rotation, q2);
          turn(pivotOf(f.onHeel), q2, v1).addInPlace(f.ankle);
          v3.copyFromFloats(v2.x - v1.x, 0, v2.z - v1.z);
          Vector3.TransformNormalToRef(v3, rigToDeck, v4);
          return { x: v4.x, z: v4.z, twist };
        };
        const hold = (onHeel: boolean) => {
          // Anchor the pivot where the foot is being shown now.
          aboutUp(f.twist.x, q1).multiplyToRef(f.rotation, q2);
          turn(pivotOf(onHeel), q2, v1).addInPlace(f.ankle);
          toRig(f.offX.x, f.offZ.x, v2);
          v1.addInPlace(v2);
          onDeckPoint(v1, f.anchor);
          turn(shape.forward, q2, v1);
          v1.y = 0;
          Vector3.TransformNormalToRef(v1, rigToDeck, v2);
          f.anchorYaw = Math.atan2(v2.x, v2.z);
          f.onHeel = onHeel;
        };
        if (f.step >= 0) {
          f.step += dt;
          const t = Math.min(1, f.step / f.stepTime),
            // Off the deck before it travels, and over its spot before it comes down.
            k = 1 - ease(clamp((t - (f.stepGap ? 0 : 0.06)) / 0.84, 0, 1));
          f.offX.set(f.stepX * k + f.asideX * (1 - k));
          f.offZ.set(f.stepZ * k + f.asideZ * (1 - k));
          f.twist.set(f.stepTwist * k);
          const arc =
            0.028 + 0.12 * Math.min(0.3, Math.hypot(f.stepX, f.stepZ));
          f.lift.set(
            -authoredGap +
              f.stepGap * k +
              Math.max(0, arc - f.stepGap) * Math.sin(Math.PI * t) ** 1.4,
          );
          if (t >= 1) {
            f.step = -1;
            f.lift.set(-authoredGap);
            hold(tilt > 0.02);
            f.locked = true;
          }
        } else {
          const gap = authoredGap + f.lift.x;
          /** How far past its length the leg is with this correction, now or a frame from now. */
          const stretch = (x: number, z: number, frames: number) => {
            toRig(
              x - travelled.x * frames,
              z - travelled.z * frames,
              v2,
            ).addInPlace(f.ankle);
            turn(f.thigh.position, pelvisQ, v3).addInPlace(pelvisAt);
            v2.y += f.lift.x + f.base;
            return Vector3.Distance(v2, v3) - (f.l1 + f.l2) - give;
          };
          if (!f.locked && wants && (gap < TOUCH || near)) {
            // A foot about to be pulled straight off its spot again stays up instead, clear of
            // the deck it would skim along with the body.
            if (moving && stretch(f.offX.x, f.offZ.x, outlook) > 0) {
              f.released = true;
              f.lift.x = Math.max(f.lift.x, LET_GO - authoredGap);
              f.lift.v = Math.max(f.lift.v, 0);
            } else {
              hold(tilt > 0.02);
              f.locked = true;
            }
          } else if (f.locked && !wants) f.locked = false;
          if (f.locked) {
            const onHeel = tilt > 0.02 ? true : tilt < 0.012 ? false : f.onHeel;
            let at = solve();
            if (moving && Math.abs(at.twist) > MAX_TWIST) {
              // Spin on the spot rather than wringing the ankle; the hinge stays where it is.
              f.anchorYaw -=
                (at.twist - Math.sign(at.twist) * MAX_TWIST) *
                (deckToRig.determinant() < 0 ? -1 : 1);
              at = solve();
            }
            const far = Math.hypot(at.x - f.asideX, at.z - f.asideZ);
            // A leg stretched past its length would tear the foot off its spot; let it go first.
            const gone = moving && stretch(at.x, at.z, 0) > 0,
              going = moving && stretch(at.x, at.z, outlook) > 0;
            if (
              (moving && thrown < 0.02) ||
              going ||
              gone ||
              far > (moving ? MAX_DRIFT : 0.45) * scale ||
              Math.abs(at.twist) > 1.7
            ) {
              f.locked = false;
              f.released = moving;
              if (!moving) stepHome(f);
              if (moving) {
                // Up before along: the sole leaves the deck on its spot, then the foot travels.
                f.lift.x = Math.max(f.lift.x, LET_GO - authoredGap);
                f.lift.v = Math.max(f.lift.v, 0.5);
                if (!gone) {
                  f.offX.x = at.x;
                  f.offZ.x = at.z;
                  f.twist.x = at.twist;
                }
              }
            } else {
              if (onHeel !== f.onHeel) {
                f.offX.x = at.x;
                f.offZ.x = at.z;
                f.twist.x = at.twist;
                hold(onHeel);
                at = solve();
              }
              if (dt > 0) {
                f.offX.v = (at.x - f.offX.x) / dt;
                f.offZ.v = (at.z - f.offZ.x) / dt;
                f.twist.v = (at.twist - f.twist.x) / dt;
              }
              f.offX.x = at.x;
              f.offZ.x = at.z;
              f.twist.x = at.twist;
            }
          }
          if (f.fresh) {
            if (!switched) {
              // Keep the speed the foot was showing.
              f.offX.v = f.shownRate.x - (aimDeck.x - f.aimed.x) / dt;
              f.offZ.v = f.shownRate.z - (aimDeck.z - f.aimed.z) / dt;
              f.lift.v = f.shownRate.y - (aimDeck.y - f.aimed.y) / dt;
              f.fresh = false;
            }
          }
          if (!f.locked && !f.fresh) {
            const follow =
              uneven || (leading && thrown < 0.15)
                ? THROWN_HALF_LIFE
                : SWING_HALF_LIFE;
            f.offX.to(f.asideX, follow, dt);
            f.offZ.to(f.asideZ, follow, dt);
            f.twist.to(0, follow, dt);
          }
          if (f.locked) f.lift.to(-authoredGap, 0.012, dt);
          else if (wants) f.lift.to(-authoredGap, 0.03, dt);
          else {
            // A swinging foot passes clear of the deck even while the body is still low from a
            // change of pace.
            const swing = moving
              ? clamp((f.phase - duty) / (1 - duty), 0, 1)
              : 0;
            const clear =
              CLEARANCE * (f.released ? 0.8 : Math.sin(Math.PI * swing)) -
              authoredGap;
            // The way over the edges of the steps is counted already.
            const low = uneven
              ? -Math.max(0, authoredGap - CLEARANCE) *
                Math.min(0.8, Math.abs(climb) * 1.5)
              : 0;
            f.lift.to(
              Math.max(low, clear),
              clear > 0 ? (f.released || setOff < 0.1 ? QUICK : 0.018) : 0.032,
              dt,
            );
          }
          // Never through the deck, whatever the source asked for.
          if (authoredGap + f.lift.x < 0) f.lift.x = -authoredGap;
          if (f.locked) f.leaving = true;
          else if (f.leaving) {
            // A foot leaves the deck before it travels: until it is clear the toe keeps its spot.
            const clear = (authoredGap + f.lift.x - 0.003) / PEEL_CLEAR;
            if (clear >= 1) f.leaving = false;
            else {
              const at = solve(),
                grip = (1 - Math.max(0, clear)) * (f.released ? 0.35 : 1);
              f.offX.x += (at.x - f.offX.x) * grip;
              f.offZ.x += (at.z - f.offZ.x) * grip;
              f.twist.x += (at.twist - f.twist.x) * grip;
            }
          }
        }
        if (uneven) touchDown(f, shape, aimDeck, authoredGap, dt);
        planted ||= f.locked;
        f.aimed.copyFrom(aimDeck);
        f.gap = Math.max(0, authoredGap + f.lift.x);
        aboutUp(f.twist.x, q1).multiplyToRef(f.rotation, f.rotation);
        q1.multiplyToRef(f.toeRotation, f.toeRotation);
        aboutUp(f.twist.x * 0.5, q1);
        turn(f.hinge, q1, f.hinge);
        toRig(f.offX.x, f.offZ.x, v2);
        f.ankle.addInPlace(v2);
        f.ankle.y += f.lift.x + f.base;
        // -------------------------------------------- how far the hips must come down
        turn(f.thigh.position, pelvisQ, v2).addInPlace(pelvisAt);
        if (uneven && !f.locked) {
          // A high step ahead of the body folds the knee only so far, and gently.
          v2.y -= drop.x;
          f.ankle.subtractToRef(v2, v3);
          const far = v3.length(),
            soft = (f.l1 + f.l2) * 0.08,
            near = (f.l1 + f.l2) * FOLDED + soft;
          if (far < near && far > 0.01)
            v3.scaleInPlace(
              (near - soft + soft * Math.exp((far - near) / soft)) / far,
            ).addToRef(v2, f.ankle);
          v2.y += drop.x;
        }
        const flat = Math.hypot(f.ankle.x - v2.x, f.ankle.z - v2.z),
          reach = f.l1 + f.l2 - SOFT_REACH * 0.3;
        if (f.locked && flat < reach)
          sink = Math.max(
            sink,
            v2.y - f.ankle.y - Math.sqrt(reach * reach - flat * flat),
          );
        if (f.step >= 0) {
          const other = feet[f === feet[0] ? 1 : 0];
          side = (other.ankle.x - pelvisAt.x) * 0.22;
        }
      }
      sink = Math.min(moving ? give : uneven ? STAIR_STAND : 0.075, sink);
      if (uneven)
        // The body moves up a smooth slope along the edges of the steps: the feet stand below it.
        sink = Math.max(
          sink,
          moving
            ? (climb < 0 ? DOWN_SETTLE : SETTLE) *
                Math.min(0.8, Math.abs(climb))
            : Math.min(STAIR_STAND, -(feet[0].base + feet[1].base) / 2),
        );
      drop.to(
        sink,
        sink > drop.x
          ? setOff < LAUNCH
            ? 0.01
            : uneven
              ? moving
                ? 0.022
                : 0.06
              : 0.018
          : 0.07,
        dt,
      );
      shift.to(side, 0.07, dt);
      const down = Math.max(0, drop.x);
      if (down > 1e-5 || Math.abs(shift.x) > 1e-5) {
        pelvisAt.y -= down;
        pelvisAt.x += shift.x;
        turn(pelvisAt, rootInv, pelvis.position);
      }

      // -------------------------------------------------- legs
      for (const f of feet) {
        const shape = boot[f.side];
        turn(f.thigh.position, pelvisQ, v1).addInPlace(pelvisAt);
        const hip = v1.clone();
        let spread = false;
        const legRotation = (out: Quaternion, shinOut: Quaternion) => {
          f.ankle.subtractToRef(hip, v2);
          // Ease into full extension; a knee that runs out of leg all at once snaps.
          const bent = f.l1 + f.l2 - SOFT_REACH;
          let dist = Math.max(0.02, v2.length());
          if (dist > bent)
            dist =
              bent + SOFT_REACH * (1 - Math.exp((bent - dist) / SOFT_REACH));
          v2.normalize();
          const a = (f.l1 * f.l1 - f.l2 * f.l2 + dist * dist) / (2 * dist),
            h = Math.sqrt(Math.max(0, f.l1 * f.l1 - a * a));
          Vector3.CrossToRef(f.hinge, v2, v3);
          if (v3.lengthSquared() < 1e-6) v3.copyFromFloats(0, 0, -1);
          v3.normalize();
          if (low > 0) {
            // On a low body a trailing knee would go into the deck: it goes out to the side.
            const under = DUCK.knee * low - (hip.y - f.base + v2.y * a);
            const out =
              v3.y * h < Math.min(under, -1e-4)
                ? Math.acos(clamp(under / (h * v3.y), 0.25, 1))
                : 0;
            if (!spread) f.splay.to(out, 0.03, dt);
            spread = true;
            if (Math.abs(f.splay.x) > 1e-4) {
              Vector3.CrossToRef(v2, v3, v4);
              if (f.side === "L") v4.scaleInPlace(-1);
              v3.scaleInPlace(Math.cos(f.splay.x)).addInPlace(
                v4.scaleInPlace(Math.sin(f.splay.x)),
              );
            }
          } else f.splay.set(0);
          // Knee and ankle in rig space.
          const knee = v2.scale(a).addInPlace(v3.scale(h));
          const ankle = v2.scale(dist);
          pelvisQ.multiplyToRef(f.thigh.rotationQuaternion!, q1);
          turn(f.shin.position, q1, v3);
          between(v3, knee, q2).multiplyToRef(q1, out);
          out.multiplyToRef(f.shin.rotationQuaternion!, q1);
          turn(f.foot.position, q1, v3);
          ankle.subtractInPlace(knee);
          between(v3, ankle, q2).multiplyToRef(q1, shinOut);
        };
        const thighQ = new Quaternion(),
          shinQ = new Quaternion();
        legRotation(thighQ, shinQ);
        // A shin leaning far over a flat boot would push the cuff through the deck: let the foot
        // roll with it instead, off the toe hinge going forward or onto its edge going sideways.
        let rolled = false;
        for (let pass = 0; pass < 3; pass++) {
          let cuff = Infinity;
          for (const p of shape.cuff)
            cuff = Math.min(cuff, turn(p, shinQ, v4).y);
          cuff += turn(f.shin.position, thighQ, v4).y;
          cuff += hip.y - f.base;
          if (cuff >= -0.0004) break;
          // Lean of the shin over the deck, from ankle to knee.
          turn(f.foot.position, shinQ, v3).scaleInPlace(-1);
          v3.y = 0;
          if (v3.lengthSquared() < 1e-6) break;
          v3.normalize();
          let arm = Vector3.Dot(turn(shape.ball, f.rotation, v2), v3);
          let edge = arm + EDGE;
          for (const p of shape.foot) {
            const out = Vector3.Dot(turn(p, f.rotation, v4), v3);
            if (out <= edge) continue;
            arm = edge = out;
            v2.copyFrom(v4);
          }
          const roll = Math.min(0.25, (-cuff * 1.1) / Math.max(0.045, arm));
          // Up crossed with the lean: turns the far side of the foot up.
          v4.copyFromFloats(v3.z, 0, -v3.x);
          Quaternion.RotationAxisToRef(v4, roll, q1);
          const forward = turn(shape.forward, f.rotation, v1);
          forward.y = 0;
          forward.normalize();
          // The toes stay flat behind a rising heel but tip along with the edge of the sole.
          const across = Vector3.Dot(v4, forward) * roll;
          Quaternion.RotationAxisToRef(forward, across, q2);
          q2.multiplyToRef(f.toeRotation, f.toeRotation);
          q1.multiplyToRef(f.rotation, f.rotation);
          v2.rotateByQuaternionToRef(q1, v3);
          f.ankle.addInPlace(v2.subtractInPlace(v3));
          rolled = true;
          legRotation(thighQ, shinQ);
        }
        if (rolled) {
          const low =
            f.ankle.y - f.base + lowest(shape, f.rotation, f.toeRotation);
          if (low < 0) {
            f.ankle.y -= low;
            legRotation(thighQ, shinQ);
          }
        }
        const write = (
          joint: TransformNode,
          parent: Quaternion,
          value: Quaternion,
        ) => {
          const pose = legLayer.get(joint)?.pose ?? joint.rotationQuaternion!;
          parent.conjugateToRef(q1);
          q1.multiplyToRef(value, pose);
          joint.rotationQuaternion = pose;
        };
        write(f.thigh, pelvisQ, thighQ);
        write(f.shin, thighQ, shinQ);
        write(f.foot, shinQ, f.rotation);
        write(f.toe, f.rotation, f.toeRotation);
        // What is really shown, after any limit of the leg.
        turn(f.shin.position, thighQ, v1).addInPlace(hip);
        turn(f.foot.position, shinQ, v2).addInPlace(v1);
        if (f.locked) worst = Math.max(worst, Vector3.Distance(v2, f.ankle));
        onDeckPoint(v2, v3);
        if (dt > 0) v3.subtractToRef(f.shown, f.shownRate).scaleInPlace(1 / dt);
        f.shown.copyFrom(v3);
      }
    },
  };
}
export type CrewStride = NonNullable<ReturnType<typeof createCrewStride>>;
