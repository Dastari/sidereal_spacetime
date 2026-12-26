/**
 * Pure hull plan licence and progression rules (#987, #940).
 *
 * Wiki: "Design/Features/Proposed/Players Build Their Own Ships", section 1.
 * Tuning numbers live in one place in `@sidereal/content/hull-plans` (owner decision 2026-12-25:
 * ~10 h M / 30 h L / 60 h XL from start).
 * An owner who already owns a ship larger than their licensed plan keeps it and may repair or
 * change it within its own size class; only a new ship or a size-up requires the larger plan.
 */
import { G } from "@sidereal/content/construction-grammar";
import type { ShipFacts } from "./ship-facts";
import {
  HULL_PLANS_REVISION,
  HULL_PLANS_TESTER_ONLY_ABOVE_S,
  HULL_PLAN_ORDER,
  HULL_PLAN_REQUIREMENTS,
  HULL_PLAN_WAYS,
  STARTER_HULL_PLANS,
  type HullPlanId,
  type HullPlanRequirement,
  type HullPlanWay,
  type UnlockableHullPlanId,
} from "@sidereal/content/hull-plans";

export {
  HULL_PLANS_REVISION,
  HULL_PLANS_TESTER_ONLY_ABOVE_S,
  HULL_PLAN_ORDER,
  HULL_PLAN_REQUIREMENTS,
  STARTER_HULL_PLANS,
  type HullPlanId,
  type HullPlanRequirement,
  type UnlockableHullPlanId,
};

export function hullPlanRank(plan: HullPlanId): number {
  return HULL_PLAN_ORDER.indexOf(plan);
}

export function isHullPlanId(value: string): value is HullPlanId {
  return (HULL_PLAN_ORDER as readonly string[]).includes(value);
}

/** Normalize stored highest plan: every character always owns at least XS and S. */
export function normalizeHighestPlan(raw?: string): HullPlanId {
  if (!raw || !isHullPlanId(raw)) return "S";
  return hullPlanRank(raw) < hullPlanRank("S") ? "S" : raw;
}

export function nextHullPlan(
  highestPlan: HullPlanId,
): UnlockableHullPlanId | undefined {
  const norm = normalizeHighestPlan(highestPlan);
  if (norm === "S") return "M";
  if (norm === "M") return "L";
  if (norm === "L") return "XL";
  return undefined;
}

export function ownedHullPlans(
  highestPlan: HullPlanId,
  canUseAboveS: boolean,
): HullPlanId[] {
  const effectiveMax = canUseAboveS ? normalizeHighestPlan(highestPlan) : "S";
  const maxRank = hullPlanRank(effectiveMax);
  return HULL_PLAN_ORDER.filter((id) => hullPlanRank(id) <= maxRank);
}

export interface HullPlanSpecSummary {
  readonly id: HullPlanId;
  readonly label: string;
  readonly maxLengthM: number;
  readonly maxWidthM: number;
  readonly maxMount: string;
}

export function hullPlanSpec(id: HullPlanId): HullPlanSpecSummary {
  const spec = G.blueprintSizeClasses[id];
  return {
    id,
    label: spec.label,
    maxLengthM: spec.maxCells[0],
    maxWidthM: spec.maxCells[1],
    maxMount: spec.maxMount,
  };
}

export interface HullPlanProgressInput {
  readonly highestPlan: HullPlanId;
  readonly xpSinceUnlock: number;
  readonly trialDeliveredKg: number;
  readonly researchDelivered: number;
  /** How that experience was earned. */
  readonly ways?: Partial<Record<HullPlanWay, number>>;
  /** Current rank (0..max) of each character skill. */
  readonly skillRanks: readonly number[];
  /** True when plans above S are enabled for this actor (tester/operator gate while proposal is open). */
  readonly canUseAboveS: boolean;
}

export interface HullPlanWayProgress {
  readonly name: string;
  readonly how: string;
  /** Experience it gave since the last plan. */
  readonly earned: number;
}

export interface NextHullPlanProgress {
  readonly plan: UnlockableHullPlanId;
  readonly spec: HullPlanSpecSummary;
  readonly xpHave: number;
  readonly xpNeed: number;
  readonly skillsHave: number;
  readonly skillsNeed: number;
  readonly skillRankNeed: number;
  readonly trialKgHave: number;
  readonly trialKgNeed: number;
  readonly researchHave: number;
  readonly researchNeed: number;
  readonly shipyardWorkDone: boolean;
  readonly canClaim: boolean;
  /** Every way to earn the experience, and what each gave so far. */
  readonly ways: readonly HullPlanWayProgress[];
  /** Plain-words list of every requirement still missing. */
  readonly missing: readonly string[];
}

export interface HullPlanTrialStockItem {
  readonly definitionId: string;
  readonly name: string;
  /** Crafted units (kg) available across station freight, docked holds/crates, and carried bags. */
  readonly craftedKg: number;
  /** How many kg one delivery click will take (capped at remaining kg needed for the next plan). */
  readonly deliverKg: number;
}

export interface HullPlanTrialStock {
  readonly items: readonly HullPlanTrialStockItem[];
  readonly totalCraftedKg: number;
  /** Bought (non-crafted) ship goods present here that do NOT count toward the trial. */
  readonly totalBoughtOnlyKg: number;
  readonly remainingKg: number;
  /** Plain-words explanation when nothing here can be delivered. */
  readonly emptyReason?: string;
}

export interface BerthedShipPlanOption {
  readonly plan: HullPlanId;
  readonly label: string;
  readonly maxLengthM: number;
  readonly maxWidthM: number;
  readonly maxMount: string;
  readonly ok: boolean;
  readonly reason?: string;
}

export interface BerthedShipPlanInfo {
  readonly shipId: string;
  readonly name: string;
  readonly currentSizeClass: HullPlanId;
  readonly instanceRevision: string;
  readonly options: readonly BerthedShipPlanOption[];
  /** What it can do as it is now. */
  readonly facts?: ShipFacts;
  /** The public id of its outside, for a picture of it. */
  readonly exterior?: { readonly asset: string; readonly revision: number };
}

export interface HullPlanStatus {
  readonly highestPlan: HullPlanId;
  readonly owned: readonly HullPlanSpecSummary[];
  /** Next plan and its missing requirements; omitted when gated for non-testers or already at XL. */
  readonly next?: NextHullPlanProgress;
  /** True when plans above S are currently limited to testers while proposal numbers await approval. */
  readonly gatedAboveS: boolean;
  /** Authoritative crafted ship material available at the current station for trial delivery. */
  readonly trialStock?: HullPlanTrialStock;
  /** Authoritative list of the actor's own ships currently berthed at this station for plan resizing. */
  readonly berthedShips?: readonly BerthedShipPlanInfo[];
  /** How many ships the character has, how many drones still build, and the most one may have. */
  readonly fleet?: {
    readonly owned: number;
    readonly building: number;
    readonly most: number;
  };
}

const fmt = (n: number) => Math.max(0, Math.floor(n)).toLocaleString("en-US");
const tonnesText = (kg: number) => {
  const t = kg / 1000;
  return Number.isInteger(t) ? `${t} t` : `${t.toFixed(1)} t`;
};

export function hullPlanProgress(input: HullPlanProgressInput): HullPlanStatus {
  const highest = normalizeHighestPlan(input.highestPlan);
  const ownedIds = ownedHullPlans(highest, input.canUseAboveS);
  const owned = ownedIds.map(hullPlanSpec);
  if (!input.canUseAboveS) {
    return {
      highestPlan: "S",
      owned,
      gatedAboveS: true,
    };
  }
  const nextId = nextHullPlan(highest);
  if (!nextId) {
    return {
      highestPlan: highest,
      owned,
      gatedAboveS: false,
    };
  }
  const req = HULL_PLAN_REQUIREMENTS[nextId];
  const xpHave = Math.max(0, Math.floor(input.xpSinceUnlock));
  const trialKgHave = Math.max(0, Math.floor(input.trialDeliveredKg));
  const researchHave = Math.max(0, Math.floor(input.researchDelivered));
  const skillsHave = input.skillRanks.filter(
    (r) => r >= req.skillRankRequired,
  ).length;
  const shipyardWorkDone =
    trialKgHave >= req.trialKg || researchHave >= req.researchData;

  const missing: string[] = [];
  if (xpHave < req.xpSincePrevious) {
    missing.push(
      `Work: ${fmt(req.xpSincePrevious - xpHave)} more experience (have ${fmt(xpHave)}, need ${fmt(req.xpSincePrevious)})`,
    );
  }
  if (skillsHave < req.skillsRequired) {
    missing.push(
      `Skills: ${req.skillsRequired} skills at rank ${req.skillRankRequired} (have ${skillsHave})`,
    );
  }
  if (!shipyardWorkDone) {
    const kgLeft = Math.max(0, req.trialKg - trialKgHave);
    const dataLeft = Math.max(0, req.researchData - researchHave);
    missing.push(
      `Shipyard work: ${tonnesText(kgLeft)} more material you made yourself (or ${fmt(dataLeft)} research data)`,
    );
  }

  return {
    highestPlan: highest,
    owned,
    gatedAboveS: false,
    next: {
      plan: nextId,
      spec: hullPlanSpec(nextId),
      xpHave,
      xpNeed: req.xpSincePrevious,
      skillsHave,
      skillsNeed: req.skillsRequired,
      skillRankNeed: req.skillRankRequired,
      trialKgHave,
      trialKgNeed: req.trialKg,
      researchHave,
      researchNeed: req.researchData,
      shipyardWorkDone,
      canClaim: missing.length === 0,
      ways: HULL_PLAN_WAYS.map(({ id, name, how }) => ({
        name,
        how,
        earned: Math.max(0, Math.floor(input.ways?.[id] ?? 0)),
      })),
      missing,
    },
  };
}

/**
 * Authoritative check for whether an actor may build or resize a ship to `targetSizeClass`.
 * - Existing ships may ALWAYS be repaired or edited within their own size class (or sized down),
 *   even if the ship is larger than the owner's licensed plan.
 * - Creating a new ship or sizing a ship UP requires owning `targetSizeClass` (and tester gate above S).
 */
export function canUseHullPlanSize(args: {
  readonly currentSizeClass?: HullPlanId;
  readonly targetSizeClass: HullPlanId;
  readonly highestPlan: HullPlanId;
  readonly canUseAboveS: boolean;
}): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const { currentSizeClass, targetSizeClass, highestPlan, canUseAboveS } = args;
  // Keeping the same size (or shrinking an existing ship) never requires a new licence.
  if (
    currentSizeClass &&
    hullPlanRank(targetSizeClass) <= hullPlanRank(currentSizeClass)
  ) {
    return { ok: true };
  }
  // Starter plans XS and S are always free for every character.
  if (hullPlanRank(targetSizeClass) <= hullPlanRank("S")) {
    return { ok: true };
  }
  if (!canUseAboveS) {
    return {
      ok: false,
      reason: `Hull plans above S are currently only open to testers`,
    };
  }
  const owned = normalizeHighestPlan(highestPlan);
  if (hullPlanRank(owned) < hullPlanRank(targetSizeClass)) {
    return {
      ok: false,
      reason: `You need hull plan ${targetSizeClass} to move up to size ${targetSizeClass}`,
    };
  }
  return { ok: true };
}
