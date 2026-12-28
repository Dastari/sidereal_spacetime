import { holdPlace, movePlaces } from "./player-line";
import { registerSession, canConsume } from "./auth";
import { syncGameReadAccess } from "./game-read-access";
import {
  table,
  t,
  SenderError,
  type ReducerCtx,
  type InferSchema,
} from "spacetimedb/server";
import type world from "./index";
export const connectionPresence = table(
  {
    name: "connection_presence",
    indexes: [{ accessor: "by_owner", algorithm: "btree", columns: ["owner"] }],
  },
  { connectionId: t.string().primaryKey(), owner: t.identity() },
);
type Context = ReducerCtx<InferSchema<typeof world>>;
export function connected(ctx: Context) {
  if (!ctx.connectionId) throw new SenderError("WebSocket connection required");
  registerSession(ctx);
  const connectionId = ctx.connectionId.toHexString();
  if (ctx.db.connectionPresence.connectionId.find(connectionId)) return;
  if ([...ctx.db.connectionPresence.by_owner.filter(ctx.sender)].length >= 16)
    throw new SenderError("Too many active account connections");
  ctx.db.connectionPresence.insert({ connectionId, owner: ctx.sender });
}
/** Presence is account-scoped. Tabs share a character; only the final socket
 * loss revokes character occupancy. Per-command freshness limits still apply. */
export function lastDisconnected(ctx: Context, logout = false): boolean {
  if (ctx.connectionId) {
    ctx.db.connectionPresence.connectionId.delete(
      ctx.connectionId.toHexString(),
    );
    const id = ctx.connectionId.toHexString();
    const admitted = ctx.db.authSession.connectionId.find(id)?.game;
    const waiting = ctx.db.waitingProof.connectionId.delete(id);
    ctx.db.authSession.connectionId.delete(id);
    if (logout && admitted) movePlaces(ctx);
    else if (admitted || waiting) holdPlace(ctx, ctx.sender);
    ctx.db.areaReady?.connectionId.delete(ctx.connectionId.toHexString());
    ctx.db.crewReady?.connectionId.delete(id);
    ctx.db.rosterArrival?.connectionId.delete(id);
    syncGameReadAccess(ctx.db, ctx.sender);
  }
  return !canConsume(ctx, ctx.sender);
}
