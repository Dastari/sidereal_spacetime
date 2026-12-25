/**
 * Drafts of station plans in developer mode (#876): every step runs through the shared
 * `editStation` rule engine (`stationPlanErrors` + live-referenced ID protection).
 * Publishing writes an immutable `constructionBlueprint` row under workspace
 * `developer:station` and never touches `stationPlanHost` or any live station table.
 */
import { SenderError } from "spacetimedb/server";
import {
  KEYSTONE_PLAN,
  type StationPlan,
} from "@sidereal/content/station-plan";
import { stableStringify } from "@sidereal/sim/layout-geometry";
import {
  canonicalStationPlanJson,
  DEVELOPER_STATION_REVISION_BASE,
  DEVELOPER_STATION_WORKSPACE,
  editStation,
  formatStationRevision,
  parseStationPlanBlueprint,
  parseStationPlanJson,
  readStationCommands,
  STATION_BLUEPRINT_SCHEMA,
  stationPlanHash,
  stationStepWords,
  validateStationDraft,
} from "@sidereal/sim/station-draft";
import { peopleOfPlan, peopleProblems } from "@sidereal/sim/people-draft";
import { dressPlan } from "@sidereal/sim/station-dress";
import { compileStation, furnishOf } from "@sidereal/sim/station-structure";
import { receipt } from "./construction";
import type { Context, DraftBook } from "./developer-drafts";
import { requireDeveloper } from "./developer";
import { stationStructureFor } from "./station-plans";

export { DEVELOPER_STATION_WORKSPACE, STATION_BLUEPRINT_SCHEMA };
export const STATION_BLUEPRINT_PREFIX = "bp:";
export const LIVE_STATION_PREFIX = "station:";
const MAX_PUBLISHED_BLUEPRINTS = 256;

/** Shipped plans that can be worked on. */
export const STATION_PLANS: readonly StationPlan[] = [KEYSTONE_PLAN];

const fail = (why: string): never => {
  throw new SenderError(why);
};

const baselineOf = (planId: string): StationPlan | undefined =>
  STATION_PLANS.find((p) => p.id === planId);
/** The latest published revision of a plan, or the one that ships with the game, and the design
 * that a station draft of it begins with. */
export function newestStationDesign(
  db: Context["db"],
  planId: string,
): { plan: StationPlan; design: string } | undefined {
  let newest:
    { id: string; sourceRevision: bigint; canonical: string } | undefined;
  for (const row of db.constructionBlueprint.by_workspace.filter(
    DEVELOPER_STATION_WORKSPACE,
  ))
    if (
      row.draftId === planId &&
      (!newest || row.sourceRevision > newest.sourceRevision)
    )
      newest = row;
  if (newest)
    return {
      plan: stationPlanFromBlueprint(newest.canonical),
      design: STATION_BLUEPRINT_PREFIX + newest.id,
    };
  const plan = baselineOf(planId);
  return plan && { plan, design: plan.id };
}
export const newestStationPlan = (db: Context["db"], planId: string) =>
  newestStationDesign(db, planId)?.plan;

export function stationPlanFromBlueprint(canonical: string): StationPlan {
  try {
    return parseStationPlanBlueprint(canonical);
  } catch (error) {
    return fail(
      error instanceof Error
        ? error.message
        : "This published blueprint does not contain a station plan",
    );
  }
}

export const STATION_DRAFTS: DraftBook<StationPlan> = {
  parse: parseStationPlanJson,
  write: canonicalStationPlanJson,
  start(ctx, from) {
    if ("design" in from && from.design.startsWith(LIVE_STATION_PREFIX)) {
      requireDeveloper(ctx, "developer.inspect");
      const stationId = from.design.slice(LIVE_STATION_PREFIX.length);
      const host = stationId
        ? ctx.db.stationPlanHost.stationId.find(stationId)
        : undefined;
      if (!host) return fail("That station is not in the world any more");
      const compiled = stationStructureFor(ctx.db, host);
      if (!compiled)
        return fail("This station does not carry a readable station plan");
      return { document: compiled.plan, source: from.design };
    }
    if ("design" in from && from.design.startsWith(STATION_BLUEPRINT_PREFIX)) {
      const bpId = from.design.slice(STATION_BLUEPRINT_PREFIX.length);
      const bp = ctx.db.constructionBlueprint.id.find(bpId);
      if (!bp || bp.workspaceId !== DEVELOPER_STATION_WORKSPACE)
        return fail("The game does not have this published station plan");
      const document = stationPlanFromBlueprint(bp.canonical);
      return { document, source: from.design };
    }
    if ("design" in from) {
      const plan = baselineOf(from.design);
      if (!plan) return fail("The game does not have this station plan");
      return { document: plan, source: from.design };
    }
    const document = dressPlan(
      parseStationPlanJson(JSON.stringify(from.document) ?? "null"),
    );
    const wrong = validateStationDraft(document, baselineOf(document.id))[0];
    if (wrong) return fail(wrong.text);
    return { document, source: "" };
  },
  edit(_ctx, before, given) {
    const commands = readStationCommands(given);
    const done = editStation(before, commands, {
      baseline: baselineOf(before.id) ?? before,
    });
    if (!done.ok) return fail(done.problems.map(({ text }) => text).join("; "));
    return {
      document: done.document,
      commands,
      undo: done.undo,
      words: stationStepWords(before, commands),
    };
  },
  designs(ctx) {
    const published = [
      ...ctx.db.constructionBlueprint.by_workspace.filter(
        DEVELOPER_STATION_WORKSPACE,
      ),
    ]
      .sort((a, b) =>
        a.draftId === b.draftId
          ? a.sourceRevision < b.sourceRevision
            ? 1
            : -1
          : a.draftId.localeCompare(b.draftId),
      )
      .flatMap((bp) => {
        try {
          const plan = stationPlanFromBlueprint(bp.canonical);
          const revNum = Number(bp.sourceRevision);
          const revLabel = formatStationRevision(revNum);
          return [
            {
              id: `${STATION_BLUEPRINT_PREFIX}${bp.id}`,
              name: `${plan.name} (${revLabel})`,
              detail: `${revLabel} · ${plan.rooms.length} rooms · ${plan.wings.length} wing${plan.wings.length === 1 ? "" : "s"}`,
              plan: false,
              published: true,
              revision: revNum,
              designId: bp.draftId,
            },
          ];
        } catch {
          return [];
        }
      });
    const authored = STATION_PLANS.map((p) => ({
      id: p.id,
      name: p.name,
      detail: `rev ${p.revision} · ${p.rooms.length} rooms · ${p.doors.length} doors`,
      plan: false,
      designId: p.id,
    }));
    return [...published, ...authored];
  },
  problems: (_ctx, document) =>
    validateStationDraft(document, baselineOf(document.id)),
  publish(ctx, draft, document, operationId) {
    let designKey = draft.source || document.id;
    if (designKey.startsWith(STATION_BLUEPRINT_PREFIX)) {
      const originBp = ctx.db.constructionBlueprint.id.find(
        designKey.slice(STATION_BLUEPRINT_PREFIX.length),
      );
      designKey = originBp?.draftId || document.id;
    } else if (designKey.startsWith(LIVE_STATION_PREFIX)) {
      designKey = document.id;
    }
    // Who works there is changed in the People room only. A layout that was begun before they
    // changed must not bring the old ones back.
    const people = newestStationPlan(ctx.db, designKey)?.people,
      { people: _old, ...plain } = document,
      plan = { ...plain, ...(people ? { people } : {}) },
      // They have to stand, sit and go round in the new rooms as well.
      lost = peopleProblems(
        peopleOfPlan(plan),
        compileStation(plan, furnishOf(plan)),
      ).find(({ severity }) => severity === "error");
    if (lost) return fail(lost.text);
    return publishStationPlan(ctx, draft, plan, designKey, operationId);
  },
};

/** The next revision of a station plan. It is only written down: no station in the world changes. */
export function publishStationPlan(
  ctx: Context,
  draft: { readonly id: string },
  document: StationPlan,
  designKey: string,
  operationId: string,
): { readonly resultId: string; readonly revision: bigint } {
  const baseline = baselineOf(document.id);
  const errors = validateStationDraft(document, baseline);
  if (errors.length)
    fail(
      `Fix these before publishing: ${errors.map((e) => e.text).join("; ")}`,
    );
  const allPublished = [
    ...ctx.db.constructionBlueprint.by_workspace.filter(
      DEVELOPER_STATION_WORKSPACE,
    ),
  ];
  if (allPublished.length >= MAX_PUBLISHED_BLUEPRINTS)
    fail("Workspace publication limit reached");

  const existing = allPublished.filter((b) => b.draftId === designKey);
  const latest = existing.reduce<(typeof existing)[number] | undefined>(
    (best, row) =>
      !best || row.sourceRevision > best.sourceRevision ? row : best,
    undefined,
  );

  const contentHash = stationPlanHash(document);
  if (latest && latest.sha256 === contentHash)
    fail(
      `No changes since published revision ${latest.sourceRevision}; edit the draft first`,
    );
  if (!latest && baseline && stationPlanHash(baseline) === contentHash)
    fail(
      `No changes since authored revision ${baseline.revision}; edit the draft first`,
    );

  if (baseline && baseline.revision >= DEVELOPER_STATION_REVISION_BASE) {
    fail(
      `Shipped station revision ${baseline.revision} overlaps the developer revision range`,
    );
  }
  const devFloor = BigInt(DEVELOPER_STATION_REVISION_BASE);
  const latestRev = latest ? latest.sourceRevision : devFloor;
  const nextRevision = (latestRev > devFloor ? latestRev : devFloor) + 1n;

  const baseRevision = document.baseRevision ?? baseline?.revision ?? 1;
  const publishedPlan: StationPlan = {
    ...document,
    revision: Number(nextRevision),
    baseRevision,
  };
  const canonical = stableStringify({
    schema: STATION_BLUEPRINT_SCHEMA,
    baseRevision,
    plan: publishedPlan,
  });
  const blueprintId = ctx.newUuidV4().toString();
  ctx.db.constructionBlueprint.insert({
    id: blueprintId,
    workspaceId: DEVELOPER_STATION_WORKSPACE,
    draftId: designKey,
    sourceRevision: nextRevision,
    canonical,
    sha256: contentHash,
    readinessJson: JSON.stringify({ ready: true }),
    publishedBy: ctx.sender,
  });
  const receiptKey = `${ctx.sender.toHexString()}:${operationId}`;
  if (!ctx.db.constructionReceipt.id.find(receiptKey)) {
    receipt(
      ctx,
      receiptKey,
      JSON.stringify({
        kind: "developer-station-publish",
        workspaceId: DEVELOPER_STATION_WORKSPACE,
        draftId: draft.id,
        designKey,
        revision: nextRevision.toString(),
      }),
      blueprintId,
      nextRevision,
    );
  }
  return { resultId: blueprintId, revision: nextRevision };
}
