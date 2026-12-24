/** Rights that only the deployment operator gives, with an operation ID and a record. */
import { Identity } from "spacetimedb";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";

type Context = ReducerCtx<InferSchema<typeof world>>;
const forever = 18446744073709551615n;
/** Same per-principal bound the construction grant reducer enforces. */
const GRANTS_PER_PRINCIPAL = 64;

export function writeOperatorGrant(
  ctx: Context,
  kind: string,
  args: {
    operationId: string;
    principal: string;
    workspaceId: string;
    capability: string;
    expiresMicros: bigint;
    revoked: boolean;
  },
) {
  requireShipOperator(ctx);
  const { workspaceId, capability, expiresMicros, revoked } = args,
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (expiresMicros !== forever && expiresMicros <= now)
    throw new SenderError("Grant expiry must be in the future");
  let principal: Identity;
  try {
    principal = Identity.fromString(args.principal);
  } catch {
    throw new SenderError("Invalid principal");
  }
  const who = principal.toHexString();
  const request = JSON.stringify({
    principal: who,
    workspaceId,
    capability,
    expiresMicros: expiresMicros.toString(),
    revoked,
  });
  if (priorOperation(ctx.db, ctx.sender, args.operationId, kind, request))
    return;
  const id = JSON.stringify([who, workspaceId, capability]);
  const prior = ctx.db.constructionGrant.id.find(id);
  if (
    !prior &&
    [...ctx.db.constructionGrant.by_principal.filter(principal)].length >=
      GRANTS_PER_PRINCIPAL
  )
    throw new SenderError("Principal grant limit reached");
  const next = {
    id,
    principal,
    workspaceId,
    capability,
    expiresMicros,
    nextCheckMicros: revoked ? forever : expiresMicros,
    revoked,
    revision: (prior?.revision ?? 0n) + 1n,
    issuedBy: ctx.sender,
  };
  if (prior) ctx.db.constructionGrant.id.update(next);
  else ctx.db.constructionGrant.insert(next);
  ctx.db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ grant: id, revision: next.revision }),
    createdMicros: now,
  });
}
