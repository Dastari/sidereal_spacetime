/**
 * The second-hand corner (#1438): a rare piece that a player sold to a shop has no shelf there, so it
 * lies in the corner of that shop until somebody buys exactly this one. Sold means gone.
 */
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { CREDITS } from "@sidereal/content/currencies";
import { SECOND_HAND } from "@sidereal/content/economy-private";
import type { StationShop } from "@sidereal/content/station-shops";
import {
  secondHandPrice,
  SHOP_ITEM_SOURCE,
  shopRefusalText,
} from "@sidereal/sim/station-shops";
import { SenderError } from "spacetimedb/server";
import { transaction } from "./inventory";
import { itemDefinitions } from "./item-definitions";
import { rollOf } from "./item-gear";
import { forgetRoll } from "./item-rolls";
import { recordLifecycleEvent } from "./lifecycle";
import { spendItemUnit } from "./medkit-use";
import { moveStock } from "./station-economy";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import {
  deliver,
  requireOpen,
  servedAt,
  shopsInView,
  type Context,
  type ReadContext,
} from "./station-shops";
import { changeMoney, moneyOf } from "./wallet";

type Item = Parameters<typeof spendItemUnit>[1];
const cornerOf = (
  { db }: Pick<ReadContext, "db">,
  stationId: string,
  shopId: string,
) =>
  [...(db.stationSecondHand?.by_station.filter(stationId) ?? [])]
    .filter((row) => row.shopId === shopId)
    .sort((a, b) => (a.soldMicros < b.soldMicros ? -1 : 1));

/** A shop took this item. With a shelf for it, it is one more of those there. Without one it goes into
 * the corner, and the oldest piece there makes room. */
export function takeSold(
  ctx: Context,
  item: Item,
  cause: { causationId: string; actorId: string },
  at: { stationId: string; shop: StationShop; shelf: boolean },
) {
  const { db } = ctx,
    aside =
      !at.shelf &&
      !!db.stationSecondHand &&
      !!db.itemRoll?.itemId.find(item.id);
  spendItemUnit(ctx, item, cause, "sold", 1, aside);
  // In the arena nothing is lost, so there it is not here either.
  if (!aside || db.inventoryItem.id.find(item.id)) return;
  const old = cornerOf(ctx, at.stationId, at.shop.id);
  for (const { itemId, definitionId } of old.slice(
    0,
    Math.max(0, old.length + 1 - SECOND_HAND.most),
  )) {
    db.stationSecondHand.itemId.delete(itemId);
    db.inventoryItemPin.itemId.delete(itemId);
    forgetRoll(ctx, itemId);
    recordLifecycleEvent(
      ctx,
      {
        objectId: itemId,
        objectKind: "item",
        definitionRef: definitionId,
        frameId: at.stationId,
      },
      "object.destroyed",
      cause,
      { reason: "second-hand-full" },
    );
  }
  db.stationSecondHand.insert({
    itemId: item.id,
    stationId: at.stationId,
    shopId: at.shop.id,
    definitionId: item.definitionId,
    soldMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

const priceOf = (
  { db }: Pick<ReadContext, "db">,
  shop: StationShop,
  d: InventoryDefinition,
  itemId: string,
) => secondHandPrice(shop, d, rollOf(db, { id: itemId, definitionId: d.id }));

export function visibleSecondHand(ctx: ReadContext) {
  const seen = shopsInView(ctx);
  if (!seen) return [];
  const defs = itemDefinitions(ctx),
    shops = new Map(seen.shops.map((shop) => [shop.id, shop]));
  return [
    ...ctx.db.stationSecondHand.by_station.filter(seen.place.stationId),
  ].flatMap(({ itemId, shopId, definitionId, soldMicros }) => {
    const shop = shops.get(shopId),
      d = shop && defs.find({ id: itemId, definitionId });
    return d
      ? [
          {
            ...{ itemId, shopId, definitionId, soldMicros },
            credits: priceOf(ctx, shop!, d, itemId),
          },
        ]
      : [];
  });
}

export function buySecondHand(
  ctx: Context,
  args: {
    shopId: string;
    itemId: string;
    /** What the customer saw. */
    expectedCredits: bigint;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  const { shopId, itemId } = args,
    request = [shopId, itemId, args.expectedCredits.toString()];
  transaction(ctx, args, "second-hand-buy", request, (a) => {
    const operationId = `second-hand:${args.operationId}`,
      receipt = checkStationReceipt(
        ctx,
        a.actor.id,
        operationId,
        JSON.stringify(request),
      );
    if (receipt.replay) return;
    const { place, shop } = servedAt(ctx, a.actor, shopId);
    requireOpen(ctx, place, shop);
    const no = (reason: Parameters<typeof shopRefusalText>[1]) => {
        throw new SenderError(shopRefusalText(shop, reason));
      },
      row = ctx.db.stationSecondHand.itemId.find(itemId);
    if (row?.stationId !== place.stationId || row.shopId !== shopId)
      throw new SenderError("Somebody else has bought this one");
    const { definitionId } = row,
      d = a.defs.item({ id: itemId, definitionId }),
      credits = priceOf(ctx, shop, d, itemId);
    if (credits > args.expectedCredits) no("price-changed");
    if (moneyOf(ctx.db, a.actor.id, CREDITS).balance < credits)
      no("too-expensive");
    ctx.db.stationSecondHand.itemId.delete(itemId);
    deliver(ctx, a, { definitionId }, 1, receipt.id, false, {
      again: itemId,
      itemSource: SHOP_ITEM_SOURCE,
    });
    const paid = changeMoney(ctx, a.actor, {
      currency: CREDITS,
      delta: -credits,
      reason: "shop-buy",
      operationId,
      ref: itemId,
    });
    moveStock(ctx, place.stationId, {
      kind: "player-buy",
      actorId: a.actor.id,
      ref: receipt.id,
      moves: [
        {
          shop,
          ware: {
            definitionId,
            quality:
              rollOf(ctx.db, { id: itemId, definitionId })?.quality ?? "common",
          },
          change: -1,
        },
      ],
      spent: credits,
    });
    writeStationReceipt(ctx, {
      id: receipt.id,
      actorId: a.actor.id,
      stationId: place.stationId,
      operationId,
      kind: "second-hand-buy",
      request: JSON.stringify(request),
      targetId: itemId,
      creditsDelta: -credits,
      resultingRevision: paid.revision,
    });
  });
}
