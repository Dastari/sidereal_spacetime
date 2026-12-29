import { mayAboard } from "./ship-crew-access";
import { SHOP_TERMS } from "@sidereal/content/shop-economy";
/**
 * Selling straight out of a docked ship (#1241). A shop takes goods from the containers on the cargo
 * grid of a ship at this station. What stands anywhere else aboard is shown with the reason and is
 * not sold; what a character carries is sold by `sellShopItem`.
 */
import { SenderError, type Infer } from "spacetimedb/server";
import { CREDITS } from "@sidereal/content/currencies";
import { shopOffers } from "@sidereal/content/station-shops";
import { payPrice, shelfNow, takesMore } from "@sidereal/sim/station-economy";
import { SHOP_REFUSAL_TEXT, shopTakesBack } from "@sidereal/sim/station-shops";
import {
  bumpContainerRevision,
  connectedActor,
  resolveContainerAccess,
} from "./cargo-containers";
import { markShipFlightDirty } from "./construction-flight-dirty";
import {
  gridStorageOf,
  otherStorageOf,
  whereNotOnGrid,
  containerName,
} from "./grid-storage";
import type { inventoryContainer, inventoryItem } from "./inventory-tables";
import { itemDefinitions } from "./item-definitions";
import { rollOf } from "./item-gear";
import { takeSold } from "./second-hand";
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

/** Owned hulls only. Rights to sell cargo never authorize refits or contracts. */
export const ownShipsHere = (
  ctx: Pick<ReadContext, "db">,
  actor: ReturnType<typeof connectedActor>,
  stationId: string,
) =>
  dockedShips(ctx, stationId).filter((id) =>
    ctx.db.ship.id.find(id)?.owner.isEqual(actor.owner),
  );

/** Deliberately separate from ownShipsHere, also used by contracts and refits. */
export function saleShipsHere(
  ctx: ReadContext,
  actor: ReturnType<typeof connectedActor>,
  stationId: string,
  now?: bigint,
) {
  return dockedShips(ctx, stationId).filter((id) =>
    mayAboard(ctx, actor.id, id, "sell", now),
  );
}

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
  // Only a shop buys: away from one nobody needs the price of a whole hold.
  if (!seen?.shops.length) return [];
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const defs = itemDefinitions(ctx);
  return saleShipsHere(ctx, actor, seen.place.stationId).flatMap((shipId) => {
    const offers = (container: Container, refusal: string) =>
      [...ctx.db.inventoryItem.by_container.filter(container.id)].flatMap(
        (item) => {
          const resale = worthOf(ctx, defs, item);
          return "worth" in resale
            ? [
                {
                  itemId: item.id,
                  shipId,
                  containerName: containerName(ctx.db, container),
                  definitionId: item.definitionId,
                  quality: rollOf(ctx.db, item)?.quality ?? "common",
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
    /** What the player saw. */
    expectedCredits: bigint;
    operationId: string;
  },
) {
  const { db } = ctx;
  const { shopId, itemId, expectedCredits } = args;
  const actor = connectedActor(ctx);
  const operationId = `cargo-sell:${args.operationId}`;
  const request = JSON.stringify([shopId, itemId, expectedCredits.toString()]);
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  const { place, shop } = servedAt(ctx, actor, shopId);
  requireOpen(ctx, place, shop);

  const item = db.inventoryItem.id.find(itemId);
  const ships = saleShipsHere(
    ctx,
    actor,
    place.stationId,
    ctx.timestamp.microsSinceUnixEpoch,
  );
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
    swing: offer.swing,
    quantity: shelfNow(
      shelfRow(ctx, place.stationId, shop.id, offer),
      { shop, offer },
      now,
      SHOP_TERMS,
    ).quantity,
  };
  if (shelf && !takesMore(shelf.quantity, shelf.full, SHOP_TERMS))
    fail(SHOP_REFUSAL_TEXT.enough);
  const credits = payPrice(resale.worth, shelf, SHOP_TERMS);
  if (credits < expectedCredits || credits <= 0n)
    fail(SHOP_REFUSAL_TEXT["price-changed"]);
  if (shopPurse(ctx, place.stationId, now) < credits)
    fail(SHOP_REFUSAL_TEXT["no-purse"]);

  const access = resolveContainerAccess(
    ctx,
    actor,
    source.container.id,
    now,
    "sell",
  );
  const cause = { causationId: receipt.id, actorId: actor.id };
  // Shops never buy what stacks, so this is always a whole item.
  for (const own of [...db.inventoryContainer.by_parent_item.filter(item.id)]) {
    db.inventoryContainerScope.containerId.delete(own.id);
    db.inventoryContainer.id.delete(own.id);
  }
  db.inventoryItemMembership.itemId.delete(item.id);
  takeSold(ctx, item, cause, {
    ...{ stationId: place.stationId, shop, shelf: !!offer },
  });
  bumpContainerRevision(ctx, access, now, new Set());
  markShipFlightDirty(ctx, source.shipId);

  moveStock(ctx, place.stationId, {
    kind: "player-sell",
    actorId: actor.id,
    ref: receipt.id,
    moves: [{ shop, offer, ware: { definitionId: d.id, quality }, change: 1 }],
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
