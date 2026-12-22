/**
 * Pure character progress rules (#471): the level curve, skill ranks, what one deed pays, and which
 * tree changes are legal. The server module and the tests run exactly this code; clients only use
 * it to word what the server already decided.
 */
import {
  EFFECT_LIMITS,
  EXPERIENCE,
  LEVELS,
  SKILL_RANKS,
  TALENTS,
  type SkillId,
  type TalentEffect,
  type TalentNode,
} from "@sidereal/content/progression";

const whole = (n: number) =>
  Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;

/** Experience for the step from `level` to the next one. */
export const levelStep = (level: number) =>
  LEVELS.base + LEVELS.perLevel * level;
/** Total experience at which `level` begins. */
export function levelStart(level: number) {
  const steps = Math.max(0, Math.min(LEVELS.max, whole(level)) - 1);
  return LEVELS.base * steps + (LEVELS.perLevel * steps * (steps + 1)) / 2;
}
export const MAX_EXPERIENCE = levelStart(LEVELS.max);

export interface LevelProgress {
  level: number;
  /** Experience inside the current level, and what the level needs. Both 0 at the last level. */
  into: number;
  step: number;
}
export function levelProgress(experience: number): LevelProgress {
  const total = Math.min(MAX_EXPERIENCE, whole(experience));
  let level = 1;
  while (level < LEVELS.max && total >= levelStart(level + 1)) level++;
  return level === LEVELS.max
    ? { level, into: 0, step: 0 }
    : { level, into: total - levelStart(level), step: levelStep(level) };
}

/** Experience at which a skill reaches `rank`. */
export const rankStart = (rank: number) =>
  (SKILL_RANKS.perRank * rank * (rank + 1)) / 2;
export const MAX_SKILL_EXPERIENCE = rankStart(SKILL_RANKS.max);
export function skillProgress(experience: number) {
  const total = Math.min(MAX_SKILL_EXPERIENCE, whole(experience));
  let rank = 0;
  while (rank < SKILL_RANKS.max && total >= rankStart(rank + 1)) rank++;
  return rank === SKILL_RANKS.max
    ? { rank, into: 0, step: 0 }
    : {
        rank,
        into: total - rankStart(rank),
        step: SKILL_RANKS.perRank * (rank + 1),
      };
}

/** The part of a progress row that decides what the next deed pays. */
export interface PayState {
  experience: number;
  /** UTC day of `dayBonus`, and the bonus already paid in it. */
  day: number;
  dayBonus: number;
  hourStartMs: number;
  hourPaid: number;
}
export const FRESH_PAY: Readonly<PayState> = Object.freeze({
  experience: 0,
  day: 0,
  dayBonus: 0,
  hourStartMs: 0,
  hourPaid: 0,
});
const DAY_MS = 86_400_000,
  HOUR_MS = 3_600_000;
/**
 * Pay one accepted deed: cut to the hourly limit first (unless it can happen only once), then
 * doubled for the level while the daily bonus lasts. The skill gets the amount without the bonus.
 */
export function payDeed(
  state: Readonly<PayState>,
  amount: number,
  nowMs: number,
  limited = true,
) {
  const day = Math.floor(nowMs / DAY_MS);
  const sameDay = state.day === day,
    sameHour =
      nowMs >= state.hourStartMs && nowMs - state.hourStartMs < HOUR_MS;
  const hourPaid = sameHour ? state.hourPaid : 0,
    dayBonus = sameDay ? state.dayBonus : 0;
  const earned = limited
    ? Math.min(whole(amount), Math.max(0, EXPERIENCE.hourlyLimit - hourPaid))
    : whole(amount);
  const bonus = Math.min(earned, Math.max(0, EXPERIENCE.dailyBonus - dayBonus));
  const experience = Math.min(
    MAX_EXPERIENCE,
    whole(state.experience) + earned + bonus,
  );
  return {
    earned,
    bonus,
    state: {
      experience,
      day,
      dayBonus: dayBonus + bonus,
      hourStartMs: sameHour ? state.hourStartMs : nowMs,
      hourPaid: hourPaid + (limited ? earned : 0),
    } satisfies PayState,
  };
}

/** A deed key pays again only after `everyMs`; without it, once for good. */
export const deedPays = (
  lastMs: number | undefined,
  nowMs: number,
  everyMs?: number,
) =>
  lastMs === undefined || (everyMs !== undefined && nowMs - lastMs >= everyMs);

const byId = new Map(TALENTS.map((node) => [node.id, node]));
export const talentNode = (id: string): TalentNode | undefined => byId.get(id);

export const pointsAt = (level: number) => level * LEVELS.pointsPerLevel;
export const pointsSpent = (owned: Iterable<string>) =>
  [...new Set(owned)].reduce((sum, id) => sum + (byId.get(id)?.cost ?? 0), 0);

/** Why a node cannot be bought now, or undefined when it can. */
export function talentRefusal(
  id: string,
  owned: ReadonlySet<string>,
  level: number,
): string | undefined {
  const node = byId.get(id);
  if (!node) return "Unknown skill";
  if (owned.has(id)) return "You already have this skill";
  if (!node.effect) return "This skill is not in the game yet";
  const missing = node.needs.find((need) => !owned.has(need));
  if (missing) return `Learn ${byId.get(missing)?.name ?? missing} first`;
  const free = pointsAt(level) - pointsSpent(owned);
  if (free < node.cost)
    return free === 0
      ? `You have no points left. Level ${level + 1} brings one`
      : `This costs ${node.cost} points`;
  return undefined;
}

export interface CharacterEffects {
  /** Share added to the health a medkit restores. */
  medkitHealth: number;
  /** Multiply how fast the suit uses oxygen, and its power and jet propellant. */
  oxygenUse: number;
  suitUse: number;
  breathMs: number;
  /** Multiplies propellant used by the manoeuvring jets of the ship flown. */
  jetUse: number;
  /** Multiplies heat of ship guns fired. */
  gunHeat: number;
  /** Multiplies how long a batch takes that you loaded the parts for. */
  craftTime: number;
}
export const NO_EFFECTS: Readonly<CharacterEffects> = Object.freeze({
  medkitHealth: 0,
  oxygenUse: 1,
  suitUse: 1,
  breathMs: 0,
  jetUse: 1,
  gunHeat: 1,
  craftTime: 1,
});
/** Tree and skill ranks added up, with every limit applied once at the end. */
export function characterEffects(
  owned: Iterable<string>,
  skills: Readonly<Partial<Record<SkillId, number>>> = {},
): CharacterEffects {
  const sum = (key: keyof TalentEffect) => {
    let total = 0;
    for (const id of new Set(owned)) total += byId.get(id)?.effect?.[key] ?? 0;
    return total;
  };
  const rank = (id: SkillId) => skillProgress(skills[id] ?? 0).rank / 100;
  const cap = (value: number, limit: number) =>
    Math.max(0, Math.min(limit, value));
  const lasting = (share: number) =>
    1 / (1 + cap(share, EFFECT_LIMITS.suitEndurance));
  return {
    medkitHealth: cap(sum("medkitHealth"), EFFECT_LIMITS.medicine),
    oxygenUse: lasting(sum("oxygen") + rank("exploration")),
    suitUse: lasting(rank("exploration")),
    breathMs: sum("breathMs"),
    jetUse: 1 - cap(sum("propellant"), EFFECT_LIMITS.propellant),
    gunHeat: 1 - cap(sum("gunHeat") + rank("gunnery"), EFFECT_LIMITS.gunHeat),
    craftTime: 1 / (1 + rank("industry")),
  };
}
