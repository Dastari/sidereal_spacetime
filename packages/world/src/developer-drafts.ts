/**
 * Drafts in developer mode (#876): designs to work on, with every step, undo and redo. A draft touches
 * nothing in the world. What a draft is about, and which steps its rules allow, is in its book.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import type world from "./index";
import {
  DRAFT_STEPS,
  DRAFTS_KEPT,
  DRAFTS_MOST,
  isDraftKind,
  LIVE_DRAFT,
  readDraftChange,
  type DraftDesign,
  type DraftDetail,
  type DraftKind,
  type DraftList,
  type DraftProblem,
  type DraftRow,
} from "@sidereal/sim/developer-draft";
import { requireDeveloper } from "./developer";
import { PEOPLE_DRAFTS } from "./developer-draft-people";
import { STATION_DRAFTS } from "./developer-draft-station";
import { SYSTEM_DRAFTS } from "./developer-draft-system";
import { VESSEL_DRAFTS } from "./developer-draft-vessel";
import { notePublished } from "./developer-published";
import { requireOperationId } from "./ship-operator";

export type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Draft = NonNullable<ReturnType<Db["developerDraft"]["id"]["find"]>>;

/** What the store asks of a kind of thing that is designed. Whatever does not fit is thrown. */
export interface DraftBook<Document> {
  parse(json: string): Document;
  write(document: Document): string;
  start(
    ctx: Context,
    from: { design: string } | { document: unknown },
  ): { document: Document; source: string };
  /** `again`: it was checked before and is only taken back or brought again. */
  edit(
    ctx: Context,
    before: Document,
    commands: unknown,
    again: boolean,
  ): {
    document: Document;
    commands: readonly unknown[];
    undo: readonly unknown[];
    words: string;
  };
  designs(ctx: Context): DraftDesign[];
  problems(ctx: Context, document: Document): DraftProblem[];
  /** Optional: publishes an immutable blueprint/design revision. Must never mutate live entities. */
  publish?(
    ctx: Context,
    draft: Draft,
    document: Document,
    operationId: string,
  ): { readonly resultId: string; readonly revision: bigint };
}
const BOOKS: Readonly<Record<DraftKind, DraftBook<unknown>>> = {
  vessel: VESSEL_DRAFTS as DraftBook<unknown>,
  station: STATION_DRAFTS as DraftBook<unknown>,
  system: SYSTEM_DRAFTS as DraftBook<unknown>,
  people: PEOPLE_DRAFTS as DraftBook<unknown>,
};
const DRAFT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const fail = (why: string): never => {
  throw new SenderError(why);
};
const kindOf = (kind: string): DraftKind =>
  isDraftKind(kind) ? kind : fail("Unknown kind of draft");
const stepsOf = (db: Db, id: string) =>
  [...db.developerDraftStep.by_draft.filter(id)].sort((a, b) => a.n - b.n);
const nameOf = (db: Db, owner: Identity) =>
  [...db.character.by_owner.filter(owner)][0]?.name ?? "";
/** The reasons of the shared rules are written for people; pass them on. */
const said = <T>(body: () => T): T => {
  try {
    return body();
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Invalid change");
  }
};

/** One step on a draft. Asked twice with the same operation ID, it is done once. */
export function developerDraftChange(
  ctx: Context,
  args: {
    draftId: string;
    operationId: string;
    /** The revision the client saw; 0 for a new draft. */
    expectedRevision: bigint;
    changeJson: string;
  },
) {
  requireDeveloper(ctx, "developer.design");
  requireOperationId(args.operationId);
  if (!DRAFT_ID.test(args.draftId)) fail("Invalid draft ID");
  const { db } = ctx,
    change = readDraftChange(args.changeJson),
    now = ctx.timestamp.microsSinceUnixEpoch,
    prior = db.developerDraft.id.find(args.draftId);
  if ("wrong" in change) return fail(change.wrong);
  if (
    prior?.operationId === args.operationId &&
    prior.updatedBy.isEqual(ctx.sender)
  )
    return;
  if ((prior?.revision ?? 0n) !== args.expectedRevision)
    fail("Somebody else has changed this draft. Look at it again");
  const stamp = {
    operationId: args.operationId,
    updatedBy: ctx.sender,
    updatedMicros: now,
  };
  if (change.do === "open") {
    if (prior) return fail("This draft exists already");
    let open = 0,
      all = 0;
    for (const { droppedMicros } of db.developerDraft.iter()) {
      all++;
      if (!droppedMicros) open++;
    }
    if (all >= DRAFTS_KEPT)
      fail("The store of drafts is full. The operator has to clear it");
    if (open >= DRAFTS_MOST)
      fail(`There are ${DRAFTS_MOST} drafts already. Remove one first`);
    const book = BOOKS[change.kind],
      { document, source } = said(() => book.start(ctx, change));
    db.developerDraft.insert({
      ...{ id: args.draftId, kind: change.kind, name: change.name },
      ...{ revision: 1n, source, documentJson: book.write(document) },
      ...{ createdBy: ctx.sender, createdMicros: now, droppedMicros: 0n },
      ...stamp,
    });
    return;
  }
  if (!prior) return fail("That draft is not there any more");
  const write = (next: Partial<Draft>) =>
    db.developerDraft.id.update({
      ...prior,
      ...next,
      ...stamp,
      revision: prior.revision + 1n,
    });
  if (change.do === "bring") return void write({ droppedMicros: 0n });
  if (prior.droppedMicros)
    return fail("This draft was removed. Bring it back first");
  if (change.do === "drop") return void write({ droppedMicros: now });
  if (change.do === "rename") return void write({ name: change.name });
  if (change.do === "publish") {
    const book = BOOKS[kindOf(prior.kind)];
    if (!book.publish)
      return fail("This kind of draft cannot be published yet");
    const { resultId } = said(() =>
      book.publish!(
        ctx,
        prior,
        book.parse(prior.documentJson),
        args.operationId,
      ),
    );
    notePublished(ctx, prior, args.operationId, resultId);
    write({});
    return;
  }

  const steps = stepsOf(db, prior.id),
    book = BOOKS[kindOf(prior.kind)],
    run = (commands: unknown, again: boolean) => {
      const done = said(() =>
        book.edit(ctx, book.parse(prior.documentJson), commands, again),
      );
      write({ documentJson: book.write(done.document) });
      return done;
    };
  if (change.do === "undo") {
    const step =
      steps.filter((s) => !s.undone).at(-1) ?? fail("There is nothing to undo");
    run(JSON.parse(step.undoJson), true);
    db.developerDraftStep.id.update({ ...step, undone: true });
    return;
  }
  if (change.do === "redo") {
    const step =
        steps.find((s) => s.undone) ?? fail("There is nothing to redo"),
      { undo } = run(JSON.parse(step.commandsJson), true);
    db.developerDraftStep.id.update({
      ...step,
      ...{ undone: false, undoJson: JSON.stringify(undo) },
    });
    return;
  }
  const { commands, undo, words } = run(change.commands, false),
    // Something new after an undo ends the way forward, as in every editor.
    kept = steps.filter((s) => !s.undone),
    n = (kept.at(-1)?.n ?? 0) + 1;
  for (const s of steps)
    if (s.undone || s.n <= n - DRAFT_STEPS)
      db.developerDraftStep.id.delete(s.id);
  db.developerDraftStep.insert({
    ...{ id: `${prior.id}:${n}`, draftId: prior.id, n },
    ...{ operationId: args.operationId, principal: ctx.sender, micros: now },
    words,
    commandsJson: JSON.stringify(commands),
    undoJson: JSON.stringify(undo),
    undone: false,
  });
}

const rowOf = (db: Db, d: Draft): DraftRow => ({
  ...{ id: d.id, kind: kindOf(d.kind), name: d.name, from: d.source },
  revision: String(d.revision),
  by: nameOf(db, d.updatedBy),
  micros: String(d.updatedMicros),
  dropped: !!d.droppedMicros,
});
/** All drafts of a kind, the newest work first, and what a new one can begin with. */
export function developerDrafts(ctx: Context, args: { kind: string }): string {
  requireDeveloper(ctx, "developer.design");
  const kind = kindOf(args.kind);
  return JSON.stringify({
    drafts: [...ctx.db.developerDraft.iter()]
      .filter((d) => d.kind === kind)
      .sort((a, b) => (a.updatedMicros < b.updatedMicros ? 1 : -1))
      .map((d) => rowOf(ctx.db, d)),
    designs: BOOKS[kind].designs(ctx),
  } satisfies DraftList);
}
/** One draft with its document, which is also what an export writes; or what the game has now. */
export function developerDraft(ctx: Context, args: { id: string }): string {
  requireDeveloper(ctx, "developer.design");
  const live = args.id.startsWith(LIVE_DRAFT) && args.id.split(":");
  if (live) {
    const kind = kindOf(live[1]!),
      design = live.slice(2).join(":"),
      { document, source } = said(() => BOOKS[kind].start(ctx, { design }));
    return JSON.stringify({
      ...{ id: args.id, kind, name: design, from: source, revision: "0" },
      ...{ by: "", micros: "0", dropped: false },
      ...{ document, steps: [], problems: [] },
    } satisfies DraftDetail);
  }
  const { db } = ctx,
    draft =
      db.developerDraft.id.find(args.id) ??
      fail("That draft is not there any more"),
    book = BOOKS[kindOf(draft.kind)],
    document = book.parse(draft.documentJson);
  return JSON.stringify({
    ...rowOf(db, draft),
    document,
    steps: stepsOf(db, draft.id).map((s) => ({
      ...{ n: s.n, words: s.words, undone: s.undone },
      by: nameOf(db, s.principal),
      micros: String(s.micros),
    })),
    problems: book.problems(ctx, document),
  } satisfies DraftDetail);
}
