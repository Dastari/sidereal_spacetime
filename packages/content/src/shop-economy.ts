/**
 * The numbers of the shop economy (#924): what never quite runs out, how the shops start, what
 * their purse holds and what the ships bring. Rules: `@sidereal/sim/station-economy`. Approved by
 * the owner on 2026-12-24: a start with gaps, basics, prices, the purse. What a ship carries is a
 * proposal.
 */
import { shipCoverItem } from "./ship-covers";
import { SHIP_FUEL_ID } from "./ship-fuel";
import { shipPart } from "./ship-part-items";
import { QUANTUM_CANISTER_ID } from "./quantum-canister";
import { METAL_A_DAY } from "./shop-metal";
import { WORKS_SHELF } from "./shop-works";
import type { ShopOffer, StationShop } from "./station-shops";

/** Nobody may be stuck without these: the station makes them itself, up to a reserve. */
export const BASIC_GOODS: ReadonlySet<string> = new Set([
  "drink-water",
  "food-ration-bar",
  "medkit-ampoule",
  "medkit",
  "power-cell",
  "patch-kit",
  "ammo-mag-sidearm",
  "ammo-mag-carbine",
  "ammo-pack-scatter",
  "ship-ammo-pd-20mm",
  "ship-ammo-ac-30mm",
  "ship-ammo-flak-40mm",
]);
/** `fuel` for the tanks of ships comes with the supply ship only: the free first tenth of a tank keeps
 * everybody flying without it. `basic` never quite runs out, `ordinary` comes with the supply ship, `scarce` with the parts
 * ship, `issue` are the goods of a quartermaster, which that ship brings as well, `metal` has a ship
 * of its own, and `works` is what the station only buys, for its smelter. */
export type StockKind =
  "basic" | "ordinary" | "scarce" | "issue" | "metal" | "works" | "fuel";
export const stockKind = (
  shop: Pick<StationShop, "faction">,
  { definitionId }: Pick<ShopOffer, "definitionId">,
): StockKind =>
  shop.faction
    ? "issue"
    : definitionId === SHIP_FUEL_ID
      ? "fuel"
      : BASIC_GOODS.has(definitionId)
        ? "basic"
        : WORKS_SHELF[definitionId]
          ? "works"
          : shipPart(definitionId) ||
              shipCoverItem(definitionId) ||
              definitionId === QUANTUM_CANISTER_ID
            ? "scarce"
            : METAL_A_DAY[definitionId]
              ? "metal"
              : "ordinary";

export const SHOP_STOCK = {
  /** At the start: this share of the ordinary shelves is empty, the others hold at least this much. */
  emptyShare: 0.15,
  leastShare: 0.4,
  /** Basics come back to this share of a full shelf within this time. */
  reserveShare: 0.25,
  reserveMinutes: 30,
  /** A shop takes goods from players up to this many full shelves. */
  most: 2,
} as const;

/** Rare pieces that players sold and that have no shelf (#1438). */
export const SECOND_HAND = {
  /** So many lie in the corner of one shop. For the next one the oldest goes. */
  most: 12,
} as const;

/** What the shops of one station can pay out to players together, credits. */
export const SHOP_PURSE = {
  aDay: 8_000,
  /** Share of what players spend that comes on top. */
  spentShare: 0.25,
  most: 24_000,
} as const;

/** Times the price of a full shelf. The gap between the two keeps every circle of buying and
 * selling at a loss: a shop never pays more than 0.55 and never asks less than 0.9. */
export const SHOP_PRICES = {
  ask: { empty: 1.5, full: 1, least: 0.9 },
  /** Of the base price, without the markup of the shop. */
  pay: { empty: 0.55, full: 0.4, least: 0.1 },
} as const;

export type DeliveryRoute = "supply" | "parts" | "metal";
export interface DeliveryRule {
  name: string;
  everyHours: number;
  /** After midnight UTC, so that two ships never come together. */
  offsetHours: number;
  massKg: number;
  /** The ship that people see (#999). */
  ship: string;
}
export const DELIVERY_ROUTES: Readonly<Record<DeliveryRoute, DeliveryRule>> = {
  supply: {
    name: "Supply ship",
    everyHours: 6,
    offsetHours: 0,
    massKg: 4_800,
    ship: "ind.m.mule-plan",
  },
  parts: {
    name: "Parts ship",
    everyHours: 24,
    offsetHours: 3,
    massKg: 9_600,
    ship: "fed.l.albatross-plan",
  },
  metal: {
    name: "Metal ship",
    everyHours: 24,
    offsetHours: 9,
    massKg: 24_000,
    ship: "ind.m.mule-plan",
  },
};
/** A ship is loaded this long before it arrives. What it brings is known from then on. */
export const DELIVERY_LEAD_HOURS = 6;
/** The supply ship fills between these many shelves, more when the station is short. */
export const SUPPLY_LINES = { least: 20, most: 90 } as const;
/** The supply ship fills a shelf up to this share, a quarter of a shelf at a time. */
export const SUPPLY_FILL = 0.75;
/** The people who live on the station buy as well (#1000), once an hour: this many ordinary things,
 * mostly where there is plenty. About 70 between two supply ships. */
export const RESIDENTS = {
  piecesARound: 12,
  /** The chance that they look at a shelf at all: how full it is, and this. */
  leastChance: 0.15,
  /** They leave the last piece this often. With a half, about one shelf in ten is empty. */
  leaveLast: 0.5,
} as const;
/** Ship parts in one visit, and pieces for the quartermasters. Up to half a shelf. */
export const PARTS_PIECES = { scarce: 8, issue: 6 } as const;
/** Canisters of quantum fuel that the parts ship brings beside them: little more than one jump a day. */
export const QUANTUM_FUEL_A_DAY = 12;
