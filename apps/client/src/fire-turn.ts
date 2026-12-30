import type { GroupMode } from "@sidereal/canvas-ui";
import type { HelmMount } from "./helm-mounts";

export interface ShotBudget {
  /** Shared local supply. Already committed energy has no remaining cost. */
  bank: string;
  availableJ: number;
  costJ: number;
}
export interface FireGroup {
  number: number;
  waking?: boolean;
  mode: GroupMode;
  /** Installed order includes switched off and destroyed members. */
  members: readonly HelmMount[];
  budget: (m: HelmMount) => ShotBudget | undefined;
}

/** Forecast one turn in installed order. The reducer still checks each intent. */
export function planTurn(group: FireGroup, cursor: number) {
  const { members, mode } = group;
  const turns =
    mode === "Together" ? 1 : mode === "Alternate" ? 2 : members.length;
  let short = 0;
  for (let step = 0; step < turns; step++) {
    const index = (cursor + step) % turns;
    const spent = new Map<string, number>();
    const shots: HelmMount[] = [];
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
      shots.push(m);
    }
    if (shots.length)
      return { shots, candidates, next: (index + 1) % turns, turns };
    short = Math.max(short, candidates);
  }
  return { shots: [], candidates: short, next: cursor, turns };
}
