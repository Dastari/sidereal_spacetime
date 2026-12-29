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
import type { SystemFlightControl } from "./system-space";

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
    /** Hysteresis band once committed to a flip-and-burn: stay committed unless staying beats flip by this share. */
    flipHoldShare: 0.05,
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
    flipHoldShare: ["Flip hysteresis", "share", 0, 0.25, 2],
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

/** Closed-form trapezoidal/triangular rotation time to turn by `dHeading` rad,
 * starting from angular velocity `omega` rad/s. Includes a one-time-constant
 * angular-loop settle margin so flip decisions never under-predict turn time. */
export function estimateTurnTime(
  dHeading: number,
  omega: number,
  envelope: Pick<FlightEnvelope, "angularPositive" | "angularNegative">,
  profile: Pick<
    FlightProfile,
    "maxAngularAcceleration" | "maxAngularSpeed" | "angularGain"
  >,
): number {
  const theta = Math.abs(dHeading);
  if (theta < 1e-4) return 0;
  const dir = dHeading >= 0 ? 1 : -1;
  const aAcc = Math.min(
    profile.maxAngularAcceleration,
    dir > 0 ? envelope.angularPositive : envelope.angularNegative,
  );
  const aDec = Math.min(
    profile.maxAngularAcceleration,
    dir > 0 ? envelope.angularNegative : envelope.angularPositive,
  );
  const wMax = profile.maxAngularSpeed;
  if (aAcc <= 1e-6 || aDec <= 1e-6 || wMax <= 1e-6) return Infinity;
  const settle = 1 / Math.max(1, profile.angularGain);
  let w0 = omega * dir;
  let extraT = 0;
  let rem = theta;
  if (w0 < 0) {
    extraT = -w0 / aAcc;
    rem += (0.5 * w0 * w0) / aAcc;
    w0 = 0;
  }
  const stopDist = (0.5 * w0 * w0) / aDec;
  if (stopDist > rem) {
    return (
      extraT +
      w0 / aDec +
      2 * Math.sqrt((stopDist - rem) / Math.min(aAcc, aDec)) +
      settle
    );
  }
  const wp = Math.sqrt((2 * rem + (w0 * w0) / aAcc) / (1 / aAcc + 1 / aDec));
  let t: number;
  if (wp <= wMax) {
    t = (wp - w0) / aAcc + wp / aDec;
  } else {
    const ramp =
      (wMax * wMax - w0 * w0) / (2 * aAcc) + (wMax * wMax) / (2 * aDec);
    t = (wMax - w0) / aAcc + (rem - ramp) / wMax + wMax / aDec;
  }
  return extraT + t + settle;
}

export interface FlipDecision {
  flip: boolean;
  targetHeading?: number;
  stayS: number;
  flipS: number;
}

/** Decide whether swinging the ship so its main drives point against velocity
 * stops it clearly sooner than braking at the current heading.
 * Uses hysteresis (`prevFlip`) so the decision never flickers, yields to pilot
 * manual steering, and never flips at low speed. */
export function decideFlipBurn(
  motion: { vx: number; vy: number; heading: number; omega: number },
  baseEnv: FlightEnvelope,
  highEnv: FlightEnvelope,
  profile: FlightProfile,
  prevFlip: boolean,
  pilotSteering: boolean,
  ordinaryLimit: number = SHIP_FLIGHT_SPEED.forward,
): FlipDecision {
  const speed = Math.hypot(motion.vx, motion.vy);
  const threshold = ordinaryLimit * 1.05;
  const c = Math.cos(motion.heading),
    s = Math.sin(motion.heading);
  const vFwd = motion.vy * c - motion.vx * s;
  const vRight = motion.vx * c + motion.vy * s;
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
  const stayS = Math.max(tY, tX);

  if (pilotSteering) return { flip: false, stayS, flipS: Infinity };
  const minSpeed = prevFlip
    ? SPACE_BRAKE.flipReleaseSpeedMs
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
  const tTurn = estimateTurnTime(dH, motion.omega, baseEnv, profile);
  if (!Number.isFinite(tTurn)) return { flip: false, stayS, flipS: Infinity };

  // Conservative credit for braking already delivered by retros/side jets while turning.
  const aDuring =
    0.5 * Math.min(highEnv.reverse, Math.min(highEnv.left, highEnv.right));
  const vAfter = Math.max(0, speed - aDuring * tTurn);
  const flipS = tTurn + vAfter / baseEnv.forward;

  if (!Number.isFinite(stayS))
    return { flip: true, targetHeading, stayS, flipS };
  if (prevFlip) {
    return flipS <= stayS * (1 + SPACE_BRAKE.flipHoldShare)
      ? { flip: true, targetHeading, stayS, flipS }
      : { flip: false, stayS, flipS };
  }
  const clearlyFaster =
    stayS - flipS > SPACE_BRAKE.flipGainSeconds &&
    flipS < stayS * (1 - SPACE_BRAKE.flipGainShare);
  return clearlyFaster
    ? { flip: true, targetHeading, stayS, flipS }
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
    /** Previous tick's flip-and-burn state for hysteresis. */
    prevFlip: boolean;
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
    };
  }

  const speed = Math.hypot(motion.vx, motion.vy);
  const atRest = speed === 0 && motion.omega === 0;
  const pilotTurn = clamp(control.intent.turn, -1, 1);
  const pilotSteering = pilotTurn !== 0;

  // Cancel throttle & cruise while braking; preserve pilot A/D bow steering.
  const baseControl: SystemFlightControl = {
    ...control,
    intent: { throttle: 0, turn: pilotTurn },
    maxForwardSpeed: ordinaryLimit,
  };

  // Cruise drop-out boost still applies above ordinary speed so Space is never slower than letting go.
  const brakes = atRest ? [] : cruiseBrakes(motion, ordinaryLimit);
  const withCruiseBrake = brakes.length
    ? overdrive(baseControl, "brake", control.mass.massKg, brakes)
    : baseControl;
  const highEnv = withCruiseBrake.envelope ?? envelope;

  const working = control.actuators.filter(
    (a) => a.availability > 0 && a.maxThrustN > 0,
  );
  const canEmergencyBurn = options.emergency && !atRest && working.length > 0;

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
      options.prevFlip,
      pilotSteering,
      ordinaryLimit,
    );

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
          heading: decision.targetHeading,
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
        envelope: boostedHighEnv,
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
    };
  }

  // Plain Space brake (or emergency fallback when overheated, unpowered, dry, or already at rest).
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
  // At rest while still holding Shift+Space (and burner is still available), keep showing EMERGENCY STOP
  // on the helm bar, but burn no fuel/heat (mode = ""). When overheated/unpowered, show plain BRAKE.
  const shownMode: BrakeMode =
    options.emergency && atRest ? "emergency" : "brake";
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
