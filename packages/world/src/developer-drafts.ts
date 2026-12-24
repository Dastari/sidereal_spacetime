/**
 * Drafts of vessels in developer mode (#876). Every step runs the shared editor core on the server,
 * so a draft is never a design the rules would not allow, whatever a client sends. A draft touches
 * nothing in the world.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import type world from "./index";
import { HULL_ACCESS_SOURCE } from "@sidereal/content/hull-access-profile";
import {
  EDITABLE_PREFAB_SHIPS,
  SHIP_PLANS,
  WATCH_SHIPS,
} from "@sidereal/content/prefabs";
import {
  canonicalShipPrefabJson,
  parseShipPrefabJson,
  validateShipPrefabDraft,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  VESSEL_DRAFT_STEPS,
  VESSEL_DRAFTS_KEPT,
  VESSEL_DRAFTS_MOST,
  readVesselDraftChange,
  vesselStepWords,
  type VesselDraftDetail,
  type VesselDraftList,
  type VesselDraftRow,
} from "@sidereal/sim/vessel-draft";
import {
  DEVELOPER_PROFILE,
  editVessel,
  type VesselCommand,
} from "@sidereal/sim/vessel-edit";
import { currentComponentCatalog } from "./component-catalog";
import { requireDeveloper } from "./developer";
import { requireOperationId } from "./ship-operator";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Draft = NonNullable<ReturnType<Db["vesselDraft"]["id"]["find"]>>;
const DRAFT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** What a draft can begin with: every design with an inside of its own, and the plans that are not
 * issued yet. */
const DESIGNS: readonly ShipPrefabDocumentV1[] = [
  ...EDITABLE_PREFAB_SHIPS.filter((p) => p !== HULL_ACCESS_SOURCE),
  ...WATCH_SHIPS,
  ...SHIP_PLANS,
];

const fail = (why: string): never => {
  throw new SenderError(why);
};
const stepsOf = (db: Db, id: string) =>
  [...db.vesselDraftStep.by_draft.filter(id)].sort((a, b) => a.n - b.n);
const nameOf = (db: Db, owner: Identity) =>
  [...db.character.by_owner.filter(owner)][0]?.name ?? "";

function startOf(
  ctx: Context,
  from: { design: string } | { document: ShipPrefabDocumentV1 },
) {
  const document =
    "document" in from
      ? from.document
      : (DESIGNS.find(({ id }) => id === from.design) ??
        fail("The game does not have this ship design"));
  if (document.authoredGameplay)
    fail(`The inside of ${document.name} is fixed. Choose another design`);
  const wrong = validateShipPrefabDraft(
    document,
    currentComponentCatalog(ctx),
  ).find(({ severity }) => severity === "error");
  // A design of the game may have an old fault. A file has to be right.
  if (wrong && "document" in from) fail(wrong.message);
  return document;
}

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
    change = readVesselDraftChange(args.changeJson),
    now = ctx.timestamp.microsSinceUnixEpoch,
    prior = db.vesselDraft.id.find(args.draftId);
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
    for (const { droppedMicros } of db.vesselDraft.iter()) {
      all++;
      if (!droppedMicros) open++;
    }
    if (all >= VESSEL_DRAFTS_KEPT)
      fail("The store of drafts is full. The operator has to clear it");
    if (open >= VESSEL_DRAFTS_MOST)
      fail(`There are ${VESSEL_DRAFTS_MOST} drafts already. Remove one first`);
    const document = startOf(ctx, change);
    db.vesselDraft.insert({
      ...{ id: args.draftId, name: change.name, revision: 1n },
      source: "design" in change ? change.design : "",
      documentJson: canonicalShipPrefabJson(document),
      ...{ createdBy: ctx.sender, createdMicros: now, droppedMicros: 0n },
      ...stamp,
    });
    return;
  }
  if (!prior) return fail("That draft is not there any more");
  const write = (next: Partial<Draft>) =>
    db.vesselDraft.id.update({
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

  const steps = stepsOf(db, prior.id),
    before = parseShipPrefabJson(prior.documentJson),
    catalog = currentComponentCatalog(ctx),
    run = (commands: readonly VesselCommand[]) => {
      const done = editVessel(before, commands, {
        catalog,
        profile: DEVELOPER_PROFILE,
      });
      if (!done.ok)
        return fail(done.problems.map(({ text }) => text).join("; "));
      write({ documentJson: canonicalShipPrefabJson(done.document) });
      return done;
    };
  if (change.do === "undo") {
    const step =
      steps.filter((s) => !s.undone).at(-1) ?? fail("There is nothing to undo");
    run(JSON.parse(step.undoJson) as VesselCommand[]);
    db.vesselDraftStep.id.update({ ...step, undone: true });
    return;
  }
  if (change.do === "redo") {
    const step =
        steps.find((s) => s.undone) ?? fail("There is nothing to redo"),
      { undo } = run(JSON.parse(step.commandsJson) as VesselCommand[]);
    db.vesselDraftStep.id.update({
      ...step,
      ...{ undone: false, undoJson: JSON.stringify(undo) },
    });
    return;
  }
  const { undo } = run(change.commands),
    // Something new after an undo ends the way forward, as in every editor.
    kept = steps.filter((s) => !s.undone),
    n = (kept.at(-1)?.n ?? 0) + 1;
  for (const s of steps)
    if (s.undone || s.n <= n - VESSEL_DRAFT_STEPS)
      db.vesselDraftStep.id.delete(s.id);
  db.vesselDraftStep.insert({
    ...{ id: `${prior.id}:${n}`, draftId: prior.id, n },
    ...{ operationId: args.operationId, principal: ctx.sender, micros: now },
    words: vesselStepWords(before, change.commands, catalog),
    commandsJson: JSON.stringify(change.commands),
    undoJson: JSON.stringify(undo),
    undone: false,
  });
}

const rowOf = (db: Db, d: Draft): VesselDraftRow => ({
  ...{ id: d.id, name: d.name, from: d.source },
  revision: String(d.revision),
  by: nameOf(db, d.updatedBy),
  micros: String(d.updatedMicros),
  dropped: !!d.droppedMicros,
});
/** All drafts, the newest work first, and what a new one can begin with. */
export function developerDrafts(ctx: Context): string {
  requireDeveloper(ctx, "developer.design");
  return JSON.stringify({
    drafts: [...ctx.db.vesselDraft.iter()]
      .sort((a, b) => (a.updatedMicros < b.updatedMicros ? 1 : -1))
      .map((d) => rowOf(ctx.db, d)),
    designs: DESIGNS.map((p) => ({
      ...{ id: p.id, name: p.name },
      detail: `${p.role} · size ${p.sizeClass}`,
      plan: SHIP_PLANS.includes(p),
    })),
  } satisfies VesselDraftList);
}
/** One draft with its design, which is also what an export writes. */
export function developerDraft(ctx: Context, args: { id: string }): string {
  requireDeveloper(ctx, "developer.design");
  const { db } = ctx,
    draft =
      db.vesselDraft.id.find(args.id) ??
      fail("That draft is not there any more"),
    document = parseShipPrefabJson(draft.documentJson);
  return JSON.stringify({
    ...rowOf(db, draft),
    document,
    steps: stepsOf(db, draft.id).map((s) => ({
      ...{ n: s.n, words: s.words, undone: s.undone },
      by: nameOf(db, s.principal),
      micros: String(s.micros),
    })),
    problems: validateShipPrefabDraft(
      document,
      currentComponentCatalog(ctx),
    ).map((i) => ({
      ...{ code: i.code, text: i.message },
      ...("id" in i.ref ? { piece: i.ref.id } : {}),
    })),
  } satisfies VesselDraftDetail);
}
