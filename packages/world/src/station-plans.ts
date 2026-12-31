/**
 * The one place where the server turns a hosted station into its compiled plan.
 * Checks published developer station plan revisions in `constructionBlueprint`
 * (`developer:station`) first and falls back to the plans shipped with the game.
 */
import {
  hostedStation,
  furnishOf,
  type CompiledStation,
  type StationPlanDocument,
  type StationPlanRef,
} from "@sidereal/sim/station-structure";
import {
  DEVELOPER_STATION_WORKSPACE,
  isDeveloperStationRevision,
  parseStationPlanBlueprint,
} from "@sidereal/sim/station-blueprint";
import { warmStationBeam } from "@sidereal/sim/station-walk";

interface BlueprintLookupDb {
  readonly constructionBlueprint?: {
    readonly by_workspace?: {
      filter(workspaceId: string): Iterable<{
        readonly draftId: string;
        readonly sourceRevision: bigint;
        readonly canonical: string;
      }>;
    };
  };
}

/** Finds the immutable published blueprint JSON for a developer-published station revision. */
export function findPublishedStationBlueprint(
  db: unknown,
  planId: string,
  planRevision: number,
): string | undefined {
  if (!isDeveloperStationRevision(planRevision)) return undefined;
  const byWs = (db as BlueprintLookupDb | undefined)?.constructionBlueprint
    ?.by_workspace;
  if (!byWs) return undefined;
  const wantedRev = BigInt(planRevision);
  for (const bp of byWs.filter(DEVELOPER_STATION_WORKSPACE)) {
    if (bp.draftId === planId && bp.sourceRevision === wantedRev) {
      return bp.canonical;
    }
  }
  return undefined;
}

/** Undefined: use the plan that ships with the game.
 * Only revisions in the developer range (`>= DEVELOPER_STATION_REVISION_BASE`)
 * consult `developer:station`, so a future shipped authored revision can never
 * collide with or be shadowed by a developer-published revision. */
const planDocument = (
  db: unknown,
  ref: StationPlanRef,
): StationPlanDocument | undefined => {
  const canonical = findPublishedStationBlueprint(
    db,
    ref.planId,
    ref.planRevision,
  );
  if (!canonical) return undefined;
  try {
    const plan = parseStationPlanBlueprint(canonical);
    return { plan, furnish: furnishOf(plan) };
  } catch {
    return undefined;
  }
};

export const stationStructureFor = (
  db: unknown,
  ref: StationPlanRef,
): CompiledStation | undefined => {
  const station = hostedStation(ref, (wanted) => planDocument(db, wanted));
  if (station) warmStationBeam(station);
  return station;
};
