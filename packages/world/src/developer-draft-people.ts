/**
 * Drafts of the people of a station in developer mode (#876, #877). Uses the shared draft store
 * (`developer-drafts.ts`). Publishing writes the next revision of the station plan with these people
 * and the newest published layout; no station in the world changes. To bring it there is the separate
 * station design change in `developer-live.ts`.
 */
import {
  STATION_PLANS,
  type StationPlan,
} from "@sidereal/content/station-plan";
import { stationPeople } from "@sidereal/content/station-posts";
import type { DraftDesign } from "@sidereal/sim/developer-draft";
import {
  editPeopleDocument,
  peopleDifference,
  peopleForPlan,
  peopleOfPlan,
  peopleProblems,
  peopleStepWords,
  plainPeopleDocument,
  readPeopleCommands,
  validatePeopleDocument,
  type StationPeopleDocument,
} from "@sidereal/sim/people-draft";
import { formatStationRevision } from "@sidereal/sim/station-draft";
import {
  hostedStation,
  pinnedStationPlan,
} from "@sidereal/sim/station-structure";
import {
  newestStationDesign,
  newestStationPlan,
  publishStationPlan,
} from "./developer-draft-station";
import type { Context, DraftBook } from "./developer-drafts";
import { peopleInStories } from "./rules/definitions";

function planOf(ctx: Context, planId: string): StationPlan {
  const plan = newestStationPlan(ctx.db, planId);
  if (!plan) throw new Error("There is no such station plan");
  return plan;
}
/** Where the people stand is checked on the newest published layout. */
function stationOf(ctx: Context, planId: string) {
  const plan = planOf(ctx, planId),
    station = hostedStation(
      {
        stationId: "developer:people",
        planId,
        planRevision: plan.revision,
      },
      () => ({
        plan,
        furnish: pinnedStationPlan(planId, plan.baseRevision ?? plan.revision)
          ?.furnish,
      }),
    );
  if (!station) throw new Error("This station plan cannot be built");
  return station;
}

export const PEOPLE_DRAFTS: DraftBook<StationPeopleDocument> = {
  parse: (json) => plainPeopleDocument(JSON.parse(json)),
  write: (doc) => JSON.stringify(doc),
  start(ctx, from) {
    if ("design" in from)
      return {
        document: peopleOfPlan(planOf(ctx, from.design)),
        source: from.design,
      };
    const document = plainPeopleDocument(from.document);
    validatePeopleDocument(document, stationOf(ctx, document.planId));
    return { document, source: "" };
  },
  edit(ctx, before, raw, _again) {
    const commands = readPeopleCommands(raw, before.planId),
      { document, undo } = editPeopleDocument(
        before,
        commands,
        stationOf(ctx, before.planId),
      );
    return {
      document,
      commands,
      undo,
      words: peopleStepWords(before, document),
    };
  },
  designs: (ctx): DraftDesign[] =>
    STATION_PLANS.map(({ id }) => {
      const plan = planOf(ctx, id);
      return {
        id,
        // The layout that they stand in.
        designId: newestStationDesign(ctx.db, id)!.design,
        name: plan.name,
        detail: `${stationPeople(plan).posts.length} posts · ${formatStationRevision(plan.revision)}`,
        plan: false,
        revision: plan.revision,
      };
    }),
  problems: (ctx, doc) =>
    peopleProblems(doc, stationOf(ctx, doc.planId), peopleInStories(ctx)),
  publish(ctx, draft, doc, operationId) {
    const plan = planOf(ctx, doc.planId),
      wrong = peopleProblems(
        doc,
        stationOf(ctx, doc.planId),
        peopleInStories(ctx),
      ).filter(({ severity }) => severity === "error");
    if (wrong.length)
      throw new Error(
        `Fix these before publishing: ${wrong.map(({ text }) => text).join("; ")}`,
      );
    if (!peopleDifference(peopleOfPlan(plan), doc).length)
      throw new Error(
        `The people are the same as in ${formatStationRevision(plan.revision)}`,
      );
    return publishStationPlan(
      ctx,
      draft,
      { ...plan, people: peopleForPlan(doc) },
      plan.id,
      operationId,
    );
  },
};
