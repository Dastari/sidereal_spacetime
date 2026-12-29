import { competingSale } from "./captain-memory";
import { SHOP_TERMS } from "@sidereal/content/shop-economy";
/**
 * Selling and buying ore and metal by the kilogram (#924, #1045, #1441): the shops take as much of one kind as they have
 * room and money for, out of the containers on the cargo grid of the docked ships of the player and
 * out of what they carry. What has a price of its own is sold one by one (`ship-cargo-sale.ts`).
 */
import { SenderError, type Infer } from "spacetimedb/server";
import { CREDITS } from "@sidereal/content/currencies";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  askMany,
  mostTaken,
  payMany,
  shelfNow,
} from "@sidereal/sim/station-economy";
import {
  bulkOffers,
  bulkWorth,
  SHOP_ITEM_SOURCE,
  SHOP_REFUSAL_TEXT,
} from "@sidereal/sim/station-shops";
import { activeCharacterFor } from "./active-character";
import { isTestCopy } from "./armoury";
import {
  bumpContainerRevision,
  connectedActor,
  resolveContainerAccess,
} from "./cargo-containers";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { goodsNotOnGrid, gridStorageOf } from "./grid-storage";
import { access } from "./inventory";
import type { inventoryItem } from "./inventory-tables";
import { spendItemUnit } from "./medkit-use";
import { paySale } from "./progression";
import { synchronizeLegacyInventory } from "./scoped-inventory-authority";
import { deliveryList, stationShips } from "./station-freight";
import { ownShipsHere, saleShipsHere } from "./ship-cargo-sale";
import { moveStock, shelfRow, shopPurse } from "./station-economy";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import {
  requireOpen,
  requireShelves,
  servedAt,
  shopsInView,
  type Context,
  type ReadContext,
} from "./station-shops";
import { questEvent } from "./rules/quests";
import { gridRoomFor, putGoods } from "./ship-build-queue";
import { changeMoney, moneyOf } from "./wallet";

type Item = Infer<typeof inventoryItem.rowType>;
type Actor = ReturnType<typeof connectedActor>;

function fail(message: string): never {
  throw new SenderError(message);
}
const unitsOf = (item: Item) => item.quantity ?? 1;

/** Their own goods: no free test items, nothing bound, nothing lent for a quest. */
const canGo = (ctx: Pick<ReadContext, "db">, item: Item) =>
  (item.grade ?? 1) === 1 &&
  !item.equipmentSlot &&
  !isTestCopy(ctx, item.id) &&
  !ctx.db.itemBinding?.itemId.find(item.id) &&
  !ctx.db.inventoryItemPin.itemId.find(item.id)?.source.startsWith("lent:");

/** Goods of the player in the containers on the cargo grid of a ship. */
export const goodsOnGrid = (ctx: Pick<ReadContext, "db">, shipId: string) =>
  gridStorageOf(ctx.db, shipId).flatMap(({ container }) =>
    [...ctx.db.inventoryItem.by_container.filter(container.id)]
      .filter((item) => canGo(ctx, item))
      .map((item): Held => ({ item, shipId })),
  );
interface Held {
  item: Item;
  /** Undefined for what they carry. */
  shipId: string | undefined;
}
export const unitsIn = (held: readonly Held[]) =>
  held.reduce((sum, { item }) => sum + unitsOf(item), 0);

/** Everything the player could sell here, the ships first. */
function heldBy(
  ctx: ReadContext,
  actor: Actor,
  stationId: string,
  now?: bigint,
) {
  const inShips = saleShipsHere(ctx, actor, stationId, now).flatMap((shipId) =>
    goodsOnGrid(ctx, shipId),
  );
  const a = access(ctx);
  const carried = (a?.data.items ?? [])
    .filter((item) => a!.carriedContainer(item.containerId) && canGo(ctx, item))
    .map((item): Held => ({ item, shipId: undefined }));
  return { a, held: [...inShips, ...carried] };
}

/** Hands so many of them over. Returns how many of those came out of a shop, and whether the player
 * carried some. */
export function handOver(
  ctx: Context,
  actor: Actor,
  held: readonly Held[],
  quantity: number,
  causationId: string,
  selling = false,
) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  const touched = new Map<string, string | undefined>();
  let left = quantity,
    bought = 0;
  for (const { item, shipId } of held) {
    if (!left) break;
    const units = Math.min(left, unitsOf(item));
    left -= units;
    touched.set(item.containerId, shipId);
    if (db.inventoryItemPin.itemId.find(item.id)?.source === SHOP_ITEM_SOURCE)
      bought += units;
    if (units === unitsOf(item) && shipId)
      db.inventoryItemMembership.itemId.delete(item.id);
    spendItemUnit(ctx, item, { causationId, actorId: actor.id }, "sold", units);
  }
  for (const [containerId, shipId] of touched)
    if (shipId) {
      bumpContainerRevision(
        ctx,
        resolveContainerAccess(
          ctx,
          actor,
          containerId,
          now,
          selling ? "sell" : "cargo",
        ),
        now,
        new Set(),
      );
      markShipFlightDirty(ctx, shipId);
    }
  return { bought, carried: [...touched.values()].includes(undefined) };
}

export function ownBulkOffers(ctx: ReadContext) {
  const seen = shopsInView(ctx);
  const actor = seen && activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const { stationId } = seen.place;
  const wanted = new Set(
    seen.shops.flatMap(bulkOffers).map((o) => o.definitionId),
  );
  if (!wanted.size) return [];
  const sold = new Set(
    seen.shops
      .flatMap(bulkOffers)
      .flatMap((o) => (o.price ? [o.definitionId] : [])),
  );
  const units = new Map<string, number>();
  for (const { item } of heldBy(ctx, actor, stationId).held)
    if (wanted.has(item.definitionId))
      units.set(
        item.definitionId,
        (units.get(item.definitionId) ?? 0) + unitsOf(item),
      );
  const ships = ownShipsHere(ctx, actor, stationId);
  return [...wanted].flatMap((definitionId) => {
    const quantity = units.get(definitionId) ?? 0;
    const refusal = quantity
      ? ""
      : (ships
          .map((id) => goodsNotOnGrid(ctx.db, id, (d) => d === definitionId))
          .find((text) => text) ?? "");
    // Room for what a shop here sells of it (#1441).
    const room = sold.has(definitionId)
      ? ships.reduce(
          (max, id) =>
            Math.max(max, roomFor(ctx, id, definitionId, MOST_KG).kg),
          0,
        )
      : 0;
    return quantity || refusal || room
      ? [{ definitionId, quantity, refusal, room }]
      : [];
  });
}

/** More than the largest crate holds. */
const MOST_KG = 10_000;
/** Bought goods never join a stack that the player made or dug out: that counts as their own work. */
function roomFor(
  ctx: Pick<ReadContext, "db">,
  shipId: string,
  definitionId: string,
  quantity: number,
) {
  const { fits, ops } = gridRoomFor(
    ctx,
    shipId,
    { [definitionId]: quantity },
    (itemId) =>
      !isTestCopy(ctx, itemId) &&
      ctx.db.inventoryItemPin.itemId.find(itemId)?.source === SHOP_ITEM_SOURCE,
  );
  return { kg: fits[definitionId] ?? 0, ops };
}

export function bulkDelivery(
  ctx: Context,
  {
    shopId,
    definitionId,
    quantity,
  }: { shopId: string; definitionId: string; quantity: number },
) {
  const actor = connectedActor(ctx);
  const { place, shop } = servedAt(ctx, actor, shopId);
  if (
    !bulkOffers(shop).some(
      (o) => o.definitionId === definitionId && o.price > 0,
    ) ||
    quantity < 1 ||
    quantity > MOST_KG
  )
    fail("Choose goods for delivery");
  const { stationId } = place;
  const { selectedShipId, ships } = stationShips(ctx, actor, stationId);
  return JSON.stringify(
    deliveryList(
      stationId,
      ships,
      selectedShipId,
      (id) => roomFor(ctx, id, definitionId, quantity).kg === quantity,
    ),
  );
}

/** Buys ore or metal by the kilogram, straight into the crates on the cargo grid of the docked ships of
 * the player (#1441). */
export function buyBulkGoods(
  ctx: Context,
  args: {
    shopId: string;
    definitionId: string;
    quantity: number;
    expectedShipId?: string;
    /** What the player saw for all of them. They never pay more. */
    expectedCredits: bigint;
    operationId: string;
  },
) {
  const { shopId, definitionId, quantity, expectedCredits } = args;
  const actor = connectedActor(ctx);
  const operationId = `bulk-buy:${args.operationId}`;
  const request = JSON.stringify([
    shopId,
    definitionId,
    quantity,
    expectedCredits.toString(),
    ...(args.expectedShipId === undefined ? [] : [args.expectedShipId]),
  ]);
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  const { place, shop } = servedAt(ctx, actor, shopId);
  const { stationId } = place;
  requireOpen(ctx, place, shop);
  const offer = bulkOffers(shop).find(
    (o) => o.definitionId === definitionId && o.price > 0,
  );
  if (!offer) fail(SHOP_REFUSAL_TEXT["not-sold"]);
  if (!Number.isSafeInteger(quantity) || quantity < 1) fail("Buy at least 1");

  requireShelves(ctx, place);
  const shelf = shelfNow(
    shelfRow(ctx, stationId, shop.id, offer),
    { shop, offer },
    ctx.timestamp.microsSinceUnixEpoch,
    SHOP_TERMS,
  );
  if (shelf.quantity < quantity) fail(SHOP_REFUSAL_TEXT["sold-out"]);
  const credits = BigInt(
    askMany({ shop, offer }, shelf.quantity, quantity, SHOP_TERMS),
  );
  if (credits > expectedCredits) fail(SHOP_REFUSAL_TEXT["price-changed"]);
  if (moneyOf(ctx.db, actor.id, CREDITS).balance < credits)
    fail(SHOP_REFUSAL_TEXT["too-expensive"]);

  const { selectedShipId } = stationShips(ctx, actor, stationId);
  if (!selectedShipId || args.expectedShipId !== selectedShipId)
    fail("Delivery changed. Check the destination before buying.");
  const { kg, ops } = roomFor(ctx, selectedShipId, definitionId, quantity);
  if (kg !== quantity)
    fail("There is no room for that on the selected ship's cargo grid");
  putGoods(ctx, actor, selectedShipId, ops, SHOP_ITEM_SOURCE);
  const paid = changeMoney(ctx, actor, {
    currency: CREDITS,
    delta: -credits,
    reason: "shop-buy",
    operationId,
    ref: definitionId,
  });
  moveStock(ctx, stationId, {
    kind: "player-buy",
    actorId: actor.id,
    ref: receipt.id,
    moves: [{ shop, offer, ware: offer, change: -quantity }],
    spent: credits,
  });
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId,
    operationId,
    kind: "bulk-buy",
    request,
    targetId: definitionId,
    creditsDelta: -credits,
    resultingRevision: paid.revision,
  });
  questEvent(ctx, actor.id, {
    kind: "buy",
    item: definitionId,
    count: quantity,
  });
}

export function sellBulkGoods(
  ctx: Context,
  args: {
    shopId: string;
    definitionId: string;
    quantity: number;
    /** What the player saw for all of them. */
    expectedCredits: bigint;
    operationId: string;
  },
) {
  const { db } = ctx;
  const { shopId, definitionId, quantity, expectedCredits } = args;
  const actor = connectedActor(ctx);
  const operationId = `bulk-sell:${args.operationId}`;
  const request = JSON.stringify([
    shopId,
    definitionId,
    quantity,
    expectedCredits.toString(),
  ]);
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  const { place, shop } = servedAt(ctx, actor, shopId);
  const { stationId } = place;
  requireOpen(ctx, place, shop);
  const offer = bulkOffers(shop).find((o) => o.definitionId === definitionId);
  const d = offer && inventoryDefinition(definitionId);
  const worth = d && bulkWorth(d, shop);
  if (!worth) fail("This shop does not deal in that");
  if (!Number.isSafeInteger(quantity) || quantity < 1) fail("Sell at least 1");

  requireShelves(ctx, place);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const shelf = {
    full: offer.full,
    swing: offer.swing,
    quantity: shelfNow(
      shelfRow(ctx, stationId, shop.id, offer),
      { shop, offer },
      now,
      SHOP_TERMS,
    ).quantity,
  };
  if (mostTaken(worth, shelf, quantity, 1n << 60n, SHOP_TERMS) < quantity)
    fail(SHOP_REFUSAL_TEXT.enough);
  const credits = payMany(worth, shelf, quantity, SHOP_TERMS);
  if (credits < 1n) fail("That is not worth one credit yet. Bring more");
  if (credits < expectedCredits) fail(SHOP_REFUSAL_TEXT["price-changed"]);
  if (shopPurse(ctx, stationId, now) < credits)
    fail(SHOP_REFUSAL_TEXT["no-purse"]);

  const { a, held: all } = heldBy(ctx, actor, stationId, now);
  const held = all.filter(({ item }) => item.definitionId === definitionId);
  if (unitsIn(held) < quantity)
    fail(
      ownShipsHere(ctx, actor, stationId)
        .map((id) => goodsNotOnGrid(db, id, (other) => other === definitionId))
        .find((text) => text) ?? "You do not have that many here",
    );
  const { bought, carried } = handOver(
    ctx,
    actor,
    held,
    quantity,
    receipt.id,
    true,
  );
  if (a && carried) {
    synchronizeLegacyInventory(ctx, actor.id, a.data);
    const state = db.inventoryState.characterId.find(actor.id)!;
    db.inventoryState.characterId.update({
      ...state,
      revision: state.revision + 1n,
    });
    markShipFlightDirty(ctx, actor.shipId);
  }
  competingSale(ctx, stationId, shop.id, definitionId, actor.id);
  if (bought < quantity)
    paySale(
      ctx,
      actor.id,
      d.name,
      (credits * BigInt(quantity - bought)) / BigInt(quantity),
    );
  moveStock(ctx, stationId, {
    kind: "player-sell",
    actorId: actor.id,
    ref: receipt.id,
    moves: [{ shop, offer, ware: offer, change: quantity }],
    paid: credits,
  });
  const paid = changeMoney(ctx, actor, {
    currency: CREDITS,
    delta: credits,
    reason: "shop-sell",
    operationId,
    ref: definitionId,
  });
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId,
    operationId,
    kind: "bulk-sell",
    request,
    targetId: definitionId,
    creditsDelta: credits,
    resultingRevision: paid.revision,
  });
}
