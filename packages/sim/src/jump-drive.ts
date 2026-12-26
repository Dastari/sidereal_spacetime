/**
 * Pure simulation rules for the large-ship jump drive (#248).
 *
 * The ship is its own gate: check, charge, open, go through (transit), arrive (exit),
 * cool down. No database, clock or random globals; every calculation is deterministic.
 */
import {
  QUANTUM_FUEL_CANISTER_KG,
  QUANTUM_FUEL_CANISTER_L,
} from "@sidereal/content/jump-parts";
import { jumpTravelMicros } from "./jump-travel";

export const JUMP_DRIVE_ALLOWED_SIZES = ["L", "XL"] as const;

/** Nominal power draw while charging (kW) and minimum power to start or hold a charge (kW). */
export const JUMP_DRIVE_NOMINAL_POWER_KW = 2_000;
export const JUMP_DRIVE_MIN_POWER_KW = 1_500;

/** Charge duration (s) at nominal 2,000 kW power. */
export const JUMP_DRIVE_CHARGE_SECONDS: Readonly<Record<"L" | "XL", number>> = {
  L: 15,
  XL: 20,
};

/** Total energy required (MJ) to complete the charge: 2 MW * 15 s = 30 MJ (L), 40 MJ (XL). */
export const JUMP_DRIVE_ENERGY_MJ: Readonly<Record<"L" | "XL", number>> = {
  L: (JUMP_DRIVE_NOMINAL_POWER_KW / 1000) * JUMP_DRIVE_CHARGE_SECONDS.L,
  XL: (JUMP_DRIVE_NOMINAL_POWER_KW / 1000) * JUMP_DRIVE_CHARGE_SECONDS.XL,
};

export const JUMP_DRIVE_OPENING_MICROS = 1_500_000n;
export const JUMP_DRIVE_EXIT_MICROS = 1_500_000n;
export const JUMP_DRIVE_COOLDOWN_MICROS = 600_000_000n; // 10 minutes
export const JUMP_DRIVE_MAX_PRECOMMIT_GAP_MICROS = 10_000_000n;

/** Minimum clearance (m) from any station, jump gate, or planet/star to start or hold a jump. */
export const JUMP_DRIVE_EXCLUSION_RADIUS_M = 20_000;
/** Maximum jump range (m): 1,000,000 km. */
export const JUMP_DRIVE_MAX_RANGE_M = 1_000_000_000;
/** Minimum jump distance (m). */
export const JUMP_DRIVE_MIN_RANGE_M = 5_000;
/** Arrival scatter range (m): a few kilometres off the chosen point. */
export const JUMP_DRIVE_ARRIVAL_MIN_OFFSET_M = 2_000;
export const JUMP_DRIVE_ARRIVAL_MAX_OFFSET_M = 5_000;
/** Forward exit speed (m/s) when leaving the light. */
export const JUMP_DRIVE_EXIT_SPEED_MPS = 8;

export const QUANTUM_FUEL_KG_PER_L = 2;
export const QUANTUM_FUEL_CANISTER = {
  litres: QUANTUM_FUEL_CANISTER_L,
  massKg: QUANTUM_FUEL_CANISTER_KG,
} as const;

export const QUANTUM_FUEL_TANKS = {
  medium: {
    capacityL: 140,
    cells: [2, 1] as const,
    emptyKg: 450,
    fullKg: 730,
    costCredits: 9_000,
  },
  large: {
    capacityL: 280,
    cells: [2, 2] as const,
    emptyKg: 900,
    fullKg: 1_460,
    costCredits: 18_000,
  },
} as const;

export type QuantumTankSize = keyof typeof QUANTUM_FUEL_TANKS;

export const WARP_DRIVE_LG_MASS_KG = 6_500;
export const WARP_DRIVE_XL_MASS_KG = 12_000;

export const JUMP_DRIVE_PHASES = [
  "standby",
  "charging",
  "opening",
  "transit",
  "exit",
  "cooldown",
] as const;

export type JumpDrivePhase = (typeof JUMP_DRIVE_PHASES)[number];

export function isJumpDrivePhase(value: string): value is JumpDrivePhase {
  return (JUMP_DRIVE_PHASES as readonly string[]).includes(value);
}

export function isJumpDriveSizeAllowed(
  sizeClass: string | undefined,
): sizeClass is "L" | "XL" {
  return sizeClass === "L" || sizeClass === "XL";
}

export function isQuantumTankSize(value: string): value is QuantumTankSize {
  return value === "medium" || value === "large";
}

export function isJumpDriveActivePhase(phase: string): boolean {
  return (
    phase === "charging" ||
    phase === "opening" ||
    phase === "transit" ||
    phase === "exit"
  );
}

export function isJumpDrivePreCommitPhase(phase: string): boolean {
  return phase === "charging" || phase === "opening";
}

export function jumpDriveEnergyRequiredMJ(sizeClass: "L" | "XL"): number {
  return JUMP_DRIVE_ENERGY_MJ[sizeClass];
}

/** Charge time in seconds at `powerKw` (longer in proportion below 2,000 kW; Infinity below 1,500 kW). */
export function jumpDriveChargeDurationS(
  sizeClass: "L" | "XL",
  powerKw: number,
): number {
  if (!Number.isFinite(powerKw) || powerKw < JUMP_DRIVE_MIN_POWER_KW) {
    return Infinity;
  }
  const effectiveKw = Math.min(JUMP_DRIVE_NOMINAL_POWER_KW, powerKw);
  return (
    JUMP_DRIVE_CHARGE_SECONDS[sizeClass] *
    (JUMP_DRIVE_NOMINAL_POWER_KW / effectiveKw)
  );
}

import { QUANTUM_DEFAULTS } from "@sidereal/content/ship-fuel";
/** Quantum fuel in litres: `mass_t * (0.25 + 0.45 * distance_million_km)`. */
export function quantumFuelRequiredL(
  massKg: number,
  distanceM: number,
  rates: { ignition: number; distance: number } = QUANTUM_DEFAULTS,
): number {
  const massTonnes = Math.max(0, Number.isFinite(massKg) ? massKg : 0) / 1000;
  const millionKm =
    Math.max(0, Number.isFinite(distanceM) ? distanceM : 0) / 1_000_000_000;
  return massTonnes * (rates.ignition + rates.distance * millionKm);
}

/** Additional mass (kg) of a tester-fitted drive, tank, and loaded quantum fuel. */
export function virtualJumpDriveMassKg(
  sizeClass: "L" | "XL",
  tankSize: QuantumTankSize,
  fuelL: number,
): number {
  const driveKg =
    sizeClass === "XL" ? WARP_DRIVE_XL_MASS_KG : WARP_DRIVE_LG_MASS_KG;
  const tank = QUANTUM_FUEL_TANKS[tankSize];
  const clampedFuel = Math.max(0, Math.min(tank.capacityL, fuelL));
  return driveKg + tank.emptyKg + clampedFuel * QUANTUM_FUEL_KG_PER_L;
}

export interface QuantumFuelCheck {
  readonly ok: boolean;
  readonly neededL: number;
  readonly availableL: number;
  readonly missingL: number;
  readonly oneWayOnly: boolean;
  readonly text?: string;
}

const EPSILON = 1e-6;

export function checkQuantumFuel(
  availableL: number,
  neededL: number,
): QuantumFuelCheck {
  const avail = Math.max(0, Number.isFinite(availableL) ? availableL : 0);
  const need = Math.max(0, Number.isFinite(neededL) ? neededL : 0);
  if (avail + EPSILON < need) {
    const needDisp = Math.max(1, Math.round(need));
    const missDisp = Math.max(1, Math.ceil(need - avail));
    return {
      ok: false,
      neededL: need,
      availableL: avail,
      missingL: need - avail,
      oneWayOnly: false,
      text: `Needs ${needDisp} l of quantum fuel. ${missDisp} l missing.`,
    };
  }
  return {
    ok: true,
    neededL: need,
    availableL: avail,
    missingL: 0,
    oneWayOnly: avail + EPSILON < need * 2,
  };
}

export type JumpDriveRefusalCode =
  | "only_large_ships"
  | "no_drive"
  | "drive_damaged"
  | "no_tank"
  | "tank_destroyed"
  | "already_active"
  | "on_cooldown"
  | "ship_docked"
  | "in_gate"
  | "held_back"
  | "too_close_to_obstacle"
  | "out_of_range"
  | "too_close_to_target"
  | "insufficient_power"
  | "insufficient_fuel";

export interface JumpDriveStartInput {
  readonly rates?: { ignition: number; distance: number };
  readonly sizeClass: string | undefined;
  readonly installed: boolean;
  /** Shot to pieces: one that was only hit still works. */
  readonly driveDamaged: boolean;
  /** What is wrong with the tank. */
  readonly tank?: "none" | "destroyed";
  readonly phase: JumpDrivePhase;
  readonly nowMicros: bigint;
  readonly cooldownUntilMicros: bigint;
  readonly docked: boolean;
  readonly inGate: boolean;
  readonly heldBackReason?: string;
  readonly exclusionName?: string;
  readonly distanceM: number;
  readonly powerAvailableKw: number;
  readonly shipMassKg: number;
  readonly fuelAvailableL: number;
}

export type JumpDriveStartDecision =
  | {
      readonly ok: true;
      readonly sizeClass: "L" | "XL";
      readonly energyRequiredMJ: number;
      readonly chargeDurationS: number;
      readonly fuelRequiredL: number;
      readonly oneWayOnly: boolean;
    }
  | {
      readonly ok: false;
      readonly code: JumpDriveRefusalCode;
      readonly message: string;
    };

export const jumpPowerText = (availableKw: number) =>
  `Charging needs ${JUMP_DRIVE_MIN_POWER_KW.toLocaleString("en-US")} kW. The ship has ${Math.max(0, Math.floor(availableKw) || 0).toLocaleString("en-US")} kW left.`;

export function formatJumpCooldown(remainingMicros: bigint): string {
  const totalSeconds = Math.max(
    1,
    Math.ceil(Number(remainingMicros) / 1_000_000),
  );
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes > 0 && seconds > 0) return `${minutes}m ${seconds}s`;
  if (minutes > 0) return `${minutes}m`;
  return `${seconds}s`;
}

export function evaluateJumpDriveStart(
  input: JumpDriveStartInput,
): JumpDriveStartDecision {
  if (!isJumpDriveSizeAllowed(input.sizeClass)) {
    return {
      ok: false,
      code: "only_large_ships",
      message: "Only size L and XL ships can use a jump drive",
    };
  }
  if (!input.installed) {
    return {
      ok: false,
      code: "no_drive",
      message: "This ship has no jump drive",
    };
  }
  if (input.driveDamaged) {
    return {
      ok: false,
      code: "drive_damaged",
      message: "The jump drive is destroyed. Repair it first",
    };
  }
  if (input.tank) {
    return input.tank === "none"
      ? {
          ok: false,
          code: "no_tank",
          message: "The jump drive has no quantum fuel tank",
        }
      : {
          ok: false,
          code: "tank_destroyed",
          message: "The quantum fuel tank is destroyed. Repair it first",
        };
  }
  if (isJumpDriveActivePhase(input.phase)) {
    return {
      ok: false,
      code: "already_active",
      message: "The jump drive is already running",
    };
  }
  if (input.nowMicros < input.cooldownUntilMicros) {
    return {
      ok: false,
      code: "on_cooldown",
      message: `The jump drive is cooling down (${formatJumpCooldown(input.cooldownUntilMicros - input.nowMicros)} left)`,
    };
  }
  if (input.docked) {
    return {
      ok: false,
      code: "ship_docked",
      message: "Undock before starting the jump drive",
    };
  }
  if (input.inGate) {
    return {
      ok: false,
      code: "in_gate",
      message: "A jump gate has the ship already",
    };
  }
  if (input.heldBackReason) {
    return {
      ok: false,
      code: "held_back",
      message: input.heldBackReason,
    };
  }
  if (input.exclusionName) {
    return {
      ok: false,
      code: "too_close_to_obstacle",
      message: `Move at least 20 km away from ${input.exclusionName}`,
    };
  }
  if (
    !Number.isFinite(input.distanceM) ||
    input.distanceM > JUMP_DRIVE_MAX_RANGE_M
  ) {
    return {
      ok: false,
      code: "out_of_range",
      message: "Target is beyond the 1,000,000 km jump range",
    };
  }
  if (input.distanceM < JUMP_DRIVE_MIN_RANGE_M) {
    return {
      ok: false,
      code: "too_close_to_target",
      message: "Target is too close for a jump",
    };
  }
  if (
    !Number.isFinite(input.powerAvailableKw) ||
    input.powerAvailableKw < JUMP_DRIVE_MIN_POWER_KW
  ) {
    return {
      ok: false,
      code: "insufficient_power",
      message: jumpPowerText(input.powerAvailableKw),
    };
  }
  const fuelRequiredL = quantumFuelRequiredL(
    input.shipMassKg,
    input.distanceM,
    input.rates,
  );
  const fuel = checkQuantumFuel(input.fuelAvailableL, fuelRequiredL);
  if (!fuel.ok) {
    return {
      ok: false,
      code: "insufficient_fuel",
      message: fuel.text!,
    };
  }
  return {
    ok: true,
    sizeClass: input.sizeClass,
    energyRequiredMJ: jumpDriveEnergyRequiredMJ(input.sizeClass),
    chargeDurationS: jumpDriveChargeDurationS(
      input.sizeClass,
      input.powerAvailableKw,
    ),
    fuelRequiredL,
    oneWayOnly: fuel.oneWayOnly,
  };
}

export interface JumpDriveSequenceState {
  readonly phase: JumpDrivePhase;
  readonly phaseStartedAtMicros: bigint;
  readonly phaseDurationMicros: bigint;
  readonly lastSteppedMicros: bigint;
  readonly cooldownUntilMicros: bigint;
  readonly energyChargedMJ: number;
  readonly energyRequiredMJ: number;
  readonly powerAvailableKw: number;
  readonly fuelPlannedL: number;
  readonly fuelAvailableL: number;
  readonly sequenceId: bigint;
  readonly reasonCode: string;
}

export interface JumpDriveStepEnv {
  readonly nowMicros: bigint;
  readonly pilotAtHelm: boolean;
  readonly docked: boolean;
  readonly inGate: boolean;
  readonly heldBackReason?: string;
  readonly exclusionName?: string;
  readonly driveDamaged: boolean;
  readonly powerAvailableKw: number;
  /** From the ship to its target; the time in hyperspace follows it. Only read as the ship goes in. */
  readonly distanceM: number;
  /** Convoy: a ship that is ready keeps its charge for as long as the others still load. */
  readonly waitsMicros?: bigint;
}

export type JumpDriveEvent =
  | { readonly kind: "aborted"; readonly reason: string }
  | { readonly kind: "opened" }
  | { readonly kind: "departure_commit"; readonly fuelConsumedL: number }
  | { readonly kind: "arrival_commit" }
  | { readonly kind: "sequence_completed" };

export interface JumpDriveStepResult {
  readonly state: JumpDriveSequenceState;
  readonly events: readonly JumpDriveEvent[];
}

function abortPreCommit(
  state: JumpDriveSequenceState,
  nowMicros: bigint,
  reason: string,
): JumpDriveStepResult {
  return {
    state: {
      ...state,
      phase: "standby",
      phaseStartedAtMicros: nowMicros,
      phaseDurationMicros: 0n,
      lastSteppedMicros: nowMicros,
      energyChargedMJ: 0,
      energyRequiredMJ: 0,
      powerAvailableKw: 0,
      fuelPlannedL: 0,
      reasonCode: reason,
    },
    events: [{ kind: "aborted", reason }],
  };
}

function preCommitAbortReason(
  env: JumpDriveStepEnv,
  dtMicros: bigint,
): string | undefined {
  if (dtMicros > JUMP_DRIVE_MAX_PRECOMMIT_GAP_MICROS) return "server_pause";
  if (!env.pilotAtHelm) return "helm_left";
  if (env.driveDamaged) return "drive_damaged";
  if (env.docked) return "ship_docked";
  if (env.inGate) return "in_gate";
  if (env.heldBackReason) return "held_back";
  if (env.exclusionName) return "too_close_to_obstacle";
  if (
    !Number.isFinite(env.powerAvailableKw) ||
    env.powerAvailableKw < JUMP_DRIVE_MIN_POWER_KW
  ) {
    return "insufficient_power";
  }
  return undefined;
}

export function stepJumpDriveSequence(
  state: JumpDriveSequenceState,
  env: JumpDriveStepEnv,
): JumpDriveStepResult {
  const now = env.nowMicros;
  const dtMicros =
    now > state.lastSteppedMicros ? now - state.lastSteppedMicros : 0n;

  if (state.phase === "standby") {
    return { state, events: [] };
  }

  if (state.phase === "cooldown") {
    if (now >= state.cooldownUntilMicros) {
      return {
        state: {
          ...state,
          phase: "standby",
          phaseStartedAtMicros: now,
          phaseDurationMicros: 0n,
          lastSteppedMicros: now,
          reasonCode: "",
        },
        events: [],
      };
    }
    return { state, events: [] };
  }

  if (state.phase === "charging") {
    const abort = preCommitAbortReason(env, dtMicros);
    if (abort) return abortPreCommit(state, now, abort);
    const effectiveKw = Math.min(
      JUMP_DRIVE_NOMINAL_POWER_KW,
      env.powerAvailableKw,
    );
    const dtSeconds = Number(dtMicros) / 1_000_000;
    const charged = Math.min(
      state.energyRequiredMJ,
      state.energyChargedMJ + (effectiveKw / 1000) * dtSeconds,
    );
    if (charged + EPSILON >= state.energyRequiredMJ && !env.waitsMicros) {
      return {
        state: {
          ...state,
          phase: "opening",
          phaseStartedAtMicros: now,
          phaseDurationMicros: JUMP_DRIVE_OPENING_MICROS,
          lastSteppedMicros: now,
          energyChargedMJ: state.energyRequiredMJ,
          powerAvailableKw: effectiveKw,
          reasonCode: "",
        },
        events: [{ kind: "opened" }],
      };
    }
    const elapsedMicros =
      now > state.phaseStartedAtMicros ? now - state.phaseStartedAtMicros : 0n;
    const remainingSeconds =
      (state.energyRequiredMJ - charged) / (effectiveKw / 1000);
    const ownMicros = BigInt(Math.max(1, Math.ceil(remainingSeconds * 1e6))),
      waits = env.waitsMicros ?? 0n,
      estDurationMicros =
        elapsedMicros + (waits > ownMicros ? waits : ownMicros);
    return {
      state: {
        ...state,
        phaseDurationMicros: estDurationMicros,
        lastSteppedMicros: now,
        energyChargedMJ: charged,
        powerAvailableKw: effectiveKw,
      },
      events: [],
    };
  }

  if (state.phase === "opening") {
    const abort = preCommitAbortReason(env, dtMicros);
    if (abort) return abortPreCommit(state, now, abort);
    const elapsed =
      now > state.phaseStartedAtMicros ? now - state.phaseStartedAtMicros : 0n;
    if (elapsed >= state.phaseDurationMicros) {
      if (state.fuelAvailableL + EPSILON < state.fuelPlannedL) {
        return abortPreCommit(state, now, "insufficient_fuel");
      }
      const consumed = Math.min(state.fuelAvailableL, state.fuelPlannedL);
      return {
        state: {
          ...state,
          phase: "transit",
          phaseStartedAtMicros: now,
          phaseDurationMicros: jumpTravelMicros(env.distanceM),
          lastSteppedMicros: now,
          fuelAvailableL: Math.max(0, state.fuelAvailableL - consumed),
          reasonCode: "",
        },
        events: [{ kind: "departure_commit", fuelConsumedL: consumed }],
      };
    }
    return {
      state: {
        ...state,
        lastSteppedMicros: now,
        powerAvailableKw: Math.min(
          JUMP_DRIVE_NOMINAL_POWER_KW,
          env.powerAvailableKw,
        ),
      },
      events: [],
    };
  }

  if (state.phase === "transit") {
    const elapsed =
      now > state.phaseStartedAtMicros ? now - state.phaseStartedAtMicros : 0n;
    if (elapsed >= state.phaseDurationMicros) {
      return {
        state: {
          ...state,
          phase: "exit",
          phaseStartedAtMicros: now,
          phaseDurationMicros: JUMP_DRIVE_EXIT_MICROS,
          lastSteppedMicros: now,
          reasonCode: "",
        },
        events: [{ kind: "arrival_commit" }],
      };
    }
    // Nothing changes on the way, so nothing is written for up to 45 seconds.
    return { state, events: [] };
  }

  // exit
  const elapsed =
    now > state.phaseStartedAtMicros ? now - state.phaseStartedAtMicros : 0n;
  if (elapsed >= state.phaseDurationMicros) {
    return {
      state: {
        ...state,
        phase: "cooldown",
        phaseStartedAtMicros: now,
        phaseDurationMicros: JUMP_DRIVE_COOLDOWN_MICROS,
        lastSteppedMicros: now,
        cooldownUntilMicros: now + JUMP_DRIVE_COOLDOWN_MICROS,
        energyChargedMJ: 0,
        energyRequiredMJ: 0,
        powerAvailableKw: 0,
        fuelPlannedL: 0,
        reasonCode: "",
      },
      events: [{ kind: "sequence_completed" }],
    };
  }
  return { state: { ...state, lastSteppedMicros: now }, events: [] };
}

export interface JumpArrivalObstacle {
  readonly x: number;
  readonly y: number;
  readonly clearanceM: number;
}

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function isJumpArrivalClear(
  point: { readonly x: number; readonly y: number },
  obstacles: readonly JumpArrivalObstacle[],
  shipRadiusM: number,
): boolean {
  return obstacles.every(
    (obs) =>
      Math.hypot(point.x - obs.x, point.y - obs.y) >=
      obs.clearanceM + shipRadiusM,
  );
}

/**
 * Picks a deterministic free arrival point a few kilometres (2-5 km) off `target`,
 * clear of all supplied obstacles (planets, stations, gates, ships, asteroids).
 * When `target` lies inside an obstacle (such as a planet or star centre), the search
 * rings start outside the largest obstacle containing `target`.
 * Returns `undefined` if no free spot exists (never an unchecked fallback).
 */
export function chooseJumpArrivalPoint(
  seedKey: string,
  origin: { readonly x: number; readonly y: number },
  target: { readonly x: number; readonly y: number },
  obstacles: readonly JumpArrivalObstacle[],
  shipRadiusM: number,
  /** Asked last, for what is too many to be on the list: the rocks of asteroid fields. */
  isFree: (at: { x: number; y: number }) => boolean = () => true,
):
  | { readonly x: number; readonly y: number; readonly heading: number }
  | undefined {
  const h1 = fnv1a32(seedKey);
  const h2 = fnv1a32(`${seedKey}:r`);
  const baseAngle = (h1 / 0xffffffff) * Math.PI * 2;
  const baseRadius =
    JUMP_DRIVE_ARRIVAL_MIN_OFFSET_M +
    (h2 / 0xffffffff) *
      (JUMP_DRIVE_ARRIVAL_MAX_OFFSET_M - JUMP_DRIVE_ARRIVAL_MIN_OFFSET_M);

  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  // Sidereal forward is +Y -> world forward (-sin(heading), cos(heading)).
  const heading = Math.hypot(dx, dy) > 1 ? Math.atan2(-dx, dy) : 0;

  // If target falls inside or too near a large body/obstacle, start rings outside it.
  let minClearRing = 0;
  for (const obs of obstacles) {
    const distToTarget = Math.hypot(target.x - obs.x, target.y - obs.y);
    const need = obs.clearanceM + shipRadiusM;
    if (distToTarget < need) {
      minClearRing = Math.max(minClearRing, distToTarget + need + 200);
    }
  }
  const startRadius = Math.max(baseRadius, minClearRing);
  const rings = [
    startRadius,
    startRadius + 1_200,
    startRadius + 2_600,
    startRadius + 6_000,
    startRadius + 12_000,
  ];

  for (const radius of rings) {
    for (let step = 0; step < 12; step++) {
      const angle = baseAngle + (step * Math.PI * 2) / 12;
      const x = target.x + Math.cos(angle) * radius;
      const y = target.y + Math.sin(angle) * radius;
      if (
        isJumpArrivalClear({ x, y }, obstacles, shipRadiusM) &&
        isFree({ x, y })
      ) {
        return { x, y, heading };
      }
    }
  }
  return undefined;
}
