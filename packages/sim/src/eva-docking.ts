/**
 * Pure, deterministic ship-to-ship collar docking alignment & rigid-body coupling rules (issue #187).
 *
 * Frame conventions match `@sidereal/sim/eva`:
 * - Ship-local meters: +X starboard, +Y fore; heading CCW (`forward = (-sin h, cos h)`).
 * - World meters: f64 XY plane, velocities in m/s, angular velocity in rad/s.
 */
import { localToWorld, type EvaEntry, type ShipPose } from "./eva";

export const DOCKING_LIMITS = {
  /** Maximum world distance (m) between opposing collar exterior points to engage docking. */
  maxCollarDistanceM: 4.0,
  /** Maximum relative linear speed (m/s) between ships to engage docking. */
  maxRelativeSpeedMs: 1.5,
  /** Maximum individual ship angular speed (rad/s) to engage docking. */
  maxAngularSpeedRadS: 0.25,
  /** Minimum opposing dot product between world-space collar outward normals (cos 148° ≈ -0.85). */
  minOpposingDot: -0.85,
  /** Maximum lateral misalignment (m) perpendicular to collar A's outward normal. */
  maxLateralOffsetM: 2.0,
  /** Collar mating standoff distance (m) between exterior points once rigidly docked. */
  collarStandOffM: 0.4,
  /** Gentle separation speed (m/s) applied to each ship on undock. */
  undockSeparationSpeedMs: 0.4,
} as const;

export type DockingRejectionCode =
  | "same_ship"
  | "different_system"
  | "invalid_pose"
  | "not_airlock"
  | "too_far"
  | "lateral_misaligned"
  | "normal_misaligned"
  | "speed_too_high"
  | "spin_too_high";

export interface DockingShipState extends ShipPose {
  readonly shipId: string;
  readonly systemId: string;
}

export interface WorldCollarPose {
  readonly x: number;
  readonly y: number;
  readonly nx: number;
  readonly ny: number;
}

export interface CoupledShipPose {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly heading: number;
  readonly omega: number;
}

export type DockingAlignmentResult =
  | {
      readonly ok: true;
      readonly distanceM: number;
      readonly lateralOffsetM: number;
      readonly opposingDot: number;
      readonly relativeSpeedMs: number;
      readonly coupledB: CoupledShipPose;
    }
  | {
      readonly ok: false;
      readonly code: DockingRejectionCode;
      readonly reason: string;
    };

function normalizeAngle(rad: number): number {
  let a = rad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a + 0;
}

function finiteShip(s: DockingShipState): boolean {
  return (
    Number.isFinite(s.x) &&
    Number.isFinite(s.y) &&
    Number.isFinite(s.vx) &&
    Number.isFinite(s.vy) &&
    Number.isFinite(s.heading) &&
    Number.isFinite(s.omega)
  );
}

/** Rotate a ship-local 2D direction vector into world coordinates for ship heading `h`. */
export function localDirToWorld(
  heading: number,
  dir: readonly [number, number],
): [number, number] {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  // Matches eva.ts `localToWorld`: wx = x*c - y*s, wy = x*s + y*c
  const wx = dir[0] * c - dir[1] * s;
  const wy = dir[0] * s + dir[1] * c;
  const len = Math.hypot(wx, wy) || 1;
  return [wx / len, wy / len];
}

/** Transform a ship's exterior airlock collar (`EvaEntry`) into world space. */
export function worldCollarPose(
  ship: ShipPose,
  entry: Pick<EvaEntry, "outside" | "normal">,
): WorldCollarPose {
  const pos = localToWorld(ship, {
    x: entry.outside[0],
    y: entry.outside[1],
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
  });
  const [nx, ny] = localDirToWorld(ship.heading, entry.normal);
  return { x: pos.x, y: pos.y, nx, ny };
}

/**
 * Compute ship B's exact world pose and velocity when rigidly docked collar-to-collar
 * against ship A (`entryB.normal` opposes `entryA.normal`, separated by `collarStandOffM`).
 */
export function computeDockedPoseB(
  shipA: ShipPose,
  entryA: Pick<EvaEntry, "outside" | "normal">,
  entryB: Pick<EvaEntry, "outside" | "normal">,
  standOffM: number = DOCKING_LIMITS.collarStandOffM,
): CoupledShipPose {
  const collarA = worldCollarPose(shipA, entryA);
  // World normal B must equal -collarA.n.
  // In local frame, normalB has angle atan2(ny, nx); rotating by headingB adds headingB.
  const targetWorldNormalAngle = Math.atan2(-collarA.ny, -collarA.nx);
  const localNormalAngleB = Math.atan2(entryB.normal[1], entryB.normal[0]);
  const headingB = normalizeAngle(targetWorldNormalAngle - localNormalAngleB);

  // Target world position for ship B's exterior collar point:
  const targetCollarBx = collarA.x + collarA.nx * standOffM;
  const targetCollarBy = collarA.y + collarA.ny * standOffM;

  // World offset from ship B's center to its collar exterior point at headingB:
  const c = Math.cos(headingB);
  const s = Math.sin(headingB);
  const offsetX = entryB.outside[0] * c - entryB.outside[1] * s;
  const offsetY = entryB.outside[0] * s + entryB.outside[1] * c;

  const x = targetCollarBx - offsetX;
  const y = targetCollarBy - offsetY;

  // Rigid-body velocity of ship B's center rotating with ship A: vB = vA + omegaA x (posB - posA).
  const rx = x - shipA.x;
  const ry = y - shipA.y;
  const vx = shipA.vx - shipA.omega * ry;
  const vy = shipA.vy + shipA.omega * rx;

  return {
    x: x + 0,
    y: y + 0,
    vx: vx + 0,
    vy: vy + 0,
    heading: headingB,
    omega: shipA.omega + 0,
  };
}

/**
 * Evaluate whether two ships' airlock collars meet physical docking requirements
 * (same system, distinct ships, airlock collars, proximity, lateral alignment,
 * opposing normals, low relative speed and angular rate).
 */
export function evaluateDockingAlignment(
  shipA: DockingShipState,
  entryA: Pick<EvaEntry, "id" | "airlock" | "outside" | "normal">,
  shipB: DockingShipState,
  entryB: Pick<EvaEntry, "id" | "airlock" | "outside" | "normal">,
): DockingAlignmentResult {
  if (shipA.shipId === shipB.shipId) {
    return {
      ok: false,
      code: "same_ship",
      reason: "A ship cannot dock with itself",
    };
  }
  if (!shipA.systemId || shipA.systemId !== shipB.systemId) {
    return {
      ok: false,
      code: "different_system",
      reason: "Ships must be in the same star system to dock",
    };
  }
  if (!finiteShip(shipA) || !finiteShip(shipB)) {
    return {
      ok: false,
      code: "invalid_pose",
      reason: "Non-finite ship pose prevents docking",
    };
  }
  if (!entryA.airlock || !entryB.airlock) {
    return {
      ok: false,
      code: "not_airlock",
      reason: "Collar docking requires sealed airlock doors on both ships",
    };
  }

  const collarA = worldCollarPose(shipA, entryA);
  const collarB = worldCollarPose(shipB, entryB);
  const dx = collarB.x - collarA.x;
  const dy = collarB.y - collarA.y;
  const distanceM = Math.hypot(dx, dy);
  if (distanceM > DOCKING_LIMITS.maxCollarDistanceM) {
    return {
      ok: false,
      code: "too_far",
      reason: `Docking collars are ${distanceM.toFixed(2)} m apart (max ${DOCKING_LIMITS.maxCollarDistanceM} m)`,
    };
  }

  // Lateral offset perpendicular to collar A's outward normal:
  const alongA = dx * collarA.nx + dy * collarA.ny;
  const lateralX = dx - alongA * collarA.nx;
  const lateralY = dy - alongA * collarA.ny;
  const lateralOffsetM = Math.hypot(lateralX, lateralY);
  if (lateralOffsetM > DOCKING_LIMITS.maxLateralOffsetM) {
    return {
      ok: false,
      code: "lateral_misaligned",
      reason: `Docking collars are laterally misaligned by ${lateralOffsetM.toFixed(2)} m (max ${DOCKING_LIMITS.maxLateralOffsetM} m)`,
    };
  }

  const opposingDot = collarA.nx * collarB.nx + collarA.ny * collarB.ny;
  if (opposingDot > DOCKING_LIMITS.minOpposingDot) {
    return {
      ok: false,
      code: "normal_misaligned",
      reason: "Docking collars must face each other before coupling",
    };
  }

  const relativeSpeedMs = Math.hypot(shipB.vx - shipA.vx, shipB.vy - shipA.vy);
  if (relativeSpeedMs > DOCKING_LIMITS.maxRelativeSpeedMs) {
    return {
      ok: false,
      code: "speed_too_high",
      reason: `Relative docking speed ${relativeSpeedMs.toFixed(2)} m/s exceeds ${DOCKING_LIMITS.maxRelativeSpeedMs} m/s`,
    };
  }

  if (
    Math.abs(shipA.omega) > DOCKING_LIMITS.maxAngularSpeedRadS ||
    Math.abs(shipB.omega) > DOCKING_LIMITS.maxAngularSpeedRadS
  ) {
    return {
      ok: false,
      code: "spin_too_high",
      reason: `Ship rotation rate exceeds ${DOCKING_LIMITS.maxAngularSpeedRadS} rad/s docking limit`,
    };
  }

  return {
    ok: true,
    distanceM,
    lateralOffsetM,
    opposingDot,
    relativeSpeedMs,
    coupledB: computeDockedPoseB(shipA, entryA, entryB),
  };
}

/** Compute gentle opposing separation velocity deltas when two docked ships undock. */
export function undockSeparationDeltas(
  shipA: ShipPose,
  entryA: Pick<EvaEntry, "outside" | "normal">,
  speedMs: number = DOCKING_LIMITS.undockSeparationSpeedMs,
): {
  readonly deltaA: readonly [number, number];
  readonly deltaB: readonly [number, number];
} {
  const collarA = worldCollarPose(shipA, entryA);
  return {
    deltaA: [-collarA.nx * speedMs, -collarA.ny * speedMs],
    deltaB: [collarA.nx * speedMs, collarA.ny * speedMs],
  };
}
