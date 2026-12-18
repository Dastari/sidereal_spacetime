/**
 * Pure, deterministic EVA tether & incapacitated crew towing physics (issue #187).
 *
 * Enforces hard cable length limits, reel-in towing, momentum conservation for
 * body-to-body tethers, ship-anchor tethering, and safe break-force cutoffs.
 */

import {
  hullEdgeDistance,
  shipToWorld,
  worldToShip,
  type EvaShipModel,
  type ShipPose,
} from "./eva";

export const EVA_TETHER_MODES = ["slack", "reel_in", "tow"] as const;
export type EvaTetherMode = (typeof EVA_TETHER_MODES)[number];

export const EVA_TETHER_LIMITS = {
  minLengthM: 1.5,
  defaultLengthM: 20.0,
  maxLengthM: 40.0,
  defaultReelSpeedMs: 1.8,
  maxReelSpeedMs: 3.0,
  /** Maximum relative radial separation speed (m/s) before tether safety latch releases. */
  breakSpeedMs: 18.0,
  /** Distance multiplier beyond maxLengthM at which an overstretched tether snaps cleanly. */
  breakLengthFactor: 1.5,
  /** Maximum distance (m) from an open airlock doorway to pull a tethered EVA body aboard. */
  rescueBoardRangeM: 6.0,
} as const;

export interface TetherBodyState {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  /** Positive mass in kg, or `Infinity` for a ship hull anchor. */
  readonly massKg: number;
}

export interface TetherConstraintConfig {
  readonly maxLengthM: number;
  readonly reelSpeedMs: number;
  readonly mode: EvaTetherMode;
}

export type TetherStepResult =
  | {
      readonly broken: true;
      readonly reason: string;
    }
  | {
      readonly broken: false;
      readonly changed: boolean;
      readonly distanceM: number;
      readonly taut: boolean;
      readonly source: {
        readonly x: number;
        readonly y: number;
        readonly vx: number;
        readonly vy: number;
      };
      readonly target: {
        readonly x: number;
        readonly y: number;
        readonly vx: number;
        readonly vy: number;
      };
    };

export function isEvaTetherMode(value: unknown): value is EvaTetherMode {
  return (
    typeof value === "string" &&
    (EVA_TETHER_MODES as readonly string[]).includes(value)
  );
}

export type ShipTetherAnchorSource = "hull" | "entry" | "fallback";

export interface ShipTetherAnchorResolution {
  readonly anchorLocalX: number;
  readonly anchorLocalY: number;
  readonly anchorWorldX: number;
  readonly anchorWorldY: number;
  readonly distanceM: number;
  readonly source: ShipTetherAnchorSource;
}

export interface ShipTetherRangeEvaluation extends ShipTetherAnchorResolution {
  readonly maxLengthM: number;
  readonly inRange: boolean;
}

/**
 * Resolve the closest valid exterior ship tether anchor in ship-local and world
 * coordinates using the authoritative hull outline and exterior entry points.
 * Never returns the spacewalker's floating position inside a fixed radius.
 */
export function resolveShipTetherAnchor(
  shipPose: Pick<ShipPose, "x" | "y" | "heading">,
  bodyWorld: readonly [number, number],
  model: Pick<EvaShipModel, "hull" | "entries" | "radiusM"> | null | undefined,
  fallbackRadiusM = 0,
): ShipTetherAnchorResolution {
  const pose: ShipPose = {
    x: shipPose.x,
    y: shipPose.y,
    vx: 0,
    vy: 0,
    heading: shipPose.heading,
    omega: 0,
  };
  const local = worldToShip(pose, bodyWorld);

  let anchorLocalX = 0;
  let anchorLocalY = 0;
  let source: ShipTetherAnchorSource = "fallback";
  let bestDist = Infinity;

  if (model) {
    if (model.hull.length > 0) {
      const edge = hullEdgeDistance(model as EvaShipModel, local);
      if (edge) {
        anchorLocalX = edge.point[0];
        anchorLocalY = edge.point[1];
        bestDist = edge.distance;
        source = "hull";
      }
    }
    for (const entry of model.entries) {
      const d = Math.hypot(
        entry.hatch[0] - local[0],
        entry.hatch[1] - local[1],
      );
      if (d <= bestDist + 1e-6) {
        anchorLocalX = entry.hatch[0];
        anchorLocalY = entry.hatch[1];
        bestDist = d;
        source = "entry";
      }
    }
  }

  if (source === "fallback") {
    const r =
      Number.isFinite(fallbackRadiusM) && fallbackRadiusM > 0
        ? fallbackRadiusM
        : 0;
    if (r > 0) {
      const len = Math.hypot(local[0], local[1]);
      if (len > 1e-6) {
        anchorLocalX = (local[0] / len) * r;
        anchorLocalY = (local[1] / len) * r;
      } else {
        anchorLocalX = 0;
        anchorLocalY = r;
      }
    } else {
      anchorLocalX = 0;
      anchorLocalY = 0;
    }
  }

  const normalizedLocalX = anchorLocalX + 0;
  const normalizedLocalY = anchorLocalY + 0;
  const world = shipToWorld(pose, [normalizedLocalX, normalizedLocalY]);
  const distanceM = Math.hypot(
    world[0] - bodyWorld[0],
    world[1] - bodyWorld[1],
  );
  return {
    anchorLocalX: normalizedLocalX,
    anchorLocalY: normalizedLocalY,
    anchorWorldX: world[0] + 0,
    anchorWorldY: world[1] + 0,
    distanceM,
    source,
  };
}

/**
 * Shared authoritative & client range-hint evaluation for attaching an EVA
 * tether to a ship hull or exterior entry point.
 */
export function evaluateShipTetherRange(
  shipPose: Pick<ShipPose, "x" | "y" | "heading">,
  bodyWorld: readonly [number, number],
  model: Pick<EvaShipModel, "hull" | "entries" | "radiusM"> | null | undefined,
  maxLengthM: number,
  fallbackRadiusM = 0,
): ShipTetherRangeEvaluation {
  const resolved = resolveShipTetherAnchor(
    shipPose,
    bodyWorld,
    model,
    fallbackRadiusM,
  );
  return {
    ...resolved,
    maxLengthM,
    inRange:
      Number.isFinite(maxLengthM) && resolved.distanceM <= maxLengthM + 1e-9,
  };
}

/**
 * Clamp and validate tether parameters at attachment time.
 */
export function normalizeTetherConfig(input: {
  readonly maxLengthM?: number;
  readonly reelSpeedMs?: number;
  readonly mode?: EvaTetherMode;
}): TetherConstraintConfig {
  const maxLengthM = input.maxLengthM ?? EVA_TETHER_LIMITS.defaultLengthM;
  const reelSpeedMs = input.reelSpeedMs ?? EVA_TETHER_LIMITS.defaultReelSpeedMs;
  const mode = input.mode ?? "tow";
  if (
    !Number.isFinite(maxLengthM) ||
    maxLengthM < EVA_TETHER_LIMITS.minLengthM ||
    maxLengthM > EVA_TETHER_LIMITS.maxLengthM
  ) {
    throw Error(
      `Tether length must be between ${EVA_TETHER_LIMITS.minLengthM} and ${EVA_TETHER_LIMITS.maxLengthM} m`,
    );
  }
  if (
    !Number.isFinite(reelSpeedMs) ||
    reelSpeedMs <= 0 ||
    reelSpeedMs > EVA_TETHER_LIMITS.maxReelSpeedMs
  ) {
    throw Error(
      `Tether reel speed must be in (0, ${EVA_TETHER_LIMITS.maxReelSpeedMs}] m/s`,
    );
  }
  if (!isEvaTetherMode(mode)) {
    throw Error(`Unsupported EVA tether mode ${String(mode)}`);
  }
  return { maxLengthM, reelSpeedMs, mode };
}

/**
 * Step one 20 Hz tick of an EVA tether between `source` (rescuer) and `target`
 * (rescued EVA body or infinite-mass ship hull anchor).
 */
export function stepEvaTetherConstraint(
  source: TetherBodyState,
  target: TetherBodyState,
  config: TetherConstraintConfig,
  dt: number,
): TetherStepResult {
  if (
    !Number.isFinite(dt) ||
    dt <= 0 ||
    !Number.isFinite(source.x) ||
    !Number.isFinite(source.y) ||
    !Number.isFinite(source.vx) ||
    !Number.isFinite(source.vy) ||
    !Number.isFinite(target.x) ||
    !Number.isFinite(target.y) ||
    !Number.isFinite(target.vx) ||
    !Number.isFinite(target.vy)
  ) {
    return { broken: true, reason: "Non-finite tether state" };
  }

  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const dist = Math.hypot(dx, dy);
  const relSpeed = Math.hypot(target.vx - source.vx, target.vy - source.vy);

  if (dist > config.maxLengthM * EVA_TETHER_LIMITS.breakLengthFactor) {
    return {
      broken: true,
      reason: `Tether overstretched (${dist.toFixed(1)} m > ${(config.maxLengthM * EVA_TETHER_LIMITS.breakLengthFactor).toFixed(1)} m)`,
    };
  }
  if (relSpeed > EVA_TETHER_LIMITS.breakSpeedMs) {
    return {
      broken: true,
      reason: `Tether snapped under excess relative speed (${relSpeed.toFixed(1)} m/s)`,
    };
  }

  let sx = source.x;
  let sy = source.y;
  let svx = source.vx;
  let svy = source.vy;
  let tx = target.x;
  let ty = target.y;
  let tvx = target.vx;
  let tvy = target.vy;

  const invSource =
    Number.isFinite(source.massKg) && source.massKg > 0 ? 1 / source.massKg : 0;
  const invTarget =
    Number.isFinite(target.massKg) && target.massKg > 0 ? 1 / target.massKg : 0;
  const invSum = invSource + invTarget;
  if (invSum <= 0 || dist < 1e-6) {
    return {
      broken: false,
      changed: false,
      distanceM: dist,
      taut: false,
      source: { x: sx, y: sy, vx: svx, vy: svy },
      target: { x: tx, y: ty, vx: tvx, vy: tvy },
    };
  }

  const nx = dx / dist;
  const ny = dy / dist;
  const wSource = invSource / invSum;
  const wTarget = invTarget / invSum;

  let changed = false;
  let taut = false;

  // 1. Reel-in mode: draw the two ends toward minLengthM at `reelSpeedMs`.
  if (config.mode === "reel_in" && dist > EVA_TETHER_LIMITS.minLengthM) {
    taut = true;
    const radialVel = (tvx - svx) * nx + (tvy - svy) * ny;
    const desiredRadialVel = -Math.min(
      config.reelSpeedMs,
      (dist - EVA_TETHER_LIMITS.minLengthM) / Math.max(dt, 0.05),
    );
    const dv = desiredRadialVel - radialVel;
    if (Math.abs(dv) > 1e-6) {
      svx -= nx * dv * wSource;
      svy -= ny * dv * wSource;
      tvx += nx * dv * wTarget;
      tvy += ny * dv * wTarget;
      changed = true;
    }
    const stepPull = Math.min(
      config.reelSpeedMs * dt,
      dist - EVA_TETHER_LIMITS.minLengthM,
    );
    if (stepPull > 1e-6) {
      sx += nx * stepPull * wSource;
      sy += ny * stepPull * wSource;
      tx -= nx * stepPull * wTarget;
      ty -= ny * stepPull * wTarget;
      changed = true;
    }
  }

  // 2. Hard maximum length clamp (all modes: slack, tow, reel_in).
  const dx2 = tx - sx;
  const dy2 = ty - sy;
  const dist2 = Math.hypot(dx2, dy2);
  if (dist2 > config.maxLengthM) {
    taut = true;
    const nx2 = dx2 / dist2;
    const ny2 = dy2 / dist2;
    const excess = dist2 - config.maxLengthM;
    sx += nx2 * excess * wSource;
    sy += ny2 * excess * wSource;
    tx -= nx2 * excess * wTarget;
    ty -= ny2 * excess * wTarget;
    // Remove outward relative velocity along the taut line while conserving momentum.
    const radialVel = (tvx - svx) * nx2 + (tvy - svy) * ny2;
    if (radialVel > 0) {
      svx += nx2 * radialVel * wSource;
      svy += ny2 * radialVel * wSource;
      tvx -= nx2 * radialVel * wTarget;
      tvy -= ny2 * radialVel * wTarget;
    }
    changed = true;
  }

  return {
    broken: false,
    changed,
    distanceM: Math.hypot(tx - sx, ty - sy),
    taut,
    source: { x: sx + 0, y: sy + 0, vx: svx + 0, vy: svy + 0 },
    target: { x: tx + 0, y: ty + 0, vx: tvx + 0, vy: tvy + 0 },
  };
}
