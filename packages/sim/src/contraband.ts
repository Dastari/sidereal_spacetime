/** Rules of forbidden substances and of the law about them (#718). Pure. */
import {
  LAW_FORGETS_MS,
  LAW_STEPS,
  LONGEST_COMEDOWN_MS,
  SECOND_DOSE_SHARE,
  type Substance,
  substance,
} from "@sidereal/content/contraband";
import { ITEM_STATS, type ItemStat } from "@sidereal/content/item-rolls";

/** What is at work on somebody. Moments in ms; nothing here counts by itself,
 * so logging out or a restart changes nothing. */
export interface SubstanceState {
  substanceId: string;
  /** Share of the full boost. */
  strength: number;
  boostUntil: number;
  comedownFrom: number;
  comedownUntil: number;
}
export type SubstancePhase = "boost" | "comedown";

export function substancePhase(
  s: SubstanceState | undefined,
  now: number,
): SubstancePhase | undefined {
  if (!s) return undefined;
  if (now < s.boostUntil) return "boost";
  return now < s.comedownUntil ? "comedown" : undefined;
}

export const SUBSTANCE_REFUSALS = {
  unknown: "This cannot be used",
  working: "The last one still works",
  enough: "You cannot keep more of it down now",
} as const;
export type SubstanceRefusal = keyof typeof SUBSTANCE_REFUSALS;

/** Take one. During a comedown it helps only a little, and the comedown goes on
 * and gets longer by its full length: it can never be skipped. */
export function takeSubstance(
  old: SubstanceState | undefined,
  id: string,
  now: number,
): { state: SubstanceState } | { refusal: SubstanceRefusal } {
  const s = substance(id);
  if (!s) return { refusal: "unknown" };
  const phase = substancePhase(old, now);
  if (phase === "boost") return { refusal: "working" };
  const boostUntil = now + s.boostMs;
  if (phase === "comedown" && old) {
    const comedownUntil = old.comedownUntil + s.comedownMs;
    return comedownUntil - now > LONGEST_COMEDOWN_MS
      ? { refusal: "enough" }
      : {
          state: {
            substanceId: id,
            strength: SECOND_DOSE_SHARE,
            boostUntil,
            comedownFrom: old.comedownFrom,
            comedownUntil,
          },
        };
  }
  return {
    state: {
      substanceId: id,
      strength: 1,
      boostUntil,
      comedownFrom: boostUntil,
      comedownUntil: boostUntil + s.comedownMs,
    },
  };
}
/** The boost ends now. All of the comedown is still to come. */
export function endBoost(s: SubstanceState, now: number): SubstanceState {
  if (now >= s.boostUntil) return s;
  const early = Math.max(0, s.comedownFrom - now);
  return {
    ...s,
    boostUntil: now,
    comedownFrom: s.comedownFrom - early,
    comedownUntil: s.comedownUntil - early,
  };
}

/** What it adds to the figures of somebody's gear now. */
export function substanceFigures(
  s: SubstanceState | undefined,
  now: number,
): Partial<Record<ItemStat, number>> {
  const of: Substance | undefined = s && substance(s.substanceId);
  const sum: Partial<Record<ItemStat, number>> = {};
  const add = (from: Substance["boost"], share: number) => {
    for (const [stat, value] of Object.entries(from))
      sum[stat as ItemStat] = (sum[stat as ItemStat] ?? 0) + value * share;
  };
  if (!s || !of) return sum;
  if (now < s.boostUntil) add(of.boost, s.strength);
  if (now >= s.comedownFrom && now < s.comedownUntil) add(of.comedown, 1);
  return sum;
}
/** Gear and substance together. A boost stays within the limits of gear. */
export function withSubstance(
  gear: Readonly<Record<ItemStat, number>>,
  s: SubstanceState | undefined,
  now: number,
): Readonly<Record<ItemStat, number>> {
  const extra = Object.entries(substanceFigures(s, now));
  if (!extra.length) return gear;
  const out = { ...gear };
  for (const [name, value] of extra) {
    const stat = name as ItemStat;
    out[stat] = Math.max(
      -100,
      Math.min(ITEM_STATS[stat].limit, gear[stat] + value),
    );
  }
  return out;
}

// ------------------------------------------------------------------ the law

export interface LawRecord {
  finds: number;
  lastFindMs: number;
}
/** What is left of a record now. */
export const findsNow = (r: LawRecord | undefined, now: number) =>
  r
    ? Math.max(
        0,
        r.finds - Math.floor(Math.max(0, now - r.lastFindMs) / LAW_FORGETS_MS),
      )
    : 0;
export interface LawDemand {
  /** Finds on the record, this one included. */
  finds: number;
  fine: number;
  waitMs: number;
}
/** What the Watch asks for goods of this value. */
export function lawDemand(
  record: LawRecord | undefined,
  value: number,
  now: number,
): LawDemand {
  const finds = findsNow(record, now) + 1;
  const step = LAW_STEPS[Math.min(finds, LAW_STEPS.length) - 1]!;
  return { finds, fine: Math.ceil(value * step.fine), waitMs: step.waitMs };
}

export type LawChoice = "hand-over" | "pay" | "wait";
export const LAW_REFUSALS = {
  choice: "The Common Watch does not offer that",
  credits: "You do not have the credits. You can wait instead",
} as const;
/** Whether this answers the demand. A fine never takes a wallet below zero. */
export function lawAnswer(
  demand: Pick<LawDemand, "fine" | "waitMs">,
  choice: string,
  credits: bigint,
): keyof typeof LAW_REFUSALS | undefined {
  const free = !demand.fine && !demand.waitMs;
  if (choice === "hand-over") return free ? undefined : "choice";
  if (free) return "choice";
  if (choice === "pay")
    return credits < BigInt(demand.fine) ? "credits" : undefined;
  return choice === "wait" ? undefined : "choice";
}

/** A number from 0 up to 1 out of a private hex seed. */
export const seedShare = (seed: string) =>
  parseInt(seed.slice(0, 12), 16) / 16 ** 12;
