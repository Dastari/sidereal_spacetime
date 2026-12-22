import type { InventoryState } from "@sidereal/canvas-ui";
import { createKioskWindow } from "@sidereal/canvas-ui/shop-kiosk";
import { shopIcon, type ShopView } from "@sidereal/canvas-ui/shop-parts";
import { createShopWindow } from "@sidereal/canvas-ui/shop-window";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import {
  SHOP_BUY_LIMIT,
  shopOffers,
  stationShop,
} from "@sidereal/content/station-shops";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import type { DbConnection } from "@sidereal/net";
import {
  type CrewAppearance,
  resolveCrewAppearance,
} from "@sidereal/render/crew/appearance";
import { shelfNow, shopOfferAt } from "@sidereal/sim/station-shops";
import {
  type CompiledStation,
  stationToWing,
} from "@sidereal/sim/station-structure";
import { activeCharacter } from "./character-roster";
import { createOperationId } from "./operation-id";

/** The service-panel name of a shop, and back. */
export const shopPanel = (shopId: string, definitionId = "") =>
  `shop:${shopId}${definitionId && `:${definitionId}`}`;
export function shopOfPanel(panel: string) {
  const [kind, shopId, definitionId] = panel.split(":");
  return kind === "shop" && shopId ? { shopId, definitionId } : undefined;
}

/** Shops the server says this player can be served at now. */
export function shopsInReach(connection: DbConnection | null) {
  if (!connection) return [];
  return [...connection.db.visibleStationShops.iter()].flatMap((row) => {
    const shop = stationShop(row.shopId, row.planId);
    return shop ? [{ id: shopPanel(shop.id), label: shop.name }] : [];
  });
}

/** What pressing "use" does where the player stands in a shop: buy the item in
 * front of them, or talk to the counter. The server checks the reach again. */
export function shopPrompt(
  connection: DbConnection,
  station: CompiledStation,
  place: { deck: number; x: number; y: number },
  now = Date.now(),
): { panel: string; label: string } | undefined {
  const { db } = connection;
  const { plan } = station;
  const room = station.roomAt(place.deck, place.x, place.y);
  if (!room) return undefined;
  for (const row of db.visibleStationShops.iter()) {
    const shop = stationShop(row.shopId, row.planId);
    if (!shop || shop.closed || !row.open) continue;
    const layout = shopLayout(plan, shop);
    const wing = plan.wings.find((w) => w.id === layout?.wing);
    if (!layout || !wing || layout.deck !== place.deck) continue;
    const offers = new Map(shopOffers(shop).map((o) => [o.definitionId, o]));
    const shelves = new Map(
      [...db.visibleShopShelves.iter()]
        .filter((r) => r.shopId === shop.id)
        .map((r) => [r.definitionId, r]),
    );
    const found = shopOfferAt(
      layout,
      { room: room.id, at: stationToWing(wing, [place.x, place.y]) },
      (id) =>
        shelfNow(shelves.get(id), offers.get(id)!, BigInt(now) * 1000n)
          .quantity,
    );
    if (!found) continue;
    const offer = offers.get(found.definitionId ?? "");
    return offer
      ? {
          panel: shopPanel(shop.id, offer.definitionId),
          label: `Buy ${inventoryDefinition(offer.definitionId)!.name}, ${offer.price} cr`,
        }
      : { panel: shopPanel(shop.id), label: `Shop at ${shop.name}` };
  }
  return undefined;
}

/** What is left on the shelves that are not full, for the goods on show. */
export const shopStock = (connection: DbConnection, now = Date.now()) =>
  [...connection.db.visibleShopShelves.iter()].flatMap((row) => {
    const shop = stationShop(row.shopId);
    const offer =
      shop && shopOffers(shop).find((o) => o.definitionId === row.definitionId);
    return offer
      ? [
          {
            shopId: row.shopId,
            definitionId: row.definitionId,
            left: shelfNow(row, offer, BigInt(now) * 1000n).quantity,
          },
        ]
      : [];
  });

const reason = (e: unknown) => {
  const text = (e instanceof Error ? e.message : String(e)).trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : "The order failed";
};

/** One open shop. What it sells and asks is content; the server sends only the
 * shelves that are not full, and checks the price again when it sells. */
export function openStationShopService(
  connection: DbConnection,
  shopId: string,
  host: {
    close(): void;
    invalidate(): void;
    inventory(): InventoryState;
    /** Saved look of the player, for trying clothes on. */
    look(): CrewAppearance;
    reducedMotion(): boolean;
    /** Show this good first. */
    definitionId?: string;
    now?(): number;
  },
) {
  const shop = stationShop(shopId);
  if (!shop) return undefined;
  const offers = shopOffers(shop).flatMap((offer) => {
    const definition = inventoryDefinition(offer.definitionId);
    return definition ? [{ offer, definition }] : [];
  });
  const cosmetics = {
    presets: [],
    select: () => {},
    label: (id: string) => id,
    appearance: host.look,
    selected: () => resolveCrewAppearance(host.look()).outfit,
    reducedMotion: host.reducedMotion,
  };
  let pending = false,
    disposed = false;
  let notice: ShopView["notice"];

  function read(): ShopView {
    const { db } = connection;
    const row = [...db.visibleStationShops.iter()].find(
      (r) => r.shopId === shopId,
    );
    const actor = activeCharacter(db);
    const connected = connection.isActive && !!actor?.connected;
    const now = BigInt(Math.floor((host.now ?? Date.now)() * 1000));
    const shelves = new Map(
      [...db.visibleShopShelves.iter()]
        .filter((r) => r.shopId === shopId)
        .map((r) => [r.definitionId, r]),
    );
    const { items } = host.inventory();
    const carried = new Map(items.map((i) => [i.id, i]));
    const wallet = [...db.ownCharacterWallet.iter()].find(
      (w) => w.characterId === actor?.id,
    );
    return {
      name: shop!.name,
      sign: shop!.neon.text,
      icon: shopIcon(shop!.neon.icon),
      accent: shop!.neon.color,
      goods: offers.map(({ offer, definition }) => ({
        definition,
        section: offer.section,
        price: offer.price,
        left: shelfNow(shelves.get(offer.definitionId), offer, now).quantity,
        level: offer.level,
      })),
      resale: [...db.ownResaleOffers.iter()].flatMap((r) => {
        const definition = itemDefinitionOf(carried.get(r.itemId)) as
          InventoryDefinition | undefined;
        return definition
          ? [{ itemId: r.itemId, definition, credits: Number(r.credits) }]
          : [];
      }),
      credits: wallet ? Number(wallet.credits) : undefined,
      closed:
        shop!.closed ??
        (!row ? "Too far from the counter" : row.open ? undefined : "Closed"),
      connected,
      pending,
      buyLimit: SHOP_BUY_LIMIT,
      items,
      cosmetics,
      notice,
      allowance: !!row?.testCredits,
    };
  }
  async function order(done: string, send: () => Promise<unknown>) {
    if (disposed || pending || !connection.isActive) return;
    pending = true;
    notice = undefined;
    host.invalidate();
    try {
      await send();
      notice = { text: done, tone: "success" };
    } catch (e) {
      notice = { text: reason(e), tone: "danger" };
    } finally {
      pending = false;
      if (!disposed) host.invalidate();
    }
  }
  const expectedRevision = () => BigInt(host.inventory().revision);
  const nameOf = (d: InventoryDefinition | undefined) => d?.name ?? "item";
  const actions = {
    buy: (definitionId: string, quantity: number, price: number) =>
      void order(
        `Bought ${quantity > 1 ? `${quantity} × ` : ""}${nameOf(inventoryDefinition(definitionId))}`,
        () =>
          connection.reducers.buyShopItem({
            shopId,
            definitionId,
            quantity,
            expectedUnitPrice: BigInt(price),
            expectedRevision: expectedRevision(),
            operationId: createOperationId(),
          }),
      ),
    sell: (itemId: string, credits: number) =>
      void order(
        `Sold ${nameOf(
          itemDefinitionOf(
            host.inventory().items.find((i) => i.id === itemId),
          ) as InventoryDefinition | undefined,
        )}`,
        () =>
          connection.reducers.sellShopItem({
            shopId,
            itemId,
            expectedCredits: BigInt(credits),
            expectedRevision: expectedRevision(),
            operationId: createOperationId(),
          }),
      ),
    allowance: () =>
      void order("Test credits received", () =>
        connection.reducers.claimTestAllowance({
          operationId: createOperationId(),
        }),
      ),
    close: host.close,
  };
  const display =
    shop.kind === "kiosk"
      ? createKioskWindow(read, actions)
      : createShopWindow(read, actions, { definitionId: host.definitionId });
  return {
    display,
    dispose() {
      disposed = true;
      display.dispose();
    },
  };
}
