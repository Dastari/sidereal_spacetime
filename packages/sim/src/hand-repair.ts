/**
 * Repairs by hand, standing at the damage (#422).
 *
 * An emergency patch costs nothing but time, so nobody is stranded for want of material: a broken
 * part runs again at the worst level it can have, a hole is closed by a thin skin that the next hit
 * opens again. A proper repair of a part takes patch kits and more time; drones do the same work.
 */
import { REPAIR_DEFAULTS } from "@sidereal/content/industry-core";
import { repairPatchKitsForComponent } from "./repair-drones";

/** Reach from the middle of the body to the damage (m). As for hull repairs. */
export const HAND_REPAIR_REACH_M = 4;
/** Whoever moves further than this has stopped working (m). */
export const HAND_REPAIR_SLACK_M = 0.35;
export const PATCH_PART_MS = REPAIR_DEFAULTS.patchPart * 1000;
export const PATCHED_PART_SHARE = REPAIR_DEFAULTS.partShare;
export const PATCHED_HOLE_INTEGRITY = REPAIR_DEFAULTS.holeShare;

export type HandRepairOutcome =
  | "done"
  | "cancelled"
  | "moved"
  | "hurt"
  | "left"
  | "gone"
  | "kits"
  | "blocked";
/** Why the work ended. */
export const HAND_REPAIR_ENDS: Readonly<Record<HandRepairOutcome, string>> =
  Object.freeze({
    done: "Repair finished",
    cancelled: "Repair cancelled",
    moved: "Repair stopped: you moved away",
    hurt: "Repair stopped: you cannot go on",
    left: "Repair stopped: you left the ship",
    gone: "There is nothing left to repair here",
    blocked: "Something is in the way of the pane",
    kits: "Repair stopped: not enough patch kits",
  });

export type HandRepairPlan = { kits: number; ms: number };
/** What the work on a part takes, or why it cannot be done. */
export function partRepairPlan(
  hp: number,
  maxHp: number,
  withKits: boolean,
  rules = REPAIR_DEFAULTS,
): HandRepairPlan | string {
  if (hp >= maxHp) return "This part is whole";
  if (!withKits)
    return hp > 0
      ? "This part still works. A full repair needs patch kits"
      : { kits: 0, ms: rules.patchPart * 1000 };
  const kits = repairPatchKitsForComponent(hp, maxHp, rules.component);
  return {
    kits,
    ms: Math.round(
      1000 *
        Math.min(
          rules.longest,
          Math.max(rules.patchPart / 2, kits * rules.perKit),
        ),
    ),
  };
}
export const holePatchPlan = (rules = REPAIR_DEFAULTS): HandRepairPlan => ({
  kits: 0,
  ms: rules.patchHole * 1000,
});

/** Distance from a point to a box in the plan (m). */
export const boxDistanceM = (
  [x, y]: readonly [number, number],
  min: readonly number[],
  max: readonly number[],
) =>
  Math.hypot(
    Math.max(min[0]! - x, 0, x - max[0]!),
    Math.max(min[1]! - y, 0, y - max[1]!),
  );
