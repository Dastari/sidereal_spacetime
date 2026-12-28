import {
  itemKey,
  gradedMaterial,
  stockKey,
} from "@sidereal/content/material-stock";
/**
 * Goods in the crates of a ship: metal pays for building in the same room (#699),
 * and the parts of a recipe go from there into a machine by hand (#1251). There is
 * also room in them for what a pack cannot hold when a piece is taken away. Whoever
 * may build may also use these crates: the owner of the ship and crew with cargo
 * access. What a person carries is used first.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import type { Bill } from "@sidereal/content/industry-core";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { BUILD_PRICES, inBox, type Box } from "@sidereal/sim/factory-build";
import { activeCharacterFor } from "./active-character";
import { canAccessShipCargo } from "./cargo-containers";
import {
  addToCrate,
  beforeCrateChange,
  settleLine,
  takeFromCrate,
} from "./factory-lines";
import { lotsOf, type Origins } from "./goods-origin";
import { workshopStock } from "./workshop-grid";
import { visitDeckId } from "./station-visit";
import { gridStorageOf } from "./grid-storage";
import type { access } from "./inventory";
import { carriedGoods } from "./pack-goods";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Context | ViewCtx<InferSchema<typeof world>>;
type Access = NonNullable<ReturnType<typeof access>>;

const METALS: ReadonlySet<string> = new Set(
  Object.values(BUILD_PRICES).flatMap(Object.keys),
);
let useful: ReadonlySet<string> | undefined;
/** Metal, and everything that some recipe asks for. */
const usefulGoods = () =>
  (useful ??= new Set([
    ...METALS,
    ...[...manufacturingCatalog().values()].flatMap(({ recipe, recycled }) =>
      Object.keys({ ...recipe?.inputs, ...recycled?.inputs }).flatMap((id) =>
        gradedMaterial(id) ? [id, stockKey(id, 2), stockKey(id, 3)] : [id],
      ),
    ),
  ]));

/** The crates of one deck, those on the cargo grid (#1241) and those of lines, and what of `wanted`
 * lies openly in them. */
function cratesOn(
  { db }: Pick<ReadContext, "db">,
  shipId: string,
  deckId: string,
  wanted = METALS,
) {
  const crates: { id: string; lineId: string }[] = [];
  for (const { crate } of gridStorageOf(db, shipId))
    if (crate.deckId === deckId) crates.push({ id: crate.id, lineId: "" });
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
      if (item && wanted.has(itemKey(item)))
        goods[itemKey(item)] =
          (goods[itemKey(item)] ?? 0) + (item.quantity ?? 1);
    }
    return [{ id, lineId, deckId, x: box.localX, y: box.localY, goods }];
  });
}
const cratesWith = (...at: Parameters<typeof cratesOn>) =>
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
  const wanted = new Set(Object.keys(change));
  const crates = cratesWith(ctx, a.actor.shipId, deckId, wanted)
    .filter(({ x, y }) => inBox(room, x, y))
    .sort((p, q) => (p.id < q.id ? -1 : 1));
  for (const id of Object.keys(change))
    for (const crate of crates) {
      const short = -left[id]! - carriedGoods(ctx, a, id);
      const n = Math.min(short, crate.goods[id] ?? 0);
      if (n <= 0) continue;
      if (crate.lineId) {
        const paid = settleLine(ctx, crate.lineId, ({ state }) => {
          takeFromCrate(ctx, crate.id, id, n);
          const { storeId } = ctx.db.factoryStore.containerId.find(crate.id)!;
          const stock = state.bins[storeId]?.stock;
          if (stock?.[id]) stock[id] -= n;
        });
        if (!paid)
          throw new SenderError(
            "Cannot take goods from a stopped production line. Move them to your pack first.",
          );
      } else takeFromCrate(ctx, crate.id, id, n);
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
  origins: Origins,
): Bill {
  const left: Bill = {};
  const last = (crate: ReturnType<typeof cratesOn>[number]) =>
    !crate.lineId ? 0 : Object.keys(crate.goods).length ? 1 : 2;
  const crates = cratesOn(ctx, a.actor.shipId, deckId)
    .filter(({ x, y }) => inBox(room, x, y))
    .sort((p, q) => last(p) - last(q) || (p.id < q.id ? -1 : 1));
  for (const [id, n] of Object.entries(goods)) {
    for (const { source, quantity } of lotsOf(id, n, origins)) {
      let more = quantity;
      for (const crate of crates) {
        if (!more) break;
        beforeCrateChange(ctx, [crate.id]);
        more -= addToCrate(ctx, crate.id, id, more, source);
      }
      if (more) left[id] = (left[id] ?? 0) + more;
    }
  }
  return left;
}

/** For the windows of the build view and of a machine, which subscribe only while
 * they are open. */
export function ownBuildingMetal(ctx: ViewCtx<InferSchema<typeof world>>) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const visit =
    actor?.connected && ctx.db.stationVisit?.characterId.find(actor.id);
  if (actor && visit) {
    const goods = workshopStock(ctx, actor, visit.stationId, usefulGoods());
    return Object.keys(goods).length
      ? [
          {
            containerId: visit.stationId,
            deckId: visitDeckId(visit),
            x: 0,
            y: 0,
            goodsJson: JSON.stringify(goods),
          },
        ]
      : [];
  }
  const at =
    actor?.connected && ctx.db.constructionLocation.characterId.find(actor.id);
  if (!actor || !at || at.instanceId !== actor.shipId) return [];
  if (!canAccessShipCargo(ctx, actor.shipId, actor)) return [];
  return cratesWith(ctx, actor.shipId, at.deckId, usefulGoods()).map(
    ({ id, x, y, goods }) => ({
      containerId: id,
      deckId: at.deckId,
      x,
      y,
      goodsJson: JSON.stringify(goods),
    }),
  );
}
