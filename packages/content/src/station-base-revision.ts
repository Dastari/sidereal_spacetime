/** Apart from the plan, because the plan reads the services and the services ask for the base revision. */
const baseRevisionByPlan = new Map<string, number>();

/** Records which shipped revision a developer-published station revision came from. */
export function recordStationBaseRevision(
  planId: string,
  planRevision: number,
  baseRevision: number,
): void {
  if (
    Number.isInteger(planRevision) &&
    Number.isInteger(baseRevision) &&
    baseRevision > 0
  ) {
    baseRevisionByPlan.set(`${planId}@${planRevision}`, baseRevision);
  }
}

/** Shipped fallback revision recorded for a developer-published station revision, if any. */
export function stationBaseRevisionFor(
  planId: string,
  planRevision: number,
): number | undefined {
  return baseRevisionByPlan.get(`${planId}@${planRevision}`);
}

export const stationBaseRevision = (plan: {
  readonly revision: number;
  readonly baseRevision?: number;
}): number => plan.baseRevision ?? plan.revision;
