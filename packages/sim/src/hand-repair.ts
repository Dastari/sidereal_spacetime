/**
 * Repairs by hand, standing at the damage (#422).
 *
 * An emergency patch costs nothing but time, so nobody is stranded for want of material: a broken
 * part runs again at the worst level it can have, a hole is closed by a thin skin that the next hit
 * opens again. A proper repair of a part takes patch kits and more time; drones do the same work.
 */
import { repairPatchKitsForComponent } from "./repair-drones";

/** Reach from the middle of the body to the damage (m). As for hull repairs. */
export const HAND_REPAIR_REACH_M = 4;
/** Whoever moves further than this has stopped working (m). */
export const HAND_REPAIR_SLACK_M = 0.35;
export const PATCH_PART_MS = 12_000;
const PATCH_HOLE_MS = 5_000,
  KIT_MS = 3_000,
  LONGEST_MS = 30_000;
/** What is left in a patched part, as a share of its strength: "damaged", so half its work. */
export const PATCHED_PART_SHARE = 0.05;
/** The same for a hole in the hull: airtight, and no more. */
export const PATCHED_HOLE_INTEGRITY = 0.05;

export type HandRepairOutcome =
  "done" | "cancelled" | "moved" | "hurt" | "left" | "gone" | "kits";
/** Why the work ended. */
export const HAND_REPAIR_ENDS: Readonly<Record<HandRepairOutcome, string>> =
  Object.freeze({
    done: "Repair finished",
    cancelled: "Repair cancelled",
    moved: "Repair stopped: you moved away",
    hurt: "Repair stopped: you cannot go on",
    left: "Repair stopped: you left the ship",
    gone: "There is nothing left to repair here",
    kits: "Repair stopped: not enough patch kits",
  });

export type HandRepairPlan = { kits: number; ms: number };
/** What the work on a part takes, or why it cannot be done. */
export function partRepairPlan(
  hp: number,
  maxHp: number,
  withKits: boolean,
): HandRepairPlan | string {
  if (hp >= maxHp) return "This part is whole";
  if (!withKits)
    return hp > 0
      ? "This part still works. A full repair needs patch kits"
      : { kits: 0, ms: PATCH_PART_MS };
  const kits = repairPatchKitsForComponent(hp, maxHp);
  return {
    kits,
    ms: Math.min(LONGEST_MS, Math.max(PATCH_PART_MS / 2, kits * KIT_MS)),
  };
}
export const holePatchPlan = (): HandRepairPlan => ({
  kits: 0,
  ms: PATCH_HOLE_MS,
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
