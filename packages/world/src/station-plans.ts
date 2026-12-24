/**
 * The one place where the server turns a hosted station into its compiled plan.
 * Checks published developer station plan revisions in `constructionBlueprint`
 * (`developer:station`) first and falls back to the plans shipped with the game.
 */
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  hostedStation,
  type CompiledStation,
  type StationPlanDocument,
  type StationPlanRef,
} from "@sidereal/sim/station-structure";
import {
  DEVELOPER_STATION_WORKSPACE,
  isDeveloperStationRevision,
  parseStationPlanBlueprint,
} from "@sidereal/sim/station-draft";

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

/** Undefined: use the plan that ships with the game.
 * Only revisions in the developer range (`>= DEVELOPER_STATION_REVISION_BASE`)
 * consult `developer:station`, so a future shipped authored revision can never
 * collide with or be shadowed by a developer-published revision. */
const planDocument = (
  db: unknown,
  ref: StationPlanRef,
): StationPlanDocument | undefined => {
  if (!isDeveloperStationRevision(ref.planRevision)) return undefined;
  const byWs = (db as BlueprintLookupDb | undefined)?.constructionBlueprint
    ?.by_workspace;
  if (!byWs) return undefined;
  const wantedRev = BigInt(ref.planRevision);
  for (const bp of byWs.filter(DEVELOPER_STATION_WORKSPACE)) {
    if (bp.draftId === ref.planId && bp.sourceRevision === wantedRev) {
      try {
        const plan = parseStationPlanBlueprint(bp.canonical);
        return {
          plan,
          furnish:
            ref.planId === KEYSTONE_PLAN.id ? KEYSTONE_FURNISH : undefined,
        };
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
};

export const stationStructureFor = (
  db: unknown,
  ref: StationPlanRef,
): CompiledStation | undefined =>
  hostedStation(ref, (wanted) => planDocument(db, wanted));
