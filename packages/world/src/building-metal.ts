/**
 * Metal in the crates of a ship, which pays for building in the same room (#699),
 * and room in them for what a pack cannot hold when a piece is taken away. Whoever
 * may build may also use these crates: the owner of the ship and crew with cargo
 * access. What a person carries is used first.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import type { Bill } from "@sidereal/content/industry-core";
import { BUILD_PRICES, inBox, type Box } from "@sidereal/sim/factory-build";
import { activeCharacterFor } from "./active-character";
import { canAccessShipCargo } from "./cargo-containers";
import { crateInStationBeam } from "./cargo-in-beam";
import {
  addToCrate,
  beforeCrateChange,
  settleLine,
  takeFromCrate,
} from "./factory-lines";
import type { access } from "./inventory";
import { carriedGoods } from "./pack-goods";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Context | ViewCtx<InferSchema<typeof world>>;
type Access = NonNullable<ReturnType<typeof access>>;

const METALS = new Set(Object.values(BUILD_PRICES).flatMap(Object.keys));

/** The crates of one deck, cargo crates and those of lines, and the metal that lies
 * openly in them. */
function cratesOn(
  { db }: Pick<ReadContext, "db">,
  shipId: string,
  deckId: string,
) {
  const crates: { id: string; lineId: string }[] = [];
  for (const { id, deckId: deck } of db.shipCargoContainer.by_ship.filter(
    shipId,
  ))
    if (deck === deckId && !crateInStationBeam(db, id))
      crates.push({ id, lineId: "" });
  for (const line of db.factoryLine.by_instance.filter(shipId))
    if (line.deckId === deckId)
      for (const { containerId } of db.factoryStore.by_line.filter(line.id))
        crates.push({ id: containerId, lineId: line.id });
  return crates.flatMap(({ id, lineId }) => {
    const box = db.inventoryContainer.id.find(id);
    if (!box || box.kind !== "grid") return [];
    const goods: Bill = {};
    for (const { itemId } of db.inventoryItemMembership.by_container.filter(
      id,
    )) {
      const item = db.inventoryItem.id.find(itemId);
      if (item && METALS.has(item.definitionId))
        goods[item.definitionId] =
          (goods[item.definitionId] ?? 0) + (item.quantity ?? 1);
    }
    return [{ id, lineId, deckId, x: box.localX, y: box.localY, goods }];
  });
}
export const cratesWithMetal = (...at: Parameters<typeof cratesOn>) =>
  cratesOn(...at).filter(({ goods }) => Object.keys(goods).length);

/** Take what the pack does not hold out of the crates in this room. Returns the
 * change that is left for the pack: with too little everywhere, it fails there. */
export function payFromCrates(
  ctx: Context,
  a: Access,
  room: Box,
  deckId: string,
  change: Bill,
): Bill {
  const left = { ...change };
  const crates = cratesWithMetal(ctx, a.actor.shipId, deckId)
    .filter(({ x, y }) => inBox(room, x, y))
    .sort((p, q) => (p.id < q.id ? -1 : 1));
  for (const id of Object.keys(change))
    for (const crate of crates) {
      const short = -left[id]! - carriedGoods(ctx, a, id);
      const n = Math.min(short, crate.goods[id] ?? 0);
      if (n <= 0) continue;
      if (crate.lineId)
        settleLine(ctx, crate.lineId, ({ state }) => {
          takeFromCrate(ctx, crate.id, id, n);
          const { storeId } = ctx.db.factoryStore.containerId.find(crate.id)!;
          const stock = state.bins[storeId]?.stock;
          if (stock?.[id]) stock[id] -= n;
        });
      else takeFromCrate(ctx, crate.id, id, n);
      left[id]! += n;
    }
  return left;
}

/** Put goods into the crates in this room: cargo crates first, then those of lines,
 * and of these the ones with metal in them. Returns what found no room. */
export function storeInCrates(
  ctx: Context,
  a: Access,
  room: Box,
  deckId: string,
  goods: Bill,
  sourceFor?: string | ((id: string) => string | undefined),
): Bill {
  const left: Bill = {};
  const last = (crate: ReturnType<typeof cratesOn>[number]) =>
    !crate.lineId ? 0 : Object.keys(crate.goods).length ? 1 : 2;
  const crates = cratesOn(ctx, a.actor.shipId, deckId)
    .filter(({ x, y }) => inBox(room, x, y))
    .sort((p, q) => last(p) - last(q) || (p.id < q.id ? -1 : 1));
  for (const [id, n] of Object.entries(goods)) {
    const source = typeof sourceFor === "function" ? sourceFor(id) : sourceFor;
    let more = n;
    for (const crate of crates) {
      if (!more) break;
      beforeCrateChange(ctx, [crate.id]);
      more -= addToCrate(ctx, crate.id, id, more, source);
    }
    if (more) left[id] = more;
  }
  return left;
}

/** For the build window, which subscribes only while it is open. */
export function ownBuildingMetal(ctx: ViewCtx<InferSchema<typeof world>>) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const at =
    actor?.connected && ctx.db.constructionLocation.characterId.find(actor.id);
  if (!actor || !at || at.instanceId !== actor.shipId) return [];
  if (!canAccessShipCargo(ctx, actor.shipId, actor)) return [];
  return cratesWithMetal(ctx, actor.shipId, at.deckId).map(
    ({ id, x, y, goods }) => ({
      containerId: id,
      deckId: at.deckId,
      x,
      y,
      goodsJson: JSON.stringify(goods),
    }),
  );
}
