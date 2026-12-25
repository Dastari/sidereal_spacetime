/**
 * Weapons near a plan station (#490): who counts as an attacker, and when the
 * station's guns may shoot at them. Coordinator decision 2026-12-23, not yet
 * confirmed by the owner. Everything that can be tuned is in STATION_DEFENCE; the
 * size of the zone is STATION_DOCKING.noWeaponsM. Pure; the server keeps the marks.
 */
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import { gunMayFire, inNoWeaponsZone } from "./station-docking";

export const STATION_DEFENCE: {
  /** "mark": a shot in the zone goes off, and its ship becomes an attacker.
   * "block": no shot goes off in the zone. */
  readonly inZone: "mark" | "block";
  /** Seconds in which a second stray shot counts, after one that was only warned of. */
  readonly strayS: number;
  /** Seconds that belong to one stray shot: several guns, or a trigger held too long. */
  readonly salvoS: number;
  /** Seconds that a ship stays an attacker after its last offence. */
  readonly attackerS: number;
  /** Seconds between the warning and the first shot of the station. */
  readonly warningS: number;
  /** False: guns come switched off, and staff switch them on at a power console. */
  readonly gunsStartOn: boolean;
} = {
  inZone: "mark",
  strayS: 600,
  salvoS: 3,
  attackerS: 120,
  warningS: 5,
  gunsStartOn: false,
};

/** Traffic control's answer to a ship that the station has marked as an attacker. */
export const ATTACKER_BERTH_TEXT = "Attackers get no berth here";

/** Equipment this close to the struck place takes what the shield lets through. */
export const STATION_STRIKE_REACH_M = 4;

export interface StationAttacker {
  /** First offence of this fight; the warning starts here. */
  sinceMicros: bigint;
  untilMicros: bigint;
}
const micros = (seconds: number) => BigInt(Math.round(seconds * 1e6));

/** What a shot means for the station. `from`: the firing ship, station frame. A
 * shot from outside that hits nothing of the station is nobody's business. `stray`: one in the zone
 * that hits nobody; `strayShot` says whether that is forgiven. */
export function stationShot(
  plan: StationPlan,
  {
    from,
    hitsStation,
    hitsNobody = false,
  }: { from: StationPoint; hitsStation: boolean; hitsNobody?: boolean },
  rule = STATION_DEFENCE,
): "free" | "stray" | "attack" | "blocked" {
  if (inNoWeaponsZone(plan, from))
    return rule.inZone === "block"
      ? "blocked"
      : hitsNobody && !hitsStation
        ? "stray"
        : "attack";
  return hitsStation ? "attack" : "free";
}

/** What a stray shot does, by when this ship was last warned of one. */
export function strayShot(
  warnedMicros: bigint | undefined,
  nowMicros: bigint,
  rule = STATION_DEFENCE,
): "warn" | "same" | "attack" {
  if (
    warnedMicros === undefined ||
    nowMicros >= warnedMicros + micros(rule.strayS)
  )
    return "warn";
  return nowMicros < warnedMicros + micros(rule.salvoS) ? "same" : "attack";
}

/** The mark after an offence. A fight that goes on is not warned of again. */
export function markAttacker(
  old: StationAttacker | undefined,
  nowMicros: bigint,
  rule = STATION_DEFENCE,
): StationAttacker {
  return {
    sinceMicros:
      old && old.untilMicros > nowMicros ? old.sinceMicros : nowMicros,
    untilMicros: nowMicros + micros(rule.attackerS),
  };
}

export function attackerState(
  mark: StationAttacker | undefined,
  nowMicros: bigint,
  rule = STATION_DEFENCE,
): "none" | "warned" | "hostile" {
  if (!mark || mark.untilMicros <= nowMicros) return "none";
  return nowMicros < mark.sinceMicros + micros(rule.warningS)
    ? "warned"
    : "hostile";
}

/** May this gun shoot at a ship at `target` now? `reach` is the farthest point a
 * miss flies to, which must be clear of lanes and moored ships as well. */
export function stationGunMayShoot(
  plan: StationPlan,
  gunId: string,
  mark: StationAttacker | undefined,
  nowMicros: bigint,
  target: StationPoint,
  reach: StationPoint = target,
  rule = STATION_DEFENCE,
): boolean {
  return (
    attackerState(mark, nowMicros, rule) === "hostile" &&
    gunMayFire(plan, gunId, target) &&
    gunMayFire(plan, gunId, reach)
  );
}
