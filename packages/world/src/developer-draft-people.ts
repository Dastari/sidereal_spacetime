/**
 * Drafts of station people (posts) in developer mode (#876, #877).
 * Uses the shared draft store (`developer-drafts.ts`) with full validation
 * against the compiled station plan and reversible steps.
 */
import {
  KEYSTONE_PLAN,
  type StationPlan,
} from "@sidereal/content/station-plan";
import { STATION_POSTS } from "@sidereal/content/station-posts";
import type { DraftDesign, DraftProblem } from "@sidereal/sim/developer-draft";
import {
  editPeopleDocument,
  peopleStepWords,
  plainPeopleDocument,
  readPeopleCommands,
  validatePeopleDocument,
  type StationPeopleDocument,
} from "@sidereal/sim/people-draft";
import { stationPostPlace } from "@sidereal/sim/station-posts";
import { stationStructure } from "@sidereal/sim/station-structure";
import type { DraftBook } from "./developer-drafts";

const PLANS: readonly StationPlan[] = [KEYSTONE_PLAN];
const planOf = (id: string) => PLANS.find((p) => p.id === id);
const compiledOf = (id: string) => {
  const plan = planOf(id);
  return plan ? stationStructure(plan.id, plan.revision) : undefined;
};

function livePeopleDoc(planId: string): StationPeopleDocument {
  const plan = planOf(planId);
  if (!plan) throw new Error("There is no such station plan");
  return plainPeopleDocument({
    version: 1,
    planId: plan.id,
    name: plan.name,
    posts: STATION_POSTS.filter((p) => p.planId === plan.id),
  });
}

export const PEOPLE_DRAFTS: DraftBook<StationPeopleDocument> = {
  parse: (json) => plainPeopleDocument(JSON.parse(json)),
  write: (doc) => JSON.stringify(doc),
  start(_ctx, from) {
    if ("design" in from)
      return { document: livePeopleDoc(from.design), source: from.design };
    const document = plainPeopleDocument(from.document);
    const station = compiledOf(document.planId);
    if (!station) throw new Error("There is no such station plan");
    validatePeopleDocument(document, station);
    return { document, source: "" };
  },
  edit(_ctx, before, raw, _again) {
    const station = compiledOf(before.planId);
    const commands = readPeopleCommands(raw, before.planId);
    const { document, undo } = editPeopleDocument(before, commands, station);
    return {
      document,
      commands,
      undo,
      words: peopleStepWords(before, document),
    };
  },
  designs(): DraftDesign[] {
    return PLANS.map((plan) => {
      const count = STATION_POSTS.filter((p) => p.planId === plan.id).length;
      return {
        id: plan.id,
        name: plan.name,
        detail: `${count} posts`,
        plan: false,
      };
    });
  },
  problems(_ctx, doc): DraftProblem[] {
    const station = compiledOf(doc.planId);
    const out: DraftProblem[] = [];
    if (!station)
      return [
        { code: "unknown-plan", text: `Unknown station plan ${doc.planId}` },
      ];
    for (const post of doc.posts) {
      if (!stationPostPlace(station, post))
        out.push({
          code: "bad-place",
          piece: post.id,
          text: `${post.role} has no valid place on ${doc.name}`,
        });
      if (post.mate) {
        const mate = doc.posts.find((p) => p.id === post.mate);
        if (!mate)
          out.push({
            code: "missing-mate",
            piece: post.id,
            text: `${post.role}'s mate (${post.mate}) is missing`,
          });
        else if (mate.mate !== post.id)
          out.push({
            code: "one-way-mate",
            piece: post.id,
            text: `${post.role} chats with ${mate.role}, who does not name them back`,
          });
      }
    }
    return out;
  },
};
