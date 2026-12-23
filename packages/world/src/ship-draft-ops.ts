/**
 * Server authority adapter for validated 3D ship assembly draft operations & room
 * furnishing persistence (issue #188).
 *
 * Every incremental operation runs inside a single SpacetimeDB reducer transaction:
 * 1. Verifies explicit active `draft.write` workspace grant (no owner bypass).
 * 2. Enforces CAS `expectedRevision` and `operationId` replay idempotency via `constructionReceipt`.
 * 3. Applies the pure deterministic mutation in `@sidereal/sim/ship-draft-ops`.
 * 4. Recompiles and re-validates full prefab construction invariants (multi-deck geometry,
 *    native floors, size-class immutability, roof-mount clearance, service pipes, furnishings,
 *    and cosmetic per-room dressing choices).
 * 5. Increments draft revision and commits atomically.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  operation,
  receipt,
  requireGrant,
  requireShipLivery,
} from "./construction";
import { syncComponentSnapshots } from "./component-catalog-sync";
import { assertPrefabSizeClass } from "@sidereal/sim/prefab-size-class";
import {
  isPrefabConstruction,
  prefabConstructionDocument,
} from "@sidereal/sim/prefab-construction";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { readConstructionDraft } from "@sidereal/sim/construction-transactions";
import {
  applyShipDraftOperation as applyPureShipDraftOperation,
  parseShipDraftOperationJson,
} from "@sidereal/sim/ship-draft-ops";

type Context = ReducerCtx<InferSchema<typeof world>>;
const validId = (v: string) => /^[a-zA-Z0-9:_./-]{1,160}$/.test(v);

export function applyShipDraftOperation(
  ctx: Context,
  args: {
    workspaceId: string;
    draftId: string;
    operationJson: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  requireGrant(ctx, args.workspaceId, "draft.write");
  if (!validId(args.draftId)) throw new SenderError("Invalid draft ID");
  let parsedOp;
  try {
    parsedOp = parseShipDraftOperationJson(args.operationJson);
  } catch (error) {
    throw new SenderError(String(error));
  }
  const prior = ctx.db.constructionDraft.id.find(args.draftId);
  if (!prior || prior.workspaceId !== args.workspaceId)
    throw new SenderError("Accessible prefab draft required");
  const op = operation(
    ctx,
    args.operationId,
    {
      kind: "ship-draft-op",
      workspaceId: args.workspaceId,
      draftId: args.draftId,
      operation: parsedOp,
      expected: args.expectedRevision.toString(),
    },
    args.expectedRevision,
    prior.revision,
  );
  if (op.replay) return;

  let priorDoc: unknown;
  try {
    priorDoc = JSON.parse(prior.documentJson);
  } catch {
    throw new SenderError("Stored draft JSON is malformed");
  }
  if (!isPrefabConstruction(priorDoc))
    throw new SenderError("Draft is not a ship prefab draft");
  requireShipLivery(ctx, prior.documentJson);

  if (ctx.db.componentCatalogSnapshot) {
    syncComponentSnapshots(ctx.db);
  }
  let snapshot;
  try {
    const catalog = prefabComponentCatalogFor(priorDoc.prefab.catalog);
    const nextState = applyPureShipDraftOperation(
      {
        document: priorDoc.prefab.document,
        servicePipes: priorDoc.prefab.servicePipes,
        furnishings: priorDoc.prefab.furnishings,
      },
      parsedOp,
      catalog,
    );
    const compiled = prefabConstructionDocument(
      nextState.document,
      catalog,
      { allowMultiDeck: true },
      {
        servicePipes: nextState.servicePipes,
        furnishings: nextState.furnishings,
      },
    );
    snapshot = readConstructionDraft(JSON.stringify(compiled));
    assertPrefabSizeClass(
      JSON.parse(snapshot.canonical),
      priorDoc,
      args.draftId,
    );
  } catch (error) {
    throw new SenderError(String(error));
  }

  const nextRevision = prior.revision + 1n;
  ctx.db.constructionDraft.id.update({
    ...prior,
    revision: nextRevision,
    documentJson: snapshot.canonical,
    sha256: snapshot.sha256,
    updatedBy: ctx.sender,
  });
  receipt(ctx, op.key, op.request, args.draftId, nextRevision);
}
