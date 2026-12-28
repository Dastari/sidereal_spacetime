import {
  pinnedStationPlan,
  type StationPlanRef,
} from "@sidereal/sim/station-structure";

/** Reading names, bounds or berths must not finish the room build during a jump. */
export const planOf = ({
  planId,
  planRevision,
}: Pick<StationPlanRef, "planId" | "planRevision">) =>
  pinnedStationPlan(planId, planRevision)?.plan;
