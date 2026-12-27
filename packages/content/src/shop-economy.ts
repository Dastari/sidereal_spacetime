import { tunedRow } from "./economy-factors";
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

const stock = {
  /** Basics come back to this share of a full shelf within this time. */
  reserveShare: 0.25,
  reserveMinutes: 30,
  /** A shop takes goods from players up to this many full shelves. */
  most: 2,
};
export const SHOP_STOCK = tunedRow(
  "shop_stock",
  "Stock",
  stock,
  {
    reserveShare: ["Basic reserve", "share", 0.01, 1, 3],
    reserveMinutes: ["Reserve refill", "min", 1, 1440],
    most: ["Space per shelf", "shelves", 2, 10],
  },
  true,
);

/** What the shops of one station can pay out to players together, credits. */
const purse = {
  aDay: 8_000,
  /** Share of what players spend that comes on top. */
  spentShare: 0.25,
  most: 24_000,
};
export const SHOP_PURSE = tunedRow(
  "shop_purse",
  "Shop funds",
  purse,
  {
    aDay: ["Daily funds", "credits", 1, 10000000],
    spentShare: ["Share of sales kept", "share", 0, 1, 3],
    most: ["Station purse limit", "credits", 1, 100000000],
  },
  true,
);

/** Times the price of a full shelf. The gap between the two keeps every circle of buying and
 * selling at a loss: a shop never pays more than 0.55 and never asks less than 0.9. */
export const BUY_BACK = tunedRow(
  "resale",
  "Resale",
  { crafted: 0.75, ship: 0.75 },
  {
    crafted: ["Most for crafted goods", "share", 0.01, 0.75, 3],
    ship: ["Used ship materials", "share", 0.01, 0.75, 3],
  },
  true,
);
export const SHOP_DEFAULTS = {
  stock,
  purse,
  ask: { empty: 1.5, full: 1, least: 0.9 },
  pay: { empty: 0.55, full: 0.4, least: 0.1 },
};
export const SHOP_PRICES = {
  ask: tunedRow(
    "ask",
    "Shop prices",
    SHOP_DEFAULTS.ask,
    {
      empty: ["Asking price when empty", "×", 1, 5, 2],
      least: ["Lowest asking price", "×", 0.9, 1, 2],
    },
    true,
  ),
  /** Of the base price, without the markup of the shop. */
  pay: tunedRow(
    "pay",
    "Resale",
    SHOP_DEFAULTS.pay,
    {
      empty: ["Buy back when empty", "share", 0.01, 0.55, 3],
      full: ["Buy back when full", "share", 0.01, 0.55, 3],
      least: ["Least paid back", "share", 0, 0.55, 3],
    },
    true,
  ),
} as const;

/** Pass the current rates at the point of sale. No live lookup in the quote arithmetic. */
export const SHOP_TERMS = {
  stock: SHOP_STOCK,
  purse: SHOP_PURSE,
  ...SHOP_PRICES,
};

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
  supply: tunedRow(
    "supply",
    "Deliveries",
    {
      name: "Supply ship",
      everyHours: 6,
      offsetHours: 0,
      massKg: 4_800,
      ship: "ind.m.mule-plan",
    },
    {
      massKg: ["Supply ship capacity", "kg", 1, 1000000],
      everyHours: ["Supply ship interval", "h", 1, 168],
      offsetHours: ["Supply ship offset", "h", 0, 23],
    },
    false,
  ),
  parts: tunedRow(
    "parts",
    "Deliveries",
    {
      name: "Parts ship",
      everyHours: 24,
      offsetHours: 3,
      massKg: 9_600,
      ship: "fed.l.albatross-plan",
    },
    {
      massKg: ["Parts ship capacity", "kg", 1, 1000000],
      everyHours: ["Parts ship interval", "h", 1, 168],
      offsetHours: ["Parts ship offset", "h", 0, 23],
    },
    false,
  ),
  metal: tunedRow(
    "metal",
    "Deliveries",
    {
      name: "Metal ship",
      everyHours: 24,
      offsetHours: 9,
      massKg: 24_000,
      ship: "ind.m.mule-plan",
    },
    {
      massKg: ["Metal ship capacity", "kg", 1, 1000000],
      everyHours: ["Metal ship interval", "h", 1, 168],
      offsetHours: ["Metal ship offset", "h", 0, 23],
    },
    false,
  ),
};
/** A ship is loaded this long before it arrives. What it brings is known from then on. */
export const DELIVERY_LEAD_HOURS = 6;
/** The supply ship fills between these many shelves, more when the station is short. */
export const SUPPLY_LINES = tunedRow(
  "supply_lines",
  "Deliveries",
  { least: 20, most: 90 },
  {
    least: ["Fewest shelves filled", "shelves", 1, 500],
    most: ["Most shelves filled", "shelves", 1, 500],
  },
  false,
);
/** The supply ship fills a shelf up to this share, a quarter of a shelf at a time. */
export const SUPPLY_FILL = 0.75;
/** The people who live on the station buy as well (#1000), once an hour: this many ordinary things,
 * mostly where there is plenty. About 70 between two supply ships. */
export const RESIDENTS = tunedRow(
  "residents",
  "Residents",
  {
    piecesARound: 12,
    /** The chance that they look at a shelf at all: how full it is, and this. */
    leastChance: 0.15,
    /** They leave the last piece this often. With a half, about one shelf in ten is empty. */
    leaveLast: 0.5,
  },
  {
    piecesARound: ["Purchases each hour", "units", 0, 1000],
    leastChance: ["Least chance to browse", "share", 0, 1, 3],
    leaveLast: ["Chance to leave last item", "share", 0, 1, 3],
  },
  false,
);
/** Ship parts in one visit, and pieces for the quartermasters. Up to half a shelf. */
export const PARTS_PIECES = tunedRow(
  "parts_pieces",
  "Deliveries",
  { scarce: 8, issue: 6 },
  {
    scarce: ["Rare parts per visit", "units", 0, 500],
    issue: ["Quartermaster stock per visit", "units", 0, 500],
  },
  false,
);
/** Canisters of quantum fuel that the parts ship brings beside them: little more than one jump a day. */
export const QUANTUM_FUEL_A_DAY = 12;
export const SUPPLY = tunedRow(
  "supply",
  "Deliveries",
  {
    lead: DELIVERY_LEAD_HOURS,
    fill: SUPPLY_FILL,
    quantum: QUANTUM_FUEL_A_DAY,
  },
  {
    lead: ["Load before arrival", "h", 1, 24],
    fill: ["Fill shelf up to", "share", 0.01, 1, 3],
    quantum: ["Quantum fuel per visit", "cans", 0, 500],
  },
);

/** Public suppliers only. Each has a separate bin for each good and grade, shared
 * across every destination. Rates and storage are in that good's sale units. */
export const SUPPLY_ORIGINS = tunedRow(
  "origins",
  "Supply origins",
  { enabled: 1 },
  { enabled: ["Supply origins (0 off, 1 on)", "switch", 0, 1] },
);
function source<Id extends string>(
  id: Id,
  name: string,
  hourly: number,
  capacity: number,
) {
  return tunedRow(
    "origin-" + id,
    "Supply origins",
    { id, name, hourly, capacity },
    {
      hourly: [name + " · Made per hour", "per good", 0, 100000, 2],
      capacity: [name + " · Storage", "per good", 0, 1000000],
    },
  );
}
export const SUPPLIERS = {
  ice: source("ice", "Gregale ice rocks", 120, 1200),
  fuel: source("fuel", "Tumbe refinery", 12000, 72000),
  ore: source("ore", "Keystone asteroid field", 200, 4000),
  kitchen: source("kitchen", "Tumbe kitchen", 10, 60),
  medical: source("medical", "Keystone medical lab", 5, 30),
  rounds: source("rounds", "Keystone ammunition press", 500, 3000),
  workshop: source("workshop", "Keystone workshop", 10, 60),
};
export function supplierOf({
  definitionId,
  goods,
}: Pick<ShopOffer, "definitionId" | "goods">) {
  if (definitionId === SHIP_FUEL_ID) return SUPPLIERS.fuel;
  if (definitionId === "water-ice" || definitionId === "liquid-hydrogen")
    return SUPPLIERS.ice;
  if (
    goods === "metal" ||
    WORKS_SHELF[definitionId] ||
    METAL_A_DAY[definitionId]
  )
    return SUPPLIERS.ore;
  if (goods === "food" || goods === "drink") return SUPPLIERS.kitchen;
  if (goods === "medical") return SUPPLIERS.medical;
  if (goods === "ammo" || goods === "ship-ammo") return SUPPLIERS.rounds;
  return SUPPLIERS.workshop;
}

/** Only unobserved shop cargo is at risk. The ceiling and spacing both
 * apply so even a long run of unlucky draws cannot empty the shops. */
export const PIRATE_LOOT = tunedRow(
  "pirate-loot",
  "Pirate supplies",
  { enabled: 1, risk: 0.1, cost: 3000, reserve: 2, fallback: 1 },
  {
    enabled: ["Pirate supplies (0 off, 1 on)", "switch", 0, 1],
    risk: ["Unseen loss ceiling", "share", 0, 0.1, 3],
    cost: ["Loot for one ship", "value", 1, 1000000],
    reserve: ["Extra ships in reserve", "ships", 0, 5],
    fallback: ["Build time without loot", "×", 0.1, 10, 2],
  },
);

export const ROUTE_SAFETY = tunedRow(
  "route-safety",
  "Route safety",
  {
    enabled: 1,
    dangerHours: 24,
    memoryHours: 72,
    skip: 1,
    patrol: 600,
    escort: 900,
    escortMinutes: 20,
    guardM: 900,
    premium: 0.25,
  },
  {
    enabled: ["Route safety (0 off, 1 on)", "switch", 0, 1],
    dangerHours: ["Danger after a robbery", "h", 1, 72],
    memoryHours: ["Remember robberies", "h", 1, 168],
    skip: ["Skip a departure after a loss", "switch", 0, 1],
    patrol: ["Route patrol pay", "cr", 1, 10000],
    escort: ["Escort pay", "cr", 1, 10000],
    escortMinutes: ["Offer escort before arrival", "min", 3, 60],
    guardM: ["Escort range from station", "m", 400, 1800],
    premium: ["Dangerous haul bonus", "share", 0, 1, 2],
  },
  true,
);

/** Working defaults for independent traders and the faction accounts. */
export const CAPTAIN_RULES = tunedRow(
  "captains",
  "Trading captains",
  {
    enabled: 1,
    capital: 2000,
    load: 60,
    small: 32,
    litres: 16,
    journey: 20,
    visit: 60,
    rest: 3,
    guard: 12,
    cover: 10,
    awake: 5,
    normal: 20000,
    days: 7,
    levy: 0.05,
    raid: 300,
    patrol: 100,
  },
  {
    enabled: ["New trading trips (0 off, 1 on)", "switch", 0, 1],
    capital: ["Starting purse", "cr", 100, 100000],
    load: ["Regular hold", "kg", 1, 300],
    small: ["Replacement hold", "kg", 1, 150],
    litres: ["Gate trip burn", "L", 1, 2000],
    journey: ["Crossing", "min", 3, 180],
    visit: ["Time ashore", "min", 2, 1440],
    rest: ["After losing a ship", "days", 1, 28],
    guard: ["Personal escort fee", "cr", 1, 1000],
    awake: ["Maximum awake freighters for new captains", "ships", 1, 5],
    cover: ["Close escort", "s", 2, 45],
    normal: ["Normal faction budget", "cr", 1000, 10000000],
    days: ["Budget recovery", "days", 1, 90],
    levy: ["Sales to faction", "share", 0, 0.25, 3],
    raid: ["Cost per lost ship", "cr", 1, 10000],
    patrol: ["Cost per patrol launched", "cr", 1, 10000],
  },
  true,
);
