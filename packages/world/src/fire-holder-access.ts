import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  EXTINGUISHER,
  FIRE_HOLDER,
  fittedExtinguisher,
} from "@sidereal/sim/ship-fire";
import { fireLoan, fireLoanPrefix } from "./fire-loan";
import { mayAboard } from "./ship-crew-access";
type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/** Only a current passenger, and only stocked holders or the one they borrowed from.
 * The ordinary storage reader still checks deck, reach, policy and revisions. */
export function emergencyHolders(
  ctx: Reader,
  id: string,
  shipId: string,
  now: bigint,
) {
  if (!mayAboard(ctx, id, shipId, "board", now)) return;
  const db = ctx.db;
  for (const b of db.itemBinding.by_character.filter(id)) {
    const home = fireLoan(b.cause);
    if (home) return new Set([home]);
  }
  if (![...db.roomFire.by_ship.filter(shipId)].some((f) => f.strength > 0))
    return;
  const deck = db.constructionPassengerVisit.characterId.find(id)?.deckId;
  if (!deck) return;
  const holders = new Set<string>();
  for (const key of ["helm", "engine"]) {
    const b = db.instanceInventoryBinding.placedObjectId.find(
      shipId + ":" + deck + ":" + key + "/" + FIRE_HOLDER,
    );
    if (
      b &&
      [...db.inventoryItem.by_container.filter(b.containerId)].some(
        (i) => i.definitionId === EXTINGUISHER,
      )
    )
      holders.add(b.containerId);
  }
  return holders;
}

/** A borrowed bottle follows normal binding rules against sale, trade, dropping and salvage.
 * Keep its socket vacant, even if the owner brings a spare. */
export function checkBottleMove(
  ctx: Context,
  actorId: string,
  itemId: string,
  from: string,
  to: string,
  wearer?: string,
) {
  const { db } = ctx;
  const item = db.inventoryItem.id.find(itemId);
  if (item?.definitionId !== EXTINGUISHER) return;
  const source = db.inventoryContainerScope.containerId.find(from);
  const target = db.inventoryContainerScope.containerId.find(to);
  if (target && fittedExtinguisher(target.placedObjectId, item.definitionId)) {
    for (const visit of db.constructionPassengerVisit.by_ship.filter(
      target.instanceId,
    ))
      for (const b of db.itemBinding.by_character.filter(visit.characterId))
        if (fireLoan(b.cause) === to && b.itemId !== itemId)
          throw new SenderError("This holder's extinguisher is in use");
    const b = db.itemBinding.itemId.find(itemId);
    if (b?.characterId === actorId && fireLoan(b.cause) === to)
      db.itemBinding.itemId.delete(itemId);
    else if (
      !mayAboard(
        ctx,
        actorId,
        target.instanceId,
        "cargo",
        ctx.timestamp.microsSinceUnixEpoch,
      )
    )
      throw new SenderError(
        "Only the borrowed extinguisher goes back in this holder",
      );
  }
  if (
    !source ||
    !fittedExtinguisher(source.placedObjectId, item.definitionId) ||
    mayAboard(
      ctx,
      actorId,
      source.instanceId,
      "cargo",
      ctx.timestamp.microsSinceUnixEpoch,
    )
  )
    return;
  if (
    !emergencyHolders(
      ctx,
      actorId,
      source.instanceId,
      ctx.timestamp.microsSinceUnixEpoch,
    )?.has(from) ||
    (wearer ?? target?.rootCharacterId) !== actorId ||
    db.itemBinding.itemId.find(itemId)
  )
    throw new SenderError(
      "Take the emergency extinguisher into your own inventory",
    );
  db.itemBinding.insert({
    itemId,
    characterId: actorId,
    cause: fireLoanPrefix + from,
    boundMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
