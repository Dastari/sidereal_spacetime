/**
 * When a ship is lost (#422): it has no working reactor, and nobody of its crew is alive to get one
 * going again. Until then it is disabled, and a patch by hand brings it back.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { WARSHIP_LOOT_LEVEL, warshipLootTable } from "@sidereal/sim/mining";
import type world from "./index";
import {
  handleShipDestruction,
  isDead,
  isShipDestroyed,
  prefabBindingOf,
} from "./combat-damage";
import type { LifecycleCause } from "./lifecycle";
import { payShipDestroyed } from "./progression";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/** Somebody who belongs aboard, awake and alive; also outside in a suit. */
function crewLives(ctx: Pick<ReadContext, "db">, shipId: string) {
  for (const person of ctx.db.character?.by_ship?.filter(shipId) ?? [])
    if (person.connected && !isDead(ctx, person.id)) return true;
  return false;
}

export function isShipLost(ctx: Pick<ReadContext, "db">, shipId: string) {
  return isShipDestroyed(ctx, shipId) && !crewLives(ctx, shipId);
}

/** The pilot whose ship hit this one last, while that is not long ago. */
export function lastAttackerOf(ctx: Context, shipId: string) {
  const hit = ctx.db.shipDefense?.shipId.find(shipId);
  if (!hit?.attacker || hit.untilMicros < ctx.timestamp.microsSinceUnixEpoch)
    return undefined;
  return ctx.db.station.shipId.find(hit.attacker)?.occupantId;
}

/**
 * After a hit on a ship, and after a death aboard: once nobody can save it, those who shot it down
 * get their experience and the wreck with its loose cargo is there for all. The hull stays its
 * owner's, who can still come back to it.
 */
export function settleShipLoss(
  ctx: Context,
  shipId: string,
  cause: LifecycleCause,
) {
  const instance = ctx.db.constructionInstance?.id.find(shipId),
    binding = instance && prefabBindingOf(instance);
  if (!binding || !isShipLost(ctx, shipId)) return;
  payShipDestroyed(
    ctx,
    shipId,
    cause.actorId ?? lastAttackerOf(ctx, shipId),
    binding.doc.sizeClass,
  );
  // Players' ships leave their own cargo; a computer's warship carries guns and armour too.
  const armed = !!ctx.db.defensePlatform?.shipId.find(shipId);
  handleShipDestruction(
    ctx,
    shipId,
    cause,
    armed ? JSON.stringify(warshipLootTable(shipId)) : undefined,
    armed ? WARSHIP_LOOT_LEVEL : undefined,
  );
}
