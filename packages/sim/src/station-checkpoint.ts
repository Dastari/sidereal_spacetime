/** Security arches. Walking through one scans the person; rules decide what the
 * light shows. The arch never stops anybody by itself. */
export interface CheckpointFacts {
  weaponDrawn: boolean;
  wanted: boolean;
  /** Permits the person carries. */
  permits: readonly string[];
}
export type CheckpointRule =
  | { rule: "no-drawn-weapon" }
  | { rule: "not-wanted" }
  | { rule: "permit"; permit: string };
export type CheckpointReason = "weapon-drawn" | "wanted" | "no-permit";
export interface CheckpointResult {
  clear: boolean;
  reasons: CheckpointReason[];
}
/** On the developer station nothing is forbidden. */
export const OPEN_CHECKPOINT: readonly CheckpointRule[] = [];

export function judgeCheckpoint(
  rules: readonly CheckpointRule[],
  facts: CheckpointFacts,
): CheckpointResult {
  const reasons: CheckpointReason[] = [];
  for (const rule of rules)
    if (rule.rule === "no-drawn-weapon") {
      if (facts.weaponDrawn) reasons.push("weapon-drawn");
    } else if (rule.rule === "not-wanted") {
      if (facts.wanted) reasons.push("wanted");
    } else if (!facts.permits.includes(rule.permit)) reasons.push("no-permit");
  return { clear: !reasons.length, reasons };
}

/** Did a step from `from` to `to` pass between the posts `a` and `b`? */
export function crossedArch(
  a: readonly [number, number],
  b: readonly [number, number],
  from: readonly [number, number],
  to: readonly [number, number],
): boolean {
  const side = (p: readonly [number, number]) =>
    (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const d0 = side(from),
    d1 = side(to);
  // The line itself counts to one side, so a stop on it is not scanned twice.
  if (d0 >= 0 === d1 >= 0) return false;
  const t = d0 / (d0 - d1);
  const x = from[0] + (to[0] - from[0]) * t,
    y = from[1] + (to[1] - from[1]) * t;
  const along =
    ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) /
    ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2);
  return along >= 0 && along <= 1;
}
/** The scan light shows its result this long. */
export const CHECKPOINT_SHOW_S = 2.5;
