import { tunedRow } from "./economy-factors";
/**
 * Every tuning number for hull plan licences (#987, #940) in one place so the owner can tune them
 * without touching simulation or server rules.
 *
 * Owner decision (2026-12-25): target about 10 hours for M, 30 hours for L and 60 hours for XL
 * counted from the start (step hours: 10 h S→M, 20 h M→L, 30 h L→XL), scaled to today's live
 * earning rates without counting on mining:
 *
 * - Experience (`@sidereal/content/progression`): `hourlyLimit = 1,200 XP/hr` before the daily
 *   bonus, so the three plans take at least 8.3 / 25 / 50 h. An ordinary hour earns ~1,000:
 *   4 patrols (600), the Nore (170), some 1,500 credits of finds sold (150), and 80 from the map,
 *   building or machines; mining is one more way into the same limit → 10,000 / 20,000 / 30,000 XP per step = 10 h / 30 h / 60 h.
 * - Skills (`rankStart(r) = 1,000 * r * (r + 1) / 2`): every deed pays one skill without the daily
 *   bonus, so the sum of skill XP equals total non-daily-bonus XP:
 *     - M (10,000 XP): 2 skills at rank 2 = 2 × 3,000 = 6,000 XP (60% of budget)
 *     - L (30,000 XP): 3 skills at rank 3 = 3 × 6,000 = 18,000 XP (60% of budget)
 *     - XL (60,000 XP): 4 skills at rank 4 = 4 × 10,000 = 40,000 XP (67% of budget)
 * - Shipyard work Option A — research data (planned; ~10 data per wreck, ~1 wreck/hr):
 *     100 / 200 / 300 data per step (10 / 20 / 30 wrecks inside each 10 h / 20 h / 30 h step).
 * - Shipyard work Option B — crafted trial material (`SHIP_GOODS` from production chains, no mining):
 *     Station patrols pay 600 cr / 15 min = 2,400 cr/hr (`STATION_JOBS`); `iron-ingot` is 4 cr/kg
 *     at station shops (`station-shops.ts`); `advanced_alloy_forge` turns 10 iron-ingot into
 *     10 alloy-sheet in 6 s (`manufacturing.ts`).
 *     - M: 2,000 kg (2 t) → 8,000 cr of ingots (~3.3 h of patrols) + 20 min forge time.
 *     - L: 6,000 kg (6 t) → 24,000 cr of ingots (~10 h of patrols) + 1 h forge time.
 *     - XL: 12,000 kg (12 t) → 48,000 cr of ingots (~20 h of patrols) + 2 h forge time.
 */
import type { BlueprintSizeClassId } from "./construction-grammar";
import { EXPERIENCE, type SkillId } from "./progression";

export const HULL_PLANS_REVISION = 2;

export type HullPlanId = BlueprintSizeClassId;

export const HULL_PLAN_ORDER: readonly HullPlanId[] = [
  "XS",
  "S",
  "M",
  "L",
  "XL",
];

/** Plans every character starts with for good. */
export const STARTER_HULL_PLANS: readonly HullPlanId[] = ["XS", "S"];

export type UnlockableHullPlanId = "M" | "L" | "XL";

/**
 * While true, plans above S are usable only to testers and operators. Open to everybody since the
 * large ship parts can be made (#1435, owner decision 2026-12-25).
 */
export const HULL_PLANS_TESTER_ONLY_ABOVE_S: boolean = false;

export interface HullPlanRequirement {
  readonly plan: UnlockableHullPlanId;
  readonly previous: HullPlanId;
  /** Target cumulative play hours from the start (owner decision 2026-12-25). */
  readonly targetHoursFromStart: number;
  /** Target play hours for this step since `previous`. */
  readonly stepHours: number;
  /** Non-daily-bonus experience earned since unlocking `previous` (continues past level 50). */
  readonly xpSincePrevious: number;
  /** How many distinct skills must reach at least `skillRankRequired`. */
  readonly skillsRequired: number;
  readonly skillRankRequired: number;
  /** Shipyard work option A: research data delivered. */
  readonly researchData: number;
  /** Shipyard work option B: crafted production-chain material (kg) delivered and kept by the yard. */
  readonly trialKg: number;
}

export const HULL_PLAN_REQUIREMENTS: Readonly<
  Record<UnlockableHullPlanId, HullPlanRequirement>
> = Object.freeze({
  M: Object.freeze(
    tunedRow<HullPlanRequirement>(
      "plan-M",
      "Hull plans",
      {
        plan: "M",
        previous: "S",
        targetHoursFromStart: 10,
        stepHours: 10,
        xpSincePrevious: 10_000,
        skillsRequired: 2,
        skillRankRequired: 2,
        researchData: 100,
        trialKg: 2_000,
      },
      {
        xpSincePrevious: [
          "M \u00b7 Earn after previous plan",
          "XP",
          1,
          1000000,
        ],
        skillsRequired: ["M \u00b7 Skills needed", "skills", 1, 5],
        skillRankRequired: ["M \u00b7 Rank per skill", "rank", 1, 10],
        researchData: ["M \u00b7 Research route", "data", 1, 20000],
        trialKg: ["M \u00b7 Trial delivery", "kg", 1, 500000],
      },
      true,
    ),
  ),
  L: Object.freeze(
    tunedRow<HullPlanRequirement>(
      "plan-L",
      "Hull plans",
      {
        plan: "L",
        previous: "M",
        targetHoursFromStart: 30,
        stepHours: 20,
        xpSincePrevious: 20_000,
        skillsRequired: 3,
        skillRankRequired: 3,
        researchData: 200,
        trialKg: 6_000,
      },
      {
        xpSincePrevious: [
          "L \u00b7 Earn after previous plan",
          "XP",
          1,
          1000000,
        ],
        skillsRequired: ["L \u00b7 Skills needed", "skills", 1, 5],
        skillRankRequired: ["L \u00b7 Rank per skill", "rank", 1, 10],
        researchData: ["L \u00b7 Research route", "data", 1, 20000],
        trialKg: ["L \u00b7 Trial delivery", "kg", 1, 500000],
      },
      true,
    ),
  ),
  XL: Object.freeze(
    tunedRow<HullPlanRequirement>(
      "plan-XL",
      "Hull plans",
      {
        plan: "XL",
        previous: "L",
        targetHoursFromStart: 60,
        stepHours: 30,
        xpSincePrevious: 30_000,
        skillsRequired: 4,
        skillRankRequired: 4,
        researchData: 300,
        trialKg: 12_000,
      },
      {
        xpSincePrevious: [
          "XL \u00b7 Earn after previous plan",
          "XP",
          1,
          1000000,
        ],
        skillsRequired: ["XL \u00b7 Skills needed", "skills", 1, 5],
        skillRankRequired: ["XL \u00b7 Rank per skill", "rank", 1, 10],
        researchData: ["XL \u00b7 Research route", "data", 1, 20000],
        trialKg: ["XL \u00b7 Trial delivery", "kg", 1, 500000],
      },
      true,
    ),
  ),
});

/** What the ships that are designed at a size have, from the least to the most, so that a player knows
 * what a larger plan is for. Ships of raiders do not count. A test compares it with the designs. */
export interface HullPlanShips {
  readonly beds: readonly [number, number];
  readonly cargoM2: readonly [number, number];
  readonly guns: readonly [number, number];
  /** Metres a second of the fastest. */
  readonly cruiseMs: number;
  /** What of a production line has room in the largest hold. */
  readonly line: "line" | "smelter" | "nothing";
}
export const HULL_PLAN_SHIPS: Readonly<
  Partial<Record<HullPlanId, HullPlanShips>>
> = {
  XS: {
    ...{ beds: [0, 0], cargoM2: [0, 0], guns: [2, 2] },
    ...{ cruiseMs: 90, line: "nothing" },
  },
  S: {
    ...{ beds: [0, 4], cargoM2: [0, 24], guns: [0, 3] },
    ...{ cruiseMs: 90, line: "nothing" },
  },
  M: {
    ...{ beds: [4, 6], cargoM2: [4, 112], guns: [1, 3] },
    ...{ cruiseMs: 150, line: "smelter" },
  },
  L: {
    ...{ beds: [6, 14], cargoM2: [30, 360], guns: [2, 6] },
    ...{ cruiseMs: 200, line: "line" },
  },
};

/** What a machine finishes this long after its loader last used it counts towards a plan. It pays
 * experience for longer (`EXPERIENCE.awayMs`), but a plan is not earned asleep. */
export const PLAN_AWAY_MS = 30 * 60_000;
export const PLAN_WORK = tunedRow(
  "plan",
  "Hull plans",
  { minutes: PLAN_AWAY_MS / 60000 },
  { minutes: ["Count unattended batches", "min", 1, 1440] },
  true,
);

/** The ways to earn the experience of a plan, as the Plans page lists them. */
export const HULL_PLAN_WAYS = [
  {
    id: "flying",
    name: "Flying",
    get how() {
      return `Patrols for a quartermaster, ${EXPERIENCE.patrol} each`;
    },
  },
  {
    id: "exploring",
    name: "Exploring",
    get how() {
      return `New map areas, ${EXPERIENCE.mapArea} each, and first visits to stations, ${EXPERIENCE.station} each`;
    },
  },
  {
    id: "fighting",
    name: "Fighting",
    get how() {
      return `Ships you destroy, from ${EXPERIENCE.ship.S} each`;
    },
  },
  {
    id: "trading",
    name: "Selling",
    get how() {
      return `What you found or made: 1 for every ${EXPERIENCE.saleCredits} credits a shop pays you`;
    },
  },
  {
    id: "mining",
    name: "Mining",
    get how() {
      return `Veins your ship cuts out of a rock: 1 for every ${EXPERIENCE.minedKg} kg`;
    },
  },
  {
    id: "making",
    name: "Making",
    get how() {
      return `Machine batches, ${EXPERIENCE.batch} each, while you look after the machine every ${PLAN_WORK.minutes} minutes`;
    },
  },
  {
    id: "building",
    name: "Building",
    get how() {
      return `Kinds of parts, hull and rooms that your drones fit, ${EXPERIENCE.fitPart} each, once a day per kind`;
    },
  },
  { id: "quests", name: "Quests", how: "What each quest promises" },
] as const satisfies readonly { id: string; name: string; how: string }[];
export type HullPlanWay = (typeof HULL_PLAN_WAYS)[number]["id"];
/** The way of a deed that names none. */
export const WAY_OF_SKILL: Readonly<Record<SkillId, HullPlanWay>> = {
  combat: "fighting",
  gunnery: "fighting",
  exploration: "exploring",
  piloting: "flying",
  industry: "making",
  engineering: "building",
  medicine: "quests",
  hacking: "quests",
};
