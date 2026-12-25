import {
  weaponMaxWholeShots,
  weaponSupplyKind,
  weaponSupportsPassiveRecovery,
  weaponWholeShots,
} from "@sidereal/content/weapon-ammunition";

export const AIM_TIMEOUT_MICROS = 300_000n;
/** Completed world steps corresponding to the nominal 300 ms aim window at 20 Hz (#508). */
export const AIM_TIMEOUT_STEPS = 6;
/** Hard wall-clock cap so stale aim always expires even if world steps stall (#508). */
export const AIM_HARD_TIMEOUT_MICROS = 1_000_000n;
export const RECOVERY_DELAY_MICROS = 1_500_000n;
export function normalizedAim(angle: number): number {
  if (!Number.isFinite(angle)) throw new Error("Invalid aim angle");
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}
export function aimIsFresh(
  active: boolean,
  updatedMicros: bigint,
  now: bigint,
  updatedStep?: number,
  currentStep?: number,
): boolean {
  if (!active || now < updatedMicros) return false;
  const age = now - updatedMicros;
  if (age > AIM_HARD_TIMEOUT_MICROS) return false;
  if (age <= AIM_TIMEOUT_MICROS) return true;
  if (
    updatedStep !== undefined &&
    currentStep !== undefined &&
    currentStep >= updatedStep
  ) {
    return currentStep - updatedStep < AIM_TIMEOUT_STEPS;
  }
  return false;
}
export function recoveredEnergy(
  energy: number,
  capacity: number,
  checkpoint: bigint,
  lastShot: bigint,
  now: bigint,
): number {
  const start =
    checkpoint > lastShot + RECOVERY_DELAY_MICROS
      ? checkpoint
      : lastShot + RECOVERY_DELAY_MICROS;
  return Math.min(
    capacity,
    Math.max(0, energy) + Math.max(0, Number(now - start) / 1e6) * 12,
  );
}
export function validateShot(
  energy: number,
  cost: number,
  cooldownMs: number,
  lastShot: bigint,
  now: bigint,
  hasFired: boolean,
): void {
  if (hasFired && now - lastShot < BigInt(cooldownMs) * 1000n)
    throw new Error("Weapon cooling down");
  if (energy < cost) throw new Error("Insufficient weapon energy");
}

/**
 * Settle stored weapon energy up to `now`.
 * Finite projectile magazines (`magazine`) and finite battery cells (`battery`) NEVER passively
 * recover from thin air; only self-recovering charges (`charge`, e.g. baton/grenade) regenerate.
 */
export function settledWeaponEnergy(
  weaponDefinitionId: string,
  energy: number,
  capacity: number,
  checkpoint: bigint,
  lastShot: bigint,
  now: bigint,
): number {
  if (!weaponSupportsPassiveRecovery(weaponDefinitionId)) {
    return Math.min(capacity, Math.max(0, energy));
  }
  return recoveredEnergy(energy, capacity, checkpoint, lastShot, now);
}

/** Whole shots represented by `(energy, shotCost)`: `floor(energy / shotCost)`. */
export function remainingShots(energy: number, shotCost: number): number {
  return weaponWholeShots(energy, shotCost);
}

export function magazineCapacityShots(
  capacity: number,
  shotCost: number,
): number {
  return weaponMaxWholeShots(capacity, shotCost);
}

/** Whether the weapon has spent capacity and can accept a reload/refill. */
export function canReloadWeapon(
  weaponDefinitionId: string,
  energy: number,
  capacity: number,
  shotCost: number,
): boolean {
  if (weaponSupplyKind(weaponDefinitionId) === "magazine") {
    return (
      remainingShots(energy, shotCost) <
      magazineCapacityShots(capacity, shotCost)
    );
  }
  return energy < capacity;
}

/** Validate shot cooldown and finite supply, reporting distinct ballistic vs battery exhaustion. */
export function validateWeaponShot(
  weaponDefinitionId: string,
  energy: number,
  cost: number,
  cooldownMs: number,
  lastShot: bigint,
  now: bigint,
  hasFired: boolean,
): void {
  if (hasFired && now - lastShot < BigInt(cooldownMs) * 1000n)
    throw new Error("Weapon cooling down");
  if (energy < cost) {
    const kind = weaponSupplyKind(weaponDefinitionId);
    if (kind === "magazine")
      throw new Error("Magazine empty — reload required");
    if (kind === "battery")
      throw new Error("Battery depleted — replace power cell");
    throw new Error("Insufficient weapon energy");
  }
}

/** Pellet directions: `count` rays spread evenly over a `spreadRad` cone centred on the aim.
 * Deterministic (no randomness), so every client and replay agrees with the server. */
export function pelletAngles(
  angle: number,
  count: number,
  spreadRad: number,
): number[] {
  if (!Number.isFinite(angle) || !Number.isFinite(spreadRad))
    throw new Error("Invalid spread");
  const n = Math.max(1, Math.min(32, Math.floor(count)));
  if (n === 1 || !(spreadRad > 0)) return [normalizedAim(angle)];
  return Array.from({ length: n }, (_, i) =>
    normalizedAim(angle - spreadRad / 2 + (spreadRad * i) / (n - 1)),
  );
}

/** Blast damage at `distanceM` from the centre: full at the centre, falling linearly to
 * `edgeFraction` of it at the radius, none beyond. */
export function blastDamage(
  damage: number,
  distanceM: number,
  radiusM: number,
  edgeFraction: number,
): number {
  if (!(damage > 0) || !(radiusM > 0) || !(distanceM >= 0)) return 0;
  if (distanceM > radiusM) return 0;
  const edge = Math.min(1, Math.max(0, edgeFraction));
  return damage * (1 - (1 - edge) * (distanceM / radiusM));
}

/** A thrown item stops this far short of the obstacle it would hit, so it lands in the room. */
export const THROW_STANDOFF_M = 0.3;
/** Landing point of a throw whose ray reached `hitDistanceM` along `angle` (deck frame: +Y is
 * angle 0, +X is angle pi/2, as the beam). */
export function throwLanding(
  origin: readonly [number, number],
  angle: number,
  hitDistanceM: number,
  struck: boolean,
): { x: number; y: number; distanceM: number } {
  const distanceM = Math.max(
    0,
    struck ? hitDistanceM - THROW_STANDOFF_M : hitDistanceM,
  );
  return {
    x: origin[0] + Math.sin(angle) * distanceM,
    y: origin[1] + Math.cos(angle) * distanceM,
    distanceM,
  };
}

/** Barrels at speed keep turning this long after the last shot, so a short pause costs nothing. */
export const SPIN_KEEPS_MS = 1000;
/** Turning barrels: when they started, and the last shot they fired (0 for none yet). */
export interface WeaponSpin {
  startMicros: bigint;
  shotMicros: bigint;
}
/**
 * What pulling the trigger does to a weapon that spins up: "start" sets the barrels turning,
 * "wait" is too early, "fire" is a shot. Barrels nobody fires come to rest and start again.
 */
export function spinStep(
  spin: WeaponSpin,
  spinUpMs: number,
  now: bigint,
): "start" | "wait" | "fire" {
  const ready = spin.startMicros + BigInt(spinUpMs) * 1000n,
    last = spin.shotMicros > ready ? spin.shotMicros : ready;
  if (!spin.startMicros || now > last + BigInt(SPIN_KEEPS_MS) * 1000n)
    return "start";
  return now < ready ? "wait" : "fire";
}

/** A reload started at `now` holds the weapon (no firing) until this server time. */
export function reloadUntil(now: bigint, reloadMs: number): bigint {
  if (!(reloadMs > 0) || !Number.isFinite(reloadMs))
    throw new Error("Weapon cannot reload");
  return now + BigInt(Math.round(reloadMs)) * 1000n;
}
