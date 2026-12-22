/**
 * The one place where the server turns a hosted station into its compiled plan.
 * Plans ship with the game for now. A station that players build will keep its
 * plan in a table: read it in `planDocument`; nothing else has to change.
 */
import {
  hostedStation,
  type CompiledStation,
  type StationPlanRef,
} from "@sidereal/sim/station-structure";
import type { StationPlan } from "@sidereal/content/station-plan";

/** Undefined: use the plan that ships with the game. */
const planDocument = (
  _db: unknown,
  _ref: StationPlanRef,
): StationPlan | undefined => undefined;

export const stationStructureFor = (
  db: unknown,
  ref: StationPlanRef,
): CompiledStation | undefined =>
  hostedStation(ref, (wanted) => planDocument(db, wanted));
