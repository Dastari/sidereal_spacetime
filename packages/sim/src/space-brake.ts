import { tunedRow } from "@sidereal/content/economy-factors";
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import {
  AFTERBURNER,
  CRUISE_BRAKE,
  cruiseBrakes,
  overdrive,
  type OverdriveMode,
} from "./afterburner";
import { wrapFlightHeading } from "./flight-angle";
import {
  steerableTurnRate,
  type Actuator,
  type FlightEnvelope,
  type FlightProfile,
} from "./ifcs";
import { SYSTEM_CONTROL_REST, type SystemFlightControl } from "./system-space";

/** Plain Space brake or Shift+Space emergency stop. */
export type BrakeMode = "" | "brake" | "emergency";

/** Tuned parameters for Space brake and Shift+Space emergency stop.
 * All force still passes through the ordinary allocator from installed,
 * working, supplied actuators. */
export const SPACE_BRAKE = tunedRow(
  "space-brake",
  "Afterburner",
  {
    /** Plain Space brake thrust factor (1 = full installed actuator thrust, uncapped by profile comfort). */
    thrust: 1,
    /** Emergency stop afterburner thrust multiplier across all braking and turning jets. */
    emergencyThrust: 1.8,
    /** Minimum fractional stopping-time gain required to initiate a flip-and-burn (0.1 = 10%). */
    flipGainShare: 0.1,
    /** Minimum absolute stopping-time gain required to initiate a flip-and-burn (seconds). */
    flipGainSeconds: 0.5,
    /** Minimum speed (m/s) below which emergency stop never starts a flip-and-burn. */
    flipMinSpeedMs: 12,
    /** Speed (m/s) below which an active flip releases heading hold to finish smoothly without twitching. */
    flipReleaseSpeedMs: 4,
    /** Maximum angular-speed multiplier allowed during an emergency flip-and-burn. */
    flipMaxTurnScale: 1.6,
    /** Phone touch long-hold duration on the brake button to engage emergency stop (ms). */
    touchLongHoldMs: 450,
  },
  {
    thrust: ["Brake thrust", "×", 1, 4, 2],
    emergencyThrust: ["Emergency stop thrust", "×", 1, 4, 2],
    flipGainShare: ["Flip time gain", "share", 0.02, 0.5, 2],
    flipGainSeconds: ["Flip minimum gain", "s", 0, 5, 2],
    flipMinSpeedMs: ["Flip minimum speed", "m/s", 2, 60, 1],
    flipReleaseSpeedMs: ["Flip release speed", "m/s", 0.5, 20, 1],
    flipMaxTurnScale: ["Flip turn rate", "×", 1, 3, 2],
    touchLongHoldMs: ["Touch emergency hold", "ms", 200, 1200, 0],
  },
);

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

const shortestAngle = (from: number, to: number) =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));

function scaleAllEnvelope(
  envelope: FlightEnvelope,
  scale: number,
): FlightEnvelope {
  if (scale === 1) return envelope;
  return {
    ...envelope,
    forward: envelope.forward * scale,
    reverse: envelope.reverse * scale,
    left: envelope.left * scale,
    right: envelope.right * scale,
    angularPositive: envelope.angularPositive * scale,
    angularNegative: envelope.angularNegative * scale,
  };
}

function scaleAllActuators<T extends Actuator>(
  actuators: readonly T[],
  scale: number,
): T[] {
  if (scale === 1) return actuators as T[];
  return actuators.map((a) => ({ ...a, maxThrustN: a.maxThrustN * scale }));
}

function axisStopTime(
  vAbs: number,
  aBase: number,
  aHigh: number,
  threshold: number,
): number {
  if (vAbs <= 1e-6) return 0;
  if (vAbs <= threshold) return aBase > 1e-6 ? vAbs / aBase : Infinity;
  const hi = aHigh > 1e-6 ? (vAbs - threshold) / aHigh : Infinity;
  const lo = aBase > 1e-6 ? threshold / aBase : Infinity;
  return hi + lo;
}

function axisStopDist(
  vAbs: number,
  aBase: number,
  aHigh: number,
  threshold: number,
): number {
  if (vAbs <= 1e-6) return 0;
  if (vAbs <= threshold)
    return aBase > 1e-6 ? (vAbs * vAbs) / (2 * aBase) : Infinity;
  const hi =
    aHigh > 1e-6
      ? (vAbs * vAbs - threshold * threshold) / (2 * aHigh)
      : Infinity;
  const lo = aBase > 1e-6 ? (threshold * threshold) / (2 * aBase) : Infinity;
  return hi + lo;
}

/** Exact C⁰-continuous minimum time for a 1D double integrator to move by signed
 * displacement `d` from angular rate `w0` to `(0, 0)` with acceleration bounds
 * `[-aNeg, +aPos]` and angular-speed limit `wMax`. */
function oneWayTurnTime(
  d: number,
  w0: number,
  aPos: number,
  aNeg: number,
  wMax: number,
): number {
  const sStop = w0 >= 0 ? (0.5 * w0 * w0) / aNeg : -(0.5 * w0 * w0) / aPos;
  const eRem = d - sStop;
  const e = eRem >= 0 ? d : -d;
  const w = eRem >= 0 ? w0 : -w0;
  const aAcc = eRem >= 0 ? aPos : aNeg;
  const aDec = eRem >= 0 ? aNeg : aPos;

  let tPre = 0;
  let wStart = w;
  let dist = e;
  if (wStart < 0) {
    tPre = -wStart / aAcc;
    dist = e + (0.5 * wStart * wStart) / aAcc;
    wStart = 0;
  } else if (wStart > wMax) {
    const tToCap = (wStart - wMax) / aDec;
    const dToCap = (wStart * wStart - wMax * wMax) / (2 * aDec);
    const dStopFromCap = (wMax * wMax) / (2 * aDec);
    if (dist <= dToCap + dStopFromCap) {
      return wStart / aDec;
    }
    tPre = tToCap;
    dist -= dToCap;
    wStart = wMax;
  }
  const invSum = 1 / aAcc + 1 / aDec;
  const wpSq = Math.max(
    wStart * wStart,
    (2 * dist + (wStart * wStart) / aAcc) / invSum,
  );
  const wp = Math.sqrt(wpSq);
  if (wp <= wMax) {
    return tPre + (wp - wStart) / aAcc + wp / aDec;
  }
  const dRamp =
    (wMax * wMax - wStart * wStart) / (2 * aAcc) + (wMax * wMax) / (2 * aDec);
  const dCruise = Math.max(0, dist - dRamp);
  return tPre + (wMax - wStart) / aAcc + dCruise / wMax + wMax / aDec;
}

function chooseTurnPlan(
  dHeading: number,
  omega: number,
  envelope: Pick<FlightEnvelope, "angularPositive" | "angularNegative">,
  profile: Pick<
    FlightProfile,
    "maxAngularAcceleration" | "maxAngularSpeed" | "angularGain"
  >,
): { timeS: number; turnSign: -1 | 0 | 1 } {
  const aPos = Math.min(
    profile.maxAngularAcceleration,
    envelope.angularPositive,
  );
  const aNeg = Math.min(
    profile.maxAngularAcceleration,
    envelope.angularNegative,
  );
  const wMax = profile.maxAngularSpeed;
  if (aPos <= 1e-6 || aNeg <= 1e-6 || wMax <= 1e-6) {
    return { timeS: Infinity, turnSign: 0 };
  }
  const sStop =
    omega >= 0 ? (0.5 * omega * omega) / aNeg : -(0.5 * omega * omega) / aPos;
  const k0 = Math.round((sStop - dHeading) / (2 * Math.PI));
  let bestD = dHeading;
  let tBase = oneWayTurnTime(dHeading, omega, aPos, aNeg, wMax);
  for (const k of [k0 - 1, k0, k0 + 1]) {
    if (k === 0) continue;
    const dCand = dHeading + k * 2 * Math.PI;
    const tCand = oneWayTurnTime(dCand, omega, aPos, aNeg, wMax);
    if (tCand < tBase) {
      tBase = tCand;
      bestD = dCand;
    }
  }
  // Smoothly ramps settling margin from 0 at (0, 0) so estimateTurnTime never jumps.
  const settle =
    (1 / Math.max(1, profile.angularGain)) * Math.min(1, tBase / 0.5);
  // Only commit to a wrapped turn direction when it stays within half a turn of the
  // mandatory spin-braking endpoint, guaranteeing total rotation <= spinBrake + 180°.
  const remAfterSpinBrake = bestD - sStop;
  const useBest = Math.abs(remAfterSpinBrake) <= Math.PI;
  const chosen = useBest ? bestD : dHeading;
  const netDelta = chosen - sStop;
  const turnSign: -1 | 0 | 1 =
    Math.abs(dHeading) <= Math.PI * 0.45 &&
    Math.abs(dHeading - sStop) <= Math.PI * 0.55
      ? 0
      : netDelta >= 0
        ? 1
        : -1;
  return { timeS: tBase + settle, turnSign };
}

/** Smooth, C⁰-continuous minimum rotation time to turn by `dHeading` rad,
 * starting from angular velocity `omega` rad/s. Continuous at zero error,
 * across the braking switching curve, and across ±π. */
export function estimateTurnTime(
  dHeading: number,
  omega: number,
  envelope: Pick<FlightEnvelope, "angularPositive" | "angularNegative">,
  profile: Pick<
    FlightProfile,
    "maxAngularAcceleration" | "maxAngularSpeed" | "angularGain"
  >,
): number {
  return chooseTurnPlan(dHeading, omega, envelope, profile).timeS;
}

export type FlipPhase = "idle" | "flipping" | "paused" | "done";

export interface FlipMemory {
  readonly phase: FlipPhase;
  /** Committed turn direction (+1 or -1) while turning through the far hemisphere
   * so heading capture never reverses across ±π mid-turn; 0 once within 81° of target. */
  readonly turnSign: -1 | 0 | 1;
}

export const IDLE_FLIP_MEMORY: FlipMemory = { phase: "idle", turnSign: 0 };

function stopTimeAtHeading(
  vx: number,
  vy: number,
  heading: number,
  baseEnv: FlightEnvelope,
  highEnv: FlightEnvelope,
  threshold: number,
): number {
  const c = Math.cos(heading),
    s = Math.sin(heading);
  const vFwd = vy * c - vx * s;
  const vRight = vx * c + vy * s;
  const tY = axisStopTime(
    Math.abs(vFwd),
    vFwd >= 0 ? baseEnv.reverse : baseEnv.forward,
    vFwd >= 0 ? highEnv.reverse : highEnv.forward,
    threshold,
  );
  const tX = axisStopTime(
    Math.abs(vRight),
    vRight >= 0 ? baseEnv.left : baseEnv.right,
    vRight >= 0 ? highEnv.left : highEnv.right,
    threshold,
  );
  return Math.max(tY, tX);
}

/** Find the best spin-braking deceleration in `[aMin, aEm]` (at most half a
 * turn of extra coast beyond max emergency spin braking, and never weaker than
 * plain 1x braking) so stopping initial spin lands on the fastest braking axis. */
function bestSpinBrakePark(
  motion: { vx: number; vy: number; heading: number; omega: number },
  baseEnv: FlightEnvelope,
  highEnv: FlightEnvelope,
  aEm: number,
  aPlain: number,
  threshold: number,
): { bestA: number; bestScore: number } {
  const posSpin = motion.omega >= 0;
  const sEm = aEm > 1e-6 ? (0.5 * motion.omega * motion.omega) / aEm : 0;
  const parkEm = wrapFlightHeading(motion.heading + (posSpin ? sEm : -sEm));
  let bestA = aEm;
  let bestScore = stopTimeAtHeading(
    motion.vx,
    motion.vy,
    parkEm,
    baseEnv,
    highEnv,
    threshold,
  );
  if (Math.abs(motion.omega) <= 0.05 || aPlain <= 1e-6 || aEm <= aPlain) {
    return { bestA, bestScore };
  }
  const aMin = Math.max(
    aPlain,
    (0.5 * motion.omega * motion.omega) / (sEm + Math.PI),
  );
  const samples = 8;
  for (let i = 1; i <= samples; i++) {
    const a = aEm - ((aEm - aMin) * i) / samples;
    const sCoast =
      (posSpin ? 1 : -1) * ((0.5 * motion.omega * motion.omega) / a);
    const parkH = wrapFlightHeading(motion.heading + sCoast);
    const tPark = stopTimeAtHeading(
      motion.vx,
      motion.vy,
      parkH,
      baseEnv,
      highEnv,
      threshold,
    );
    if (tPark < bestScore - 1e-4) {
      bestScore = tPark;
      bestA = a;
    }
  }
  return { bestA, bestScore };
}

function normalizeFlipMemory(prev: boolean | FlipMemory): FlipMemory {
  if (typeof prev === "boolean") {
    return prev ? { phase: "flipping", turnSign: 0 } : IDLE_FLIP_MEMORY;
  }
  return prev;
}

export interface FlipDecision {
  flip: boolean;
  targetHeading?: number;
  turnSign?: -1 | 0 | 1;
  stayS: number;
  flipS: number;
}

/** Decide whether swinging the ship so its main drives point against velocity
 * stops it clearly sooner than braking at the current heading.
 * Uses commit/latch semantics (`prevFlip`) so once a flip begins it stays
 * committed until the ship finishes turning and burning, the pilot steers, or
 * the engines fail — never flickering or starting a second flip. */
export function decideFlipBurn(
  motion: { vx: number; vy: number; heading: number; omega: number },
  baseEnv: FlightEnvelope,
  highEnv: FlightEnvelope,
  profile: FlightProfile,
  prevFlip: boolean | FlipMemory,
  pilotSteering: boolean,
  ordinaryLimit: number = SHIP_FLIGHT_SPEED.forward,
): FlipDecision {
  const memory = normalizeFlipMemory(prevFlip);
  const speed = Math.hypot(motion.vx, motion.vy);
  const threshold = ordinaryLimit * 1.05;
  const aPos = Math.min(
    profile.maxAngularAcceleration,
    baseEnv.angularPositive,
  );
  const aNeg = Math.min(
    profile.maxAngularAcceleration,
    baseEnv.angularNegative,
  );
  const sStop =
    motion.omega >= 0
      ? aNeg > 1e-6
        ? (0.5 * motion.omega * motion.omega) / aNeg
        : 0
      : aPos > 1e-6
        ? -(0.5 * motion.omega * motion.omega) / aPos
        : 0;
  // Score staying without a flip at the best post-spin-stop heading reachable
  // by braking initial spin (identical to motion.heading when omega=0).
  const aSpinEm = motion.omega >= 0 ? aNeg : aPos;
  const aSpinPlain = aSpinEm / Math.max(1, SPACE_BRAKE.emergencyThrust);
  const stayS = bestSpinBrakePark(
    motion,
    baseEnv,
    highEnv,
    aSpinEm,
    aSpinPlain,
    threshold,
  ).bestScore;

  if (pilotSteering || memory.phase === "done")
    return { flip: false, stayS, flipS: Infinity };
  const inFlip = memory.phase === "flipping" || memory.phase === "paused";
  const minSpeed = inFlip
    ? baseEnv.reverse > 1e-6
      ? SPACE_BRAKE.flipReleaseSpeedMs
      : Number.isFinite(stayS)
        ? 0.5
        : 0.05
    : SPACE_BRAKE.flipMinSpeedMs;
  if (speed < minSpeed) return { flip: false, stayS, flipS: Infinity };
  if (
    baseEnv.forward <= 1e-6 ||
    baseEnv.angularPositive <= 1e-6 ||
    baseEnv.angularNegative <= 1e-6
  )
    return { flip: false, stayS, flipS: Infinity };

  const targetHeading = wrapFlightHeading(
    Math.atan2(-motion.vx, motion.vy) + Math.PI,
  );
  const dH = shortestAngle(motion.heading, targetHeading);
  const plan = chooseTurnPlan(dH, motion.omega, baseEnv, profile);
  if (!Number.isFinite(plan.timeS))
    return { flip: false, stayS, flipS: Infinity };

  // Conservative credit for braking already delivered by retros/side jets while turning.
  const aDuring =
    0.5 * Math.min(highEnv.reverse, Math.min(highEnv.left, highEnv.right));
  const vAfter = Math.max(0, speed - aDuring * plan.timeS);
  const flipS = plan.timeS + vAfter / baseEnv.forward;

  // Once committed to a flip (including resuming after a temporary overheat/brownout
  // pause), stay committed until speed drops below flipReleaseSpeedMs, the pilot
  // steers, or the main/attitude engines fail. Never flicker or abort mid-turn.
  if (memory.phase === "flipping" || memory.phase === "paused") {
    // If a temporary overheat/brownout pause already coasted the ship into main-drive
    // alignment (within ~26 deg, cos >= 0.90), finish the flip cleanly rather than
    // swinging back across target and overshooting.
    if (
      memory.phase === "paused" &&
      baseEnv.reverse > 1e-6 &&
      Math.abs(dH) <= 0.45
    ) {
      return { flip: false, stayS, flipS };
    }
    const s = memory.phase === "paused" ? plan.turnSign : memory.turnSign;
    const aheadInSign =
      s !== 0 && dH * s > 0 && sStop * s <= dH * s + Math.PI * 0.4;
    const nextSign: -1 | 0 | 1 = aheadInSign ? 0 : s;
    return {
      flip: true,
      targetHeading,
      turnSign: nextSign,
      stayS,
      flipS,
    };
  }
  if (!Number.isFinite(stayS))
    return {
      flip: true,
      targetHeading,
      turnSign: plan.turnSign,
      stayS,
      flipS,
    };
  const clearlyFaster =
    stayS - flipS > SPACE_BRAKE.flipGainSeconds &&
    flipS < stayS * (1 - SPACE_BRAKE.flipGainShare);
  return clearlyFaster
    ? {
        flip: true,
        targetHeading,
        turnSign: plan.turnSign,
        stayS,
        flipS,
      }
    : { flip: false, stayS, flipS };
}

export interface SpaceBrakeResult {
  control: SystemFlightControl;
  mode: OverdriveMode;
  brakeMode: BrakeMode;
  /** Actuator fitting IDs boosted by the emergency stop burner (for heat & fuel/power load). */
  engines: ReadonlySet<string>;
  /** True when emergency stop boosted all helping actuators (not just forward/reverse). */
  allBoosted: boolean;
  /** True when emergency stop is actively swinging the ship to burn main drives. */
  flipping: boolean;
  /** Latched flip state to pass into the next tick while Space remains held. */
  flipMemory: FlipMemory;
}

/** Shared pure IFCS brake/emergency-stop rule used by both world authority and
 * Shipyard draft trial flight. Overrides throttle and cruise to zero velocity in
 * every direction, preserves pilot yaw steering, and routes all thrust through
 * the normal allocator. */
export function applySpaceBrake(
  control: SystemFlightControl,
  motion: { heading: number; vx: number; vy: number; omega: number },
  ordinaryLimit: number,
  options: {
    /** Plain Space brake is held (authorized). */
    brake: boolean;
    /** Shift+Space emergency burn is held AND burner is supplied, not locked, not vented. */
    emergency: boolean;
    /** Pilot is holding Shift+Space (even if at rest or locked/unpowered -> falls back to plain brake). */
    emergencyRequested?: boolean;
    /** Previous tick's flip-and-burn memory for commit/latch semantics. */
    prevFlip: boolean | FlipMemory;
  },
): SpaceBrakeResult {
  const envelope = control.envelope;
  if (!options.brake || !control.enabled || !envelope) {
    return {
      control,
      mode: "",
      brakeMode: "",
      engines: new Set(),
      allBoosted: false,
      flipping: false,
      flipMemory: IDLE_FLIP_MEMORY,
    };
  }

  const prevMemory = normalizeFlipMemory(options.prevFlip);
  const speed = Math.hypot(motion.vx, motion.vy);
  const hasLinearMotion = speed > 1e-6;
  const pilotTurn = clamp(control.intent.turn, -1, 1);
  const pilotSteering = pilotTurn !== 0;

  // Cancel throttle & cruise while braking; preserve pilot A/D bow steering.
  const baseControl: SystemFlightControl = {
    ...control,
    intent: { throttle: 0, turn: pilotTurn },
    maxForwardSpeed: ordinaryLimit,
  };

  // Cruise drop-out boost still applies above ordinary speed so Space is never slower than letting go.
  const brakes = hasLinearMotion ? cruiseBrakes(motion, ordinaryLimit) : [];
  const withCruiseBrake = brakes.length
    ? overdrive(baseControl, "brake", control.mass.massKg, brakes)
    : baseControl;
  const highEnv = withCruiseBrake.envelope ?? envelope;

  const working = control.actuators.filter(
    (a) => a.availability > 0 && a.maxThrustN > 0,
  );
  // Only ignite the emergency burner when there is actual linear motion to stop:
  // holding Shift+Space with A/D at 0 m/s never burns the afterburner just to spin.
  const canEmergencyBurn =
    options.emergency && hasLinearMotion && working.length > 0;

  if (canEmergencyBurn) {
    const k = SPACE_BRAKE.emergencyThrust;
    const boostedBaseEnv = scaleAllEnvelope(envelope, k);
    const boostedHighEnv = scaleAllEnvelope(highEnv, k);
    const boostedActuators = scaleAllActuators(withCruiseBrake.actuators, k);
    const flipProfile: FlightProfile = {
      ...withCruiseBrake.profile,
      maxAcceleration: Math.max(
        withCruiseBrake.profile.maxAcceleration,
        boostedHighEnv.forward,
        boostedHighEnv.reverse,
        boostedHighEnv.left,
        boostedHighEnv.right,
      ),
      maxAngularAcceleration: Math.max(
        withCruiseBrake.profile.maxAngularAcceleration,
        boostedHighEnv.angularPositive,
        boostedHighEnv.angularNegative,
      ),
      maxAngularSpeed:
        withCruiseBrake.profile.maxAngularSpeed * SPACE_BRAKE.flipMaxTurnScale,
    };

    const decision = decideFlipBurn(
      motion,
      boostedBaseEnv,
      boostedHighEnv,
      flipProfile,
      prevMemory,
      pilotSteering,
      ordinaryLimit,
    );
    const nextMemory: FlipMemory = decision.flip
      ? {
          phase: "flipping",
          turnSign: decision.turnSign ?? 0,
        }
      : prevMemory.phase === "idle"
        ? IDLE_FLIP_MEMORY
        : { phase: "done", turnSign: 0 };

    // While turning through the far hemisphere with a committed turnSign, keep the
    // commanded heading strictly in the chosen direction so shortest-angle wrapping
    // across ±π can never reverse the spin mid-flip.
    let commandHeading = decision.targetHeading;
    let effectiveHighEnv = boostedHighEnv;
    if (decision.flip && commandHeading !== undefined) {
      const dH = shortestAngle(motion.heading, commandHeading);
      // Taper forward main-drive thrust when severely off-axis from -v so strong
      // main drives cannot push the velocity vector sideways into a chase spiral
      // while turning; all retro, side, and turning jets keep full 1.8x authority.
      if (Math.abs(dH) > 0.35) {
        const align = Math.max(0, Math.cos(dH));
        effectiveHighEnv = {
          ...effectiveHighEnv,
          forward: effectiveHighEnv.forward * align * align,
        };
      }
      // On a ship with zero retro thrust, pace axial main-drive braking to match
      // lateral braking once near alignment so localVy and localVx hit 0 together
      // instead of leaving an unbrakeable positive-forward residual under spin.
      if (boostedBaseEnv.reverse <= 1e-6) {
        const ch = Math.cos(motion.heading),
          sh = Math.sin(motion.heading);
        const vFwd = motion.vy * ch - motion.vx * sh;
        const vRight = motion.vx * ch + motion.vy * sh;
        const sideA = vRight >= 0 ? boostedHighEnv.left : boostedHighEnv.right;
        if (vFwd < 0 && Math.abs(vRight) > 0.01 && sideA > 1e-6) {
          const pace = (sideA * Math.abs(vFwd)) / Math.abs(vRight);
          if (pace < effectiveHighEnv.forward) {
            effectiveHighEnv = { ...effectiveHighEnv, forward: pace };
          }
        }
      }
      if (nextMemory.turnSign) {
        const s = nextMemory.turnSign;
        const aPos = Math.min(
          flipProfile.maxAngularAcceleration,
          boostedBaseEnv.angularPositive,
        );
        const aNeg = Math.min(
          flipProfile.maxAngularAcceleration,
          boostedBaseEnv.angularNegative,
        );
        const sStop =
          motion.omega >= 0
            ? (0.5 * motion.omega * motion.omega) / Math.max(1e-6, aNeg)
            : -(0.5 * motion.omega * motion.omega) / Math.max(1e-6, aPos);
        const needsWrapGuide =
          dH * s <= 0 || sStop * s > dH * s + Math.PI * 0.4;
        if (needsWrapGuide) {
          commandHeading = wrapFlightHeading(
            motion.heading + s * Math.PI * 0.95,
          );
        }
      }
    } else if (!pilotSteering && Math.abs(motion.omega) > 0.05) {
      // When not flipping under an existing spin, choose spin-braking torque in
      // [aMin, aEm] so faster spin braking never parks the ship on a weaker
      // braking axis than plain Space would. Strictly decelerates spin to 0
      // (never accelerates or reverses spin, never rotates farther than plain Space).
      const posSpin = motion.omega > 0;
      const aPlain = posSpin
        ? envelope.angularNegative
        : envelope.angularPositive;
      const aEm = posSpin
        ? boostedHighEnv.angularNegative
        : boostedHighEnv.angularPositive;
      const { bestA } = bestSpinBrakePark(
        motion,
        boostedBaseEnv,
        boostedHighEnv,
        aEm,
        aPlain,
        ordinaryLimit * 1.05,
      );
      if (bestA < aEm) {
        effectiveHighEnv = posSpin
          ? { ...effectiveHighEnv, angularNegative: bestA }
          : { ...effectiveHighEnv, angularPositive: bestA };
      }
      // While braking a significant spin, taper off-axis main-drive thrust so
      // strong forward drives do not deflect the velocity vector onto the weak
      // lateral axis before the ship parks on its planned braking heading.
      const vHeading = wrapFlightHeading(
        Math.atan2(-motion.vx, motion.vy) + Math.PI,
      );
      const dHSpin = shortestAngle(motion.heading, vHeading);
      if (Math.abs(dHSpin) > 0.35) {
        const align = Math.max(0, Math.cos(dHSpin));
        effectiveHighEnv = {
          ...effectiveHighEnv,
          forward: effectiveHighEnv.forward * align * align,
        };
      }
    }

    const turnRate = steerableTurnRate(
      {
        ...withCruiseBrake.profile,
        maxAngularAcceleration: flipProfile.maxAngularAcceleration,
      },
      boostedHighEnv,
    );
    const desired = decision.flip
      ? {
          vx: 0,
          vy: 0,
          heading: commandHeading,
          brake: true,
        }
      : {
          vx: 0,
          vy: 0,
          angularVelocity: pilotSteering ? pilotTurn * turnRate : 0,
          brake: true,
        };

    return {
      control: {
        ...withCruiseBrake,
        actuators: boostedActuators,
        envelope: effectiveHighEnv,
        profile: decision.flip
          ? flipProfile
          : {
              ...withCruiseBrake.profile,
              maxAcceleration: flipProfile.maxAcceleration,
              maxAngularAcceleration: flipProfile.maxAngularAcceleration,
            },
        desired,
      },
      mode: "burn",
      brakeMode: "emergency",
      engines: new Set(working.map((a) => a.id)),
      allBoosted: true,
      flipping: decision.flip,
      flipMemory: nextMemory,
    };
  }

  // Plain Space brake (or emergency fallback when overheated, unpowered, dry, or at 0 m/s).
  const plainScale = SPACE_BRAKE.thrust;
  const plainEnv = scaleAllEnvelope(highEnv, plainScale);
  const plainActuators = scaleAllActuators(
    withCruiseBrake.actuators,
    plainScale,
  );
  const turnRate = steerableTurnRate(withCruiseBrake.profile, plainEnv);
  const desired = {
    vx: 0,
    vy: 0,
    angularVelocity: pilotSteering ? pilotTurn * turnRate : 0,
    brake: true,
  };
  // If Shift+Space is still held and burner only temporarily locked/browned out mid-flip,
  // pause the flip instead of permanently latching "done" so it finishes turning once
  // the burner relights rather than stranding the ship sideways on weak jets.
  const temporaryBurnout =
    !!options.emergencyRequested &&
    !options.emergency &&
    hasLinearMotion &&
    !pilotSteering;
  const nextMemory: FlipMemory =
    prevMemory.phase === "idle"
      ? IDLE_FLIP_MEMORY
      : temporaryBurnout &&
          (prevMemory.phase === "flipping" || prevMemory.phase === "paused")
        ? { phase: "paused", turnSign: prevMemory.turnSign }
        : { phase: "done", turnSign: 0 };
  // At 0 m/s while still holding Shift+Space (and burner is still available), keep showing EMERGENCY STOP
  // on the helm bar, but burn no fuel/heat (mode = ""). When overheated/unpowered, show plain BRAKE.
  const shownMode: BrakeMode =
    options.emergency && !hasLinearMotion ? "emergency" : "brake";
  return {
    control: {
      ...withCruiseBrake,
      actuators: plainActuators,
      envelope: plainEnv,
      desired,
    },
    mode: brakes.length ? "brake" : "",
    brakeMode: shownMode,
    engines: new Set(),
    allBoosted: false,
    flipping: false,
    flipMemory: nextMemory,
  };
}

/** Estimated remaining stopping distance in metres for the HUD helm bar while
 * braking or in emergency stop. Falls monotonically to 0 as the ship halts. */
export function brakeStopDistanceM(
  motion: { vx: number; vy: number; heading: number; omega?: number },
  envelope: FlightEnvelope,
  mode: BrakeMode,
  profile: Pick<
    FlightProfile,
    "maxAngularAcceleration" | "maxAngularSpeed" | "angularGain"
  >,
  ordinaryLimit = SHIP_FLIGHT_SPEED.forward,
): number | undefined {
  if (!mode) return undefined;
  const speed = Math.hypot(motion.vx, motion.vy);
  if (speed <= 0.05) return 0;

  const scale =
    mode === "emergency" ? SPACE_BRAKE.emergencyThrust : SPACE_BRAKE.thrust;
  const baseEnv = scaleAllEnvelope(envelope, scale);
  const cruiseHigh = (axis: "reverse" | "left" | "right") => {
    const raw = envelope[axis];
    if (raw <= 0) return 0;
    const cap = axis === "reverse" ? CRUISE_BRAKE.thrust : CRUISE_BRAKE.side;
    const mul = Math.max(1, Math.min(cap, CRUISE_BRAKE.acceleration / raw));
    return raw * mul * scale;
  };
  const highEnv: FlightEnvelope = {
    ...baseEnv,
    reverse: cruiseHigh("reverse"),
    left: cruiseHigh("left"),
    right: cruiseHigh("right"),
  };

  const c = Math.cos(motion.heading),
    s = Math.sin(motion.heading);
  const vFwd = motion.vy * c - motion.vx * s;
  const vRight = motion.vx * c + motion.vy * s;
  const threshold = ordinaryLimit * 1.05;
  const dY = axisStopDist(
    Math.abs(vFwd),
    vFwd >= 0 ? baseEnv.reverse : baseEnv.forward,
    vFwd >= 0 ? highEnv.reverse : highEnv.forward,
    threshold,
  );
  const dX = axisStopDist(
    Math.abs(vRight),
    vRight >= 0 ? baseEnv.left : baseEnv.right,
    vRight >= 0 ? highEnv.left : highEnv.right,
    threshold,
  );
  const stayD = Math.hypot(dX, dY);

  if (mode === "emergency" && baseEnv.forward > 1e-6) {
    const flipProfile = {
      maxAngularAcceleration: Math.max(
        profile.maxAngularAcceleration,
        baseEnv.angularPositive,
        baseEnv.angularNegative,
      ),
      maxAngularSpeed: profile.maxAngularSpeed * SPACE_BRAKE.flipMaxTurnScale,
      angularGain: profile.angularGain,
    };
    const targetHeading = wrapFlightHeading(
      Math.atan2(-motion.vx, motion.vy) + Math.PI,
    );
    const dH = shortestAngle(motion.heading, targetHeading);
    const tTurn = estimateTurnTime(dH, motion.omega ?? 0, baseEnv, flipProfile);
    if (Number.isFinite(tTurn)) {
      const aDuring =
        0.5 * Math.min(highEnv.reverse, Math.min(highEnv.left, highEnv.right));
      const vAfter = Math.max(0, speed - aDuring * tTurn);
      const dTurn = ((speed + vAfter) / 2) * tTurn;
      const dBurn = (vAfter * vAfter) / (2 * baseEnv.forward);
      const flipD = dTurn + dBurn;
      if (Number.isFinite(flipD)) return Math.min(stayD, flipD);
    }
  }
  return Number.isFinite(stayD) ? stayD : undefined;
}

/** Max fuel impulse load cap for `overdriveLoad` when cruise-brake stacks with emergency afterburner. */
export const EMERGENCY_BRAKE_LOAD_CAP =
  CRUISE_BRAKE.thrust * AFTERBURNER.thrust;
