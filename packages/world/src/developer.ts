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
import type { Identity } from "spacetimedb";
import type world from "./index";
import {
  DEVELOPER_WORKSPACE,
  developerSafety,
  heldDeveloperRights,
  isDeveloperCapability,
  type DeveloperCapability,
  type DeveloperSafety,
} from "@sidereal/sim/developer-rights";
import { activeCharacterFor } from "./active-character";
import * as auth from "./auth";
import { clearAim } from "./combat";
import { writeOperatorGrant } from "./operator-grants";
import { requireShipOperator } from "./ship-operator";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];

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

function rightsOf(ctx: Context, owner: Identity) {
  return heldDeveloperRights(
    [...ctx.db.constructionGrant.by_principal.filter(owner)].filter(
      (g) => g.workspaceId === DEVELOPER_WORKSPACE,
    ),
    ctx.timestamp.microsSinceUnixEpoch,
  );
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
      ...{ throttle: 0, turn: 0, dx: 0, dy: 0, sprint: false },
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
/** Also when the account disconnects or loses its session. */
export function endDeveloper(ctx: Pick<Context, "db">, owner: Identity) {
  for (const row of [
    ...(ctx.db.developerSession?.by_owner.filter(owner) ?? []),
  ])
    ctx.db.developerSession.characterId.delete(row.characterId);
}

/** The last shot of the character, or of the ship they are on. */
function lastFired(db: Db, actor: { id: string; shipId: string }) {
  const own = db.combatAction.characterId.find(actor.id);
  let last = own?.shotMicros ?? 0n;
  for (const gun of db.shipMountActivation.by_ship.filter(actor.shipId))
    if (gun.activatedMicros > last) last = gun.activatedMicros;
  return last;
}
/** Undefined: the player is not in developer mode, and nothing is different for them. */
export function leftCharacterSafety(
  ctx: Context,
  characterId: string,
): DeveloperSafety | undefined {
  const session = ctx.db.developerSession?.characterId.find(characterId),
    actor = session && ctx.db.character.id.find(characterId);
  if (!session || !actor) return undefined;
  if (!rightsOf(ctx, session.owner).length) return undefined;
  const hurt =
    ctx.db.characterVitals.characterId.find(characterId)?.lastDamageMicros ??
    0n;
  return developerSafety({
    nowMicros: ctx.timestamp.microsSinceUnixEpoch,
    enteredMicros: session.enteredMicros,
    lastHurtMicros: hurt > session.hitMicros ? hurt : session.hitMicros,
    lastFiredMicros: lastFired(ctx.db, actor),
    movedM: Math.hypot(
      actor.localX - session.localX,
      actor.localY - session.localY,
    ),
    sameFloor: actor.shipId === session.floorId,
    atControls:
      ctx.db.station.shipId.find(actor.shipId)?.occupantId === actor.id ||
      !!ctx.db.constructionPilotSeat.characterId.find(actor.id),
  });
}
/**
 * True: this weapon does nothing to the character. Otherwise the hit is remembered, so the wait
 * for protection starts again. Air, vacuum and collisions are not weapons and are never held off.
 */
export function weaponPassesOver(ctx: Context, characterId: string): boolean {
  const safety = leftCharacterSafety(ctx, characterId);
  if (!safety) return false;
  if (safety.safe) return true;
  ctx.db.developerSession.characterId.update({
    ...ctx.db.developerSession.characterId.find(characterId)!,
    hitMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  return false;
}
