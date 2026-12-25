/**
 * Selling straight out of a docked ship (#1241). A shop takes goods from the containers on the cargo
 * grid of a ship at this station. What stands anywhere else aboard is shown with the reason and is
 * not sold; what a character carries is sold by `sellShopItem`.
 */
import { SenderError, type Infer } from "spacetimedb/server";
import { CREDITS } from "@sidereal/content/currencies";
import { shopOffers } from "@sidereal/content/station-shops";
import { payTotal, shelfNow, takesMore } from "@sidereal/sim/station-economy";
import { SHOP_REFUSAL_TEXT, shopTakesBack } from "@sidereal/sim/station-shops";
import {
  bumpContainerRevision,
  connectedActor,
  resolveContainerAccess,
} from "./cargo-containers";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { gridStorageOf, otherStorageOf, whereNotOnGrid } from "./grid-storage";
import type { inventoryContainer, inventoryItem } from "./inventory-tables";
import { itemDefinitions } from "./item-definitions";
import { rollOf } from "./item-gear";
import { recordLifecycleEvent } from "./lifecycle";
import { spendItemUnit } from "./medkit-use";
import { moveStock, shelfRow, shopPurse } from "./station-economy";
import { dockedShips } from "./station-freight";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import {
  requireOpen,
  requireShelves,
  resaleOf,
  servedAt,
  shopsInView,
  type Context,
  type ReadContext,
} from "./station-shops";
import { changeMoney } from "./wallet";
import { activeCharacterFor } from "./active-character";

type Item = Infer<typeof inventoryItem.rowType>;
type Container = Infer<typeof inventoryContainer.rowType>;

function fail(message: string): never {
  throw new SenderError(message);
}

/** Only the owner sells the cargo of a ship: the money goes to whoever sells. */
const ownShipsHere = (
  ctx: Pick<ReadContext, "db">,
  actor: ReturnType<typeof connectedActor>,
  stationId: string,
) =>
  dockedShips(ctx, stationId).filter((id) =>
    ctx.db.ship.id.find(id)?.owner.isEqual(actor.owner),
  );

/** What the shops pay for one of these, or why they never buy it. */
function worthOf(
  ctx: Pick<ReadContext, "db">,
  defs: ReturnType<typeof itemDefinitions>,
  item: Item,
) {
  const containers = [
    ...ctx.db.inventoryContainer.by_parent_item.filter(item.id),
  ];
  const items = containers.flatMap((c) => [
    ...ctx.db.inventoryItem.by_container.filter(c.id),
  ]);
  return resaleOf(ctx, { defs, data: { containers, items } }, item);
}

export function ownCargoResaleOffers(ctx: ReadContext) {
  const seen = shopsInView(ctx);
  const actor = seen && activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const defs = itemDefinitions(ctx);
  return ownShipsHere(ctx, actor, seen.place.stationId).flatMap((shipId) => {
    const offers = (container: Container, refusal: string) =>
      [...ctx.db.inventoryItem.by_container.filter(container.id)].flatMap(
        (item) => {
          const resale = worthOf(ctx, defs, item);
          return "worth" in resale
            ? [
                {
                  itemId: item.id,
                  shipId,
                  containerName: container.name,
                  definitionId: item.definitionId,
                  quality: rollOf(ctx.db, item)?.quality ?? "common",
                  quantity: item.quantity ?? 1,
                  credits: resale.worth,
                  refusal,
                },
              ]
            : [];
        },
      );
    return [
      ...gridStorageOf(ctx.db, shipId).flatMap(({ container }) =>
        offers(container, ""),
      ),
      ...otherStorageOf(ctx.db, shipId).flatMap((container) =>
        offers(container, whereNotOnGrid(ctx.db, shipId, container)),
      ),
    ];
  });
}

export function sellShipCargo(
  ctx: Context,
  args: {
    shopId: string;
    itemId: string;
    quantity: number;
    /** What the player saw for all of them. */
    expectedCredits: bigint;
    operationId: string;
  },
) {
  const { db } = ctx;
  const { shopId, itemId, quantity, expectedCredits } = args;
  const actor = connectedActor(ctx);
  const operationId = `cargo-sell:${args.operationId}`;
  const request = JSON.stringify([
    shopId,
    itemId,
    quantity,
    expectedCredits.toString(),
  ]);
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  const { place, shop } = servedAt(ctx, actor, shopId);
  requireOpen(ctx, place, shop);

  const item = db.inventoryItem.id.find(itemId);
  const ships = ownShipsHere(ctx, actor, place.stationId);
  const at = (find: (shipId: string) => Container | undefined) => {
    for (const shipId of ships) {
      const container = find(shipId);
      if (container) return { shipId, container };
    }
  };
  const holds = (container: Container) => container.id === item?.containerId;
  const source = at(
    (id) => gridStorageOf(db, id).find((g) => holds(g.container))?.container,
  );
  if (!item || !source) {
    const other = at((id) => otherStorageOf(db, id).find(holds));
    fail(
      other
        ? whereNotOnGrid(db, other.shipId, other.container)
        : "That is not in a ship of yours that is docked here",
    );
  }
  const have = item.quantity ?? 1;
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > have)
    fail("There are not that many");

  const defs = itemDefinitions(ctx);
  const d = defs.item(item);
  if (!shopTakesBack(shop, d)) fail("This shop does not deal in that");
  const resale = worthOf(ctx, defs, item);
  if ("refusal" in resale) fail(resale.refusal);
  const quality = rollOf(db, item)?.quality ?? "common";
  const offer = shopOffers(shop).find(
    (o) => o.definitionId === d.id && o.quality === quality,
  );
  requireShelves(ctx, place);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const shelf = offer && {
    full: offer.full,
    quantity: shelfNow(
      shelfRow(ctx, place.stationId, shop.id, offer),
      { shop, offer },
      now,
    ).quantity,
  };
  if (shelf && !takesMore(shelf.quantity + quantity - 1, shelf.full))
    fail(SHOP_REFUSAL_TEXT.enough);
  const credits = payTotal(resale.worth, quantity, shelf);
  if (credits < expectedCredits || credits <= 0n)
    fail(SHOP_REFUSAL_TEXT["price-changed"]);
  if (shopPurse(ctx, place.stationId, now) < credits)
    fail(SHOP_REFUSAL_TEXT["no-purse"]);

  const access = resolveContainerAccess(ctx, actor, source.container.id, now);
  const cause = { causationId: receipt.id, actorId: actor.id };
  if (quantity < have) {
    db.inventoryItem.id.update({ ...item, quantity: have - quantity });
    recordLifecycleEvent(
      ctx,
      {
        objectId: item.id,
        objectKind: "item",
        definitionRef: item.definitionId,
        frameId: item.containerId,
      },
      "object.updated",
      cause,
      { quantity: have - quantity, sold: quantity },
    );
  } else {
    for (const own of [
      ...db.inventoryContainer.by_parent_item.filter(item.id),
    ]) {
      db.inventoryContainerScope.containerId.delete(own.id);
      db.inventoryContainer.id.delete(own.id);
    }
    db.inventoryItemMembership.itemId.delete(item.id);
    spendItemUnit(ctx, { ...item, quantity: 1 }, cause, "sold");
  }
  bumpContainerRevision(ctx, access, now, new Set());
  markShipFlightDirty(ctx, source.shipId);

  moveStock(ctx, place.stationId, {
    kind: "player-sell",
    actorId: actor.id,
    ref: receipt.id,
    moves: [
      { shop, offer, ware: { definitionId: d.id, quality }, change: quantity },
    ],
    paid: credits,
  });
  const paid = changeMoney(ctx, actor, {
    currency: CREDITS,
    delta: credits,
    reason: "shop-sell",
    operationId,
    ref: item.id,
  });
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId: place.stationId,
    operationId,
    kind: "cargo-sell",
    request,
    targetId: item.id,
    creditsDelta: credits,
    resultingRevision: paid.revision,
  });
}
