/**
 * Maps of star systems in developer mode (#876): drafts of them, and how one becomes the live map.
 * What a map may be is decided by `system-draft.ts` and `system-map.ts` in the rules, for everybody.
 */
import { SenderError } from "spacetimedb/server";
import { type SystemMapDocument } from "@sidereal/content/system-map";
import { readSystemMap } from "@sidereal/sim/system-map";
import {
  editSystemMap,
  plainSystemMap,
  readSystemCommands,
  systemDifference,
  systemStepWords,
} from "@sidereal/sim/system-draft";
import type { Context, DraftBook } from "./developer-drafts";
import { liveSystemMap, putSystemMap } from "./system-map";

const fail = (why: string): never => {
  throw new SenderError(why);
};
const counted = (n: number, one: string, more = one + "s") =>
  n === 1 ? `1 ${one}` : `${n} ${more}`;
/** The live map of a system without the marks of older editors, and its revision. */
export function liveMap(ctx: Context, id: string) {
  if (!ctx.db.worldSystem.id.find(id))
    fail("This star system is not in the world");
  const { documentJson, revision } = liveSystemMap(ctx, id);
  return {
    document: plainSystemMap(JSON.parse(documentJson) as SystemMapDocument),
    revision,
  };
}
const sourceOf = (id: string, revision: bigint) => `${id}@${revision}`;

export const SYSTEM_DRAFTS: DraftBook<SystemMapDocument> = {
  // The rules ran before it was kept.
  parse: (json) => JSON.parse(json) as SystemMapDocument,
  write: (document) => JSON.stringify(document),
  start(ctx, from) {
    if ("design" in from) {
      const { document, revision } = liveMap(ctx, from.design);
      return { document, source: sourceOf(document.id, revision) };
    }
    const document = plainSystemMap(
      readSystemMap(JSON.stringify(from.document) ?? "null"),
    );
    return { document, source: "" };
  },
  edit(_ctx, before, given, again) {
    const commands = readSystemCommands(given),
      { document, undo } = editSystemMap(before, commands, again);
    return {
      ...{ document, commands, undo },
      words: systemStepWords(before, document),
    };
  },
  designs: (ctx) =>
    [...ctx.db.worldSystem.iter()].map(({ id }) => {
      const { document: d } = liveMap(ctx, id);
      return {
        ...{ id, name: d.name, plan: false },
        detail: [
          counted(d.bodies.filter((b) => b.kind !== "star").length, "world"),
          counted(d.fields.length, "asteroid field"),
          counted(d.zones?.length ?? 0, "zone"),
        ].join(" · "),
      };
    }),
  problems: () => [],
};

interface Work {
  readonly ctx: Context;
  readonly operationId: string;
  readonly lines: string[];
  readonly warnings: string[];
  readonly basis: unknown[];
}
const LINES_MOST = 40;
function put(w: Work, next: SystemMapDocument, live = liveMap(w.ctx, next.id)) {
  const { db, sender } = w.ctx,
    lines = systemDifference(live.document, next);
  if (!lines.length) fail("The live map is like this already");
  w.basis.push(next.id, String(live.revision), JSON.stringify(live.document));
  w.lines.push(...lines.slice(0, LINES_MOST));
  if (lines.length > LINES_MOST)
    w.lines.push(`And ${lines.length - LINES_MOST} more changes`);
  const here = [...db.worldAdmission.by_system.filter(next.id)].flatMap((a) => {
    const c = db.character.id.find(a.characterId);
    return c?.connected && !c.owner.isEqual(sender) ? [c.name] : [];
  });
  here.sort();
  w.basis.push(here);
  if (here.length)
    w.warnings.push(
      `${counted(here.length, "player is", "players are")} in this system now and will see it at once: ${here.slice(0, 5).join(", ")}${here.length > 5 ? ` and ${here.length - 5} more` : ""}`,
    );
  return putSystemMap(w.ctx, next, `developer:${w.operationId}`);
}
/** A draft becomes the live map. */
export function goLive(w: Work, draftId: string, revision: number) {
  const { db } = w.ctx,
    draft = db.developerDraft.id.find(draftId);
  if (!draft || draft.kind !== "system" || draft.droppedMicros)
    return fail("That draft is not there any more");
  if (draft.revision !== BigInt(revision))
    fail("Somebody else has changed this draft. Look at it again");
  const next = SYSTEM_DRAFTS.parse(draft.documentJson) as SystemMapDocument,
    live = liveMap(w.ctx, next.id);
  if (draft.source !== sourceOf(next.id, live.revision))
    w.warnings.push(
      "The live map was changed after this draft began. What is in the draft wins, so those changes are lost",
    );
  const now = put(w, next, live);
  // The draft goes on from here.
  db.developerDraft.id.update({
    ...draft,
    source: sourceOf(next.id, now),
  });
  return next.id;
}
/** The map as it was before a change of this tool. */
export function mapBefore(w: Work, operationId: string) {
  const edit =
    w.ctx.db.systemMapEdit.id.find(`developer:${operationId}`) ??
    fail("The map from before is not kept any more");
  put(w, plainSystemMap(JSON.parse(edit.beforeJson) as SystemMapDocument));
  return edit.systemId;
}
