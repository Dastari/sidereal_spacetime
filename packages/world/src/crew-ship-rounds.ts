/**
 * The rounds of a ship that the computer flies: goods like those of a player's ship. Its weapons come
 * loaded, they fill up from the crate on its cargo grid and from nothing else, and what is left when it
 * is lost lies beside the wreck.
 */
import { SHIP_AMMO_DEFINITIONS } from "@sidereal/content/ship-ammunition";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { gridStorageOf } from "./grid-storage";
import type world from "./index";
import { itemDefinitions } from "./item-definitions";
import { findGridSlot } from "./salvage";
import {
  ammoBoxes,
  fitAmmoStores,
  removeItem,
  roundsIn,
  settleAmmoStore,
} from "./ship-ammo-stores";
import { insertShipStock } from "./ship-cargo-operator";
import { issueStarterSmallCrates } from "./first-cargo";
import { issueCargoCrate } from "./ship-stores-fit";

type Context = ReducerCtx<InferSchema<typeof world>>;
const ROUNDS = new Map(SHIP_AMMO_DEFINITIONS.map((d) => [d.id, d]));

/** For a ship that was just made: full weapons, and with `spare` one more load of each in a crate. */
export function armCrewShip(ctx: Context, shipId: string, spare: boolean) {
  const { db } = ctx;
  fitAmmoStores(ctx, shipId);
  const loads = spare ? roundsIn(ctx, shipId) : [];
  if (!loads.length) {
    issueStarterSmallCrates(ctx, shipId);
    return;
  }
  const crate = db.inventoryContainer.id.find(issueCargoCrate(ctx, shipId))!,
    stacks: Parameters<typeof insertShipStock>[4] = [],
    taken: { x: number; y: number; w: number; h: number }[] = [];
  for (const { definitionId, quantity } of loads) {
    const { width, height, maxStack = 1 } = ROUNDS.get(definitionId)!;
    for (let left = quantity; left > 0; left -= maxStack) {
      const at = findGridSlot(crate.width, crate.height, taken, width, height);
      if (!at) break;
      taken.push({
        ...{ x: at.x, y: at.y },
        ...(at.rotated ? { w: height, h: width } : { w: width, h: height }),
      });
      stacks.push({ definitionId, ...at, quantity: Math.min(left, maxStack) });
    }
  }
  insertShipStock(
    ctx,
    itemDefinitions(ctx),
    crate,
    db.inventoryContainerScope.containerId.find(crate.id)!,
    stacks,
  );
  issueStarterSmallCrates(ctx, shipId);
}

/** All rounds that are still in its weapons and on its cargo grid, out of the ship. */
export function takeRoundsOff(ctx: Context, shipId: string) {
  const { db } = ctx,
    left = new Map<string, number>();
  for (const id of [
    ...ammoBoxes(db, shipId).values(),
    ...gridStorageOf(db, shipId).map(({ container }) => container.id),
  ]) {
    settleAmmoStore(ctx, id);
    for (const item of [...db.inventoryItem.by_container.filter(id)]) {
      if (!ROUNDS.has(item.definitionId)) continue;
      left.set(
        item.definitionId,
        (left.get(item.definitionId) ?? 0) + item.quantity,
      );
      removeItem(ctx, item.id);
    }
  }
  return [...left].map(([definitionId, count]) => ({
    ...{ definitionId, count, quality: "" },
  }));
}
