import { recoverConstructionPilotsForGrant } from "./construction-pilot-authority";
import { freshUuid } from "./fresh-uuid";
import { recoverConstructionSeatsForGrant } from "./construction-interactions";
import { currentComponentCatalog } from "./component-catalog";
import { assertPrefabSizeClass } from "@sidereal/sim/prefab-size-class";
import {
  isPrefabConstruction,
  prefabConstructionDocument,
} from "@sidereal/sim/prefab-construction";
import {
  parseShipPrefabJson,
  validateShipPrefabDraft,
} from "@sidereal/content/ship-prefab";
import {
  SenderError,
  Range,
  t,
  type ReducerCtx,
  type ViewCtx,
  type InferSchema,
} from "spacetimedb/server";
import { Identity } from "spacetimedb";
import type world from "./index";
import * as auth from "./auth";
import { makeRoomForReceipt } from "./receipt-limits";
import {
  compileConstruction,
  readConstructionDraft,
  constructionOperation,
  requireConstructionGrant,
} from "@sidereal/sim/construction-transactions";
import { wearsReservedLivery } from "@sidereal/content/ship-themes";
import type {
  ConstructionCapability,
  ConstructionGrant,
} from "@sidereal/content/construction";
import {
  isDefinitionCapability,
  validGrantScope,
} from "@sidereal/sim/content-definitions";
type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
const capabilities: ConstructionCapability[] = [
  "draft.read",
  "draft.write",
  "blueprint.publish",
  "instance.spawn",
  "instance.refit",
  "instance.capture",
  "grant.manage",
];
const forever = 18446744073709551615n;
const validId = (v: string) => /^[a-zA-Z0-9:_./-]{1,160}$/.test(v);
function grants(ctx: ReadContext): ConstructionGrant[] {
  return [...ctx.db.constructionGrant.by_principal.filter(ctx.sender)].map(
    (g) => ({
      ...g,
      principal: g.principal.toHexString(),
      capability: g.capability as ConstructionCapability,
      expiresMicros: g.expiresMicros === forever ? null : g.expiresMicros,
    }),
  );
}
export function requireGrant(
  ctx: Context,
  workspaceId: string,
  capability: ConstructionCapability,
) {
  try {
    requireConstructionGrant(
      grants(ctx),
      ctx.sender.toHexString(),
      workspaceId,
      capability,
      ctx.timestamp.microsSinceUnixEpoch,
    );
  } catch (e) {
    throw new SenderError(String(e));
  }
}
function constructionAdmin(ctx: Context) {
  const session = auth.requireSession(ctx),
    payload = ctx.senderAuth.jwt?.fullPayload;
  const realm = payload?.realm_access as { roles?: unknown } | undefined;
  return (
    session.kind === "oidc" &&
    Array.isArray(realm?.roles) &&
    realm.roles.includes("sidereal-construction-admin")
  );
}
/** A faction can keep its paint and emblem for itself. Players then cannot save,
 * spawn or refit a ship with them; administrators can. */
export function requireShipLivery(ctx: Context, documentJson: string) {
  const doc: unknown = JSON.parse(documentJson);
  if (
    isPrefabConstruction(doc) &&
    wearsReservedLivery(doc.prefab.document) &&
    !constructionAdmin(ctx)
  )
    throw new SenderError("This ship's paint or emblem belongs to a faction");
}
export function operation(
  ctx: Context,
  operationId: string,
  request: unknown,
  expectedRevision: bigint,
  currentRevision: bigint,
) {
  const key = `${ctx.sender.toHexString()}:${operationId}`,
    receipt = ctx.db.constructionReceipt.id.find(key);
  try {
    return {
      key,
      ...constructionOperation(
        operationId,
        request,
        receipt ?? undefined,
        expectedRevision,
        currentRevision,
      ),
    };
  } catch (e) {
    throw new SenderError(String(e));
  }
}
/** The ship of a request that moves or opens its furnishings; undefined for every other request. */
const furnishedShip = (request: string) =>
  request.includes('"kind":"ship-furnishing"')
    ? /"instanceId":"[^"]*"/.exec(request)?.[0]
    : undefined;
export function receipt(
  ctx: Context,
  key: string,
  request: string,
  resultId: string,
  revision: bigint,
) {
  const kept = [...ctx.db.constructionReceipt.by_principal.filter(ctx.sender)];
  // Moving a crate is daily work: its receipts make room for the next one. All others are permanent and
  // bounded, so that nothing is ever published twice.
  const ship = furnishedShip(request);
  if (ship)
    makeRoomForReceipt(
      kept
        .filter((r) => furnishedShip(r.request) === ship)
        .map(({ id, revision }) => ({ id, createdMicros: revision })),
      ({ id }) => ctx.db.constructionReceipt.id.delete(id),
    );
  else if (kept.filter((r) => !furnishedShip(r.request)).length >= 4096)
    throw new SenderError(
      "Construction operation ledger full; operator archival required",
    );
  ctx.db.constructionReceipt.insert({
    id: key,
    principal: ctx.sender,
    request,
    resultId,
    revision,
  });
}
/** Bootstrap requires a verified, explicitly assigned provider role, not character/ship ownership. */
export function setGrant(
  ctx: Context,
  args: {
    principal: string;
    workspaceId: string;
    capability: string;
    expiresMicros: bigint;
    revoked: boolean;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  if (!constructionAdmin(ctx))
    requireGrant(ctx, args.workspaceId, "grant.manage");
  if (
    !validId(args.workspaceId) ||
    !(
      capabilities.includes(args.capability as ConstructionCapability) ||
      isDefinitionCapability(args.capability)
    ) ||
    !validGrantScope(args.workspaceId, args.capability) ||
    args.expiresMicros < 0n ||
    (args.expiresMicros !== forever &&
      args.expiresMicros <= ctx.timestamp.microsSinceUnixEpoch)
  )
    throw new SenderError("Invalid construction grant");
  let principal: Identity;
  try {
    principal = Identity.fromString(args.principal);
  } catch {
    throw new SenderError("Invalid principal");
  }
  const id = JSON.stringify([
    principal.toHexString(),
    args.workspaceId,
    args.capability,
  ]);
  const prior = ctx.db.constructionGrant.id.find(id);
  const op = operation(
    ctx,
    args.operationId,
    {
      kind: "grant",
      ...args,
      expiresMicros: args.expiresMicros.toString(),
      expectedRevision: args.expectedRevision.toString(),
    },
    args.expectedRevision,
    prior?.revision ?? 0n,
  );
  if (op.replay) return;
  if (
    !prior &&
    [...ctx.db.constructionGrant.by_principal.filter(principal)].length >= 64
  )
    throw new SenderError("Principal grant limit reached");
  const next = {
    id,
    principal,
    workspaceId: args.workspaceId,
    capability: args.capability,
    expiresMicros: args.expiresMicros,
    nextCheckMicros: args.revoked ? forever : args.expiresMicros,
    revoked: args.revoked,
    revision: args.expectedRevision + 1n,
    issuedBy: ctx.sender,
  };
  if (prior) ctx.db.constructionGrant.id.update(next);
  else ctx.db.constructionGrant.insert(next);
  if (
    args.revoked &&
    ["draft.read", "instance.spawn"].includes(args.capability)
  ) {
    recoverConstructionSeatsForGrant(ctx, principal, args.workspaceId);
    recoverConstructionPilotsForGrant(ctx, principal, args.workspaceId);
  }
  receipt(ctx, op.key, op.request, id, next.revision);
}
export function saveDraft(
  ctx: Context,
  args: {
    workspaceId: string;
    draftId: string;
    documentJson: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  requireGrant(ctx, args.workspaceId, "draft.write");
  if (!validId(args.draftId)) throw new SenderError("Invalid draft ID");
  let snapshot;
  try {
    snapshot = readConstructionDraft(args.documentJson);
  } catch (e) {
    throw new SenderError(String(e));
  }
  const prior = ctx.db.constructionDraft.id.find(args.draftId);
  if (prior && prior.workspaceId !== args.workspaceId)
    throw new SenderError("Draft workspace mismatch");
  try {
    assertPrefabSizeClass(
      JSON.parse(snapshot.canonical),
      prior ? JSON.parse(prior.documentJson) : undefined,
      args.draftId,
    );
  } catch (e) {
    throw new SenderError(String(e));
  }
  requireShipLivery(ctx, snapshot.canonical);
  const op = operation(
    ctx,
    args.operationId,
    {
      kind: "save",
      workspaceId: args.workspaceId,
      draftId: args.draftId,
      document: snapshot.canonical,
      expected: args.expectedRevision.toString(),
    },
    args.expectedRevision,
    prior?.revision ?? 0n,
  );
  if (op.replay) return;
  if (
    !prior &&
    [...ctx.db.constructionDraft.by_workspace.filter(args.workspaceId)]
      .length >= 128
  )
    throw new SenderError("Workspace draft limit reached");
  const next = {
    id: args.draftId,
    workspaceId: args.workspaceId,
    revision: args.expectedRevision + 1n,
    documentJson: snapshot.canonical,
    sha256: snapshot.sha256,
    updatedBy: ctx.sender,
  };
  if (prior) ctx.db.constructionDraft.id.update(next);
  else ctx.db.constructionDraft.insert(next);
  receipt(ctx, op.key, op.request, args.draftId, next.revision);
}
/**
 * Server-validated ship prefab draft admission (single- or multi-deck).
 * Accepts pure `ShipPrefabDocumentV1` grammar JSON, validates against the server's
 * authoritative component catalogue, derives the canonical multi-deck `ConstructionDocument`,
 * enforces size-class immutability and CAS/idempotency, and stores the draft.
 */
export function savePrefabDraft(
  ctx: Context,
  args: {
    workspaceId: string;
    draftId: string;
    prefabJson: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  requireGrant(ctx, args.workspaceId, "draft.write");
  if (!validId(args.draftId)) throw new SenderError("Invalid draft ID");
  let prefab;
  try {
    prefab = parseShipPrefabJson(args.prefabJson);
  } catch (e) {
    throw new SenderError(String(e));
  }
  const catalog = currentComponentCatalog(ctx);
  const errors = validateShipPrefabDraft(prefab, catalog).filter(
    (issue) => issue.severity === "error",
  );
  if (errors.length)
    throw new SenderError(
      `Invalid ship prefab draft: ${errors.map((e) => `${e.code}: ${e.message}`).join("; ")}`,
    );
  let documentJson: string;
  try {
    documentJson = JSON.stringify(
      prefabConstructionDocument(prefab, catalog, { allowMultiDeck: true }),
    );
  } catch (e) {
    throw new SenderError(String(e));
  }
  saveDraft(ctx, {
    workspaceId: args.workspaceId,
    draftId: args.draftId,
    documentJson,
    expectedRevision: args.expectedRevision,
    operationId: args.operationId,
  });
}
export function publishBlueprint(
  ctx: Context,
  args: {
    workspaceId: string;
    draftId: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  requireGrant(ctx, args.workspaceId, "blueprint.publish");
  requireGrant(ctx, args.workspaceId, "draft.read");
  const prior = ctx.db.constructionDraft.id.find(args.draftId);
  if (!prior || prior.workspaceId !== args.workspaceId)
    throw new SenderError("Accessible draft required");
  const op = operation(
    ctx,
    args.operationId,
    {
      kind: "publish",
      workspaceId: args.workspaceId,
      draftId: args.draftId,
      expected: args.expectedRevision.toString(),
    },
    args.expectedRevision,
    prior.revision,
  );
  if (op.replay) return;
  if (
    [...ctx.db.constructionBlueprint.by_workspace.filter(args.workspaceId)]
      .length >= 256
  )
    throw new SenderError("Workspace publication limit reached");
  let snapshot;
  try {
    snapshot = compileConstruction(prior.documentJson);
    assertPrefabSizeClass(
      JSON.parse(snapshot.canonical),
      undefined,
      args.draftId,
    );
  } catch (e) {
    throw new SenderError(String(e));
  }
  const id = freshUuid(
    ctx,
    (candidate) => !!ctx.db.constructionBlueprint.id.find(candidate),
    () => ctx.db.constructionBlueprint.count(),
    "Could not publish blueprint. Try again.",
  );
  ctx.db.constructionBlueprint.insert({
    id,
    workspaceId: args.workspaceId,
    draftId: args.draftId,
    sourceRevision: prior.revision,
    canonical: snapshot.canonical,
    sha256: snapshot.sha256,
    readinessJson: JSON.stringify(snapshot.readiness),
    publishedBy: ctx.sender,
  });
  receipt(ctx, op.key, op.request, id, prior.revision);
}
/** ViewCtx has no clock: expire actual grants on the authority tick; reducers always check exact time. */
export function expireGrants(ctx: Context) {
  for (const g of ctx.db.constructionGrant.by_expiry.filter(
    new Range(null, {
      tag: "included",
      value: ctx.timestamp.microsSinceUnixEpoch,
    }),
  ))
    if (!g.revoked) {
      ctx.db.constructionGrant.id.update({
        ...g,
        revoked: true,
        nextCheckMicros: forever,
        revision: g.revision + 1n,
      });
      if (["draft.read", "instance.spawn"].includes(g.capability)) {
        recoverConstructionSeatsForGrant(ctx, g.principal, g.workspaceId);
        recoverConstructionPilotsForGrant(ctx, g.principal, g.workspaceId);
      }
    }
}
export const grantProjection = t.row("ConstructionGrantStatus", {
  id: t.string().primaryKey(),
  workspaceId: t.string(),
  capability: t.string(),
  expiresMicros: t.u64(),
  revoked: t.bool(),
  revision: t.u64(),
});
export function ownGrants(ctx: ReadContext) {
  return [...ctx.db.constructionGrant.by_principal.filter(ctx.sender)].map(
    ({ id, workspaceId, capability, expiresMicros, revoked, revision }) => ({
      id,
      workspaceId,
      capability,
      expiresMicros,
      revoked,
      revision,
    }),
  );
}
export const draftProjection = t.row("ConstructionDraftStatus", {
  id: t.string().primaryKey(),
  workspaceId: t.string(),
  revision: t.u64(),
  documentJson: t.string(),
  sha256: t.string(),
});
function readWorkspaces(ctx: ReadContext) {
  return new Set(
    grants(ctx)
      .filter((g) => !g.revoked && g.capability === "draft.read")
      .map((g) => g.workspaceId),
  );
}
export function ownDrafts(ctx: ReadContext) {
  return [...readWorkspaces(ctx)].flatMap((w) =>
    [...ctx.db.constructionDraft.by_workspace.filter(w)].map(
      ({ id, workspaceId, revision, documentJson, sha256 }) => ({
        id,
        workspaceId,
        revision,
        documentJson,
        sha256,
      }),
    ),
  );
}
export const blueprintProjection = t.row("ConstructionBlueprintStatus", {
  id: t.string().primaryKey(),
  workspaceId: t.string(),
  draftId: t.string(),
  sourceRevision: t.u64(),
  canonical: t.string(),
  sha256: t.string(),
  readinessJson: t.string(),
});
export function ownBlueprints(ctx: ReadContext) {
  return [...readWorkspaces(ctx)].flatMap((w) =>
    [...ctx.db.constructionBlueprint.by_workspace.filter(w)].map(
      ({
        id,
        workspaceId,
        draftId,
        sourceRevision,
        canonical,
        sha256,
        readinessJson,
      }) => ({
        id,
        workspaceId,
        draftId,
        sourceRevision,
        canonical,
        sha256,
        readinessJson,
      }),
    ),
  );
}
