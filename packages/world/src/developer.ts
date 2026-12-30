/**
 * Developer mode inside the game (#876): who may use it, going in and out, and what becomes of the
 * character left behind. Every call here and in developer-read.ts asks for the right first; what
 * the client believes about itself plays no part.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  DEVELOPER_WORKSPACE,
  isDeveloperCapability,
  refuseDeveloper,
  type DeveloperCapability,
} from "@sidereal/sim/developer-rights";
import { activeCharacterFor } from "./active-character";
import * as auth from "./auth";
import { clearAim } from "./combat";
import { endDeveloper, rightsOf } from "./developer-safety";
import { writeOperatorGrant } from "./operator-grants";
import { requireShipOperator } from "./ship-operator";

type Context = ReducerCtx<InferSchema<typeof world>>;

export function operatorSetDeveloperGrant(
  ctx: Context,
  args: {
    operationId: string;
    principal: string;
    capability: string;
    expiresMicros: bigint;
    revoked: boolean;
  },
) {
  requireShipOperator(ctx);
  if (!isDeveloperCapability(args.capability))
    throw new SenderError("Unknown developer capability");
  writeOperatorGrant(ctx, "developer-grant", {
    ...args,
    workspaceId: DEVELOPER_WORKSPACE,
  });
}

/**
 * Runs a read of the tool. Whatever goes wrong becomes an answer: the server drops the module
 * instance of a procedure that throws, and anybody can call one.
 */
export function answerDeveloper(ask: () => string): string {
  try {
    return ask();
  } catch (error) {
    if (error instanceof SenderError) return refuseDeveloper(error.message);
    console.error("A read of the developer mode failed", error);
    return refuseDeveloper("The server could not answer that");
  }
}
/** What the caller may do. An ordinary account learns only that it may do nothing. */
export function developerRights(ctx: Context): DeveloperCapability[] {
  auth.requireGame(ctx);
  return rightsOf(ctx, ctx.sender);
}
export function requireDeveloper(ctx: Context, needed: DeveloperCapability) {
  if (!developerRights(ctx).includes(needed))
    throw new SenderError("Developer access required");
}

/** An account preference, never a grant. Leaving the tool keeps it for play. */
export function developerVisitor(
  ctx: Context,
  { visitor }: { visitor: boolean },
) {
  requireDeveloper(ctx, "developer.inspect");
  const testers = ctx.db.stationTester;
  const tester = testers.owner.find(ctx.sender);
  if (!tester) throw new SenderError("Station tester access required");
  if (tester.visitor === visitor) return;
  testers.owner.update({ ...tester, visitor });
  // A locker or computer opened on staff authority must ask again.
  if (visitor)
    for (const { id } of ctx.db.character.by_owner.filter(ctx.sender))
      if (ctx.db.lockSession.characterId.find(id))
        ctx.db.lockSession.characterId.delete(id);
}

export function enterDeveloper(ctx: Context) {
  requireDeveloper(ctx, "developer.inspect");
  endDeveloper(ctx, ctx.sender);
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  // Without a character in the world there is nobody to look after.
  if (!actor) return;
  clearAim(ctx, actor.id);
  const input = ctx.db.input.characterId.find(actor.id);
  if (input)
    ctx.db.input.characterId.update({
      ...input,
      ...{ throttle: 0, turn: 0, dx: 0, dy: 0, sprint: false, brake: false },
    });
  ctx.db.developerSession.insert({
    characterId: actor.id,
    owner: ctx.sender,
    enteredMicros: ctx.timestamp.microsSinceUnixEpoch,
    floorId: actor.shipId,
    localX: actor.localX,
    localY: actor.localY,
    hitMicros: 0n,
  });
}
export function leaveDeveloper(ctx: Context) {
  auth.requireGame(ctx);
  endDeveloper(ctx, ctx.sender);
}
