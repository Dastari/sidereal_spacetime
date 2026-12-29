import { extendOrePier } from "./station-nelcynda-pier";
import { NELCYNDA_PEOPLE_V2 } from "./station-posts";
import keystone from "./station-keystone.v1.json";
import tumbe from "./station-tumbe.v1.json";
import nelcynda from "./station-nelcynda.v1.json";
import {
  KEYSTONE_SERVICES,
  stationServiceFixtures,
  TUMBE_SERVICES,
  NELCYNDA_SERVICES,
  NELCYNDA_SERVICES_V2,
  type StationServices,
} from "./station-services";
import type { StationPlan } from "./station-plan-rules";

export {
  recordStationBaseRevision,
  stationBaseRevision,
  stationBaseRevisionFor,
} from "./station-base-revision";

export {
  MOOD_LAMPS,
  STATION_NAME,
  berthName,
  berthOpensToSpace,
  stationDoorGlazed,
  stationDoorPassable,
  stationDoorSides,
  stationHangars,
  stationLinkOpening,
  stationPlanErrors,
  stationPlanErrorsSteps,
  stationRoomAt,
  stationStairRun,
  type MoodLamp,
  type StationAccess,
  type StationBerth,
  type StationCargoBay,
  type StationDistrict,
  type StationDoor,
  type StationDoorKind,
  type StationFixture,
  type StationJoint,
  type StationLane,
  type StationLink,
  type StationLinkKind,
  type StationMood,
  type StationOuterEdge,
  type StationOutsideItem,
  type StationPlan,
  type StationPoint,
  type StationRect,
  type StationRock,
  type StationRockLamp,
  type StationRockSpot,
  type StationRoom,
  type StationRoute,
  type StationSide,
  type StationWing,
} from "./station-plan-rules";

/** A layout, with the machines and consoles of its services standing in it. */
const withServices = (
  layout: StationPlan,
  services: StationServices,
): StationPlan => ({
  ...layout,
  fixtures: [...layout.fixtures, ...stationServiceFixtures(services)],
});
export const KEYSTONE_PLAN = withServices(
  keystone as unknown as StationPlan,
  KEYSTONE_SERVICES,
);
/** The small outpost at the wild gate: fuel, repairs and one trader. */
export const TUMBE_PLAN = withServices(
  tumbe as unknown as StationPlan,
  TUMBE_SERVICES,
);
/** An ore works in a small rock that was given up, and what free traders and
 * raiders made of it. */
export const NELCYNDA_V2 = withServices(
  { ...(nelcynda as unknown as StationPlan), people: NELCYNDA_PEOPLE_V2 },
  NELCYNDA_SERVICES_V2,
);
export const NELCYNDA_PLAN = withServices(
  extendOrePier(nelcynda as unknown as StationPlan),
  NELCYNDA_SERVICES,
);
/** Every station that ships with the game. */
export const STATION_PLANS: readonly StationPlan[] = [
  KEYSTONE_PLAN,
  TUMBE_PLAN,
  NELCYNDA_PLAN,
];

/** The service belongs to the station. A plan published before it existed keeps what the plan that
 * ships with the game says; any other plan has it only when it says so. */
export const hasDockingControl = (
  plan: Pick<StationPlan, "id" | "dockingControl">,
): boolean =>
  plan.dockingControl ??
  ((plan.id === KEYSTONE_PLAN.id && !!KEYSTONE_PLAN.dockingControl) ||
    (plan.id === TUMBE_PLAN.id && !!TUMBE_PLAN.dockingControl));
