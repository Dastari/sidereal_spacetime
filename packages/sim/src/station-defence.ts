/**
 * Weapons and a plan station, an outpost or a jump gate (#490): who counts as an attacker, and when
 * its guns may shoot at them. Owner, 2026-12-25: shooting near something upsets nobody. Only a hit
 * counts, and only somebody who goes on after three warnings is an attacker. Everything that can be
 * tuned is in STATION_DEFENCE. Pure; the server keeps the marks.
 */
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import { gunMayFire } from "./station-docking";

export const STATION_DEFENCE: {
  /** Seconds that belong to one incident: a salvo, or a trigger held too long. */
  readonly incidentS: number;
  /** Incidents that are only answered with words: a friendly one, "stop", and the last warning. */
  readonly words: number;
  /** Quiet seconds after the last hit until everything is forgotten. */
  readonly forgetS: number;
  /** Seconds that a ship stays an attacker after its last hit. */
  readonly attackerS: number;
  /** Seconds between the warning and the first shot of the station. */
  readonly warningS: number;
  /** False: guns come switched off, and staff switch them on at a power console. */
  readonly gunsStartOn: boolean;
} = {
  incidentS: 5,
  words: 3,
  forgetS: 300,
  attackerS: 120,
  warningS: 5,
  gunsStartOn: false,
};

/** Traffic control's answer to a ship that the station has marked as an attacker. */
export const ATTACKER_BERTH_TEXT = "Attackers get no berth here";

/** Equipment this close to the struck place takes what the shield lets through. */
export const STATION_STRIKE_REACH_M = 4;

export interface StationAttacker {
  /** When it became an attacker; the warning before the first shot starts here. */
  sinceMicros: bigint;
  untilMicros: bigint;
}
const micros = (seconds: number) => BigInt(Math.round(seconds * 1e6));

/** What a station has said to a ship that hit it. */
export interface StationPatience {
  /** The last word: 1 is friendly, 2 is "stop", `words` is the last warning. */
  step: number;
  /** When that was said: the incident starts here. */
  saidMicros: bigint;
  /** The last hit. */
  hitMicros: bigint;
}
/** One more hit. Hits close together are one incident; going on is a new one every few seconds. */
export function stationHit(
  old: StationPatience | undefined,
  nowMicros: bigint,
  rule = STATION_DEFENCE,
): { patience: StationPatience; attack: boolean } {
  if (!old || patienceEnds(old, nowMicros, rule))
    return {
      patience: { step: 1, saidMicros: nowMicros, hitMicros: nowMicros },
      attack: false,
    };
  const patience = { ...old, hitMicros: nowMicros };
  if (nowMicros < old.saidMicros + micros(rule.incidentS))
    return { patience, attack: false };
  return old.step < rule.words
    ? {
        patience: { ...patience, step: old.step + 1, saidMicros: nowMicros },
        attack: false,
      }
    : { patience, attack: true };
}
export const patienceEnds = (
  { hitMicros }: Pick<StationPatience, "hitMicros">,
  nowMicros: bigint,
  rule = STATION_DEFENCE,
) => nowMicros >= hitMicros + micros(rule.forgetS);

/** The mark after a hit that was one too many. A fight that goes on is not warned of again. */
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
