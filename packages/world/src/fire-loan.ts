import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { fittedExtinguisher } from "@sidereal/sim/ship-fire";
import type world from "./index";
import { recordItemMove } from "./lifecycle";
import {
  markCharacterFlightDirty,
  markShipFlightDirty,
} from "./construction-flight-dirty";

type Context = ReducerCtx<InferSchema<typeof world>>;
export const fireLoanPrefix = "fire-loan:";
export const fireLoan = (cause?: string) =>
  cause?.startsWith(fireLoanPrefix)
    ? cause.slice(fireLoanPrefix.length)
    : undefined;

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
