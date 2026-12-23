import { QUALITY_PRICE, uniqueQuality } from "@sidereal/content/item-rolls";
import type { ItemRoll } from "./item-rolls";
import {
  basePrice,
  SHOP_BUY_LIMIT,
  SHOP_RESTOCK_MS,
  SHOP_SELL_SHARE,
  shopGoods,
  shopOffers,
  type ShopOffer,
  type StationShop,
} from "@sidereal/content/station-shops";
import {
  DESK_REACH_M,
  DISPLAY_REACH_M,
  type ShopLayout,
} from "@sidereal/content/station-shop-layout";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import {
  LAB_KIT_DEFINITION_IDS,
  SHIP_ISSUE_KIT_IDS,
} from "@sidereal/content/definition-references";
import {
  CREW_WARDROBE_KITS,
  CREW_WARDROBE_STARTER_DELIVERY,
  WARDROBE_DEFINITION_PREFIX,
} from "@sidereal/content/crew-wardrobe";
import { STARTER_CLOTHING } from "@sidereal/content/crew-study-equipment";

/** What the database remembers about one kind of goods. No row: a full shelf. */
export interface ShelfRow {
  quantity: number;
  /** When the next delivery started counting, microseconds. */
  sinceMicros: bigint;
}
const RESTOCK_MICROS = BigInt(SHOP_RESTOCK_MS) * 1000n;

/** Goods on the shelf now, counting the deliveries that came since the row. */
export function shelfNow(
  row: ShelfRow | undefined,
  offer: Pick<ShopOffer, "full" | "batch">,
  nowMicros: bigint,
): ShelfRow {
  if (!row || row.quantity >= offer.full)
    return { quantity: offer.full, sinceMicros: nowMicros };
  const passed = nowMicros - row.sinceMicros;
  const deliveries = passed > 0n ? passed / RESTOCK_MICROS : 0n;
  const missing = BigInt(Math.ceil((offer.full - row.quantity) / offer.batch));
  if (deliveries >= missing)
    return { quantity: offer.full, sinceMicros: nowMicros };
  return {
    quantity: row.quantity + Number(deliveries) * offer.batch,
    sinceMicros: row.sinceMicros + deliveries * RESTOCK_MICROS,
  };
}

export type ShopRefusal =
  | "closed"
  | "no-power"
  | "not-sold"
  | "bad-quantity"
  | "price-changed"
  | "sold-out"
  | "locked"
  | "at-war"
  | "too-expensive";
export const SHOP_REFUSAL_TEXT: Readonly<Record<ShopRefusal, string>> = {
  closed: "This shop is closed",
  "no-power": "This shop has no power",
  "not-sold": "This shop does not sell that",
  "bad-quantity": `Buy between 1 and ${SHOP_BUY_LIMIT} at a time`,
  "price-changed": "The price has changed",
  "sold-out": "There are not that many left",
  locked: "Earn more Chits first: this shelf is not open to you yet",
  "at-war": "This faction does not deal with you while you are at war",
  "too-expensive": "Not enough credits",
};
/** The same words with the money of this shop. */
export const shopRefusalText = (shop: StationShop, reason: ShopRefusal) =>
  shop.faction && reason === "too-expensive"
    ? "Not enough Chits"
    : SHOP_REFUSAL_TEXT[reason];
export function quotePurchase(input: {
  shop: StationShop;
  definitionId: string;
  quality: string;
  quantity: number;
  expectedUnitPrice: bigint;
  shelf: ShelfRow | undefined;
  /** What the customer has in the money of the shop. */
  balance: bigint;
  /** Chits earned from this faction in all. */
  earned?: bigint;
  nowMicros: bigint;
}):
  | { ok: true; offer: ShopOffer; total: bigint; shelf: ShelfRow }
  | { ok: false; reason: ShopRefusal } {
  const no = (reason: ShopRefusal) => ({ ok: false as const, reason });
  if (input.shop.closed) return no("closed");
  const offer = shopOffers(input.shop).find(
    (o) => o.definitionId === input.definitionId && o.quality === input.quality,
  );
  if (!offer) return no("not-sold");
  if ((input.earned ?? 0n) < BigInt(offer.opensAt ?? 0)) return no("locked");
  const { quantity } = input;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > SHOP_BUY_LIMIT)
    return no("bad-quantity");
  if (BigInt(offer.price) !== input.expectedUnitPrice)
    return no("price-changed");
  const shelf = shelfNow(input.shelf, offer, input.nowMicros);
  if (shelf.quantity < quantity) return no("sold-out");
  const total = BigInt(offer.price) * BigInt(quantity);
  if (input.balance < total) return no("too-expensive");
  return {
    ok: true,
    offer,
    total,
    shelf: { ...shelf, quantity: shelf.quantity - quantity },
  };
}

/** Things the game hands out free. Bought ones can be sold back, issued ones
 * cannot, or a new character would be worth money. */
const ISSUED = new Set<string>([
  ...LAB_KIT_DEFINITION_IDS,
  ...CREW_WARDROBE_STARTER_DELIVERY,
  ...STARTER_CLOTHING.map(({ id }) => WARDROBE_DEFINITION_PREFIX + id),
  ...SHIP_ISSUE_KIT_IDS.flatMap((kit) => CREW_WARDROBE_KITS[kit] ?? []),
]);
export const SHOP_ITEM_SOURCE = "shop";

/** Credits a shop pays for one, or undefined when no shop takes it. The price follows the item's own
 * quality and level; standard issue counts as common of level 1. */
export function resalePrice(
  d: InventoryDefinition,
  source: string | undefined,
  roll?: Pick<ItemRoll, "quality" | "itemLevel">,
): bigint | undefined {
  const goods = shopGoods(d);
  if (!goods || uniqueQuality(d.id)) return undefined;
  // A stack mixes units of different origin, so goods the game also hands out
  // free or in ship crates are never bought back as stacks.
  if ((d.maxStack ?? 1) > 1) return undefined;
  if (ISSUED.has(d.id) && source !== SHOP_ITEM_SOURCE) return undefined;
  const price = Math.floor(
    basePrice(d, () => roll?.itemLevel) *
      QUALITY_PRICE[roll?.quality ?? "common"] *
      SHOP_SELL_SHARE,
  );
  return price > 0 ? BigInt(price) : undefined;
}
/** A shop buys back what it deals in; a kiosk and a quartermaster buy nothing. */
export const shopTakesBack = (shop: StationShop, d: InventoryDefinition) =>
  shop.kind !== "kiosk" &&
  !shop.faction &&
  !shop.closed &&
  shop.sells.some(
    (rule) =>
      rule.ids?.includes(d.id) ||
      (shopGoods(d) && rule.goods?.includes(shopGoods(d)!)),
  );

export interface ShopVisitor {
  room: string;
  /** Wing frame, metres. */
  at: readonly [number, number];
}
/** Close enough to a desk, or to the display holding exactly this item. */
export function canReachShop(
  layout: ShopLayout,
  visitor: ShopVisitor,
  definitionId?: string,
): boolean {
  if (!layout.rooms.includes(visitor.room)) return false;
  const near = (at: readonly [number, number], reach: number) =>
    Math.hypot(at[0] - visitor.at[0], at[1] - visitor.at[1]) <= reach;
  return (
    layout.desks.some(
      (desk) => desk.service === "shop" && near(desk.at, DESK_REACH_M),
    ) ||
    (definitionId !== undefined &&
      layout.displays.some(
        (d) => d.definitionId === definitionId && near(d.at, d.reachM),
      ))
  );
}
/** What a customer standing here means: the nearest item on show they can reach,
 * or else the counter. An empty place offers nothing. */
export function shopOfferAt(
  layout: ShopLayout,
  visitor: ShopVisitor,
  left: (definitionId: string) => number,
): { definitionId?: string } | undefined {
  if (!layout.rooms.includes(visitor.room)) return undefined;
  const away = (at: readonly [number, number]) =>
    Math.hypot(at[0] - visitor.at[0], at[1] - visitor.at[1]);
  // The counter wins where its reach and a shelf's overlap.
  if (
    layout.desks.some(
      (desk) => desk.service === "shop" && away(desk.at) <= DESK_REACH_M,
    )
  )
    return {};
  const [nearest] = layout.displays
    .map((d) => ({ d, m: away(d.at) }))
    .filter(({ d, m }) => m <= d.reachM && left(d.definitionId) > 0)
    // Two items hang above each other: the upper one, at eye height, is first.
    .sort((a, b) => a.m - b.m || b.d.heightM - a.d.heightM);
  return nearest && { definitionId: nearest.d.definitionId };
}
/** A developer's test money is topped up to this, never added on top of it. */
export const TEST_ALLOWANCE_CREDITS = 25_000n;
