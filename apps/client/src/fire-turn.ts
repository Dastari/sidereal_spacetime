import type { GroupMode } from "@sidereal/canvas-ui";
import type { HelmMount } from "./helm-mounts";

export interface ShotBudget {
  /** Shared local supply. Already committed energy has no remaining cost. */
  bank: string;
  availableJ: number;
  costJ: number;
}
interface FireGroup {
  mode: GroupMode;
  /** Installed order includes switched off and destroyed members. */
  members: readonly HelmMount[];
  budget: (m: HelmMount) => ShotBudget | undefined;
}

/** Forecast one turn in installed order. Only the ship computer picks mounts. */
export function planTurn(group: FireGroup, cursor: number) {
  const { members, mode } = group;
  const turns =
    mode === "Together" ? 1 : mode === "Alternate" ? 2 : members.length;
  let short = 0;
  for (let step = 0; step < turns; step++) {
    const index = (cursor + step) % turns;
    const spent = new Map<string, number>();
    let shots = 0;
    let candidates = 0;
    for (let i = index; i < members.length; i += turns) {
      const m = members[i];
      const budget = group.budget(m);
      if (!budget) continue;
      candidates++;
      const { bank, availableJ, costJ } = budget;
      const used = spent.get(bank) ?? 0;
      if (costJ > 0 && costJ + used > availableJ) continue;
      spent.set(bank, used + costJ);
      shots++;
    }
    if (shots) return { shots, candidates };
    short = Math.max(short, candidates);
  }
  return { shots: 0, candidates: short };
}
