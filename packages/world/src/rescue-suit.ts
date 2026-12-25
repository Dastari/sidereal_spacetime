/**
 * Nobody wakes up only to die again (#1563): whoever respawns aboard a ship with a room without air, or
 * walks into it from a station, wears a rescue suit there. It is air for this one ship, for as long as it lacks some, and it ends when
 * its wearer leaves the ship. It is no item: it takes no slot, and there is nothing to keep or sell.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { RESCUE_SUIT_LOOK } from "@sidereal/content/crew-wardrobe";
import { isBreathablePressure } from "@sidereal/sim/compartment-pressure";
import type world from "./index";
import { activeCharacterFor } from "./active-character";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reads = Pick<ViewCtx<InferSchema<typeof world>>, "db">;

const lacksAir = (db: Reads["db"], shipId: string) =>
  [...(db.prefabCompartmentAtmosphere?.by_ship.filter(shipId) ?? [])].some(
    ({ pressureKpa }) => !isBreathablePressure(pressureKpa),
  );

/** Aboard the ship that the suit is for. */
export function wearsRescueSuit({ db }: Reads, characterId: string) {
  const suit = db.rescueSuit?.characterId.find(characterId);
  return (
    !!suit &&
    suit.shipId === db.character.id.find(characterId)?.shipId &&
    !db.evaBody?.characterId.find(characterId)
  );
}

export function giveRescueSuit(ctx: Context, characterId: string) {
  const { db } = ctx,
    shipId = db.character.id.find(characterId)?.shipId;
  if (
    !shipId ||
    db.evaBody?.characterId.find(characterId) ||
    !lacksAir(db, shipId)
  )
    return;
  if (db.rescueSuit.characterId.find(characterId))
    db.rescueSuit.characterId.update({ characterId, shipId });
  else db.rescueSuit.insert({ characterId, shipId });
}

/** Once in each damage step. */
export function stepRescueSuits(ctx: Context) {
  for (const { characterId, shipId } of [...(ctx.db.rescueSuit?.iter() ?? [])])
    if (!wearsRescueSuit(ctx, characterId) || !lacksAir(ctx.db, shipId))
      ctx.db.rescueSuit.characterId.delete(characterId);
}

/** What others see on such a body, over its own clothes. */
export const rescueSuitLook = (ctx: Reads, characterId: string) =>
  wearsRescueSuit(ctx, characterId) ? RESCUE_SUIT_LOOK : undefined;

export function ownRescueSuit(
  ctx: Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">,
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    suit = actor && ctx.db.rescueSuit.characterId.find(actor.id);
  return suit ? [suit] : [];
}
