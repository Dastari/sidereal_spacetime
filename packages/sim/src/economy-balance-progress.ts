/** A reproducible workload for comparisons, not a forecast of player behaviour.
 * Four hours per UTC day. The same deeds train separate skills, with the
 * daily bonus going only to the level. A trial uses its own supervised forge. */
import {
  EXPERIENCE,
  LEVELS,
  SKILL_RANKS,
  type SkillId,
} from "@sidereal/content/progression";
import { HULL_PLAN_REQUIREMENTS } from "@sidereal/content/hull-plans";
import { STATION_JOBS } from "@sidereal/content/station-jobs";
import { PART_PLANS, PLAN_STUDY } from "@sidereal/content/part-plans";
import {
  TECHNOLOGY_LEVEL,
  technologyLimit,
} from "@sidereal/content/technology";
import {
  FRESH_PAY,
  levelProgress,
  payDeed,
  pointsAt,
  skillProgress,
} from "./progression";
import { hullPlanProgress } from "./hull-plans";
import { keptProducts } from "./economy-graph";
import { jobPay } from "./station-jobs";

export const AGES = [0, 5, 20, 60] as const;
const HOUR = 3600000;
const dayHours = 4;
export const playTime = (h: number) =>
  (Math.floor(h / dayHours) * 24 + (h % dayHours)) * HOUR;
// Space starts by at least 20 minutes, and respect longer waits, even
// across sessions. An offer can be taken at the beginning of a new day.
const taken = (age: number) => {
  const interval = Math.max(HOUR / 3, STATION_JOBS[0]!.waitMs);
  return (
    Math.floor(age / dayHours) * Math.ceil((dayHours * HOUR) / interval) +
    Math.ceil(((age % dayHours) * HOUR) / interval)
  );
};
export const patrols = (age: number) => taken(age + 1) - taken(age);
export const patrolIncome = (age: number) => {
  const job = STATION_JOBS[0]!,
    count = patrols(age);
  const before = jobPay(job, 0n).earned * BigInt(taken(age));
  let credits = 0,
    chits = before;
  for (let n = 0; n < count; n++) {
    const reward = jobPay(job, chits);
    chits += reward.chits;
    credits += Number(reward.credits);
  }
  return credits;
};

export function progressRun() {
  const deed = EXPERIENCE;
  const recipe = keptProducts().get("alloy-sheet")!.recipe!;
  const work = Math.min(40, Math.floor(3600 / recipe.seconds));
  const jobs: [SkillId, number][] = [
    ["piloting", deed.patrol],
    ["gunnery", deed.ship.S!],
    ["exploration", 40 * deed.mapArea],
    ["industry", work * deed.batch],
  ];
  let state = { ...FRESH_PAY };
  const skill: Partial<Record<SkillId, number>> = {};
  const hours = [];
  const levelAt = new Map<number, number>([[1, 0]]);
  const hulls = new Map<string, number>();
  const requirements = Object.values(HULL_PLAN_REQUIREMENTS);
  let earned = 0,
    start = 0;
  // Keep extreme editor settings bounded. A blank beyond this horizon is not zero.
  for (let h = 0; h < 500; h++) {
    const before = levelProgress(state.experience, LEVELS).level;
    const previous = state;
    for (const [kind, rate] of jobs) {
      const amount =
        kind === "piloting"
          ? patrols(h) * rate
          : kind === "industry" && !h && work
            ? rate - deed.batch + deed.firstBatch
            : rate;
      const paid = payDeed(
        state,
        amount,
        playTime(h),
        true,
        EXPERIENCE,
        LEVELS,
      );
      state = paid.state;
      earned += paid.earned;
      skill[kind] = (skill[kind] ?? 0) + paid.earned;
    }
    const level = levelProgress(state.experience, LEVELS).level;
    for (let l = before + 1; l <= level; l++) levelAt.set(l, h + 1);
    hours.push({
      previous,
      level: before,
      xp: state.experience - previous.experience,
      skill: state.hourStartMs === playTime(h) ? state.hourPaid : 0,
      points: pointsAt(level) - pointsAt(before),
    });
    const next = requirements[hulls.size];
    if (next) {
      // The trial can run alongside the player. Count real cycles and no
      // carry-over after a claim, exactly as for the non-bonus XP.
      const done = (h + 1 - start) * work * recipe.output;
      const check = hullPlanProgress({
        highestPlan: next.previous,
        xpSinceUnlock: earned,
        trialDeliveredKg: done,
        researchDelivered: 0,
        canUseAboveS: true,
        skillRanks: Object.values(skill).map(
          (n) => skillProgress(n, SKILL_RANKS).rank,
        ),
      });
      if (check.next?.canClaim) {
        hulls.set(next.plan, h + 1);
        start = h + 1;
        earned = 0;
      }
    }
    if (
      h >= 60 &&
      hulls.size === requirements.length &&
      level >= TECHNOLOGY_LEVEL[5]
    )
      break;
  }
  const last = new Map<string, number>();
  const studies = PART_PLANS.map((p) => {
    const t = p.technology;
    const start = Math.max(
      last.get(p.family) ?? 0,
      levelAt.get(TECHNOLOGY_LEVEL[t]) ?? Infinity,
    );
    // One family pursued in isolation, materials and spare ready at the desk.
    const finish = start + Number(PLAN_STUDY[t].micros) / 3.6e9;
    last.set(p.family, finish);
    return { ...p, finish, open: t <= technologyLimit() };
  });
  return { hours, hulls, studies };
}
