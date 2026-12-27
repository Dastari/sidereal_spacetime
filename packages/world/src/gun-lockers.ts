/**
 * The gun lockers of a ship (#654): ordinary containers with the places of a
 * rack. What stands behind the glass is sent to everybody who sees the room.
 */
import { activeCharacterFor } from "./active-character";
import { propertyAllows } from "./station-lock-rights";
import type { Identity } from "spacetimedb";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { SHOWING_STORAGE, storageLooks } from "@sidereal/sim/gun-locker";
import { FITTED_STORAGE, placesInFitting } from "@sidereal/sim/fitted-storage";
import { parseContainerSlotPolicy } from "@sidereal/sim/inventory-slot-policy";
import { storagePlaceDesign } from "@sidereal/sim/prefab-cargo-sockets";
import { issueMissingStorage } from "./ship-cargo-operator";
import { visitedDeck } from "./interior-visibility";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/** The lockers from before they had places, and the storage that a ship was issued without, aboard
 * the ships of a player: done when they enter the world, so the shortcuts are there from
 * the start. */
export function fitLockersOf(ctx: Context, owner: Identity) {
  const { db } = ctx;
  for (const { shipId } of [...db.gameShipAccess.by_owner.filter(owner)]) {
    issueMissingStorage(ctx, shipId);
    for (const { containerId } of [
      ...db.instanceInventoryBinding.by_instance.filter(shipId),
    ])
      fitLocker(ctx, containerId);
  }
}

/** A gun or suit locker from before it had places gets them as soon as all of its contents
 * have one: when its owner comes back, else with the next move. Until then it keeps its box. */
export function fitLocker(ctx: Context, containerId: string) {
  const { db } = ctx,
    scope = db.inventoryContainerScope.containerId.find(containerId),
    fitting =
      scope && FITTED_STORAGE[storagePlaceDesign(scope.placedObjectId) ?? ""];
  if (
    scope?.rootKind !== "instance" ||
    !fitting ||
    db.inventoryContainerSlotPolicy.containerId.find(containerId)
  )
    return;
  const box = db.inventoryContainer.id.find(containerId)!,
    items = [...db.inventoryItem.by_container.filter(containerId)],
    places = placesInFitting(fitting, items);
  // Other sizes and limits belong to a locker that was set up for something else.
  if (!places || box.kind !== "grid") return;
  for (const { id, x, y, rotated } of places) {
    db.inventoryItem.id.update({
      ...db.inventoryItem.id.find(id)!,
      x,
      y,
      rotated,
    });
    const m = db.inventoryItemMembership.itemId.find(id);
    if (m)
      db.inventoryItemMembership.itemId.update({
        ...m,
        revision: m.revision + 1n,
      });
  }
  const { width, height, maxMassKg, policy } = fitting;
  db.inventoryContainer.id.update({ ...box, width, height, maxMassKg });
  db.inventoryContainerScope.containerId.update({
    ...scope,
    revision: scope.revision + 1n,
  });
  db.inventoryContainerSlotPolicy.insert({
    containerId,
    instanceId: scope.instanceId,
    fixtureKind: policy.fixtureKind,
    policyJson: JSON.stringify(policy),
    revision: 1n,
  });
}

/** The guns behind glass and what stands on open shelves, in the rooms the caller sees aboard. Only the kind of
 * thing: no item, no owner, and nothing of the drawer. */
export function visibleGunLockers(ctx: ReadContext) {
  const visit = visitedDeck(ctx);
  if (!visit) return [];
  const { db } = ctx;
  let sight: ReturnType<typeof visit.visibility> | undefined;
  return [
    ...db.instanceInventoryBinding.by_instance.filter(visit.instance.id),
  ].flatMap(({ containerId, deckId, placedObjectId }) => {
    if (
      deckId !== visit.deck.id ||
      !SHOWING_STORAGE.has(storagePlaceDesign(placedObjectId) ?? "")
    )
      return [];
    const actor = activeCharacterFor(db, ctx.sender);
    if (
      db.propertyLock &&
      (!actor ||
        !propertyAllows(ctx, visit.instance.id, "storage", containerId, actor))
    )
      return [];
    const scope = db.inventoryContainerScope.containerId.find(containerId),
      box = scope && db.inventoryContainer.id.find(containerId);
    // Where one stands to open it, so always inside its room.
    if (
      !box ||
      !(sight ??= visit.visibility()).isPointVisible(
        scope.accessX,
        scope.accessY,
      )
    )
      return [];
    const row = db.inventoryContainerSlotPolicy.containerId.find(containerId);
    return storageLooks(
      storagePlaceDesign(placedObjectId)!,
      row ? parseContainerSlotPolicy(row.policyJson, box) : undefined,
      db.inventoryItem.by_container.filter(containerId),
    ).map((look) => ({
      id: `${containerId}|${look.slotId}`,
      rackId: placedObjectId,
      ...look,
    }));
  });
}
