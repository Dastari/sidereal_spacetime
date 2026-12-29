import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { SenderError } from "spacetimedb/server";
import { EXTINGUISHER, fittedExtinguisher } from "@sidereal/sim/ship-fire";
import type world from "./index";
import { mayAboard } from "./ship-crew-access";
import { recordItemMove } from "./lifecycle";
import {
  markCharacterFlightDirty,
  markShipFlightDirty,
} from "./construction-flight-dirty";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
const prefix = "fire-loan:";
export const fireLoan = (cause?: string) =>
  cause?.startsWith(prefix) ? cause.slice(prefix.length) : undefined;

/** Only a current passenger, and only one free holder or the one they borrowed from.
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
  const holders = new Set<string>();
  for (const b of db.instanceInventoryBinding.by_instance.filter(shipId))
    if (
      fittedExtinguisher(b.placedObjectId, EXTINGUISHER) &&
      [...db.inventoryItem.by_container.filter(b.containerId)].some(
        (i) => i.definitionId === EXTINGUISHER,
      )
    )
      holders.add(b.containerId);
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
    cause: prefix + from,
    boundMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/** Leaving ends the loan even on a forced return. Move the actual item, including its charge. */
export function returnFireLoan(
  ctx: Context,
  visit: { characterId: string; shipId: string; visitId: string },
) {
  const { db } = ctx,
    { characterId, shipId } = visit;
  for (const binding of [
    ...(db.itemBinding?.by_character?.filter(characterId) ?? []),
  ]) {
    const home = fireLoan(binding.cause);
    if (!home) continue;
    const item = db.inventoryItem.id.find(binding.itemId),
      box = db.inventoryContainerScope.containerId.find(home);
    if (
      !item ||
      item.characterId !== characterId ||
      !box ||
      box.instanceId !== shipId ||
      !fittedExtinguisher(box.placedObjectId, item.definitionId)
    )
      continue;
    const m = db.inventoryItemMembership.itemId.find(item.id)!;
    const moved = {
      ...item,
      characterId: "",
      containerId: home,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
    };
    db.inventoryItem.id.update(moved);
    db.inventoryItemMembership.itemId.update({
      ...m,
      rootCharacterId: "",
      containerId: home,
      rootContainerId: home,
      revision: m.revision + 1n,
    });
    for (const id of new Set([home, m.containerId, m.rootContainerId])) {
      const scope = db.inventoryContainerScope.containerId.find(id);
      if (scope)
        db.inventoryContainerScope.containerId.update({
          ...scope,
          revision: scope.revision + 1n,
        });
    }
    const state = db.inventoryState.characterId.find(characterId)!;
    db.inventoryState.characterId.update({
      ...state,
      revision: state.revision + 1n,
    });
    for (const h of db.inventoryHotbar.by_character.filter(characterId))
      if (h.itemId === item.id)
        db.inventoryHotbar.id.update({ ...h, itemId: "" });
    db.itemBinding.itemId.delete(item.id);
    recordItemMove(ctx, item, moved, {
      actorId: characterId,
      causationId: "fire-return:" + visit.visitId,
    });
    markCharacterFlightDirty(ctx, characterId);
    markShipFlightDirty(ctx, shipId);
  }
}
