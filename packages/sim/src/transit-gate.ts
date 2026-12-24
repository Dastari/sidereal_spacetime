/**
 * Pure deterministic simulation contract for modular jump gates and linear
 * accelerators (#248).
 *
 * Covers:
 * - Modular structure specs (`jump_gate`, `linear_accelerator`) built from
 *   repeated sectors, towers, and accelerator rails with faction-repaintable
 *   palettes and ship-relative scale validation.
 * - Authoritative 11-phase transit state machine (`standby`, `alignment`,
 *   `charging`, `opening`, `transit`, `exit`, `cooldown`, `denied`, `fault`,
 *   `power_loss`, `cancelled`) with atomic `departure_commit` and
 *   `arrival_commit` events and safe interruption/recovery rules.
 * - Shared timestamp-driven presentation timeline (`sampleTransitTimeline`)
 *   synchronizing lights, shutters, moving field lines, spatial distortion,
 *   audio, camera handoff, and arrival flash across multiple observers
 *   (`pilot` and `external_observer`), with built-in `reducedMotion`, LOD tier
 *   hints (`near` | `mid` | `far`), and web fallback support.
 *
 * Pure rules only: no SpacetimeDB, DOM, WebGPU, or I/O imports. World adapters
 * own authoritative rows, ship transforms, eligibility facts, and commit hooks.
 */

export const TRANSIT_STRUCTURE_KINDS = [
  "jump_gate",
  "linear_accelerator",
] as const;

export type TransitStructureKind = (typeof TRANSIT_STRUCTURE_KINDS)[number];

export const TRANSIT_GATE_PHASES = [
  "standby",
  "alignment",
  "charging",
  "opening",
  "transit",
  "exit",
  "cooldown",
  "denied",
  "fault",
  "power_loss",
  "cancelled",
] as const;

export type TransitGatePhase = (typeof TRANSIT_GATE_PHASES)[number];

export const TRANSIT_OBSERVER_ROLES = ["pilot", "external_observer"] as const;

export type TransitObserverRole = (typeof TRANSIT_OBSERVER_ROLES)[number];

export const TRANSIT_LOD_TIERS = ["near", "mid", "far"] as const;

export type TransitLodTier = (typeof TRANSIT_LOD_TIERS)[number];

export type TransitStatusColorToken =
  | "standby_cyan"
  | "align_amber"
  | "charge_blue"
  | "active_white"
  | "cooldown_teal"
  | "denied_amber"
  | "fault_red"
  | "power_off"
  | "cancelled_amber";

export type TransitSpecValidationErrorCode =
  | "invalid_kind"
  | "invalid_sector_count"
  | "invalid_tower_count"
  | "invalid_rail_segment_count"
  | "invalid_aperture_radius"
  | "invalid_corridor_length"
  | "invalid_faction_palette"
  | "invalid_ship_scale_reference"
  | "invalid_clearance_margin"
  | "invalid_max_ship_length"
  | "invalid_entry_zone_radius"
  | "invalid_heading_tolerance"
  | "invalid_approach_speed"
  | "invalid_min_power";

export type TransitReasonCode =
  | "invalid_structure_spec"
  | "structure_kind_mismatch"
  | "invalid_route"
  | "invalid_ship"
  | "unauthorized"
  | "route_closed"
  | "destination_unavailable"
  | "faction_restricted"
  | "power_offline"
  | "insufficient_power"
  | "insufficient_energy"
  | "ship_exceeds_aperture"
  | "ship_exceeds_length"
  | "ship_exceeds_mass"
  | "out_of_range"
  | "misaligned"
  | "excessive_speed"
  | "gate_busy"
  | "gate_cooling_down"
  | "gate_faulted"
  | "gate_recovering"
  | "ship_departed_zone"
  | "alignment_lost"
  | "cancelled_by_request"
  | "past_point_of_no_return"
  | "no_active_sequence"
  | "power_loss"
  | "charge_timeout"
  | "hardware_fault"
  | "aperture_interlock_fault"
  | "field_instability_fault"
  | "already_standby"
  | "recovery_not_applicable";

export const TRANSIT_STRUCTURE_LIMITS = Object.freeze({
  jump_gate: Object.freeze({
    minSectorCount: 4,
    maxSectorCount: 32,
    minTowerCount: 2,
    maxTowerCount: 16,
    minRailSegmentCount: 0,
    maxRailSegmentCount: 24,
    minApertureRadiusM: 12,
    maxApertureRadiusM: 2_000,
    minCorridorLengthM: 10,
    maxCorridorLengthM: 4_000,
  }),
  linear_accelerator: Object.freeze({
    minSectorCount: 2,
    maxSectorCount: 24,
    minTowerCount: 2,
    maxTowerCount: 24,
    minRailSegmentCount: 4,
    maxRailSegmentCount: 64,
    minApertureRadiusM: 12,
    maxApertureRadiusM: 1_500,
    minCorridorLengthM: 60,
    maxCorridorLengthM: 10_000,
  }),
  minShipScaleReferenceM: 4,
  maxShipScaleReferenceM: 2_000,
  defaultClearanceMarginM: 2,
  defaultMaxHeadingErrorRad: Math.PI / 6,
  defaultMaxApproachSpeedMps: 50,
  defaultMinOperatingPowerMW: 10,
  maxEnergyRequiredMJ: 1_000_000,
  maxPowerMW: 1_000_000,
});

export interface TransitPhaseDurationsMicros {
  readonly alignmentMicros: bigint;
  readonly minChargingMicros: bigint;
  readonly maxChargingMicros: bigint;
  readonly openingMicros: bigint;
  readonly transitMicros: bigint;
  readonly exitMicros: bigint;
  readonly cooldownMicros: bigint;
  readonly deniedMicros: bigint;
  readonly cancelledMicros: bigint;
}

export const DEFAULT_TRANSIT_DURATIONS_MICROS: Readonly<
  Record<TransitStructureKind, TransitPhaseDurationsMicros>
> = Object.freeze({
  jump_gate: Object.freeze({
    alignmentMicros: 2_500_000n,
    minChargingMicros: 2_000_000n,
    maxChargingMicros: 120_000_000n,
    openingMicros: 1_500_000n,
    transitMicros: 3_000_000n,
    exitMicros: 1_500_000n,
    cooldownMicros: 3_000_000n,
    deniedMicros: 2_000_000n,
    cancelledMicros: 1_500_000n,
  }),
  linear_accelerator: Object.freeze({
    alignmentMicros: 2_000_000n,
    minChargingMicros: 1_500_000n,
    maxChargingMicros: 120_000_000n,
    openingMicros: 1_000_000n,
    transitMicros: 3_500_000n,
    exitMicros: 1_500_000n,
    cooldownMicros: 2_500_000n,
    deniedMicros: 2_000_000n,
    cancelledMicros: 1_500_000n,
  }),
});

export interface TransitStructureSpec {
  readonly kind: TransitStructureKind;
  /** Repeated ring/collar structural sectors. */
  readonly sectorCount: number;
  /** Stabilizer/power pylon towers anchored to the structure. */
  readonly towerCount: number;
  /** Repeated accelerator rail segments along the travel bore. */
  readonly railSegmentCount: number;
  /** Inner bore radius in metres (f64). */
  readonly apertureRadiusM: number;
  /** Overall axial corridor length in metres (f64). */
  readonly corridorLengthM: number;
  /** Faction repaint palette identifier. */
  readonly factionPaletteId: string;
  /** Reference hull length in metres for ship-relative scale in atlas/UI. */
  readonly shipScaleReferenceM: number;
  /** Safety wall margin subtracted from apertureRadiusM for ship clearance. */
  readonly clearanceMarginM?: number;
  /** Optional explicit maximum hull length accepted by this structure. */
  readonly maxShipLengthM?: number;
  /** Optional approach alignment zone radius around entry anchor (metres). */
  readonly entryZoneRadiusM?: number;
  /** Optional maximum angular deviation from bore heading (radians). */
  readonly maxHeadingErrorRad?: number;
  /** Optional maximum relative approach speed (m/s). */
  readonly maxApproachSpeedMps?: number;
  /** Minimum sustained grid power required to initiate/hold charging (MW). */
  readonly minOperatingPowerMW?: number;
  /** What it looks like and where ships wait (`@sidereal/content/jump-gates`). */
  readonly look?: string;
}

export const DEFAULT_JUMP_GATE_SPEC: TransitStructureSpec = Object.freeze({
  kind: "jump_gate",
  sectorCount: 12,
  towerCount: 4,
  railSegmentCount: 2,
  apertureRadiusM: 80,
  corridorLengthM: 48,
  factionPaletteId: "concord_standard",
  shipScaleReferenceM: 24,
  clearanceMarginM: 4,
  entryZoneRadiusM: 320,
  maxHeadingErrorRad: Math.PI / 6,
  maxApproachSpeedMps: 50,
  minOperatingPowerMW: 25,
});

export const DEFAULT_LINEAR_ACCELERATOR_SPEC: TransitStructureSpec =
  Object.freeze({
    kind: "linear_accelerator",
    sectorCount: 4,
    towerCount: 6,
    railSegmentCount: 12,
    apertureRadiusM: 48,
    corridorLengthM: 480,
    factionPaletteId: "concord_standard",
    shipScaleReferenceM: 24,
    clearanceMarginM: 4,
    entryZoneRadiusM: 480,
    maxHeadingErrorRad: Math.PI / 9,
    maxApproachSpeedMps: 60,
    minOperatingPowerMW: 20,
  });

export interface TransitScaleMetrics {
  readonly apertureDiameterM: number;
  readonly clearanceMarginM: number;
  readonly effectiveApertureRadiusM: number;
  readonly apertureToShipRatio: number;
  readonly corridorToShipRatio: number;
}

export type TransitSpecValidationResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: TransitSpecValidationErrorCode;
      readonly message: string;
    };

export interface TransitRouteDescriptor {
  readonly originSystemId: string;
  readonly destinationSystemId: string;
  readonly destinationGateId: string;
  readonly routeOpen: boolean;
  readonly destinationReady?: boolean;
  readonly energyRequiredMJ: number;
  readonly maxShipMassKg?: number;
  readonly allowedFactionIds?: readonly string[];
}

export interface TransitShipDescriptor {
  readonly shipId: string;
  /** Ship bounding radius perpendicular to travel axis (metres). */
  readonly boundingRadiusM: number;
  /** Ship overall hull length (metres). */
  readonly lengthM: number;
  readonly massKg?: number;
  /** Distance from gate entry anchor (metres). */
  readonly distanceToEntryM: number;
  /** Signed heading deviation from gate bore axis (radians). */
  readonly headingErrorRad: number;
  /** Relative approach speed (m/s). */
  readonly relativeSpeedMps: number;
  /** Server-verified pilot/control-station authorization. */
  readonly authorized: boolean;
  readonly factionId?: string;
}

export interface TransitPowerSupply {
  readonly online: boolean;
  readonly powerAvailableMW: number;
  /** Optional total energy budget available for this sequence (MJ). */
  readonly energyBudgetMJ?: number;
}

export type TransitEligibilityResult =
  | {
      readonly ok: true;
      readonly clearanceMarginM: number;
      readonly effectiveApertureRadiusM: number;
      readonly energyRequiredMJ: number;
      readonly estimatedChargeMicros: bigint;
    }
  | {
      readonly ok: false;
      readonly reasonCode: TransitReasonCode;
      readonly message: string;
    };

export interface TransitGateInitConfig {
  readonly gateId: string;
  readonly kind: TransitStructureKind;
  readonly originSystemId: string;
  readonly powerAvailableMW?: number;
}

export interface TransitGateState {
  readonly gateId: string;
  readonly kind: TransitStructureKind;
  readonly phase: TransitGatePhase;
  readonly phaseStartedAtMicros: bigint;
  readonly phaseDurationMicros: bigint;
  readonly lastUpdatedAtMicros: bigint;
  readonly sequenceId: bigint;
  readonly activeShipId: string | null;
  readonly originSystemId: string;
  readonly destinationSystemId: string | null;
  readonly destinationGateId: string | null;
  readonly energyChargedMJ: number;
  readonly energyRequiredMJ: number;
  readonly powerAvailableMW: number;
  readonly reasonCode: TransitReasonCode | null;
  readonly revision: bigint;
}

export interface TransitSequenceRequest {
  readonly spec: TransitStructureSpec;
  readonly route: TransitRouteDescriptor;
  readonly ship: TransitShipDescriptor;
  readonly power: TransitPowerSupply;
  readonly durations?: Partial<TransitPhaseDurationsMicros>;
}

export interface TransitGateStepEnv {
  readonly powerOnline: boolean;
  readonly powerAvailableMW: number;
  readonly routeOpen?: boolean;
  readonly destinationReady?: boolean;
  readonly shipPresent?: boolean;
  readonly shipAligned?: boolean;
  readonly faultCode?: TransitReasonCode | null;
  readonly durations?: Partial<TransitPhaseDurationsMicros>;
}

export interface TransitRecoveryOptions {
  readonly powerOnline?: boolean;
  readonly powerAvailableMW?: number;
  readonly durations?: Partial<TransitPhaseDurationsMicros>;
}

export type TransitGateEvent =
  | {
      readonly kind: "phase_changed";
      readonly gateId: string;
      readonly sequenceId: bigint;
      readonly fromPhase: TransitGatePhase;
      readonly toPhase: TransitGatePhase;
      readonly shipId: string | null;
      readonly reasonCode: TransitReasonCode | null;
      readonly atMicros: bigint;
    }
  | {
      readonly kind: "sequence_denied";
      readonly gateId: string;
      readonly sequenceId: bigint;
      readonly shipId: string;
      readonly reasonCode: TransitReasonCode;
      readonly atMicros: bigint;
    }
  | {
      readonly kind: "departure_commit";
      readonly gateId: string;
      readonly sequenceId: bigint;
      readonly shipId: string;
      readonly originSystemId: string;
      readonly destinationSystemId: string;
      readonly destinationGateId: string;
      readonly energyConsumedMJ: number;
      readonly atMicros: bigint;
    }
  | {
      readonly kind: "arrival_commit";
      readonly gateId: string;
      readonly sequenceId: bigint;
      readonly shipId: string;
      readonly originSystemId: string;
      readonly destinationSystemId: string;
      readonly destinationGateId: string;
      readonly failsafe: boolean;
      readonly atMicros: bigint;
    }
  | {
      readonly kind: "sequence_completed";
      readonly gateId: string;
      readonly sequenceId: bigint;
      readonly shipId: string;
      readonly originSystemId: string;
      readonly destinationSystemId: string;
      readonly destinationGateId: string;
      readonly atMicros: bigint;
    }
  | {
      readonly kind: "sequence_aborted";
      readonly gateId: string;
      readonly sequenceId: bigint;
      readonly shipId: string | null;
      readonly fromPhase: TransitGatePhase;
      readonly reasonCode: TransitReasonCode;
      readonly energyDischargedMJ: number;
      readonly failsafeExit: boolean;
      readonly atMicros: bigint;
    }
  | {
      readonly kind: "gate_recovered";
      readonly gateId: string;
      readonly fromPhase: TransitGatePhase;
      readonly atMicros: bigint;
    };

export interface TransitRequestResult {
  readonly accepted: boolean;
  readonly state: TransitGateState;
  readonly reasonCode: TransitReasonCode | null;
  readonly message: string;
  readonly events: readonly TransitGateEvent[];
}

export interface TransitStepResult {
  readonly state: TransitGateState;
  readonly events: readonly TransitGateEvent[];
}

export interface TransitActionResult {
  readonly ok: boolean;
  readonly state: TransitGateState;
  readonly reasonCode: TransitReasonCode | null;
  readonly message: string;
  readonly events: readonly TransitGateEvent[];
}

export interface TransitTimelineOptions {
  readonly observer?: TransitObserverRole;
  readonly reducedMotion?: boolean;
  readonly observerDistanceM?: number;
  readonly apertureRadiusM?: number;
  readonly lodTier?: TransitLodTier;
  readonly webFallback?: boolean;
}

export interface TransitRenderDetailHint {
  /** Normalized density multiplier (0..1) for moving field lines/ribbons. */
  readonly fieldLineDensity: number;
  readonly enableDistortionPass: boolean;
  readonly enableVolumetricBloom: boolean;
}

export interface TransitTimelineSample {
  readonly gateId: string;
  readonly kind: TransitStructureKind;
  readonly phase: TransitGatePhase;
  readonly sequenceId: bigint;
  readonly observer: TransitObserverRole;
  readonly reducedMotion: boolean;
  readonly lodTier: TransitLodTier;
  readonly webFallback: boolean;
  readonly phaseElapsedSeconds: number;
  readonly phaseProgress: number;
  readonly energyChargeRatio: number;
  readonly statusColorToken: TransitStatusColorToken;
  /** Shared world cues (identical for pilot and external_observer). */
  readonly lightIntensity: number;
  readonly lightPulseHz: number;
  readonly shutterOpen: number;
  readonly fieldLineIntensity: number;
  readonly fieldLineSpeed: number;
  readonly spatialDistortion: number;
  readonly apertureGlow: number;
  readonly audioIntensity: number;
  readonly arrivalFlash: number;
  readonly beamCorridorProgress: number;
  /** Observer-scoped camera cues bound to the same shared timeline. */
  readonly cameraTransition: number;
  readonly cameraShake: number;
  readonly fieldOfViewBoost: number;
  readonly renderDetail: TransitRenderDetailHint;
}

const VALID_ID_RE = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/;
const MICROS_PER_SECOND = 1_000_000;
const EPSILON = 1e-6;
const MAX_TRANSITIONS_PER_STEP = 8;

const STRUCTURE_KIND_SET = new Set<string>(TRANSIT_STRUCTURE_KINDS);
const GATE_PHASE_SET = new Set<string>(TRANSIT_GATE_PHASES);
const OBSERVER_ROLE_SET = new Set<string>(TRANSIT_OBSERVER_ROLES);
const LOD_TIER_SET = new Set<string>(TRANSIT_LOD_TIERS);

export function isTransitStructureKind(
  value: string,
): value is TransitStructureKind {
  return STRUCTURE_KIND_SET.has(value);
}

export function isTransitGatePhase(value: string): value is TransitGatePhase {
  return GATE_PHASE_SET.has(value);
}

export function isTransitObserverRole(
  value: string,
): value is TransitObserverRole {
  return OBSERVER_ROLE_SET.has(value);
}

export function isTransitLodTier(value: string): value is TransitLodTier {
  return LOD_TIER_SET.has(value);
}

function validId(value: unknown): value is string {
  return typeof value === "string" && VALID_ID_RE.test(value);
}

function assertMicros(value: bigint, label: string): bigint {
  if (typeof value !== "bigint" || value < 0n) {
    throw new Error(`${label} must be a non-negative bigint microsecond value`);
  }
  return value;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  const clamped = Math.max(min, Math.min(max, value));
  return clamped === 0 ? 0 : clamped;
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function smoothstep01(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function resolveDurations(
  kind: TransitStructureKind,
  overrides?: Partial<TransitPhaseDurationsMicros>,
): TransitPhaseDurationsMicros {
  const base = DEFAULT_TRANSIT_DURATIONS_MICROS[kind];
  if (!overrides) return base;
  const pick = (v: bigint | undefined, fallback: bigint, min: bigint) => {
    if (v === undefined) return fallback;
    if (typeof v !== "bigint" || v < min) {
      throw new Error(`Invalid phase duration override: ${String(v)}`);
    }
    return v;
  };
  const minChargingMicros = pick(
    overrides.minChargingMicros,
    base.minChargingMicros,
    1n,
  );
  const maxChargingMicros = pick(
    overrides.maxChargingMicros,
    base.maxChargingMicros,
    minChargingMicros,
  );
  return {
    alignmentMicros: pick(overrides.alignmentMicros, base.alignmentMicros, 1n),
    minChargingMicros,
    maxChargingMicros,
    openingMicros: pick(overrides.openingMicros, base.openingMicros, 1n),
    transitMicros: pick(overrides.transitMicros, base.transitMicros, 1n),
    exitMicros: pick(overrides.exitMicros, base.exitMicros, 1n),
    cooldownMicros: pick(overrides.cooldownMicros, base.cooldownMicros, 1n),
    deniedMicros: pick(overrides.deniedMicros, base.deniedMicros, 1n),
    cancelledMicros: pick(overrides.cancelledMicros, base.cancelledMicros, 1n),
  };
}

function isPreCommitPhase(phase: TransitGatePhase): boolean {
  return phase === "alignment" || phase === "charging" || phase === "opening";
}

function isPostCommitPhase(phase: TransitGatePhase): boolean {
  return phase === "transit" || phase === "exit";
}

function isActiveSequencePhase(phase: TransitGatePhase): boolean {
  return isPreCommitPhase(phase) || isPostCommitPhase(phase);
}

function computeChargeDurationMicros(
  energyRemainingMJ: number,
  powerAvailableMW: number,
  minChargingMicros: bigint,
  maxChargingMicros: bigint,
): bigint {
  if (
    !Number.isFinite(energyRemainingMJ) ||
    energyRemainingMJ <= 0 ||
    !Number.isFinite(powerAvailableMW) ||
    powerAvailableMW <= 0
  ) {
    return minChargingMicros;
  }
  const seconds = energyRemainingMJ / powerAvailableMW;
  const rawMicros = BigInt(Math.ceil(seconds * MICROS_PER_SECOND));
  if (rawMicros < minChargingMicros) return minChargingMicros;
  if (rawMicros > maxChargingMicros) return maxChargingMicros;
  return rawMicros;
}

export function createDefaultTransitStructureSpec(
  kind: TransitStructureKind,
  overrides?: Partial<Omit<TransitStructureSpec, "kind">>,
): TransitStructureSpec {
  const base =
    kind === "jump_gate"
      ? DEFAULT_JUMP_GATE_SPEC
      : DEFAULT_LINEAR_ACCELERATOR_SPEC;
  return { ...base, ...overrides, kind };
}

/**
 * Pure validator for modular transit structures (`jump_gate` and
 * `linear_accelerator`). Enforces finite bounds, minimum sector/tower/rail
 * counts, positive aperture/corridor dimensions, faction palette identifier,
 * and ship-relative scale reference bounds.
 */
export function validateTransitStructureSpec(
  spec: TransitStructureSpec,
): TransitSpecValidationResult {
  if (!isTransitStructureKind(spec.kind)) {
    return {
      ok: false,
      code: "invalid_kind",
      message: `Unsupported transit structure kind: ${String(spec.kind)}`,
    };
  }
  const limits = TRANSIT_STRUCTURE_LIMITS[spec.kind];

  if (
    !Number.isInteger(spec.sectorCount) ||
    spec.sectorCount < limits.minSectorCount ||
    spec.sectorCount > limits.maxSectorCount
  ) {
    return {
      ok: false,
      code: "invalid_sector_count",
      message: `sectorCount for ${spec.kind} must be an integer in [${limits.minSectorCount}, ${limits.maxSectorCount}]`,
    };
  }

  if (
    !Number.isInteger(spec.towerCount) ||
    spec.towerCount < limits.minTowerCount ||
    spec.towerCount > limits.maxTowerCount
  ) {
    return {
      ok: false,
      code: "invalid_tower_count",
      message: `towerCount for ${spec.kind} must be an integer in [${limits.minTowerCount}, ${limits.maxTowerCount}]`,
    };
  }

  if (
    !Number.isInteger(spec.railSegmentCount) ||
    spec.railSegmentCount < limits.minRailSegmentCount ||
    spec.railSegmentCount > limits.maxRailSegmentCount
  ) {
    return {
      ok: false,
      code: "invalid_rail_segment_count",
      message: `railSegmentCount for ${spec.kind} must be an integer in [${limits.minRailSegmentCount}, ${limits.maxRailSegmentCount}]`,
    };
  }

  if (
    !Number.isFinite(spec.apertureRadiusM) ||
    spec.apertureRadiusM < limits.minApertureRadiusM ||
    spec.apertureRadiusM > limits.maxApertureRadiusM
  ) {
    return {
      ok: false,
      code: "invalid_aperture_radius",
      message: `apertureRadiusM for ${spec.kind} must be finite and in [${limits.minApertureRadiusM}, ${limits.maxApertureRadiusM}]`,
    };
  }

  if (
    !Number.isFinite(spec.corridorLengthM) ||
    spec.corridorLengthM < limits.minCorridorLengthM ||
    spec.corridorLengthM > limits.maxCorridorLengthM
  ) {
    return {
      ok: false,
      code: "invalid_corridor_length",
      message: `corridorLengthM for ${spec.kind} must be finite and in [${limits.minCorridorLengthM}, ${limits.maxCorridorLengthM}]`,
    };
  }

  if (!validId(spec.factionPaletteId)) {
    return {
      ok: false,
      code: "invalid_faction_palette",
      message: "factionPaletteId must be a valid non-empty identifier",
    };
  }

  if (
    !Number.isFinite(spec.shipScaleReferenceM) ||
    spec.shipScaleReferenceM <
      TRANSIT_STRUCTURE_LIMITS.minShipScaleReferenceM ||
    spec.shipScaleReferenceM > TRANSIT_STRUCTURE_LIMITS.maxShipScaleReferenceM
  ) {
    return {
      ok: false,
      code: "invalid_ship_scale_reference",
      message: `shipScaleReferenceM must be finite and in [${TRANSIT_STRUCTURE_LIMITS.minShipScaleReferenceM}, ${TRANSIT_STRUCTURE_LIMITS.maxShipScaleReferenceM}]`,
    };
  }

  const clearanceMarginM =
    spec.clearanceMarginM ?? TRANSIT_STRUCTURE_LIMITS.defaultClearanceMarginM;
  if (
    !Number.isFinite(clearanceMarginM) ||
    clearanceMarginM < 0 ||
    clearanceMarginM >= spec.apertureRadiusM
  ) {
    return {
      ok: false,
      code: "invalid_clearance_margin",
      message: "clearanceMarginM must be finite and in [0, apertureRadiusM)",
    };
  }

  if (
    spec.maxShipLengthM !== undefined &&
    (!Number.isFinite(spec.maxShipLengthM) || spec.maxShipLengthM <= 0)
  ) {
    return {
      ok: false,
      code: "invalid_max_ship_length",
      message: "maxShipLengthM must be finite and positive",
    };
  }

  if (
    spec.entryZoneRadiusM !== undefined &&
    (!Number.isFinite(spec.entryZoneRadiusM) || spec.entryZoneRadiusM <= 0)
  ) {
    return {
      ok: false,
      code: "invalid_entry_zone_radius",
      message: "entryZoneRadiusM must be finite and positive",
    };
  }

  if (
    spec.maxHeadingErrorRad !== undefined &&
    (!Number.isFinite(spec.maxHeadingErrorRad) ||
      spec.maxHeadingErrorRad <= 0 ||
      spec.maxHeadingErrorRad > Math.PI)
  ) {
    return {
      ok: false,
      code: "invalid_heading_tolerance",
      message: "maxHeadingErrorRad must be finite and in (0, PI]",
    };
  }

  if (
    spec.maxApproachSpeedMps !== undefined &&
    (!Number.isFinite(spec.maxApproachSpeedMps) ||
      spec.maxApproachSpeedMps <= 0)
  ) {
    return {
      ok: false,
      code: "invalid_approach_speed",
      message: "maxApproachSpeedMps must be finite and positive",
    };
  }

  if (
    spec.minOperatingPowerMW !== undefined &&
    (!Number.isFinite(spec.minOperatingPowerMW) ||
      spec.minOperatingPowerMW <= 0 ||
      spec.minOperatingPowerMW > TRANSIT_STRUCTURE_LIMITS.maxPowerMW)
  ) {
    return {
      ok: false,
      code: "invalid_min_power",
      message: "minOperatingPowerMW must be finite and positive",
    };
  }

  return { ok: true };
}

/**
 * Ship-relative scale metrics for atlas inspection and aperture clearance UI.
 */
export function computeTransitScaleMetrics(
  spec: TransitStructureSpec,
): TransitScaleMetrics {
  const check = validateTransitStructureSpec(spec);
  if (!check.ok) {
    throw new Error(`Invalid transit structure spec: ${check.message}`);
  }
  const clearanceMarginM =
    spec.clearanceMarginM ?? TRANSIT_STRUCTURE_LIMITS.defaultClearanceMarginM;
  const apertureDiameterM = spec.apertureRadiusM * 2;
  const effectiveApertureRadiusM = spec.apertureRadiusM - clearanceMarginM;
  return {
    apertureDiameterM,
    clearanceMarginM,
    effectiveApertureRadiusM,
    apertureToShipRatio: apertureDiameterM / spec.shipScaleReferenceM,
    corridorToShipRatio: spec.corridorLengthM / spec.shipScaleReferenceM,
  };
}

/**
 * Pure ship transit eligibility evaluation: validates structure spec, route
 * availability, authority, power/energy budget, aperture clearance, hull length
 * & mass caps, and approach alignment envelope.
 */
export function evaluateShipTransitEligibility(
  spec: TransitStructureSpec,
  route: TransitRouteDescriptor,
  ship: TransitShipDescriptor,
  power: TransitPowerSupply,
): TransitEligibilityResult {
  const specCheck = validateTransitStructureSpec(spec);
  if (!specCheck.ok) {
    return {
      ok: false,
      reasonCode: "invalid_structure_spec",
      message: specCheck.message,
    };
  }

  if (
    !validId(route.originSystemId) ||
    !validId(route.destinationSystemId) ||
    !validId(route.destinationGateId) ||
    !Number.isFinite(route.energyRequiredMJ) ||
    route.energyRequiredMJ <= 0 ||
    route.energyRequiredMJ > TRANSIT_STRUCTURE_LIMITS.maxEnergyRequiredMJ
  ) {
    return {
      ok: false,
      reasonCode: "invalid_route",
      message:
        "Route must specify valid origin/destination identifiers and finite positive energyRequiredMJ",
    };
  }

  if (
    !validId(ship.shipId) ||
    !Number.isFinite(ship.boundingRadiusM) ||
    ship.boundingRadiusM <= 0 ||
    !Number.isFinite(ship.lengthM) ||
    ship.lengthM <= 0 ||
    !Number.isFinite(ship.distanceToEntryM) ||
    ship.distanceToEntryM < 0 ||
    !Number.isFinite(ship.headingErrorRad) ||
    !Number.isFinite(ship.relativeSpeedMps) ||
    ship.relativeSpeedMps < 0 ||
    (ship.massKg !== undefined &&
      (!Number.isFinite(ship.massKg) || ship.massKg <= 0))
  ) {
    return {
      ok: false,
      reasonCode: "invalid_ship",
      message: "Ship descriptor contains invalid identifiers or dimensions",
    };
  }

  if (!ship.authorized) {
    return {
      ok: false,
      reasonCode: "unauthorized",
      message: "Ship lacks valid pilot/control-station transit authorization",
    };
  }

  if (!power.online) {
    return {
      ok: false,
      reasonCode: "power_offline",
      message: "Transit structure grid power is offline",
    };
  }

  const minPowerMW =
    spec.minOperatingPowerMW ??
    TRANSIT_STRUCTURE_LIMITS.defaultMinOperatingPowerMW;
  if (
    !Number.isFinite(power.powerAvailableMW) ||
    power.powerAvailableMW < minPowerMW
  ) {
    return {
      ok: false,
      reasonCode: "insufficient_power",
      message: `Available power (${power.powerAvailableMW} MW) is below minimum operating power (${minPowerMW} MW)`,
    };
  }

  if (
    power.energyBudgetMJ !== undefined &&
    (!Number.isFinite(power.energyBudgetMJ) ||
      power.energyBudgetMJ + EPSILON < route.energyRequiredMJ)
  ) {
    return {
      ok: false,
      reasonCode: "insufficient_energy",
      message: `Energy budget (${power.energyBudgetMJ} MJ) is below route requirement (${route.energyRequiredMJ} MJ)`,
    };
  }

  if (!route.routeOpen) {
    return {
      ok: false,
      reasonCode: "route_closed",
      message: "Target transit route is currently closed",
    };
  }

  if (route.destinationReady === false) {
    return {
      ok: false,
      reasonCode: "destination_unavailable",
      message: "Destination gate is not ready to receive arrival",
    };
  }

  if (
    route.allowedFactionIds &&
    route.allowedFactionIds.length > 0 &&
    (!ship.factionId || !route.allowedFactionIds.includes(ship.factionId))
  ) {
    return {
      ok: false,
      reasonCode: "faction_restricted",
      message: "Ship faction is not permitted on this transit route",
    };
  }

  const clearanceMarginM =
    spec.clearanceMarginM ?? TRANSIT_STRUCTURE_LIMITS.defaultClearanceMarginM;
  const effectiveApertureRadiusM = spec.apertureRadiusM - clearanceMarginM;

  if (ship.boundingRadiusM > effectiveApertureRadiusM + EPSILON) {
    return {
      ok: false,
      reasonCode: "ship_exceeds_aperture",
      message: `Ship radius (${ship.boundingRadiusM} m) exceeds usable aperture radius (${effectiveApertureRadiusM} m)`,
    };
  }

  if (
    spec.maxShipLengthM !== undefined &&
    ship.lengthM > spec.maxShipLengthM + EPSILON
  ) {
    return {
      ok: false,
      reasonCode: "ship_exceeds_length",
      message: `Ship length (${ship.lengthM} m) exceeds structure limit (${spec.maxShipLengthM} m)`,
    };
  }

  if (
    route.maxShipMassKg !== undefined &&
    ship.massKg !== undefined &&
    ship.massKg > route.maxShipMassKg + EPSILON
  ) {
    return {
      ok: false,
      reasonCode: "ship_exceeds_mass",
      message: `Ship mass (${ship.massKg} kg) exceeds route mass cap (${route.maxShipMassKg} kg)`,
    };
  }

  const maxEntryDistanceM =
    spec.entryZoneRadiusM ??
    Math.max(spec.apertureRadiusM * 4, spec.corridorLengthM);
  if (ship.distanceToEntryM > maxEntryDistanceM + EPSILON) {
    return {
      ok: false,
      reasonCode: "out_of_range",
      message: `Ship distance (${ship.distanceToEntryM} m) exceeds entry zone (${maxEntryDistanceM} m)`,
    };
  }

  const maxHeadingErrorRad =
    spec.maxHeadingErrorRad ??
    TRANSIT_STRUCTURE_LIMITS.defaultMaxHeadingErrorRad;
  if (Math.abs(ship.headingErrorRad) > maxHeadingErrorRad + EPSILON) {
    return {
      ok: false,
      reasonCode: "misaligned",
      message: `Ship heading error (${ship.headingErrorRad.toFixed(3)} rad) exceeds bore tolerance (${maxHeadingErrorRad.toFixed(3)} rad)`,
    };
  }

  const maxApproachSpeedMps =
    spec.maxApproachSpeedMps ??
    TRANSIT_STRUCTURE_LIMITS.defaultMaxApproachSpeedMps;
  if (ship.relativeSpeedMps > maxApproachSpeedMps + EPSILON) {
    return {
      ok: false,
      reasonCode: "excessive_speed",
      message: `Ship approach speed (${ship.relativeSpeedMps} m/s) exceeds limit (${maxApproachSpeedMps} m/s)`,
    };
  }

  const defaults = DEFAULT_TRANSIT_DURATIONS_MICROS[spec.kind];
  const estimatedChargeMicros = computeChargeDurationMicros(
    route.energyRequiredMJ,
    power.powerAvailableMW,
    defaults.minChargingMicros,
    defaults.maxChargingMicros,
  );

  return {
    ok: true,
    clearanceMarginM,
    effectiveApertureRadiusM,
    energyRequiredMJ: route.energyRequiredMJ,
    estimatedChargeMicros,
  };
}

/**
 * Create an authoritative transit gate state initialized in `standby`.
 */
export function createTransitGateState(
  config: TransitGateInitConfig,
  nowMicros: bigint = 0n,
): TransitGateState {
  if (!validId(config.gateId)) {
    throw new Error("Transit gateId must be a valid non-empty identifier");
  }
  if (!isTransitStructureKind(config.kind)) {
    throw new Error(`Unsupported transit gate kind: ${String(config.kind)}`);
  }
  if (!validId(config.originSystemId)) {
    throw new Error("Transit originSystemId must be a valid identifier");
  }
  const now = assertMicros(nowMicros, "nowMicros");
  const powerAvailableMW = config.powerAvailableMW ?? 0;
  if (!Number.isFinite(powerAvailableMW) || powerAvailableMW < 0) {
    throw new Error("powerAvailableMW must be finite and non-negative");
  }
  return {
    gateId: config.gateId,
    kind: config.kind,
    phase: "standby",
    phaseStartedAtMicros: now,
    phaseDurationMicros: 0n,
    lastUpdatedAtMicros: now,
    sequenceId: 0n,
    activeShipId: null,
    originSystemId: config.originSystemId,
    destinationSystemId: null,
    destinationGateId: null,
    energyChargedMJ: 0,
    energyRequiredMJ: 0,
    powerAvailableMW,
    reasonCode: null,
    revision: 0n,
  };
}

/**
 * Request initiation of a transit sequence.
 *
 * - If the gate is busy, cooling down, faulted, unpowered, or recovering,
 *   refuses the request without mutating or corrupting the active sequence.
 * - If the gate is in `standby` (or `denied`) and eligibility fails, enters
 *   `denied` with a deterministic `reasonCode` while keeping `activeShipId`
 *   null so the denial cue plays and clears cleanly back to `standby`.
 * - If eligible, increments `sequenceId`, binds ship and route, and enters
 *   `alignment`.
 */
export function requestTransitSequence(
  state: TransitGateState,
  request: TransitSequenceRequest,
  nowMicros: bigint,
): TransitRequestResult {
  const checkedNow = assertMicros(nowMicros, "nowMicros");
  const effectiveNow =
    checkedNow > state.lastUpdatedAtMicros
      ? checkedNow
      : state.lastUpdatedAtMicros;
  const durations = resolveDurations(state.kind, request.durations);

  // Never corrupt an in-progress sequence, cooldown, fault, or power loss.
  if (state.phase !== "standby" && state.phase !== "denied") {
    const busyReason: TransitReasonCode = isActiveSequencePhase(state.phase)
      ? "gate_busy"
      : state.phase === "cooldown"
        ? "gate_cooling_down"
        : state.phase === "fault"
          ? "gate_faulted"
          : state.phase === "power_loss"
            ? "power_offline"
            : "gate_recovering";
    return {
      accepted: false,
      state,
      reasonCode: busyReason,
      message: `Gate ${state.gateId} cannot accept request while in phase "${state.phase}"`,
      events: [
        {
          kind: "sequence_denied",
          gateId: state.gateId,
          sequenceId: state.sequenceId,
          shipId: request.ship.shipId,
          reasonCode: busyReason,
          atMicros: effectiveNow,
        },
      ],
    };
  }

  let denialCode: TransitReasonCode | null = null;
  let denialMessage = "";

  if (request.spec.kind !== state.kind) {
    denialCode = "structure_kind_mismatch";
    denialMessage = `Spec kind "${request.spec.kind}" does not match gate kind "${state.kind}"`;
  } else if (
    request.route.originSystemId !== state.originSystemId ||
    request.route.destinationGateId === state.gateId
  ) {
    denialCode = "invalid_route";
    denialMessage =
      "Route originSystemId must match gate originSystemId and destinationGateId must differ from gateId";
  } else {
    const eligibility = evaluateShipTransitEligibility(
      request.spec,
      request.route,
      request.ship,
      request.power,
    );
    if (!eligibility.ok) {
      denialCode = eligibility.reasonCode;
      denialMessage = eligibility.message;
    }
  }

  if (denialCode !== null) {
    const nextState: TransitGateState = {
      ...state,
      phase: "denied",
      phaseStartedAtMicros: effectiveNow,
      phaseDurationMicros: durations.deniedMicros,
      lastUpdatedAtMicros: effectiveNow,
      activeShipId: null,
      destinationSystemId: null,
      destinationGateId: null,
      energyChargedMJ: 0,
      energyRequiredMJ: 0,
      powerAvailableMW:
        request.power.online && Number.isFinite(request.power.powerAvailableMW)
          ? Math.max(0, request.power.powerAvailableMW)
          : 0,
      reasonCode: denialCode,
      revision: state.revision + 1n,
    };
    const events: TransitGateEvent[] = [
      {
        kind: "sequence_denied",
        gateId: state.gateId,
        sequenceId: state.sequenceId,
        shipId: request.ship.shipId,
        reasonCode: denialCode,
        atMicros: effectiveNow,
      },
      {
        kind: "phase_changed",
        gateId: state.gateId,
        sequenceId: state.sequenceId,
        fromPhase: state.phase,
        toPhase: "denied",
        shipId: null,
        reasonCode: denialCode,
        atMicros: effectiveNow,
      },
    ];
    return {
      accepted: false,
      state: nextState,
      reasonCode: denialCode,
      message: denialMessage,
      events,
    };
  }

  const nextSequenceId = state.sequenceId + 1n;
  const nextState: TransitGateState = {
    ...state,
    phase: "alignment",
    phaseStartedAtMicros: effectiveNow,
    phaseDurationMicros: durations.alignmentMicros,
    lastUpdatedAtMicros: effectiveNow,
    sequenceId: nextSequenceId,
    activeShipId: request.ship.shipId,
    destinationSystemId: request.route.destinationSystemId,
    destinationGateId: request.route.destinationGateId,
    energyChargedMJ: 0,
    energyRequiredMJ: request.route.energyRequiredMJ,
    powerAvailableMW: request.power.powerAvailableMW,
    reasonCode: null,
    revision: state.revision + 1n,
  };

  return {
    accepted: true,
    state: nextState,
    reasonCode: null,
    message: "Transit sequence initiated",
    events: [
      {
        kind: "phase_changed",
        gateId: state.gateId,
        sequenceId: nextSequenceId,
        fromPhase: state.phase,
        toPhase: "alignment",
        shipId: request.ship.shipId,
        reasonCode: null,
        atMicros: effectiveNow,
      },
    ],
  };
}

/**
 * Safely cancel an active pre-commit transit sequence (`alignment`, `charging`,
 * or `opening`). Refuses cancellation past the point of no return (`transit`
 * or `exit`) to prevent stranding a ship mid-transit.
 */
export function cancelTransitSequence(
  state: TransitGateState,
  nowMicros: bigint,
  reason: TransitReasonCode = "cancelled_by_request",
  durationsOverride?: Partial<TransitPhaseDurationsMicros>,
): TransitActionResult {
  const checkedNow = assertMicros(nowMicros, "nowMicros");
  const effectiveNow =
    checkedNow > state.lastUpdatedAtMicros
      ? checkedNow
      : state.lastUpdatedAtMicros;

  if (isPostCommitPhase(state.phase)) {
    return {
      ok: false,
      state,
      reasonCode: "past_point_of_no_return",
      message: `Cannot cancel transit sequence after departure commit (phase "${state.phase}")`,
      events: [],
    };
  }

  if (!isPreCommitPhase(state.phase)) {
    return {
      ok: false,
      state,
      reasonCode: "no_active_sequence",
      message: `No cancellable transit sequence active in phase "${state.phase}"`,
      events: [],
    };
  }

  const durations = resolveDurations(state.kind, durationsOverride);
  const nextState: TransitGateState = {
    ...state,
    phase: "cancelled",
    phaseStartedAtMicros: effectiveNow,
    phaseDurationMicros: durations.cancelledMicros,
    lastUpdatedAtMicros: effectiveNow,
    activeShipId: null,
    destinationSystemId: null,
    destinationGateId: null,
    energyChargedMJ: 0,
    energyRequiredMJ: 0,
    reasonCode: reason,
    revision: state.revision + 1n,
  };

  const events: TransitGateEvent[] = [
    {
      kind: "sequence_aborted",
      gateId: state.gateId,
      sequenceId: state.sequenceId,
      shipId: state.activeShipId,
      fromPhase: state.phase,
      reasonCode: reason,
      energyDischargedMJ: state.energyChargedMJ,
      failsafeExit: false,
      atMicros: effectiveNow,
    },
    {
      kind: "phase_changed",
      gateId: state.gateId,
      sequenceId: state.sequenceId,
      fromPhase: state.phase,
      toPhase: "cancelled",
      shipId: null,
      reasonCode: reason,
      atMicros: effectiveNow,
    },
  ];

  return {
    ok: true,
    state: nextState,
    reasonCode: reason,
    message: "Transit sequence cancelled safely before departure commit",
    events,
  };
}

function applyInterruption(
  state: TransitGateState,
  targetPhase: "power_loss" | "fault",
  reasonCode: TransitReasonCode,
  nowMicros: bigint,
): TransitStepResult {
  const checkedNow = assertMicros(nowMicros, "nowMicros");
  const effectiveNow =
    checkedNow > state.lastUpdatedAtMicros
      ? checkedNow
      : state.lastUpdatedAtMicros;

  if (state.phase === targetPhase && state.reasonCode === reasonCode) {
    return {
      state:
        effectiveNow === state.lastUpdatedAtMicros
          ? state
          : { ...state, lastUpdatedAtMicros: effectiveNow },
      events: [],
    };
  }

  const events: TransitGateEvent[] = [];
  const wasActive = isActiveSequencePhase(state.phase);
  const wasPostCommit = isPostCommitPhase(state.phase);

  // If power fails or a fault hits after departure_commit while still in transit,
  // emit a deterministic fail-safe arrival_commit so no ship is ever lost in limbo.
  if (
    state.phase === "transit" &&
    state.activeShipId !== null &&
    state.destinationSystemId !== null &&
    state.destinationGateId !== null
  ) {
    events.push({
      kind: "arrival_commit",
      gateId: state.gateId,
      sequenceId: state.sequenceId,
      shipId: state.activeShipId,
      originSystemId: state.originSystemId,
      destinationSystemId: state.destinationSystemId,
      destinationGateId: state.destinationGateId,
      failsafe: true,
      atMicros: effectiveNow,
    });
  }

  if (wasActive) {
    events.push({
      kind: "sequence_aborted",
      gateId: state.gateId,
      sequenceId: state.sequenceId,
      shipId: state.activeShipId,
      fromPhase: state.phase,
      reasonCode,
      energyDischargedMJ: state.energyChargedMJ,
      failsafeExit: wasPostCommit,
      atMicros: effectiveNow,
    });
  }

  const nextState: TransitGateState = {
    ...state,
    phase: targetPhase,
    phaseStartedAtMicros: effectiveNow,
    phaseDurationMicros: 0n,
    lastUpdatedAtMicros: effectiveNow,
    activeShipId: null,
    destinationSystemId: null,
    destinationGateId: null,
    energyChargedMJ: 0,
    energyRequiredMJ: 0,
    powerAvailableMW: targetPhase === "power_loss" ? 0 : state.powerAvailableMW,
    reasonCode,
    revision: state.revision + 1n,
  };

  events.push({
    kind: "phase_changed",
    gateId: state.gateId,
    sequenceId: state.sequenceId,
    fromPhase: state.phase,
    toPhase: targetPhase,
    shipId: null,
    reasonCode,
    atMicros: effectiveNow,
  });

  return { state: nextState, events };
}

/**
 * Deterministically interrupt a transit gate due to power loss. Discharges
 * capacitors, closes shutters, clears active sequence bindings, and triggers
 * fail-safe arrival if interrupted mid-transit.
 */
export function injectTransitPowerLoss(
  state: TransitGateState,
  nowMicros: bigint,
): TransitStepResult {
  return applyInterruption(state, "power_loss", "power_loss", nowMicros);
}

/**
 * Deterministically interrupt a transit gate due to a hardware/field fault.
 * Discharges capacitors, closes shutters, clears active sequence bindings, and
 * triggers fail-safe arrival if interrupted mid-transit.
 */
export function injectTransitFault(
  state: TransitGateState,
  nowMicros: bigint,
  faultCode: TransitReasonCode = "hardware_fault",
): TransitStepResult {
  return applyInterruption(state, "fault", faultCode, nowMicros);
}

/**
 * Recover a gate from `fault`, `power_loss`, `cancelled`, or `denied` into a
 * deterministic `cooldown` -> `standby` sequence.
 */
export function recoverTransitGate(
  state: TransitGateState,
  nowMicros: bigint,
  options?: TransitRecoveryOptions,
): TransitActionResult {
  const checkedNow = assertMicros(nowMicros, "nowMicros");
  const effectiveNow =
    checkedNow > state.lastUpdatedAtMicros
      ? checkedNow
      : state.lastUpdatedAtMicros;

  if (state.phase === "standby") {
    return {
      ok: false,
      state,
      reasonCode: "already_standby",
      message: "Transit gate is already in standby",
      events: [],
    };
  }

  if (
    state.phase !== "fault" &&
    state.phase !== "power_loss" &&
    state.phase !== "cancelled" &&
    state.phase !== "denied"
  ) {
    return {
      ok: false,
      state,
      reasonCode: "recovery_not_applicable",
      message: `Cannot recover transit gate from phase "${state.phase}"`,
      events: [],
    };
  }

  if (options?.powerOnline === false) {
    return {
      ok: false,
      state,
      reasonCode: "power_offline",
      message: "Cannot recover transit gate while power is offline",
      events: [],
    };
  }

  const durations = resolveDurations(state.kind, options?.durations);
  const restoredPowerMW =
    options?.powerAvailableMW !== undefined &&
    Number.isFinite(options.powerAvailableMW) &&
    options.powerAvailableMW >= 0
      ? options.powerAvailableMW
      : state.powerAvailableMW;

  const nextState: TransitGateState = {
    ...state,
    phase: "cooldown",
    phaseStartedAtMicros: effectiveNow,
    phaseDurationMicros: durations.cooldownMicros,
    lastUpdatedAtMicros: effectiveNow,
    activeShipId: null,
    destinationSystemId: null,
    destinationGateId: null,
    energyChargedMJ: 0,
    energyRequiredMJ: 0,
    powerAvailableMW: restoredPowerMW,
    reasonCode: null,
    revision: state.revision + 1n,
  };

  const events: TransitGateEvent[] = [
    {
      kind: "gate_recovered",
      gateId: state.gateId,
      fromPhase: state.phase,
      atMicros: effectiveNow,
    },
    {
      kind: "phase_changed",
      gateId: state.gateId,
      sequenceId: state.sequenceId,
      fromPhase: state.phase,
      toPhase: "cooldown",
      shipId: null,
      reasonCode: null,
      atMicros: effectiveNow,
    },
  ];

  return {
    ok: true,
    state: nextState,
    reasonCode: null,
    message: "Transit gate entered recovery cooldown",
    events,
  };
}

/**
 * Advance the authoritative transit gate state machine deterministically to
 * `nowMicros`. Handles timestamp-driven stage transitions, SI-unit charging
 * integration (`1 MW * 1 s = 1 MJ`), pre-commit abort checks, and atomic
 * `departure_commit` / `arrival_commit` / `sequence_completed` event emission.
 */
export function stepTransitGate(
  initialState: TransitGateState,
  env: TransitGateStepEnv,
  nowMicros: bigint,
): TransitStepResult {
  const checkedNow = assertMicros(nowMicros, "nowMicros");
  const effectiveNow =
    checkedNow > initialState.lastUpdatedAtMicros
      ? checkedNow
      : initialState.lastUpdatedAtMicros;
  const durations = resolveDurations(initialState.kind, env.durations);
  const safePowerMW =
    env.powerOnline &&
    Number.isFinite(env.powerAvailableMW) &&
    env.powerAvailableMW > 0
      ? env.powerAvailableMW
      : 0;

  // Immediate fault injection from environment.
  if (env.faultCode) {
    return injectTransitFault(initialState, effectiveNow, env.faultCode);
  }

  // Power loss detection.
  if (!env.powerOnline || safePowerMW <= 0) {
    if (
      initialState.phase !== "power_loss" &&
      initialState.phase !== "fault" &&
      initialState.phase !== "denied" &&
      initialState.phase !== "cancelled"
    ) {
      return injectTransitPowerLoss(initialState, effectiveNow);
    }
  }

  let current = initialState;
  const events: TransitGateEvent[] = [];

  for (let iter = 0; iter < MAX_TRANSITIONS_PER_STEP; iter++) {
    // Latched states wait for explicit recovery.
    if (current.phase === "fault" || current.phase === "power_loss") {
      if (current.lastUpdatedAtMicros !== effectiveNow) {
        current = {
          ...current,
          lastUpdatedAtMicros: effectiveNow,
          powerAvailableMW: current.phase === "power_loss" ? 0 : safePowerMW,
        };
      }
      break;
    }

    if (current.phase === "standby") {
      if (
        current.lastUpdatedAtMicros !== effectiveNow ||
        current.powerAvailableMW !== safePowerMW
      ) {
        current = {
          ...current,
          lastUpdatedAtMicros: effectiveNow,
          powerAvailableMW: safePowerMW,
        };
      }
      break;
    }

    // Pre-commit environmental abort checks.
    if (isPreCommitPhase(current.phase)) {
      let abortReason: TransitReasonCode | null = null;
      if (env.routeOpen === false) {
        abortReason = "route_closed";
      } else if (env.destinationReady === false) {
        abortReason = "destination_unavailable";
      } else if (env.shipPresent === false) {
        abortReason = "ship_departed_zone";
      } else if (current.phase === "alignment" && env.shipAligned === false) {
        abortReason = "alignment_lost";
      }
      if (abortReason !== null) {
        const cancelled = cancelTransitSequence(
          current,
          effectiveNow,
          abortReason,
          env.durations,
        );
        current = cancelled.state;
        events.push(...cancelled.events);
        break;
      }
    }

    if (current.phase === "denied") {
      const phaseEnd =
        current.phaseStartedAtMicros + current.phaseDurationMicros;
      if (effectiveNow < phaseEnd) {
        current = {
          ...current,
          lastUpdatedAtMicros: effectiveNow,
          powerAvailableMW: safePowerMW,
        };
        break;
      }
      current = {
        ...current,
        phase: "standby",
        phaseStartedAtMicros: phaseEnd,
        phaseDurationMicros: 0n,
        lastUpdatedAtMicros: phaseEnd,
        powerAvailableMW: safePowerMW,
        reasonCode: null,
        revision: current.revision + 1n,
      };
      events.push({
        kind: "phase_changed",
        gateId: current.gateId,
        sequenceId: current.sequenceId,
        fromPhase: "denied",
        toPhase: "standby",
        shipId: null,
        reasonCode: null,
        atMicros: phaseEnd,
      });
      continue;
    }

    if (current.phase === "cancelled") {
      const phaseEnd =
        current.phaseStartedAtMicros + current.phaseDurationMicros;
      if (effectiveNow < phaseEnd) {
        current = {
          ...current,
          lastUpdatedAtMicros: effectiveNow,
          powerAvailableMW: safePowerMW,
        };
        break;
      }
      current = {
        ...current,
        phase: "cooldown",
        phaseStartedAtMicros: phaseEnd,
        phaseDurationMicros: durations.cooldownMicros,
        lastUpdatedAtMicros: phaseEnd,
        powerAvailableMW: safePowerMW,
        reasonCode: null,
        revision: current.revision + 1n,
      };
      events.push({
        kind: "phase_changed",
        gateId: current.gateId,
        sequenceId: current.sequenceId,
        fromPhase: "cancelled",
        toPhase: "cooldown",
        shipId: null,
        reasonCode: null,
        atMicros: phaseEnd,
      });
      continue;
    }

    if (current.phase === "cooldown") {
      const phaseEnd =
        current.phaseStartedAtMicros + current.phaseDurationMicros;
      if (effectiveNow < phaseEnd) {
        current = {
          ...current,
          lastUpdatedAtMicros: effectiveNow,
          powerAvailableMW: safePowerMW,
        };
        break;
      }
      current = {
        ...current,
        phase: "standby",
        phaseStartedAtMicros: phaseEnd,
        phaseDurationMicros: 0n,
        lastUpdatedAtMicros: phaseEnd,
        activeShipId: null,
        destinationSystemId: null,
        destinationGateId: null,
        energyChargedMJ: 0,
        energyRequiredMJ: 0,
        powerAvailableMW: safePowerMW,
        reasonCode: null,
        revision: current.revision + 1n,
      };
      events.push({
        kind: "phase_changed",
        gateId: current.gateId,
        sequenceId: current.sequenceId,
        fromPhase: "cooldown",
        toPhase: "standby",
        shipId: null,
        reasonCode: null,
        atMicros: phaseEnd,
      });
      continue;
    }

    if (current.phase === "alignment") {
      const phaseEnd =
        current.phaseStartedAtMicros + current.phaseDurationMicros;
      if (effectiveNow < phaseEnd) {
        current = {
          ...current,
          lastUpdatedAtMicros: effectiveNow,
          powerAvailableMW: safePowerMW,
        };
        break;
      }
      const chargingDurationMicros = computeChargeDurationMicros(
        current.energyRequiredMJ,
        safePowerMW,
        durations.minChargingMicros,
        durations.maxChargingMicros,
      );
      current = {
        ...current,
        phase: "charging",
        phaseStartedAtMicros: phaseEnd,
        phaseDurationMicros: chargingDurationMicros,
        lastUpdatedAtMicros: phaseEnd,
        energyChargedMJ: 0,
        powerAvailableMW: safePowerMW,
        revision: current.revision + 1n,
      };
      events.push({
        kind: "phase_changed",
        gateId: current.gateId,
        sequenceId: current.sequenceId,
        fromPhase: "alignment",
        toPhase: "charging",
        shipId: current.activeShipId,
        reasonCode: null,
        atMicros: phaseEnd,
      });
      continue;
    }

    if (current.phase === "charging") {
      const timeoutAt =
        current.phaseStartedAtMicros + durations.maxChargingMicros;
      const minDoneAt =
        current.phaseStartedAtMicros + durations.minChargingMicros;
      const deltaStart = current.lastUpdatedAtMicros;
      const remainingMJ = Math.max(
        0,
        current.energyRequiredMJ - current.energyChargedMJ,
      );

      // Compute exact microsecond when energy hits energyRequiredMJ at safePowerMW.
      const energyNeededMicros =
        remainingMJ <= EPSILON
          ? 0n
          : BigInt(Math.ceil((remainingMJ / safePowerMW) * MICROS_PER_SECOND));
      const energyDoneAt = deltaStart + energyNeededMicros;
      const chargeCompleteAt =
        energyDoneAt > minDoneAt ? energyDoneAt : minDoneAt;

      if (effectiveNow >= timeoutAt && chargeCompleteAt > timeoutAt) {
        const faulted = injectTransitFault(
          current,
          timeoutAt,
          "charge_timeout",
        );
        current = faulted.state;
        events.push(...faulted.events);
        break;
      }

      if (effectiveNow < chargeCompleteAt) {
        const deltaMicros =
          effectiveNow > deltaStart ? effectiveNow - deltaStart : 0n;
        const addedMJ = (Number(deltaMicros) / MICROS_PER_SECOND) * safePowerMW;
        const nextEnergyMJ = Math.min(
          current.energyRequiredMJ,
          current.energyChargedMJ + addedMJ,
        );
        const projectedDuration =
          chargeCompleteAt > current.phaseStartedAtMicros
            ? chargeCompleteAt - current.phaseStartedAtMicros
            : durations.minChargingMicros;
        current = {
          ...current,
          phaseDurationMicros: projectedDuration,
          lastUpdatedAtMicros: effectiveNow,
          energyChargedMJ: nextEnergyMJ,
          powerAvailableMW: safePowerMW,
        };
        break;
      }

      // Charging finished cleanly at chargeCompleteAt -> enter opening!
      current = {
        ...current,
        phase: "opening",
        phaseStartedAtMicros: chargeCompleteAt,
        phaseDurationMicros: durations.openingMicros,
        lastUpdatedAtMicros: chargeCompleteAt,
        energyChargedMJ: current.energyRequiredMJ,
        powerAvailableMW: safePowerMW,
        revision: current.revision + 1n,
      };
      events.push({
        kind: "phase_changed",
        gateId: current.gateId,
        sequenceId: current.sequenceId,
        fromPhase: "charging",
        toPhase: "opening",
        shipId: current.activeShipId,
        reasonCode: null,
        atMicros: chargeCompleteAt,
      });
      continue;
    }

    if (current.phase === "opening") {
      const phaseEnd =
        current.phaseStartedAtMicros + current.phaseDurationMicros;
      if (effectiveNow < phaseEnd) {
        current = {
          ...current,
          lastUpdatedAtMicros: effectiveNow,
          powerAvailableMW: safePowerMW,
        };
        break;
      }
      const shipId = current.activeShipId;
      const destinationSystemId = current.destinationSystemId;
      const destinationGateId = current.destinationGateId;
      const energyConsumedMJ = current.energyRequiredMJ;

      if (
        shipId === null ||
        destinationSystemId === null ||
        destinationGateId === null
      ) {
        const faulted = injectTransitFault(
          current,
          phaseEnd,
          "aperture_interlock_fault",
        );
        current = faulted.state;
        events.push(...faulted.events);
        break;
      }

      // Atomic departure commit: point of no return.
      current = {
        ...current,
        phase: "transit",
        phaseStartedAtMicros: phaseEnd,
        phaseDurationMicros: durations.transitMicros,
        lastUpdatedAtMicros: phaseEnd,
        energyChargedMJ: 0,
        powerAvailableMW: safePowerMW,
        revision: current.revision + 1n,
      };
      events.push({
        kind: "departure_commit",
        gateId: current.gateId,
        sequenceId: current.sequenceId,
        shipId,
        originSystemId: current.originSystemId,
        destinationSystemId,
        destinationGateId,
        energyConsumedMJ,
        atMicros: phaseEnd,
      });
      events.push({
        kind: "phase_changed",
        gateId: current.gateId,
        sequenceId: current.sequenceId,
        fromPhase: "opening",
        toPhase: "transit",
        shipId,
        reasonCode: null,
        atMicros: phaseEnd,
      });
      continue;
    }

    if (current.phase === "transit") {
      const phaseEnd =
        current.phaseStartedAtMicros + current.phaseDurationMicros;
      if (effectiveNow < phaseEnd) {
        current = {
          ...current,
          lastUpdatedAtMicros: effectiveNow,
          powerAvailableMW: safePowerMW,
        };
        break;
      }
      const shipId = current.activeShipId;
      const destinationSystemId = current.destinationSystemId;
      const destinationGateId = current.destinationGateId;

      if (
        shipId === null ||
        destinationSystemId === null ||
        destinationGateId === null
      ) {
        const faulted = injectTransitFault(
          current,
          phaseEnd,
          "field_instability_fault",
        );
        current = faulted.state;
        events.push(...faulted.events);
        break;
      }

      // Atomic arrival commit: world adapter places ship at destination gate anchor.
      current = {
        ...current,
        phase: "exit",
        phaseStartedAtMicros: phaseEnd,
        phaseDurationMicros: durations.exitMicros,
        lastUpdatedAtMicros: phaseEnd,
        powerAvailableMW: safePowerMW,
        revision: current.revision + 1n,
      };
      events.push({
        kind: "arrival_commit",
        gateId: current.gateId,
        sequenceId: current.sequenceId,
        shipId,
        originSystemId: current.originSystemId,
        destinationSystemId,
        destinationGateId,
        failsafe: false,
        atMicros: phaseEnd,
      });
      events.push({
        kind: "phase_changed",
        gateId: current.gateId,
        sequenceId: current.sequenceId,
        fromPhase: "transit",
        toPhase: "exit",
        shipId,
        reasonCode: null,
        atMicros: phaseEnd,
      });
      continue;
    }

    if (current.phase === "exit") {
      const phaseEnd =
        current.phaseStartedAtMicros + current.phaseDurationMicros;
      if (effectiveNow < phaseEnd) {
        current = {
          ...current,
          lastUpdatedAtMicros: effectiveNow,
          powerAvailableMW: safePowerMW,
        };
        break;
      }
      const completedShipId = current.activeShipId;
      const completedDestSystem = current.destinationSystemId;
      const completedDestGate = current.destinationGateId;

      if (
        completedShipId !== null &&
        completedDestSystem !== null &&
        completedDestGate !== null
      ) {
        events.push({
          kind: "sequence_completed",
          gateId: current.gateId,
          sequenceId: current.sequenceId,
          shipId: completedShipId,
          originSystemId: current.originSystemId,
          destinationSystemId: completedDestSystem,
          destinationGateId: completedDestGate,
          atMicros: phaseEnd,
        });
      }

      current = {
        ...current,
        phase: "cooldown",
        phaseStartedAtMicros: phaseEnd,
        phaseDurationMicros: durations.cooldownMicros,
        lastUpdatedAtMicros: phaseEnd,
        activeShipId: null,
        destinationSystemId: null,
        destinationGateId: null,
        energyChargedMJ: 0,
        energyRequiredMJ: 0,
        powerAvailableMW: safePowerMW,
        reasonCode: null,
        revision: current.revision + 1n,
      };
      events.push({
        kind: "phase_changed",
        gateId: current.gateId,
        sequenceId: current.sequenceId,
        fromPhase: "exit",
        toPhase: "cooldown",
        shipId: null,
        reasonCode: null,
        atMicros: phaseEnd,
      });
      continue;
    }
  }

  return { state: current, events };
}

/**
 * Resolve LOD tier from observer distance and structure aperture radius.
 */
export function resolveTransitLodTier(
  distanceM: number | undefined,
  apertureRadiusM: number = 80,
): TransitLodTier {
  if (distanceM === undefined) return "near";
  if (!Number.isFinite(distanceM) || distanceM < 0) return "far";
  const safeAperture =
    Number.isFinite(apertureRadiusM) && apertureRadiusM > 0
      ? apertureRadiusM
      : 80;
  const nearMax = Math.max(400, safeAperture * 8);
  const midMax = Math.max(1_800, safeAperture * 30);
  if (distanceM <= nearMax) return "near";
  if (distanceM <= midMax) return "mid";
  return "far";
}

function statusColorForPhase(phase: TransitGatePhase): TransitStatusColorToken {
  switch (phase) {
    case "standby":
      return "standby_cyan";
    case "alignment":
      return "align_amber";
    case "charging":
      return "charge_blue";
    case "opening":
    case "transit":
    case "exit":
      return "active_white";
    case "cooldown":
      return "cooldown_teal";
    case "denied":
      return "denied_amber";
    case "fault":
      return "fault_red";
    case "power_loss":
      return "power_off";
    case "cancelled":
      return "cancelled_amber";
  }
}

/**
 * Project a deterministic presentation timeline sample (`0..1` cues) solely
 * from the authoritative `TransitGateState` and timestamp `nowMicros`.
 *
 * All world-visible cues (`lightIntensity`, `shutterOpen`, `fieldLineIntensity`,
 * `fieldLineSpeed`, `spatialDistortion`, `apertureGlow`, `audioIntensity`,
 * `arrivalFlash`, `beamCorridorProgress`, `statusColorToken`) are bit-for-bit
 * identical across `pilot` and `external_observer` for the same `(state,
 * nowMicros)` and accessibility/render settings.
 *
 * Enabling `reducedMotion` clamps camera shake, FOV boost, rapid strobing,
 * distortion, and flash peaks while keeping every phase clearly readable.
 */
export function sampleTransitTimeline(
  state: TransitGateState,
  nowMicros: bigint,
  options?: TransitTimelineOptions,
): TransitTimelineSample {
  const now = assertMicros(nowMicros, "nowMicros");
  const observer: TransitObserverRole =
    options?.observer && isTransitObserverRole(options.observer)
      ? options.observer
      : "external_observer";
  const reducedMotion = Boolean(options?.reducedMotion);
  const webFallback = Boolean(options?.webFallback);
  const lodTier: TransitLodTier =
    options?.lodTier && isTransitLodTier(options.lodTier)
      ? options.lodTier
      : resolveTransitLodTier(
          options?.observerDistanceM,
          options?.apertureRadiusM,
        );

  const elapsedMicros =
    now > state.phaseStartedAtMicros ? now - state.phaseStartedAtMicros : 0n;
  const phaseElapsedSeconds = Number(elapsedMicros) / MICROS_PER_SECOND;

  const rawTimeProgress =
    state.phaseDurationMicros > 0n
      ? clamp01(Number(elapsedMicros) / Number(state.phaseDurationMicros))
      : 0;

  let energyChargeRatio = 0;
  if (state.phase === "charging" && state.energyRequiredMJ > 0) {
    // Interpolate charging progress between ticks without mutating state.
    const extraMicros =
      now > state.lastUpdatedAtMicros ? now - state.lastUpdatedAtMicros : 0n;
    const projectedMJ =
      state.energyChargedMJ +
      (Number(extraMicros) / MICROS_PER_SECOND) *
        Math.max(0, state.powerAvailableMW);
    energyChargeRatio = clamp01(projectedMJ / state.energyRequiredMJ);
  } else if (state.phase === "opening") {
    energyChargeRatio = 1;
  } else if (state.phase === "transit") {
    energyChargeRatio = clamp01(1 - rawTimeProgress);
  }

  const phaseProgress =
    state.phase === "charging"
      ? Math.max(rawTimeProgress, energyChargeRatio)
      : rawTimeProgress;

  const isLinear = state.kind === "linear_accelerator";
  const distortionScale = isLinear ? 0.55 : 1.0;
  const fieldSpeedScale = isLinear ? 1.0 : 0.8;

  let lightIntensity = 0;
  let lightPulseHz = 0;
  let shutterOpen = 0;
  let fieldLineIntensity = 0;
  let fieldLineSpeed = 0;
  let spatialDistortion = 0;
  let apertureGlow = 0;
  let audioIntensity = 0;
  let arrivalFlash = 0;
  let beamCorridorProgress = 0;
  let pilotCameraTransition = 0;
  let rawShake = 0;
  let pilotFovBoost = 0;

  switch (state.phase) {
    case "standby": {
      lightIntensity = 0.25;
      lightPulseHz = 0.25;
      shutterOpen = 0;
      fieldLineIntensity = 0.1;
      fieldLineSpeed = 0.1;
      spatialDistortion = 0;
      apertureGlow = 0.08;
      audioIntensity = 0.08;
      break;
    }
    case "alignment": {
      const p = smoothstep01(phaseProgress);
      lightIntensity = 0.35 + 0.3 * p;
      lightPulseHz = 0.75 + 0.5 * p;
      shutterOpen = 0.08 * p;
      fieldLineIntensity = 0.2 + 0.25 * p;
      fieldLineSpeed = 0.2 + 0.15 * p;
      spatialDistortion = 0.05 * p * distortionScale;
      apertureGlow = 0.15 + 0.15 * p;
      audioIntensity = 0.2 + 0.15 * p;
      pilotCameraTransition = 0.15 * p;
      rawShake = 0.05 * p;
      break;
    }
    case "charging": {
      const p = smoothstep01(phaseProgress);
      lightIntensity = 0.65 + 0.25 * p;
      lightPulseHz = 1.25 + 1.5 * p;
      shutterOpen = 0.08 + 0.17 * p;
      fieldLineIntensity = 0.45 + 0.4 * p;
      fieldLineSpeed = (0.35 + 0.45 * p) * fieldSpeedScale;
      spatialDistortion = (0.1 + 0.45 * p) * distortionScale;
      apertureGlow = 0.3 + 0.5 * p;
      audioIntensity = 0.35 + 0.45 * p;
      pilotCameraTransition = 0.15 + 0.2 * p;
      rawShake = 0.08 + 0.22 * p;
      pilotFovBoost = 0.15 * p;
      break;
    }
    case "opening": {
      const p = smoothstep01(phaseProgress);
      lightIntensity = 0.9 + 0.1 * p;
      lightPulseHz = 2.75 + 0.75 * p;
      shutterOpen = 0.25 + 0.75 * p;
      fieldLineIntensity = 0.85 + 0.15 * p;
      fieldLineSpeed = (0.8 + 0.2 * p) * fieldSpeedScale;
      spatialDistortion = (0.55 + 0.35 * p) * distortionScale;
      apertureGlow = 0.8 + 0.2 * p;
      audioIntensity = 0.8 + 0.2 * p;
      pilotCameraTransition = 0.35 + 0.45 * p;
      rawShake = 0.3 + 0.35 * p;
      pilotFovBoost = 0.15 + 0.35 * p;
      break;
    }
    case "transit": {
      const p = clamp01(phaseProgress);
      const envelope = Math.sin(Math.PI * p);
      lightIntensity = 1;
      lightPulseHz = 3.5;
      shutterOpen = 1;
      fieldLineIntensity = 1;
      fieldLineSpeed = 1 * fieldSpeedScale;
      spatialDistortion = (0.75 + 0.25 * envelope) * distortionScale;
      apertureGlow = 1;
      audioIntensity = 0.9 + 0.1 * envelope;
      beamCorridorProgress = smoothstep01(p);
      pilotCameraTransition = 0.8 + 0.2 * envelope;
      rawShake = 0.65 + 0.35 * envelope;
      pilotFovBoost = 0.5 + 0.5 * envelope;
      break;
    }
    case "exit": {
      const p = clamp01(phaseProgress);
      const decay = 1 - smoothstep01(p);
      lightIntensity = 0.45 + 0.55 * decay;
      lightPulseHz = 0.5 + 2.0 * decay;
      shutterOpen = 1;
      fieldLineIntensity = 0.3 + 0.7 * decay;
      fieldLineSpeed = (0.25 + 0.75 * decay) * fieldSpeedScale;
      spatialDistortion = 0.65 * decay * distortionScale;
      apertureGlow = 0.35 + 0.65 * decay;
      audioIntensity = 0.3 + 0.6 * decay;
      arrivalFlash = Math.pow(decay, 1.5);
      beamCorridorProgress = 1;
      pilotCameraTransition = 0.8 * decay;
      rawShake = 0.5 * decay;
      pilotFovBoost = 0.4 * decay;
      break;
    }
    case "cooldown": {
      const decay = 1 - smoothstep01(phaseProgress);
      lightIntensity = 0.25 + 0.2 * decay;
      lightPulseHz = 0.25 + 0.25 * decay;
      shutterOpen = decay;
      fieldLineIntensity = 0.1 + 0.2 * decay;
      fieldLineSpeed = 0.1 + 0.15 * decay;
      spatialDistortion = 0.1 * decay * distortionScale;
      apertureGlow = 0.08 + 0.27 * decay;
      audioIntensity = 0.08 + 0.22 * decay;
      break;
    }
    case "denied": {
      const decay = 1 - smoothstep01(phaseProgress);
      lightIntensity = 0.3 + 0.55 * decay;
      lightPulseHz = 2.0;
      shutterOpen = 0;
      fieldLineIntensity = 0.05;
      fieldLineSpeed = 0;
      spatialDistortion = 0;
      apertureGlow = 0.12 * decay;
      audioIntensity = 0.35 * decay;
      break;
    }
    case "cancelled": {
      const decay = 1 - smoothstep01(phaseProgress);
      lightIntensity = 0.25 + 0.4 * decay;
      lightPulseHz = 1.5;
      shutterOpen = 0;
      fieldLineIntensity = 0.15 * decay;
      fieldLineSpeed = 0.1 * decay;
      spatialDistortion = 0.05 * decay;
      apertureGlow = 0.2 * decay;
      audioIntensity = 0.25 * decay;
      break;
    }
    case "fault": {
      lightIntensity = 0.65;
      lightPulseHz = 2.5;
      shutterOpen = 0;
      fieldLineIntensity = 0;
      fieldLineSpeed = 0;
      spatialDistortion = 0;
      apertureGlow = 0.05;
      audioIntensity = 0.4;
      break;
    }
    case "power_loss": {
      lightIntensity = 0;
      lightPulseHz = 0;
      shutterOpen = 0;
      fieldLineIntensity = 0;
      fieldLineSpeed = 0;
      spatialDistortion = 0;
      apertureGlow = 0;
      audioIntensity = 0;
      break;
    }
  }

  // LOD and web fallback shaping (keeps phase & shutters identical while
  // bounding GPU-heavy shader distortion and distant shake).
  const lodDistortionCap =
    lodTier === "far" ? 0.2 : lodTier === "mid" ? 0.7 : 1.0;
  const webDistortionCap = webFallback ? 0.25 : 1.0;
  spatialDistortion = Math.min(
    spatialDistortion,
    lodDistortionCap,
    webDistortionCap,
  );

  // Reduced-motion accessibility clamp: eliminates shake/FOV warp and caps
  // strobe frequency, distortion, flash brightness, and fast scrolling lines
  // while preserving full phase readability.
  if (reducedMotion) {
    lightPulseHz = Math.min(lightPulseHz, 0.5);
    fieldLineSpeed = Math.min(fieldLineSpeed, 0.35);
    spatialDistortion = Math.min(spatialDistortion, 0.15);
    arrivalFlash = Math.min(arrivalFlash, 0.35);
    rawShake = 0;
    pilotFovBoost = 0;
  }

  const lodShakeScale = lodTier === "far" ? 0 : lodTier === "mid" ? 0.4 : 1.0;
  const observerShakeScale = observer === "pilot" ? 1.0 : 0.35;
  const cameraShake = clamp01(rawShake * lodShakeScale * observerShakeScale);
  const cameraTransition =
    observer === "pilot" ? clamp01(pilotCameraTransition) : 0;
  const fieldOfViewBoost = observer === "pilot" ? clamp01(pilotFovBoost) : 0;

  const fieldLineDensity =
    lodTier === "far"
      ? 0.25
      : lodTier === "mid"
        ? webFallback
          ? 0.45
          : 0.65
        : webFallback
          ? 0.6
          : 1.0;

  return {
    gateId: state.gateId,
    kind: state.kind,
    phase: state.phase,
    sequenceId: state.sequenceId,
    observer,
    reducedMotion,
    lodTier,
    webFallback,
    phaseElapsedSeconds: Math.max(0, phaseElapsedSeconds),
    phaseProgress: clamp01(phaseProgress),
    energyChargeRatio: clamp01(energyChargeRatio),
    statusColorToken: statusColorForPhase(state.phase),
    lightIntensity: clamp01(lightIntensity),
    lightPulseHz: clamp(lightPulseHz, 0, 4),
    shutterOpen: clamp01(shutterOpen),
    fieldLineIntensity: clamp01(fieldLineIntensity),
    fieldLineSpeed: clamp01(fieldLineSpeed),
    spatialDistortion: clamp01(spatialDistortion),
    apertureGlow: clamp01(apertureGlow),
    audioIntensity: clamp01(audioIntensity),
    arrivalFlash: clamp01(arrivalFlash),
    beamCorridorProgress: clamp01(beamCorridorProgress),
    cameraTransition,
    cameraShake,
    fieldOfViewBoost,
    renderDetail: {
      fieldLineDensity,
      enableDistortionPass: !webFallback && !reducedMotion && lodTier !== "far",
      enableVolumetricBloom: !webFallback && lodTier !== "far",
    },
  };
}
