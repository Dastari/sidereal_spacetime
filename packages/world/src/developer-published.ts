/**
 * What was published in developer mode, for the list of changes (#876): layouts, people, ships and
 * definitions. Nothing in the world changes by it, so it is opened from there and not taken back.
 */
import { DEFINITION_KIND_SPECS } from "@sidereal/sim/content-definitions";
import type { DeveloperDone } from "@sidereal/sim/developer-change";
import { readableKinds } from "./content-definitions";
import type { Context } from "./developer-drafts";
import { archiveJson } from "./ship-operator";

const KIND = "developer-publish";
type Db = Context["db"];
type Draft = NonNullable<ReturnType<Db["developerDraft"]["id"]["find"]>>;
interface Published {
  readonly draft: string;
  readonly kind: string;
  readonly lines: readonly string[];
}
/** So many steps of a draft are named; the rest is counted. */
const STEPS_NAMED = 4;

const published = (db: Db) =>
  [...db.shipOperatorOperation.iter()].filter(({ kind }) => kind === KIND);
const read = (row: { summaryJson: string }) =>
  JSON.parse(row.summaryJson) as Published;

/** Writes down that a draft was published, and which steps are new in it. */
export function notePublished(
  ctx: Context,
  draft: Draft,
  operationId: string,
  resultId: string,
) {
  const { db } = ctx,
    since = published(db)
      .filter((row) => read(row).draft === draft.id)
      .reduce((t, r) => (r.createdMicros > t ? r.createdMicros : t), 0n),
    steps = [...db.developerDraftStep.by_draft.filter(draft.id)]
      .filter((s) => !s.undone && s.micros > since)
      .sort((a, b) => a.n - b.n)
      .map((s) => s.words),
    more = steps.length - STEPS_NAMED;
  const summary: Published = {
    ...{ draft: draft.id, kind: draft.kind },
    lines: [
      `${draft.name} was published`,
      ...steps.slice(0, STEPS_NAMED),
      ...(more > 0 ? [`And ${more} more step${more === 1 ? "" : "s"}`] : []),
    ],
  };
  db.shipOperatorOperation.insert({
    operationId,
    principal: ctx.sender,
    kind: KIND,
    request: archiveJson({ draftId: draft.id, resultId }),
    summaryJson: archiveJson(summary),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/** The newest `most` of them, newest first. */
export function publishedChanges(ctx: Context, most: number): DeveloperDone[] {
  const { db } = ctx,
    kinds = new Set<string>(readableKinds(ctx)),
    newest = (a: { at: bigint }, b: { at: bigint }) => (a.at < b.at ? 1 : -1),
    rows = [
      ...published(db).map((row) => ({
        at: row.createdMicros,
        who: row.principal,
        operationId: row.operationId,
        what: () => {
          const { draft: id, kind, lines } = read(row);
          return { id, kind, lines };
        },
      })),
      // Only what somebody made here; the ones that ship with the game are not a change.
      ...[...db.contentDefinition.iter()]
        .filter((d) => d.source === "studio" && kinds.has(d.kind))
        .map((d) => ({
          at: d.publishedMicros,
          who: d.publishedBy,
          operationId: `definition:${d.definitionRef}`,
          what: () => {
            const { name } = JSON.parse(d.payloadJson) as { name?: unknown },
              called = typeof name === "string" && name ? name : d.definitionId,
              { label } =
                DEFINITION_KIND_SPECS[
                  d.kind as keyof typeof DEFINITION_KIND_SPECS
                ];
            return {
              ...{ id: d.definitionId, kind: d.kind },
              lines: [
                `${called} (${label}): revision ${d.revision} was published`,
              ],
            };
          },
        })),
    ];
  return rows
    .sort(newest)
    .slice(0, most)
    .map(({ at, who, operationId, what }) => ({
      ...{ operationId, micros: String(at), ...what() },
      by: [...db.character.by_owner.filter(who)][0]?.name ?? "",
      ...{ mine: who.isEqual(ctx.sender), undone: false, published: true },
    }));
}
