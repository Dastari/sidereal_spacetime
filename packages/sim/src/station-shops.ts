import { SHOP_TERMS, BUY_BACK } from "@sidereal/content/shop-economy";
import { QUALITY_PRICE, uniqueQuality } from "@sidereal/content/item-rolls";
import type { ItemRoll } from "./item-rolls";
import {
  basePrice,
  SHOP_BUY_LIMIT,
  shopGoods,
  shopOffers,
  type ShopOffer,
  type StationShop,
  wantedOffers,
} from "@sidereal/content/station-shops";
import { materialWorth, rawWorth } from "@sidereal/content/item-sources";
import {
  DESK_REACH_M,
  DISPLAY_REACH_M,
  type ShopLayout,
} from "@sidereal/content/station-shop-layout";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { SHOP_PRICES, stockKind } from "@sidereal/content/shop-economy";
import { lackAt } from "@sidereal/content/station-trade";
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
import { askPrice, shelfNow, type ShelfRow } from "./station-economy";

export type ShopRefusal =
  | "closed"
  | "evacuation"
  | "no-power"
  | "not-sold"
  | "bad-quantity"
  | "price-changed"
  | "sold-out"
  | "enough"
  | "no-purse"
  | "locked"
  | "at-war"
  | "too-expensive";
export const SHOP_REFUSAL_TEXT: Readonly<Record<ShopRefusal, string>> = {
  closed: "This shop is closed",
  evacuation: "Everybody out. The shop opens again afterwards",
  "no-power": "This shop has no power",
  "not-sold": "This shop does not sell that",
  "bad-quantity": `Buy between 1 and ${SHOP_BUY_LIMIT} at a time`,
  "price-changed": "The price has changed",
  "sold-out": "There are not that many left",
  enough: "This shop has enough of these",
  "no-purse":
    "The shops here have no money left for that. More comes in over the day",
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
  /** What the customer saw. If it became cheaper since, they pay less. */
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
  const shelf = shelfNow(
    input.shelf,
    { shop: input.shop, offer },
    input.nowMicros,
    SHOP_TERMS,
  );
  if (shelf.quantity < quantity) return no("sold-out");
  const unit = BigInt(
    askPrice({ shop: input.shop, offer }, shelf.quantity, SHOP_TERMS),
  );
  if (unit > input.expectedUnitPrice) return no("price-changed");
  const total = unit * BigInt(quantity);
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
/** On the pin of everything that a player's machine or bench makes (#1045). */
export const CRAFTED_ITEM_SOURCE = "crafted";
/** On the pin of items awarded by a quest or dialogue gift (#879). */
export const QUEST_ITEM_SOURCE = "quest";
/** Things of somebody else that a player carries for a quest: `lent:<quest>`. They are taken back. */
export const lentSource = (questId: string) => `lent:${questId}`;
export const isLent = (source: string | undefined) =>
  !!source?.startsWith("lent:");
/** A shop never pays more than this share of the material for it (owner, 2026-12-25), guns and ship
 * parts alike, or making and selling would beat everything else. What is found, won or bought keeps
 * its price. */
export const CRAFTED_SHARE = 0.75;

/** Fast pre-check for views that omit refusal text: false only when `resaleWorth`
 * is guaranteed to return `undefined` regardless of roll or material value. */
export function canHaveResaleWorth(
  d: InventoryDefinition,
  source: string | undefined,
): boolean {
  if (!shopGoods(d) || uniqueQuality(d.id)) return false;
  // A stack mixes units of different origin, so goods the game also hands out
  // free or in ship crates are never bought back as stacks.
  if ((d.maxStack ?? 1) > 1) return false;
  if (ISSUED.has(d.id) && source !== SHOP_ITEM_SOURCE) return false;
  return true;
}

/** What one is worth to a shop, or undefined when no shop takes it. It pays a share of that, by what
 * is on its shelf (`payPrice`). The worth follows the item's own quality and level; standard issue
 * counts as common of level 1. */
export function resaleWorth(
  d: InventoryDefinition,
  source: string | undefined,
  roll?: Pick<ItemRoll, "quality" | "itemLevel">,
  /** Credits of the material in one. Only needed for what a player made. */
  material?: number,
): bigint | undefined {
  if (!canHaveResaleWorth(d, source)) return undefined;
  if (isLent(source)) return undefined;
  const worth = Math.min(
    Math.floor(
      basePrice(d, () => roll?.itemLevel) *
        QUALITY_PRICE[roll?.quality ?? "common"],
    ),
    // The most a shop pays is a share of the worth, so the share counts back from there.
    source === CRAFTED_ITEM_SOURCE
      ? Math.floor((BUY_BACK.crafted * (material ?? 0)) / SHOP_PRICES.pay.empty)
      : Infinity,
  );
  return worth > 0 ? BigInt(worth) : undefined;
}
/** What a shop asks for one piece of the second-hand corner (#1438): the price of a full shelf for this
 * quality and level, also for one that a player made. That is always more than any shop gives for it. */
export const secondHandPrice = (
  { markup }: Pick<StationShop, "markup">,
  d: InventoryDefinition,
  roll?: Pick<ItemRoll, "quality" | "itemLevel">,
) =>
  BigInt(
    Math.ceil(
      basePrice(d, () => roll?.itemLevel) *
        QUALITY_PRICE[roll?.quality ?? "common"] *
        markup,
    ),
  );
/** What one unit of ore or metal is worth to a shop, in parts of a credit, or undefined for goods that
 * are not sold by the kilogram. Ore: what the recipe list counts for it. Metal: like everything that a
 * player made, whoever made it, because a stack mixes units of different origin. A place that lacks it
 * pays more (#1441). */
export function bulkWorth(
  d: InventoryDefinition,
  shop?: Pick<StationShop, "planId">,
): number | undefined {
  const lack = shop && lackAt(shop.planId, d.id);
  if (lack) return lack.pays / SHOP_PRICES.pay.empty;
  const raw = rawWorth(d);
  if (raw !== undefined) return raw;
  const material = materialWorth(d);
  return material && (BUY_BACK.crafted * material) / SHOP_PRICES.pay.empty;
}
/** The shelves of a shop that take goods by the kilogram. */
export const bulkOffers = (shop: StationShop): readonly ShopOffer[] =>
  [...shopOffers(shop), ...wantedOffers(shop)].filter((offer) =>
    ["metal", "works"].includes(stockKind(shop, offer)),
  );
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
  /** From a seat an arm reaches less far. */
  mostM = Infinity,
): boolean {
  if (!layout.rooms.includes(visitor.room)) return false;
  const near = (at: readonly [number, number], reach: number) =>
    Math.hypot(at[0] - visitor.at[0], at[1] - visitor.at[1]) <=
    Math.min(reach, mostM);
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
/** A developer's test money is topped up to this, never added on top of it. */
export const TEST_ALLOWANCE_CREDITS = 25_000n;
