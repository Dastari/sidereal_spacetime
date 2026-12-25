/**
 * Private additive tables and actor-scoped projection for hull plan licences (#987, #940).
 * Base tables stay private; clients subscribe only to `own_hull_plans`.
 */
import { t, table } from "spacetimedb/server";

/** Permanent hull plan licence state per character. Every character implicitly starts with XS and S.
 * XP tracking begins at 0 from this release (non-daily-bonus XP only, continuing past level 50). */
export const characterHullPlan = table(
  { name: "character_hull_plan", public: false },
  {
    characterId: t.string().primaryKey(),
    /** Highest unlocked plan ("S" | "M" | "L" | "XL"). XS and S are always owned. */
    highestPlan: t.string(),
    /** Non-daily-bonus XP earned since the previous plan unlock. */
    planXpSinceUnlock: t.u64(),
    /** Crafted production-chain material (kg) delivered toward the next plan's trial. */
    trialDeliveredKg: t.u64(),
    /** Research data delivered toward the next plan. */
    researchDelivered: t.u64(),
    revision: t.u64(),
    updatedMicros: t.i64(),
    /** JSON: experience of `planXpSinceUnlock` by `HullPlanWay`. */
    waysJson: t.string().default("{}"),
    /** Ship material (kg) that machines made to this character's orders and that no trial has used.
     * A trial takes no more than this, so neither shop goods nor a friend's work count. */
    madeKg: t.u64().default(0n),
  },
);

/** Idempotent audit receipts for hull plan trial deliveries, unlocks, and ship size-ups. */
export const hullPlanReceipt = table(
  {
    name: "hull_plan_receipt",
    public: false,
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    /** JSON [characterId, operationId]. */
    id: t.string().primaryKey(),
    characterId: t.string(),
    operationId: t.string(),
    kind: t.string(),
    request: t.string(),
    summaryJson: t.string(),
    createdMicros: t.i64(),
  },
);

/** Actor-scoped filtered view of the active character's hull plan licences and progress. */
export const ownHullPlansProjection = t.row("OwnHullPlansProjection", {
  characterId: t.string().primaryKey(),
  highestPlan: t.string(),
  canUseAboveS: t.bool(),
  planXpSinceUnlock: t.u64(),
  trialDeliveredKg: t.u64(),
  researchDelivered: t.u64(),
  /** JSON `HullPlanStatus` (owned plans, next plan, skill counts, and plain-words missing list). */
  summaryJson: t.string(),
  revision: t.u64(),
});
