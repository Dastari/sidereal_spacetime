/**
 * What becomes of the character whose player is in developer mode (#876). The damage rules and the
 * sessions ask here, so this module loads nothing else of the server.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import type world from "./index";
import {
  DEVELOPER_STAND_M,
  DEVELOPER_WORKSPACE,
  developerSafety,
  heldDeveloperRights,
  type DeveloperSafety,
} from "@sidereal/sim/developer-rights";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];

export function rightsOf(ctx: Context, owner: Identity) {
  return heldDeveloperRights(
    [...ctx.db.constructionGrant.by_principal.filter(owner)].filter(
      (g) => g.workspaceId === DEVELOPER_WORKSPACE,
    ),
    ctx.timestamp.microsSinceUnixEpoch,
  );
}
/** Also when the account disconnects or loses its session. */
export function endDeveloper(ctx: Pick<Context, "db">, owner: Identity) {
  for (const row of [
    ...(ctx.db.developerSession?.by_owner.filter(owner) ?? []),
  ])
    ctx.db.developerSession.characterId.delete(row.characterId);
}

/**
 * A change of the world may take a character along whose player is in developer mode. That is not
 * walking away: whoever stood where they were left before it is left at the new spot. Nothing else
 * of the rule changes, so a fight stays a fight.
 */
export function takeLeftCharactersAlong(ctx: Pick<Context, "db">) {
  const standing = [...ctx.db.developerSession.iter()].filter((session) => {
    const actor = ctx.db.character.id.find(session.characterId);
    return (
      actor?.shipId === session.floorId &&
      Math.hypot(
        actor.localX - session.localX,
        actor.localY - session.localY,
      ) <= DEVELOPER_STAND_M
    );
  });
  return () => {
    for (const { characterId } of standing) {
      const session = ctx.db.developerSession.characterId.find(characterId),
        actor = ctx.db.character.id.find(characterId);
      if (session && actor)
        ctx.db.developerSession.characterId.update({
          ...session,
          floorId: actor.shipId,
          localX: actor.localX,
          localY: actor.localY,
        });
    }
  };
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
