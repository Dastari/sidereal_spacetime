/**
 * Pure deterministic tractor beam physics and snap rules (issue #186). The limits are those of the
 * personal beam unless a caller brings its own, as a station's cargo bay does (#490).
 *
 * No database or world-adapter dependencies: validates target engagement range
 * and mass caps, steps critically-damped pull motion with finite/speed clamping,
 * and snaps held cargo onto the 0.5 m (1/4 SCU) deck grid with canonical
 * quarter-turn orientation.
 */

export const TRACTOR_BEAM_LIMITS = {
  /** Maximum reach from actor to held object or target hold point (metres). */
  maxRangeM: 12,
  /** Maximum target mass a personal tractor beam can manipulate (kg). */
  maxTargetMassKg: 1500,
  /** Snapping pitch for grid-aligned placement (0.5 m / 1/4 SCU). */
  snapGridM: 0.5,
  /** Maximum linear pull speed (m/s). */
  pullSpeedMps: 6,
  /** Maximum angular alignment rate (rad/s). */
  maxAngularAlignRadPerSec: Math.PI * 2,
  /** Battery/energy consumption while actively engaged (energy units/s). */
  energyDrainPerSec: 4,
  /** Spring stiffness for critically-damped pull convergence (1/s^2). */
  springStiffness: 18,
  /** Linear damping coefficient (~2 * sqrt(springStiffness) for critical damping). */
  springDamping: 8.5,
  /** Distance epsilon below which a slow object settles onto the hold point (m). */
  settleDistanceM: 0.01,
  /** Speed epsilon below which a close object settles onto the hold point (m/s). */
  settleSpeedMps: 0.02,
  /** Upper bound for a single integration sub-step (seconds). */
  maxDtSec: 0.25,
} as const;

/** The limits of one kind of beam. */
export type TractorBeamLimits = Pick<
  Record<keyof typeof TRACTOR_BEAM_LIMITS, number>,
  | "maxRangeM"
  | "maxTargetMassKg"
  | "pullSpeedMps"
  | "springStiffness"
  | "springDamping"
  | "settleDistanceM"
  | "settleSpeedMps"
  | "maxDtSec"
>;

export const TRACTOR_TARGET_KINDS = [
  "cargo_crate",
  "ground_item",
  "salvage_container",
] as const;

export type TractorTargetKind = (typeof TRACTOR_TARGET_KINDS)[number];

export function isTractorTargetKind(value: string): value is TractorTargetKind {
  return (TRACTOR_TARGET_KINDS as readonly string[]).includes(value);
}

export interface TractorVec3 {
  readonly x: number;
  readonly y: number;
  readonly z?: number;
}

export interface TractorVec3Exact {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export type TractorEngageFailureReason =
  "invalid_coordinates" | "invalid_mass" | "out_of_range" | "mass_exceeded";

export interface TractorEngageEvaluation {
  readonly ok: boolean;
  readonly distanceM: number;
  readonly reason?: TractorEngageFailureReason;
}

export interface TractorPullStepResult {
  readonly pos: TractorVec3Exact;
  readonly vel: TractorVec3Exact;
  readonly distanceM: number;
  readonly settled: boolean;
}

export interface TractorGridSnapResult {
  readonly x: number;
  readonly y: number;
  readonly position: readonly [number, number];
  readonly rotationQuarterTurns: 0 | 1 | 2 | 3;
}

const EPSILON = 1e-6;

function normalizeVec3(v: TractorVec3): TractorVec3Exact | undefined {
  const x = v.x;
  const y = v.y;
  const z = v.z ?? 0;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z))
    return undefined;
  return { x: x || 0, y: y || 0, z: z || 0 };
}

/**
 * Evaluate whether a tractor beam can engage (or maintain hold on) a target
 * at `targetPos` with `targetMassKg` from `actorPos`.
 */
export function evaluateTractorEngage(
  actorPos: TractorVec3,
  targetPos: TractorVec3,
  targetMassKg: number,
  limits: TractorBeamLimits = TRACTOR_BEAM_LIMITS,
): TractorEngageEvaluation {
  const actor = normalizeVec3(actorPos);
  const target = normalizeVec3(targetPos);
  if (!actor || !target)
    return { ok: false, distanceM: Number.NaN, reason: "invalid_coordinates" };

  const distanceM = Math.hypot(
    target.x - actor.x,
    target.y - actor.y,
    target.z - actor.z,
  );
  if (!Number.isFinite(distanceM))
    return { ok: false, distanceM: Number.NaN, reason: "invalid_coordinates" };

  if (!Number.isFinite(targetMassKg) || targetMassKg < 0)
    return { ok: false, distanceM, reason: "invalid_mass" };

  if (distanceM > limits.maxRangeM + EPSILON)
    return { ok: false, distanceM, reason: "out_of_range" };

  if (targetMassKg > limits.maxTargetMassKg + EPSILON)
    return { ok: false, distanceM, reason: "mass_exceeded" };

  return { ok: true, distanceM };
}

/**
 * Deterministic spring-damped pull step toward `targetHoldPos` with finite validation
 * and speed clamping to `limits.pullSpeedMps`.
 */
export function stepTractorPull(
  currentPos: TractorVec3,
  currentVel: TractorVec3,
  targetHoldPos: TractorVec3,
  dtSec: number,
  limits: TractorBeamLimits = TRACTOR_BEAM_LIMITS,
): TractorPullStepResult {
  const pos = normalizeVec3(currentPos);
  const vel = normalizeVec3(currentVel);
  const hold = normalizeVec3(targetHoldPos);
  if (!pos || !vel || !hold)
    throw new Error("Tractor pull coordinates and velocity must be finite");

  const dx0 = hold.x - pos.x;
  const dy0 = hold.y - pos.y;
  const dz0 = hold.z - pos.z;
  const dist0 = Math.hypot(dx0, dy0, dz0);
  const speed0 = Math.hypot(vel.x, vel.y, vel.z);

  if (!Number.isFinite(dtSec) || dtSec <= 0) {
    return {
      pos,
      vel,
      distanceM: dist0,
      settled:
        dist0 <= limits.settleDistanceM && speed0 <= limits.settleSpeedMps,
    };
  }

  if (dist0 <= limits.settleDistanceM && speed0 <= limits.settleSpeedMps) {
    return {
      pos: hold,
      vel: { x: 0, y: 0, z: 0 },
      distanceM: 0,
      settled: true,
    };
  }

  const dt = Math.min(dtSec, limits.maxDtSec);
  const ax = limits.springStiffness * dx0 - limits.springDamping * vel.x;
  const ay = limits.springStiffness * dy0 - limits.springDamping * vel.y;
  const az = limits.springStiffness * dz0 - limits.springDamping * vel.z;

  let nvx = vel.x + ax * dt;
  let nvy = vel.y + ay * dt;
  let nvz = vel.z + az * dt;

  const nextSpeed = Math.hypot(nvx, nvy, nvz);
  if (nextSpeed > limits.pullSpeedMps) {
    const scale = limits.pullSpeedMps / nextSpeed;
    nvx *= scale;
    nvy *= scale;
    nvz *= scale;
  }

  const nx = pos.x + nvx * dt;
  const ny = pos.y + nvy * dt;
  const nz = pos.z + nvz * dt;

  const remDist = Math.hypot(hold.x - nx, hold.y - ny, hold.z - nz);
  const remSpeed = Math.hypot(nvx, nvy, nvz);
  if (remDist <= limits.settleDistanceM && remSpeed <= limits.settleSpeedMps) {
    return {
      pos: hold,
      vel: { x: 0, y: 0, z: 0 },
      distanceM: 0,
      settled: true,
    };
  }

  return {
    pos: { x: nx || 0, y: ny || 0, z: nz || 0 },
    vel: { x: nvx || 0, y: nvy || 0, z: nvz || 0 },
    distanceM: remDist,
    settled: false,
  };
}

/**
 * Snap a 2D deck coordinate onto the 0.5 m (1/4 SCU) grid and normalize rotation
 * into canonical quarter-turns `0 | 1 | 2 | 3`.
 */
export function snapPositionToHalfMeterGrid(
  x: number,
  y: number,
  rotationQuarterTurns: number,
): TractorGridSnapResult {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(rotationQuarterTurns)
  )
    throw new Error("Grid snap coordinates and rotation must be finite");

  const pitch = TRACTOR_BEAM_LIMITS.snapGridM;
  const sx = Math.round(x / pitch) * pitch || 0;
  const sy = Math.round(y / pitch) * pitch || 0;
  const qt = (((Math.round(rotationQuarterTurns) % 4) + 4) % 4) as
    0 | 1 | 2 | 3;
  return {
    x: sx,
    y: sy,
    position: [sx, sy] as const,
    rotationQuarterTurns: qt,
  };
}
