import {
  INVENTORY_DEFINITIONS,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import {
  SHOP_BUY_LIMIT,
  shopOffers,
  stationShop,
  wareKey,
} from "@sidereal/content/station-shops";
import type { InventoryState } from "./inventory";
import type { KitPage, KitPageFrame } from "./kit/gallery-page";
import { drawSurface } from "./kit/display/card";
import { inset } from "./kit/display/layout";
import { createFreightWindow, type FreightView } from "./shop-freight";
import { createKioskWindow } from "./shop-kiosk";
import type { ShopActions, ShopView } from "./shop-parts";
import { shopIcon } from "./shop-parts";
import { createShopWindow } from "./shop-window";
import type { CanvasUI } from "./toolkit";

const worn = (
  definitionId: string,
  equipmentSlot: InventoryState["items"][number]["equipmentSlot"],
) => ({
  id: "sample-" + definitionId,
  definitionId,
  containerId: "",
  equipmentSlot,
  x: 0,
  y: 0,
  rotated: false,
});
/** A shop with local stock and money. Nothing here reaches the game. */
export function sampleShop(ui: Pick<CanvasUI, "invalidate">, shopId: string) {
  const shop = stationShop(shopId)!;
  const stock = new Map(shopOffers(shop).map((o) => [wareKey(o), o.full]));
  let credits = 2_400;
  let notice: ShopView["notice"];
  let sold = 0;
  const resale = ["rifle", "wardrobe-t1-chest"].map((id, i) => ({
    itemId: "owned-" + i,
    definition: inventoryDefinition(id),
    credits: i ? 128 : 288,
  }));
  const view = (): ShopView => ({
    name: shop.name,
    sign: shop.neon.text,
    icon: shopIcon(shop.neon.icon),
    accent: shop.neon.color,
    goods: shopOffers(shop).map((o) => ({
      definition: INVENTORY_DEFINITIONS.find((d) => d.id === o.definitionId)!,
      section: o.section,
      quality: o.quality,
      level: o.level,
      price: o.price,
      left: stock.get(wareKey(o))!,
    })),
    resale: resale.slice(sold),
    credits,
    closed: shop.closed,
    connected: true,
    pending: false,
    buyLimit: SHOP_BUY_LIMIT,
    level: 4,
    items: [
      worn("carbine", "hand"),
      worn("wardrobe-basic-jumpsuit", "uniform"),
    ],
    notice,
  });
  const actions: ShopActions = {
    buy(id, quantity, price, quality) {
      const ware = wareKey({ definitionId: id, quality });
      stock.set(ware, stock.get(ware)! - quantity);
      credits -= price * quantity;
      notice = {
        text: `Bought ${quantity > 1 ? quantity + " × " : ""}${inventoryDefinition(id).name}`,
        tone: "success",
      };
      ui.invalidate();
    },
    sell(_id, price) {
      sold++;
      credits += price;
      ui.invalidate();
    },
    close: () => {},
  };
  return { view, actions };
}
/** Goods waiting at the Freight exchange, with local state only. */
export function sampleFreight(ui: Pick<CanvasUI, "invalidate">, ship?: string) {
  const shop = stationShop("freight")!;
  let goods = [
    "part.ion-drive.sm",
    "part.reactor.sm",
    "ship-ammo-missile-std",
  ].map((id, i) => ({
    id: "waiting-" + i,
    definition: inventoryDefinition(id),
    quantity: i === 2 ? 8 : 1,
  }));
  let notice: FreightView["notice"];
  const view = (): FreightView => ({
    name: shop.name,
    sign: shop.neon.text,
    icon: shopIcon(shop.neon.icon),
    accent: shop.neon.color,
    credits: 2_400,
    connected: true,
    pending: false,
    goods,
    ship,
    notice,
  });
  return {
    view,
    actions: {
      load(id: string) {
        const loaded = goods.find((g) => g.id === id);
        goods = goods.filter((g) => g !== loaded);
        notice = { text: `Loaded ${loaded?.definition.name}`, tone: "success" };
        ui.invalidate();
      },
      close: () => {},
    },
  };
}
const page = (
  id: string,
  title: string,
  size: (frame: KitPageFrame) => { w: number; h: number },
  create: (ui: CanvasUI) => ReturnType<typeof createKioskWindow>["paint"],
): KitPage => ({
  id,
  title,
  create(ui) {
    const paint = create(ui);
    return (frame) => {
      const { area } = frame;
      const { w, h } = size(frame);
      const r = { x: area.x, y: area.y, w: Math.min(area.w, w), h };
      drawSurface(ui, r);
      paint(ui, inset(r, 14));
      return h + 20;
    };
  },
});
const full = (shopId: string) => (ui: CanvasUI) => {
  const { view, actions } = sampleShop(ui, shopId);
  return createShopWindow(view, actions).paint;
};
export const pages: readonly KitPage[] = [
  page("full", "Full shop", () => ({ w: 980, h: 640 }), full("weapons")),
  page("clothes", "Clothes shop", () => ({ w: 980, h: 640 }), full("armour")),
  page(
    "narrow",
    "Full shop, narrow",
    () => ({ w: 360, h: 620 }),
    full("general"),
  ),
  // The longest sign, the button for test credits and its message, on a phone.
  page(
    "phone",
    "Full shop, phone",
    () => ({ w: 386, h: 700 }),
    (ui) => {
      const { view, actions } = sampleShop(ui, "weapons");
      return createShopWindow(
        () => ({
          ...view(),
          allowance: true,
          notice: { text: "Test credits received", tone: "success" },
        }),
        { ...actions, allowance: () => {} },
      ).paint;
    },
  ),
  page(
    "kiosk",
    "Kiosk",
    () => ({ w: 460, h: 420 }),
    (ui) => {
      const { view, actions } = sampleShop(ui, "kiosk-1");
      return createKioskWindow(view, actions).paint;
    },
  ),
  page("parts", "Ship part shop", () => ({ w: 980, h: 640 }), full("engines")),
  page(
    "freight",
    "Freight exchange",
    () => ({ w: 560, h: 380 }),
    (ui) => {
      const { view, actions } = sampleFreight(ui, "Morning Star");
      return createFreightWindow(view, actions).paint;
    },
  ),
];
