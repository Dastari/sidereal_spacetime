/**
 * Missiles and torpedoes lie as single long pieces since a person loads them by hand; before, up to
 * eight shared the crate of a stack. Whatever still lies in the old way is laid out piece by piece
 * where it is, and its owner is paid for what no longer finds a place. Once after the module starts.
 */
import { restoreAmmoGrid } from "./ammo-cargo";
import { AMMO_MAGAZINE_KIND } from "@sidereal/sim/ship-ammo-store";
import { CREDITS } from "@sidereal/content/currencies";
import {
  shipAmmoItemId,
  shipAmmoPrice,
} from "@sidereal/content/ship-ammunition";
import { itemSize } from "@sidereal/sim/inventory";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { itemDefinitions } from "./item-definitions";
import { insertShipStock } from "./ship-cargo-operator";
import { changeMoney } from "./wallet";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Rect = { x: number; y: number; width: number; height: number };
const PIECES = new Map(
  ["missile-std", "torpedo-hvy"].map((type) => [shipAmmoItemId(type), type]),
);
const apart = (a: Rect, b: Rect) =>
  a.x + a.width <= b.x ||
  b.x + b.width <= a.x ||
  a.y + a.height <= b.y ||
  b.y + b.height <= a.y;

export function layOutOldOrdnance(ctx: Context) {
  const { db } = ctx,
    boxes = new Set<string>();
  // Include crates in station storage or transit, even when there is no
  // active owner. Snapshot the keys before deleting any policy rows.
  const legacy: string[] = [];
  for (const row of db.inventoryContainerSlotPolicy?.iter() ?? [])
    if (row.fixtureKind === AMMO_MAGAZINE_KIND) legacy.push(row.containerId);
  for (const id of legacy) restoreAmmoGrid(ctx, id);
  for (const item of db.inventoryItem.iter())
    if (item.containerId && PIECES.has(item.definitionId))
      boxes.add(item.containerId);
  for (const id of boxes) layOut(ctx, id);
}
function layOut(ctx: Context, containerId: string) {
  const { db } = ctx,
    box = db.inventoryContainer.id.find(containerId);
  if (!box) return;
  const defs = itemDefinitions(ctx),
    taken: Rect[] = [],
    rectOf = (item: Parameters<typeof itemSize>[0]) => ({
      ...{ x: item.x, y: item.y },
      ...itemSize(item, defs.item(item)),
    }),
    fits = (r: Rect) =>
      r.x + r.width <= box.width &&
      r.y + r.height <= box.height &&
      taken.every((t) => apart(t, r)),
    items = [...db.inventoryItem.by_container.filter(containerId)],
    pieces = items.filter((i) => PIECES.has(i.definitionId));
  for (const item of items)
    if (!pieces.includes(item)) taken.push(rectOf(item));
  // Good as they lie: nothing to do, and nothing is written.
  const wrong = pieces.filter((item) => {
    const rect = rectOf(item);
    if (item.quantity !== 1 || !fits(rect)) return true;
    taken.push(rect);
    return false;
  });
  const free = (definitionId: string) => {
    for (const rotated of [false, true])
      for (let y = 0; y < box.height; y++)
        for (let x = 0; x < box.width; x++) {
          const at = { x, y, rotated, id: "", definitionId, containerId },
            rect = rectOf({ ...at, equipmentSlot: "" });
          if (!fits(rect)) continue;
          taken.push(rect);
          return { x, y, rotated };
        }
    return undefined;
  };
  const scope = db.inventoryContainerScope.containerId.find(containerId);
  for (const item of wrong) {
    let left = item.quantity;
    const at = free(item.definitionId);
    if (at) {
      db.inventoryItem.id.update({ ...item, ...at, quantity: 1 });
      left--;
    } else {
      db.inventoryItemMembership.itemId.delete(item.id);
      db.inventoryItemPin.itemId.delete(item.id);
      db.inventoryItem.id.delete(item.id);
    }
    for (; scope && at && left > 0; left--) {
      const next = free(item.definitionId);
      if (!next) break;
      const { definitionId } = item;
      insertShipStock(ctx, defs, box, scope, [
        { ...next, definitionId, quantity: 1 },
      ]);
    }
    const owner = db.character.id.find(
      item.characterId ||
        db.gameShipAccess.shipId.find(scope?.instanceId || box.shipId)
          ?.characterId ||
        "",
    );
    if (left > 0 && owner)
      changeMoney(ctx, owner, {
        currency: CREDITS,
        delta: BigInt(left * shipAmmoPrice(PIECES.get(item.definitionId)!)),
        reason: "ship-rearm",
        operationId: `old-ordnance:${item.id}`,
        ref: scope?.instanceId || box.shipId,
      });
  }
}
