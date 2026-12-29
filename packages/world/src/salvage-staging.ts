/** A batch uses ordinary ship-local loot, one free metre of deck per parcel.
 * Only the trip to the crate is a job. Losing the job never loses the freight. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { prefabCargoGrids, prefabOrigin } from "@sidereal/content/ship-prefab";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { PREFAB_DECK_ID } from "@sidereal/sim/prefab-construction";
import { inDoorway, type LogicChamber } from "@sidereal/sim/ship-logic-model";
import type { P2 } from "@sidereal/sim/eva";
import type world from "./index";
import type { ShipPrefabBinding } from "./ship-logic";
import { constructionCollision } from "./construction-doors";
import { placeKeptForBeam } from "./cargo-in-beam";
import { holdsBoundItem } from "./item-binding";
import { numberSetting } from "./salvage-doorway";

type Context = ReducerCtx<InferSchema<typeof world>>;
export type FloorPlace = { deckId: string; x: number; y: number; at: P2 };
export const batchSize = numberSetting(
  "batch",
  "Maximum loads before refill",
  "loads",
  8,
  1,
  16,
  0,
);
export const batchTime = numberSetting(
  "batch-time",
  "Maximum time holding freight in vacuum",
  "s",
  45,
  1,
  120,
);
export const batchIdle = numberSetting(
  "batch-idle",
  "Wait for the next pickup before refill",
  "s",
  0.6,
  0.1,
  5,
);

/** Wrecks, bodies, contracts and loads requiring several drone trips still
 * use the single handover. Only a loose parcel can occupy one floor tile. */
export function looseParcel(ctx: Context, id: string) {
  const pile = ctx.db.salvageContainer.id.find(id);
  if (
    !pile ||
    pile.shipId ||
    !ctx.db.inventoryContainer.id.find(pile.containerId) ||
    pile.id.startsWith("load:") ||
    (pile.kind !== "scrap" &&
      pile.kind !== "ore_chunk" &&
      pile.kind !== "loot_crate")
  )
    return false;
  const items = ctx.db.inventoryItem.by_container
    .filter(pile.containerId)
    [Symbol.iterator]();
  const item = items.next().value;
  return (
    !!item &&
    !item.characterId &&
    !item.equipmentSlot &&
    !ctx.db.itemRoll.itemId.find(item.id) &&
    ctx.db.inventoryContainer.by_parent_item
      .filter(item.id)
      [Symbol.iterator]()
      .next().done &&
    !holdsBoundItem(ctx, item.id) &&
    !!items.next().done
  );
}

/** A movable obstruction (undefined) can clear. If even the empty
 * deck has no place (null), hand each parcel through the lock alone. */
export function floorPlace(
  ctx: Context,
  b: ShipPrefabBinding,
  chamber: LogicChamber,
  check?: FloorPlace,
): FloorPlace | null | undefined {
  const { shipId } = b,
    { db } = ctx;
  const instance = db.constructionInstance.id.find(shipId);
  const deck = [...db.constructionDeck.by_instance.filter(shipId)].find(
    (d) => d.sourceDeckId === PREFAB_DECK_ID,
  );
  if (!instance || !deck) return;
  const frame = constructionCollision(ctx, instance, deck.id);
  const [ox, oy] = prefabOrigin(b.doc);
  const cargo = [...db.salvageContainer.by_ship.filter(shipId)].filter(
    (p) => p.deckId === deck.id,
  );
  const crew = [...db.character.by_ship.filter(shipId)].filter(
    (c) => c.connected && !db.evaBody.characterId.find(c.id),
  );
  const free = (at: P2) => {
    const [u, v] = at,
      x = v + ox - 0.5,
      y = oy - u - 0.5;
    if (
      b.logic?.doors.some((d) => inDoorway(d, at, 0.5)) ||
      cargo.some((c) => Math.abs(c.x - u) < 1 && Math.abs(c.y - v) < 1) ||
      crew.some((c) => Math.hypot(c.localX - u, c.localY - v) < 0.8) ||
      !canOccupyDeck(
        frame,
        { shipId, deckId: deck.id, position: [u, v] },
        0.5,
      ) ||
      placeKeptForBeam(
        db,
        shipId,
        deck.id,
        { x, y, width: 1, height: 1 },
        check,
      )
    )
      return;
    return { at, x, y, deckId: deck.id };
  };
  if (check) return check.deckId === deck.id ? free(check.at) : undefined;
  const grid = prefabCargoGrids(b.doc).find(
    (g) => g.room === chamber.room,
  )?.rect;
  const [x0, y0, x1, y1] = grid
    ? [oy - grid[3], grid[0] - ox, oy - grid[1], grid[2] - ox]
    : chamber.bounds;
  const positions = function* () {
    for (let u = x0 + 0.5; u <= x1 - 0.5; u++)
      for (let v = y0 + 0.5; v <= y1 - 0.5; v++) {
        yield [u, v] as P2;
      }
  };
  for (const at of positions()) {
    const place = free(at);
    if (place) return place;
  }
  // Ignore moveable cargo on this second pass, retaining the drive,
  // tank, deck walls and other installed machinery.
  const fixed = ({ id }: { id: string }) => !id.startsWith("ship-cargo:");
  const empty = {
    ...frame,
    obstacles: frame.obstacles.filter(fixed),
    segments: frame.segments.filter(fixed),
  };
  for (const at of positions())
    if (
      !b.logic?.doors.some((d) => inDoorway(d, at, 0.5)) &&
      canOccupyDeck(empty, { shipId, deckId: deck.id, position: at }, 0.5)
    )
      return undefined;
  return null;
}
