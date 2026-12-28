/** A boxed part stays on the grid, with its identity, mass and pin, until
 * the fitting step commits. Cancelling only releases the reservation. */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { readOrigins, type Origins } from "./goods-origin";
import { cratesOnGrid } from "./grid-storage";
import { spendItemUnit } from "./medkit-use";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = ViewCtx<InferSchema<typeof world>>["db"];

export function freePartBoxes(db: Db, shipId: string) {
  const boxes = cratesOnGrid(db, shipId).filter(
    ({ crate }) => crate.sizeClass === "ship-part-box",
  );
  if (!boxes.length) return [];
  const held = reservedPartBoxes(db, shipId);
  return boxes.filter(({ crate }) => !held.has(crate.id));
}

export function reservedPartBoxes(db: Db, shipId: string) {
  const queue = db.shipBuildQueue.shipId.find(shipId);
  const owner = db.ownStation?.shipId.find(shipId);
  const building =
    owner &&
    [...db.shipBuildQueue.by_character.filter(owner.characterId)].find(
      (q) => q.stationId === shipId && q.newShipJson,
    );
  const held = [queue, building].flatMap((q) =>
    q ? (readOrigins(q.craftedJson, {}).boxes ?? []) : [],
  );
  return new Set(held.map((b) => b.containerId));
}

export function fitPartBoxes(
  ctx: Context,
  shipId: string,
  lot: Origins,
  cause: { actorId: string; causationId: string },
) {
  const { db } = ctx;
  for (const { containerId, itemId, definitionId } of lot.boxes ?? []) {
    const crate = db.shipCargoContainer.id.find(containerId);
    const item = db.inventoryItem.id.find(itemId);
    if (
      crate?.shipId !== shipId ||
      crate.sizeClass !== "ship-part-box" ||
      item?.containerId !== containerId ||
      item.definitionId !== definitionId ||
      item.quantity !== 1
    )
      throw Error("The reserved boxed part is no longer here");
    db.inventoryItemMembership.itemId.delete(itemId);
    spendItemUnit(ctx, item, cause, "fitted");
    db.inventoryContainerScope.containerId.delete(containerId);
    db.inventoryContainer.id.delete(containerId);
    db.shipCargoContainer.id.delete(containerId);
    markShipFlightDirty(ctx, shipId);
  }
}
