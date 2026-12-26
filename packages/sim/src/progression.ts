/**
 * Pure character progress rules (#471): the level curve, skill ranks, what one deed pays, and which
 * tree changes are legal. The server module and the tests run exactly this code; clients only use
 * it to word what the server already decided.
 */
import {
  EFFECT_LIMITS,
  PAY_DEFAULTS,
  LEVEL_DEFAULTS,
  LINK_POINTS,
  SKILLS,
  RANK_DEFAULTS,
  TALENTS,
  talentLive,
  type SkillId,
  type TalentEffect,
  type TalentNode,
} from "@sidereal/content/progression";

const whole = (n: number) =>
  Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;

/** Experience for the step from `level` to the next one. */
export const levelStep = (level: number, levels = LEVEL_DEFAULTS) =>
  levels.base + levels.perLevel * level;
/** Total experience at which `level` begins. */
export function levelStart(level: number, levels = LEVEL_DEFAULTS) {
  const steps = Math.max(0, Math.min(levels.max, whole(level)) - 1);
  return levels.base * steps + (levels.perLevel * steps * (steps + 1)) / 2;
}
export const MAX_EXPERIENCE = levelStart(LEVEL_DEFAULTS.max);

export interface LevelProgress {
  level: number;
  /** Experience inside the current level, and what the level needs. Both 0 at the last level. */
  into: number;
  step: number;
}
export function levelProgress(
  experience: number,
  levels = LEVEL_DEFAULTS,
): LevelProgress {
  const total = Math.min(levelStart(levels.max, levels), whole(experience));
  let level = 1;
  while (level < levels.max && total >= levelStart(level + 1, levels)) level++;
  return level === levels.max
    ? { level, into: 0, step: 0 }
    : {
        level,
        into: total - levelStart(level, levels),
        step: levelStep(level, levels),
      };
}

/** Experience at which a skill reaches `rank`. */
export const rankStart = (rank: number, ranks = RANK_DEFAULTS) =>
  (ranks.perRank * rank * (rank + 1)) / 2;
export const MAX_SKILL_EXPERIENCE = rankStart(RANK_DEFAULTS.max);
export function skillProgress(experience: number, ranks = RANK_DEFAULTS) {
  const total = Math.min(rankStart(ranks.max, ranks), whole(experience));
  let rank = 0;
  while (rank < ranks.max && total >= rankStart(rank + 1, ranks)) rank++;
  return rank === ranks.max
    ? { rank, into: 0, step: 0 }
    : {
        rank,
        into: total - rankStart(rank, ranks),
        step: ranks.perRank * (rank + 1),
      };
}

/** What earlier clock hours and UTC days already paid, by their number since 1970. */
export interface PastPay {
  readonly hours: Readonly<Record<string, number>>;
  readonly days: Readonly<Record<string, number>>;
}
/** The part of a progress row that decides what the next deed pays. */
export interface PayState {
  experience: number;
  /** UTC day of `dayBonus`, and the bonus already paid in it. */
  day: number;
  dayBonus: number;
  /** Any time in the newest clock hour that paid, and what it paid. */
  hourStartMs: number;
  hourPaid: number;
  past?: PastPay;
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
/** Work finished longer ago than this pays nothing, so older hours can be forgotten. */
export const PAST_PAY_DAYS = 7;
const NO_PAST: PastPay = Object.freeze({ hours: {}, days: {} });
/** `past` with one more period, without the periods too old to pay again. */
const remember = (
  past: PastPay["hours"],
  period: number,
  paid: number,
  oldest: number,
): PastPay["hours"] =>
  Object.fromEntries(
    Object.entries<number>({ ...past, [period]: paid }).filter(
      ([p, n]) => n > 0 && Number(p) >= oldest,
    ),
  );
/**
 * Pay one accepted deed: cut to the hourly limit first (unless it can happen only once), then
 * doubled for the level while the daily bonus lasts. The skill gets the amount without the bonus.
 * A machine's work may be paid long after it was done: `atMs` is when it was done, and it counts
 * towards the limit and the bonus of that hour and day, whatever has been paid since.
 */
export function payDeed(
  state: Readonly<PayState>,
  amount: number,
  atMs: number,
  limited = true,
  pay = PAY_DEFAULTS,
  levels = LEVEL_DEFAULTS,
) {
  const hour = Math.floor(atMs / HOUR_MS),
    day = Math.floor(atMs / DAY_MS),
    lastHour = Math.floor(state.hourStartMs / HOUR_MS),
    past = state.past ?? NO_PAST;
  const paidIn = (
    period: number,
    last: number,
    paid: number,
    before: PastPay["hours"],
  ) => (period === last ? paid : period > last ? 0 : (before[period] ?? 0));
  const hourPaid = paidIn(hour, lastHour, state.hourPaid, past.hours),
    dayBonus = paidIn(day, state.day, state.dayBonus, past.days);
  const newestDay = Math.max(day, state.day, Math.floor(lastHour / 24));
  const tooOld = day <= newestDay - PAST_PAY_DAYS;
  const earned = tooOld
    ? 0
    : limited
      ? Math.min(whole(amount), Math.max(0, pay.hourlyLimit - hourPaid))
      : whole(amount);
  if (!earned) return { earned, bonus: 0, state: { ...state } };
  const bonus = Math.min(earned, Math.max(0, pay.dailyBonus - dayBonus));
  const next: PayState = {
    ...state,
    experience: Math.max(
      state.experience,
      Math.min(
        levelStart(levels.max, levels),
        whole(state.experience) + earned + bonus,
      ),
    ),
  };
  const oldestDay = newestDay - PAST_PAY_DAYS + 1,
    paidNow = hourPaid + (limited ? earned : 0),
    bonusNow = dayBonus + bonus;
  let { hours, days } = past;
  if (hour < lastHour) hours = remember(hours, hour, paidNow, oldestDay * 24);
  else {
    if (hour > lastHour && state.hourPaid)
      hours = remember(hours, lastHour, state.hourPaid, oldestDay * 24);
    next.hourStartMs = hour * HOUR_MS;
    next.hourPaid = paidNow;
  }
  if (day < state.day) days = remember(days, day, bonusNow, oldestDay);
  else {
    if (day > state.day && state.dayBonus)
      days = remember(days, state.day, state.dayBonus, oldestDay);
    next.day = day;
    next.dayBonus = bonusNow;
  }
  if (hours !== past.hours || days !== past.days) next.past = { hours, days };
  return { earned, bonus, state: next };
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

export const pointsAt = (level: number) =>
  level * LEVEL_DEFAULTS.pointsPerLevel;
export const pointsSpent = (owned: Iterable<string>) =>
  [...new Set(owned)].reduce((sum, id) => sum + (byId.get(id)?.cost ?? 0), 0);

/** Points in one branch. Links belong to no branch, so none of them opens another one. */
export const branchPoints = (owned: Iterable<string>, branch: SkillId) =>
  pointsSpent(
    [...owned].filter((id) => {
      const node = byId.get(id);
      return node?.branch === branch && !node.joins;
    }),
  );
/** Why a node cannot be bought now, or undefined when it can. */
export function talentRefusal(
  id: string,
  owned: ReadonlySet<string>,
  level: number,
): string | undefined {
  const node = byId.get(id);
  if (!node) return "Unknown skill";
  if (owned.has(id)) return "You already have this skill";
  if (!talentLive(node)) return "This skill is not in the game yet";
  const missing = node.needs.find((need) => !owned.has(need));
  if (missing) {
    const need = byId.get(missing);
    return `${need?.masters ? "Master" : "Learn"} ${byId.get(need?.masters ?? missing)?.name ?? missing} first`;
  }
  const thin = node.joins?.filter((b) => branchPoints(owned, b) < LINK_POINTS);
  if (thin?.length)
    return `Spend ${LINK_POINTS} points in ${thin.map((b) => SKILLS.find((s) => s.id === b)!.name).join(" and in ")} first`;
  const other =
    node.final &&
    TALENTS.find((n) => n.final && n.branch === node.branch && owned.has(n.id));
  if (other) return `You chose ${other.name}. Each branch has one final skill`;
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
  /** Multiplies heat of ship guns fired, and how far they reach. */
  gunHeat: number;
  gunRange: number;
  /** Multiplies the push of everything that brakes and turns a ship steered by hand. */
  jetPush: number;
  /** Multiplies how long a batch takes that you loaded the parts for. */
  craftTime: number;
  /** Kilograms added to what the character can carry. */
  carryKg: number;
}
export const NO_EFFECTS: Readonly<CharacterEffects> = Object.freeze({
  medkitHealth: 0,
  oxygenUse: 1,
  suitUse: 1,
  breathMs: 0,
  jetUse: 1,
  gunHeat: 1,
  gunRange: 1,
  jetPush: 1,
  craftTime: 1,
  carryKg: 0,
});
/** Tree and skill ranks added up, with every limit applied once at the end. */
export function characterEffects(
  owned: Iterable<string>,
  skills: Readonly<Partial<Record<SkillId, number>>> = {},
  ranks = RANK_DEFAULTS,
): CharacterEffects {
  const sum = (key: keyof TalentEffect) => {
    let total = 0;
    for (const id of new Set(owned)) total += byId.get(id)?.effect?.[key] ?? 0;
    return total;
  };
  const rank = (id: SkillId) =>
    skillProgress(skills[id] ?? 0, ranks).rank / 100;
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
    gunRange: 1 + cap(sum("gunRange"), EFFECT_LIMITS.gunRange),
    jetPush: 1 + cap(sum("jetPush"), EFFECT_LIMITS.jetPush),
    craftTime: 1 / (1 + rank("industry")),
    carryKg: cap(sum("carryKg"), EFFECT_LIMITS.carryKg),
  };
}
