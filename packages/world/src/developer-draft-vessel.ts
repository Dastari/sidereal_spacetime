/** Drafts of vessels in developer mode (#876): what the draft store does with them. Every step runs
 * the shared editor core, so a draft is never a design that the rules would not allow. Publishing
 * writes an immutable `constructionBlueprint` revision using the existing prefab construction
 * format and never touches live ships. */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { SHIP_PLANS, WREN_PLAN } from "@sidereal/content/prefabs";
import {
  canonicalShipPrefabJson,
  parseShipPrefabJson,
  validateShipPrefabDraft,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { compileConstruction } from "@sidereal/sim/construction-transactions";
import {
  isPrefabConstruction,
  prefabConstructionDocument,
} from "@sidereal/sim/prefab-construction";
import { assertPrefabSizeClass } from "@sidereal/sim/prefab-size-class";
import {
  describeVessel,
  readAboutCommand,
  vesselStepWords,
} from "@sidereal/sim/vessel-draft";
import {
  editFittings,
  readFittingCommand,
} from "@sidereal/sim/vessel-fittings";
import { editDesignLines, readLineCommand } from "@sidereal/sim/vessel-lines";
import {
  DEVELOPER_PROFILE,
  editVessel,
  readVesselCommands,
} from "@sidereal/sim/vessel-edit";
import { currentComponentCatalog } from "./component-catalog";
import { receipt } from "./construction";
import { requireDeveloper } from "./developer";
import type { DraftBook } from "./developer-drafts";

export const DEVELOPER_VESSEL_WORKSPACE = "developer:vessel";
export const VESSEL_BLUEPRINT_PREFIX = "bp:";
export const LIVE_SHIP_PREFIX = "ship:";
const MAX_PUBLISHED_BLUEPRINTS = 256;

/** What a draft can begin with: the ships of today. A design made from an earlier plan would bring
 * its old walls back into the world (#509). */
const DESIGNS: readonly ShipPrefabDocumentV1[] = [WREN_PLAN, ...SHIP_PLANS];

const fail = (why: string): never => {
  throw new SenderError(why);
};

export function prefabFromBlueprint(canonical: string): ShipPrefabDocumentV1 {
  const parsed = JSON.parse(canonical) as {
    prefab?: { document?: unknown };
  } | null;
  if (!parsed?.prefab?.document)
    return fail("This published blueprint does not contain a ship design");
  return parseShipPrefabJson(JSON.stringify(parsed.prefab.document));
}

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
/** The design as it stands in the canonical text of a blueprint and in every ship built from it. */
const designText = (canonical: string) =>
  canonical.slice(
    canonical.indexOf('"document":'),
    canonical.lastIndexOf(',"revision":'),
  );

/** The revision published by a developer that this ship has, or nothing for a plan of the game. */
export function publishedDesignAboard(db: Db, shipId: string) {
  const published = [
    ...(db.constructionBlueprint?.by_workspace.filter(
      DEVELOPER_VESSEL_WORKSPACE,
    ) ?? []),
  ];
  if (!published.length) return;
  const ship = db.constructionInstance.id.find(shipId),
    row =
      ship &&
      published.find(
        (b) =>
          b.sha256 === ship.blueprintSha256 ||
          ship.documentJson.includes(designText(b.canonical)),
      );
  return (
    row && {
      name: prefabFromBlueprint(row.canonical).name,
      revision: Number(row.sourceRevision),
    }
  );
}

export const VESSEL_DRAFTS: DraftBook<ShipPrefabDocumentV1> = {
  parse: parseShipPrefabJson,
  write: canonicalShipPrefabJson,
  start(ctx, from) {
    if ("design" in from && from.design.startsWith(LIVE_SHIP_PREFIX)) {
      requireDeveloper(ctx, "developer.inspect");
      const shipId = from.design.slice(LIVE_SHIP_PREFIX.length);
      const ship = shipId ? ctx.db.ship.id.find(shipId) : undefined;
      const instance = ship
        ? ctx.db.constructionInstance.id.find(shipId)
        : undefined;
      if (!ship || !instance)
        return fail("That ship is not in the world any more");
      let raw: unknown;
      try {
        raw = JSON.parse(instance.documentJson);
      } catch {
        return fail("This ship does not carry a readable design");
      }
      if (!isPrefabConstruction(raw))
        return fail("This ship does not carry an editable prefab design");
      const document = parseShipPrefabJson(JSON.stringify(raw.prefab.document));
      if (document.authoredGameplay)
        fail(`The inside of ${document.name} is fixed. Choose another design`);
      return { document, source: from.design };
    }
    if ("design" in from && from.design.startsWith(VESSEL_BLUEPRINT_PREFIX)) {
      const bpId = from.design.slice(VESSEL_BLUEPRINT_PREFIX.length);
      const bp = ctx.db.constructionBlueprint.id.find(bpId);
      if (!bp || bp.workspaceId !== DEVELOPER_VESSEL_WORKSPACE)
        return fail("The game does not have this published ship design");
      const document = prefabFromBlueprint(bp.canonical);
      if (document.authoredGameplay)
        fail(`The inside of ${document.name} is fixed. Choose another design`);
      return { document, source: from.design };
    }
    const document =
      "document" in from
        ? parseShipPrefabJson(JSON.stringify(from.document) ?? "null")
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
    return { document, source: "design" in from ? from.design : "" };
  },
  edit(ctx, before, given, again) {
    const catalog = currentComponentCatalog(ctx),
      line = readLineCommand(given);
    if (line) {
      const step = editDesignLines(before, line, catalog);
      if ("refusal" in step) return fail(step.refusal);
      return { ...step, commands: [line] };
    }
    const fitting = readFittingCommand(given);
    if (fitting) {
      if (fitting.do === "fittings" && !again)
        return fail("Only undo may restore fittings");
      const step = editFittings(before, fitting, catalog);
      if ("refusal" in step) return fail(step.refusal);
      return { ...step, commands: [fitting] };
    }
    const about = readAboutCommand(given);
    if (about) return { ...describeVessel(before, about), commands: [about] };
    const commands = readVesselCommands(given),
      done = editVessel(before, commands, {
        catalog,
        profile: DEVELOPER_PROFILE,
      });
    if (!done.ok) return fail(done.problems.map(({ text }) => text).join("; "));
    return {
      ...{ document: done.document, commands, undo: done.undo },
      words: vesselStepWords(before, commands, catalog),
    };
  },
  designs(ctx) {
    const published = [
      ...ctx.db.constructionBlueprint.by_workspace.filter(
        DEVELOPER_VESSEL_WORKSPACE,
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
          const doc = prefabFromBlueprint(bp.canonical);
          return [
            {
              id: `${VESSEL_BLUEPRINT_PREFIX}${bp.id}`,
              name: `${doc.name} (rev ${bp.sourceRevision})`,
              detail: `Published rev ${bp.sourceRevision} · ${doc.role} · size ${doc.sizeClass}`,
              plan: false,
              published: true,
              revision: Number(bp.sourceRevision),
              designId: bp.draftId,
            },
          ];
        } catch {
          return [];
        }
      });
    const authored = DESIGNS.map((p) => ({
      ...{ id: p.id, name: p.name },
      detail: `${p.role} · size ${p.sizeClass}`,
      plan: SHIP_PLANS.includes(p),
      designId: p.id,
    }));
    return [...published, ...authored];
  },
  problems: (ctx, document) =>
    validateShipPrefabDraft(document, currentComponentCatalog(ctx)).map(
      (i) => ({
        ...{ code: i.code, text: i.message, severity: i.severity },
        ...("id" in i.ref ? { piece: i.ref.id } : {}),
      }),
    ),
  publish(ctx, draft, document, operationId) {
    const catalog = currentComponentCatalog(ctx);
    const errors = validateShipPrefabDraft(document, catalog).filter(
      ({ severity }) => severity === "error",
    );
    if (errors.length)
      fail(
        `Fix these before publishing: ${errors.map((e) => e.message).join("; ")}`,
      );
    const allPublished = [
      ...ctx.db.constructionBlueprint.by_workspace.filter(
        DEVELOPER_VESSEL_WORKSPACE,
      ),
    ];
    if (allPublished.length >= MAX_PUBLISHED_BLUEPRINTS)
      fail("Workspace publication limit reached");

    let designKey = draft.source || document.id;
    if (designKey.startsWith(VESSEL_BLUEPRINT_PREFIX)) {
      const originBp = ctx.db.constructionBlueprint.id.find(
        designKey.slice(VESSEL_BLUEPRINT_PREFIX.length),
      );
      designKey = originBp?.draftId || document.id;
    } else if (designKey.startsWith(LIVE_SHIP_PREFIX)) {
      designKey = document.id;
    }

    const existing = allPublished.filter((b) => b.draftId === designKey);
    const latest = existing.reduce<(typeof existing)[number] | undefined>(
      (best, row) =>
        !best || row.sourceRevision > best.sourceRevision ? row : best,
      undefined,
    );

    const constructionDoc = prefabConstructionDocument(document, catalog, {
      allowMultiDeck: true,
    });
    const snapshot = compileConstruction(JSON.stringify(constructionDoc));
    assertPrefabSizeClass(
      JSON.parse(snapshot.canonical),
      latest ? JSON.parse(latest.canonical) : undefined,
      designKey,
    );

    if (latest && latest.sha256 === snapshot.sha256)
      fail(
        `No changes since published revision ${latest.sourceRevision}; edit the draft first`,
      );

    const nextRevision = (latest?.sourceRevision ?? 0n) + 1n;
    const blueprintId = ctx.newUuidV4().toString();
    ctx.db.constructionBlueprint.insert({
      id: blueprintId,
      workspaceId: DEVELOPER_VESSEL_WORKSPACE,
      draftId: designKey,
      sourceRevision: nextRevision,
      canonical: snapshot.canonical,
      sha256: snapshot.sha256,
      readinessJson: JSON.stringify(snapshot.readiness),
      publishedBy: ctx.sender,
    });
    const receiptKey = `${ctx.sender.toHexString()}:${operationId}`;
    if (!ctx.db.constructionReceipt.id.find(receiptKey)) {
      receipt(
        ctx,
        receiptKey,
        JSON.stringify({
          kind: "developer-vessel-publish",
          workspaceId: DEVELOPER_VESSEL_WORKSPACE,
          draftId: draft.id,
          designKey,
          revision: nextRevision.toString(),
        }),
        blueprintId,
        nextRevision,
      );
    }
    return { resultId: blueprintId, revision: nextRevision };
  },
};
