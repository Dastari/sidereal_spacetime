import {
  INVENTORY_DEFINITIONS,
  type InventoryDefinition,
  OPERATOR_ITEM_KITS,
  REPAIR_STOCK_ITEM_IDS,
} from "./inventory";
import {
  crewWardrobeItem,
  evaRating,
  LEGACY_CREW_WARDROBE,
} from "./crew-wardrobe";
import { STUDY_RP_WEARABLES } from "./crew-study-equipment";
import { ARSENAL_PARTS } from "./crew-arsenal";
import { type ChitFaction, chitPrice, chitsOf, CREDITS } from "./currencies";
import { isDroneItemId } from "./drone-rules";
import { type ItemQuality, QUALITY_PRICE, uniqueQuality } from "./item-rolls";
import { plainPartId, technologyOf } from "./technology";
import { rollModel } from "./roll-models";
import { provision } from "./provisions";
import { QUANTUM_CANISTER_ID } from "./quantum-canister";
import { isShipGoods, SHIP_GOODS } from "./factory-goods";
import {
  REPAIR_PART_PRICE,
  SHIP_GOODS_PRICE,
  shipPartPrice,
} from "./goods-prices";
import { SHIP_AMMO_DEFINITIONS, writtenAmmoPrice } from "./ship-ammunition";
import { factorOf, hundredths, perEconomy } from "./economy-factors";
import { isMadeOnly, isShipFitting, shipPart } from "./ship-part-items";
import { isContraband } from "./contraband";
import { isFound } from "./never-made";
import { needsShowroom } from "./ship-part-sizes";
import { silencerItem, SILENCERS } from "./silencers";
import { SHIP_COVERS, shipCoverItem } from "./ship-covers";
import { AMMO_ITEM_IDS } from "./weapon-ammunition";
import { LAB_WEAPONS, weaponMode } from "./weapons";
import { METAL_SHELF } from "./shop-metal";
import { WORKS_GOODS, WORKS_SHELF } from "./shop-works";
import { lackAt, STATION_TRADE } from "./station-trade";

/**
 * Shops as data (#490, #244). A shop says where it is and which kinds of goods
 * it carries; the goods themselves come from the item catalogue, so a new item
 * turns up in the right shops without an edit here. The database keeps only
 * what differs from this file: stock that was sold, and a shop that was shut.
 * Every price and stock figure is a proposal, not an approved balance.
 */
export type ShopKind = "full" | "open-front" | "kiosk";
export type ShopGoods =
  | "sidearm"
  | "rifle"
  | "close"
  | "heavy"
  | "melee"
  | "thrown"
  | "armour"
  | "clothing"
  | "eva"
  | "bag"
  | "ammo"
  | "gun-part"
  | "medical"
  | "tool"
  | "utility"
  | "canister"
  | "metal"
  | "food"
  | "drink"
  | "ship-ammo"
  | "ship-cover"
  | "repair"
  | "engine"
  | "ship-power"
  | "ship-gun"
  | "shield"
  | "plate"
  | "ship-fitting"
  | "ship-fuel";
export interface ShopRule {
  /** Tab in the shop window. */
  section: string;
  goods?: readonly ShopGoods[];
  /** Exact goods, in this order. */
  ids?: readonly string[];
  /** Only items up to this level. */
  maxLevel?: number;
  /** Ship parts that a small shop has room for, or those that need a showroom
   * (#917). A part is for sale in one of the two, never in both. */
  parts?: "small" | "showroom";
  /** Instead of the qualities that every shop sells. */
  qualities?: readonly ItemQuality[];
  /** Chits the customer must have earned from the faction in all. */
  opensAt?: number;
  /** Units on a full shelf, for a small shop that has less room. */
  full?: number;
  /** A fixed price instead of the one worked out. */
  price?: number;
}
/**
 * The feel of a shop inside: wall and shelf material and the colour of its
 * lamps. `warm` wood and copper, `bright` full white shelves, `dark` racks with
 * lit cases, `workshop` steel and tools, `clean` pale panels.
 */
export type ShopFitout = "warm" | "bright" | "dark" | "workshop" | "clean";
export type ShopNeonColor = "cyan" | "amber" | "magenta" | "green" | "white";
export interface StationShop {
  id: string;
  planId: string;
  name: string;
  neon: { icon: string; color: ShopNeonColor };
  kind: ShopKind;
  fitout: ShopFitout;
  /** Ids of the plan. A kiosk is a fixture, every other shop is a room. */
  place: { room: string } | { fixture: string };
  sells: readonly ShopRule[];
  /** Goods it buys for the smelter of the station and does not sell. */
  wants?: readonly string[];
  /** Times the base price. */
  markup: number;
  /** Set while the shop is not trading yet; shown on its door. */
  closed?: string;
  /** A quartermaster: sells only for the Chits of this faction, and what is bought is bound. */
  faction?: ChitFaction;
  /** Hands out heavy goods bought elsewhere on the station and sells nothing. */
  service?: "freight";
}
export type ItemLevelSource = (definitionId: string) => number | undefined;
/** Shops sell a weapon, armour piece, or utility drone at the lowest level its model is made at.
 * Other goods have no level. */
export const itemLevelOf: ItemLevelSource = (id) =>
  rollModel(id)?.firstLevel ?? (isDroneItemId(id) ? 1 : undefined);

/** Glasses, scarves, headsets: worn on the head for looks. */
const HEADWEAR = new Set(STUDY_RP_WEARABLES.map((w) => w.id));
const RETIRED = (d: InventoryDefinition) => !!d.characterComponentId;
const SHIP_AMMO = new Set(SHIP_AMMO_DEFINITIONS.map((d) => d.id));
const roundPrice = (id: string) =>
  SHIP_AMMO.has(id)
    ? writtenAmmoPrice(id.slice("ship-ammo-".length))
    : undefined;

const arsenalPart = (d: InventoryDefinition) => {
  const part = d.wardrobeId && crewWardrobeItem(d.wardrobeId)?.study?.id;
  return part ? ARSENAL_PARTS[part] : undefined;
};
/** Better items are found or made, not bought new; shops do buy them used. */
const SHOP_QUALITIES = ["common", "uncommon"] as const;
/** The plainer shapes of an armour family, Mk 1 and Mk 2. A shape says nothing about the quality. */
const SHOP_SHAPES = new Set(["common", "uncommon"]);
/** The first wardrobe, whose pieces have newer ones in the same slots. */
const OUTDATED = new Set(LEGACY_CREW_WARDROBE.map((item) => item.id));
/** Models a shop sells new. A Unique has one source and is never traded. */
const isShopModel = (d: InventoryDefinition) =>
  !OUTDATED.has(d.wardrobeId ?? "") &&
  !uniqueQuality(d.id) &&
  !d.id.startsWith("epic-") &&
  !isMadeOnly(d.id) &&
  SHOP_SHAPES.has(arsenalPart(d)?.quality ?? "common");

/** What the machines of a small production line are built from (#699). Ore, nickel
 * and finished parts are not for sale: players make those. */
export const SHOP_METALS: readonly string[] = ["iron-ingot", "copper-cathode"];

/** What some station has plenty of (#1441). */
const TRADED = new Set(
  Object.values(STATION_TRADE).flatMap(({ has }) => Object.keys(has)),
);

/** What kind of goods an item is. Undefined: no shop carries it. */
export function shopGoods(d: InventoryDefinition): ShopGoods | undefined {
  // A faction hands its uniforms out to its own people.
  if (RETIRED(d) || arsenalPart(d)?.issue) return undefined;
  const wearable = d.wardrobeId ? crewWardrobeItem(d.wardrobeId) : undefined;
  if (wearable)
    // Armour that also seals stays armour; the EVA shop has the suits made for it.
    return evaRating(d.id) && !arsenalPart(d)
      ? "eva"
      : d.storage
        ? "bag"
        : d.equipSlot === "uniform" ||
            wearable.plain ||
            HEADWEAR.has(wearable.id)
          ? "clothing"
          : "armour";
  if (d.storage) return "bag";
  if (d.id === QUANTUM_CANISTER_ID) return "ship-fuel";
  if (d.reservoir) return "canister";
  if (SHOP_METALS.includes(d.id) || isShipGoods(d.id) || TRADED.has(d.id))
    return "metal";
  const part = shipPart(d.id);
  if (part && isShipFitting(part.id)) return "ship-fitting";
  if (part)
    switch (part.family) {
      case "propulsion":
        return "engine";
      case "power":
      case "thermal":
        return "ship-power";
      case "defense":
        return part.armor ? "plate" : "shield";
      default:
        return "ship-gun";
    }
  const eatable = provision(d.id);
  if (eatable) return eatable.kind;
  if (SHIP_AMMO.has(d.id)) return "ship-ammo";
  if (REPAIR_STOCK_ITEM_IDS.includes(d.id) || isDroneItemId(d.id))
    return "repair";
  if (AMMO_ITEM_IDS.includes(d.id) || d.id === "power-cell") return "ammo";
  if (silencerItem(d.id)) return "gun-part";
  if (shipCoverItem(d.id)) return "ship-cover";
  if (d.category === "weapon") {
    const weapon = LAB_WEAPONS[d.id];
    const mode = weapon && weaponMode(weapon);
    if (mode === "melee" || mode === "thrown") return mode;
    if (!d.twoHanded) return "sidearm";
    if (weapon && weapon.capacity >= 200) return "heavy";
    if (weapon && weapon.rangeMeters < 45) return "close";
    return "rifle";
  }
  return d.category;
}

const WORN_PRICE: Readonly<Record<string, number>> = {
  helmet: 240,
  visor: 80,
  chest: 320,
  shoulders: 120,
  gloves: 90,
  belt: 70,
  legs: 220,
  boots: 110,
  back: 260,
  uniform: 60,
};
const FIXED_PRICE: Readonly<Record<string, number>> = {
  "power-cell": 15,
  "medkit-ampoule": 25,
  medkit: 45,
  "medkit-cuff": 95,
  medgun: 380,
  "resource-canister": 60,
  [QUANTUM_CANISTER_ID]: 120,
  "patch-kit": 45,
  "repair-drone": 180,
  ...Object.fromEntries(
    [...SILENCERS, ...SHIP_COVERS].map(({ id, price }) => [id, price]),
  ),
  // Twice their value in the recipe list (#750), so making them is worth it.
  "iron-ingot": 4,
  "copper-cathode": 4,
  // What the outpost asks for what it has plenty of (#1441).
  "water-ice": 2,
  "polymer-resin": 4,
  ...SHIP_GOODS_PRICE,
};
const round = (value: number) =>
  Math.max(1, value < 100 ? Math.round(value) : Math.round(value / 10) * 10);
/** A written price as it is now. All prices of a good move by the same factor, or carrying it from one
 * shop to the next would earn. By the kilogram it has parts of a credit. */
const priceNow = (
  definitionId: string,
  goods: ShopGoods | undefined,
  written: number,
) => {
  const factor = factorOf(definitionId, "price");
  if (factor === 1 || !written) return written;
  const price = written * factor;
  return goods === "metal" ? hundredths(price) : Math.max(1, Math.round(price));
};

/** Price of a common one, in credits, before a shop's markup. */
export function basePrice(
  d: InventoryDefinition,
  levelOf: ItemLevelSource = itemLevelOf,
): number {
  return priceNow(d.id, shopGoods(d), writtenPrice(d, levelOf));
}
/** The one that the game was written with, a proposal like all of them. */
export function writtenPrice(
  d: InventoryDefinition,
  levelOf: ItemLevelSource = itemLevelOf,
): number {
  const goods = shopGoods(d);
  const weapon = LAB_WEAPONS[d.id];
  const part = shipPart(d.id);
  const own =
    provision(d.id)?.price ??
    roundPrice(d.id) ??
    (part && shipPartPrice(part)) ??
    REPAIR_PART_PRICE[d.id] ??
    FIXED_PRICE[d.id];
  let price: number;
  if (own !== undefined) price = own;
  else if (goods === "ammo") price = 12;
  else if (goods === "repair") price = 20;
  else if (weapon) {
    const hit = weapon.damage * (weapon.pellets ?? 1);
    price =
      150 + (4000 * hit) / weapon.cooldownMs + weapon.rangeMeters * 3 + hit * 2;
  } else if (d.equipSlot && WORN_PRICE[d.equipSlot] !== undefined)
    // A look is never worth more; only a piece that seals against vacuum is.
    price = WORN_PRICE[d.equipSlot]! * (evaRating(d.id) ? 1.5 : 1);
  else price = 60 + d.massKg * 45;
  return round(price * (1 + 0.1 * Math.max(0, (levelOf(d.id) ?? 1) - 1)));
}

const FULL_STOCK: Readonly<Record<ShopGoods, number>> = {
  sidearm: 4,
  rifle: 4,
  close: 4,
  heavy: 2,
  melee: 6,
  thrown: 8,
  armour: 3,
  clothing: 6,
  eva: 3,
  bag: 3,
  ammo: 40,
  "gun-part": 3,
  medical: 12,
  tool: 5,
  utility: 5,
  canister: 6,
  metal: 200,
  food: 24,
  drink: 24,
  "ship-ammo": 64,
  "ship-cover": 2,
  repair: 40,
  engine: 2,
  "ship-power": 2,
  "ship-gun": 2,
  shield: 2,
  plate: 8,
  "ship-fitting": 2,
  "ship-fuel": 24,
};
/** Rounds go by the hundred, a missile or a torpedo is one heavy piece. Enough to fill the weapons of
 * a medium ship and its spare crates. */
const FULL_STOCK_OF: Readonly<Record<string, number>> = {
  "ship-ammo-pd-20mm": 2000,
  "ship-ammo-ac-30mm": 1500,
  "ship-ammo-flak-40mm": 500,
  "ship-ammo-cannon-60mm": 240,
  "ship-ammo-rail-slug": 120,
  "ship-ammo-missile-std": 40,
  "ship-ammo-torpedo-hvy": 6,
  "part.warp-drive.lg": 1,
  ...METAL_SHELF,
};
export const SHOP_BUY_LIMIT = 20;

export interface ShopOffer {
  definitionId: string;
  /** Quality belongs to the single item, not to its model: one model can be
   * for sale in several, each with its own price and shelf. */
  quality: ItemQuality;
  section: string;
  goods: ShopGoods;
  /** For one from a full shelf, in the money of the shop. */
  price: number;
  /** Chits earned in all before this is for sale. */
  opensAt?: number;
  /** Units on a full shelf. */
  full: number;
  /** How far the price moves with the shelf, times the usual. */
  swing?: number;
  level?: number;
  /** Too heavy to carry: it waits at the Freight exchange after buying. */
  freight?: true;
}

const planId = "keystone";
export const FREIGHT_SHOP_ID = "freight";
const kiosk = (
  n: number,
  name: string,
  icon: string,
  color: ShopNeonColor,
  fitout: ShopFitout,
  ids: readonly string[],
): StationShop => ({
  id: `kiosk-${n}`,
  planId,
  name,
  neon: { icon, color },
  kind: "kiosk",
  fitout,
  place: { fixture: `kiosk-shop-${n}` },
  sells: [{ section: "Quick buy", ids: ids.slice(0, KIOSK_GOODS) }],
  markup: 1.2,
});
/** Medkits from the smallest to the strongest: the catalogue's own list. */
const MEDKITS = OPERATOR_ITEM_KITS.medical ?? ["medkit"];
/** What fits a kiosk's window; the first ones of a longer list are sold. */
const KIOSK_GOODS = 6;
const BREW = [
  "drink-coffee",
  "drink-tea",
  "drink-water",
  "food-dumplings",
  "food-ration-bar",
  "medkit",
];
const TRAVEL = [
  ...MEDKITS,
  "power-cell",
  "drink-water",
  "food-ration-bar",
  "ammo-mag-sidearm",
  "patch-kit",
];
const RANGE = [
  "ammo-mag-sidearm",
  "ammo-mag-carbine",
  "ammo-pack-scatter",
  "power-cell",
  "medkit",
  "drink-water",
];
const SNACK = [
  "food-garden-wrap",
  "food-dumplings",
  "food-ration-bar",
  "drink-citrus-fizz",
  "drink-water",
  "drink-coffee",
];

/** Chits earned in all that open the next shelves of a quartermaster. */
export const QUARTERMASTER_STEPS = { rare: 250, heavy: 1_000 } as const;
const UNIFORM_CHITS = 10;
interface Quartermaster {
  /** The guns this faction carries. */
  guns: readonly string[];
  uniforms: readonly string[];
}
const ORION_CREST: Quartermaster = {
  guns: [
    "postern",
    "tenon",
    "drover",
    "sally",
    "escarp",
    "vantage",
    "portcullis",
    "redoubt",
  ],
  uniforms: ["command", "engineering", "medical", "security"],
};
/** The Mk 3 shape of an armour family, which no ordinary shop sells. */
const armourSet = (family: string) => [
  ...["helmet", "chest", "shoulders", "legs", "back"].map(
    (slot) => `wardrobe-armor-${slot}-${family}-rare`,
  ),
  ...["gloves", "belt", "boots"].map(
    (slot) => `wardrobe-${slot}-${family}-rare`,
  ),
];
/** The same steps for every faction; only the goods differ. */
function quartermaster({ guns, uniforms }: Quartermaster): ShopRule[] {
  const armour = [...armourSet("picket"), ...armourSet("cordon")];
  const ids = guns.map((name) => `${name}-ballistic`);
  const { rare, heavy } = QUARTERMASTER_STEPS;
  return [
    { section: "Guns", ids, qualities: ["uncommon"] },
    { section: "Guns", ids, qualities: ["rare"], opensAt: rare },
    { section: "Armour", ids: armour, qualities: ["uncommon"] },
    { section: "Armour", ids: armour, qualities: ["rare"], opensAt: rare },
    {
      section: "Armour",
      ids: armourSet("sapper"),
      qualities: ["rare"],
      opensAt: heavy,
    },
    {
      section: "Uniforms",
      ids: uniforms.map((name) => `wardrobe-uniform-${name}`),
      price: UNIFORM_CHITS,
    },
  ];
}

const SHOPS: readonly StationShop[] = [
  {
    id: "weapons",
    planId,
    name: "Weapons",
    neon: { icon: "weapon", color: "amber" },
    kind: "full",
    fitout: "dark",
    place: { room: "guns" },
    sells: [
      { section: "Sidearms", goods: ["sidearm"], maxLevel: 10 },
      { section: "Rifles", goods: ["rifle"], maxLevel: 10 },
      { section: "Close range", goods: ["close"], maxLevel: 10 },
      { section: "Heavy", goods: ["heavy"], maxLevel: 10 },
      { section: "Melee and thrown", goods: ["melee", "thrown"], maxLevel: 10 },
      { section: "Ammunition", goods: ["ammo"] },
      { section: "Gun parts", goods: ["gun-part"] },
    ],
    markup: 1,
  },
  {
    id: "armour",
    planId,
    name: "Armour and suits",
    neon: { icon: "armour", color: "cyan" },
    kind: "full",
    fitout: "clean",
    place: { room: "armour" },
    sells: [
      { section: "Armour", goods: ["armour"], maxLevel: 10 },
      { section: "Clothing", goods: ["clothing"] },
      { section: "Packs", goods: ["bag"] },
    ],
    markup: 1,
  },
  {
    id: "general",
    planId,
    name: "General store",
    neon: { icon: "bag", color: "green" },
    kind: "full",
    fitout: "bright",
    place: { room: "general" },
    sells: [
      { section: "Tools", goods: ["tool"] },
      { section: "Utility", goods: ["utility", "canister"] },
      { section: "Medical", ids: MEDKITS },
      { section: "Medical", goods: ["medical"] },
      { section: "Packs", goods: ["bag"] },
      { section: "Food and drink", goods: ["food", "drink"] },
      { section: "Metal", ids: SHOP_METALS },
    ],
    markup: 1.05,
  },
  {
    id: "eva",
    planId,
    name: "EVA gear",
    neon: { icon: "suit", color: "cyan" },
    kind: "full",
    fitout: "clean",
    place: { room: "eva-shop" },
    sells: [
      { section: "Suits", goods: ["eva"] },
      { section: "Supplies", ids: ["power-cell", "patch-kit", ...MEDKITS] },
    ],
    markup: 1,
  },
  {
    id: "engines",
    planId,
    name: "Engines",
    neon: { icon: "engine", color: "amber" },
    kind: "full",
    fitout: "workshop",
    place: { room: "engines" },
    sells: [
      { section: "Engines", goods: ["engine"], parts: "small" },
      { section: "Covers", goods: ["ship-cover"] },
    ],
    markup: 1,
  },
  {
    id: "power",
    planId,
    name: "Power",
    neon: { icon: "power", color: "cyan" },
    kind: "full",
    fitout: "workshop",
    place: { room: "power-s" },
    sells: [
      { section: "Power and cooling", goods: ["ship-power"], parts: "small" },
      {
        section: "Air and computers",
        ids: [
          "part.life-support.sm",
          "part.life-support.md",
          "part.computer-core.sm",
          "part.computer-core.md",
        ],
      },
      { section: "Quantum fuel", goods: ["ship-fuel"] },
    ],
    markup: 1,
  },
  {
    id: "guns-and-shields",
    planId,
    name: "Guns and shields",
    neon: { icon: "turret", color: "magenta" },
    kind: "full",
    fitout: "workshop",
    place: { room: "mounts" },
    sells: [
      { section: "Guns", goods: ["ship-gun"], parts: "small" },
      { section: "Shields", goods: ["shield"], parts: "small" },
      {
        section: "Sensors",
        ids: [
          "part.sensor-dish.sm",
          "part.radar-array.md",
          "part.outside-camera.sm",
        ],
      },
      {
        section: "Mining",
        ids: ["part.mining-laser.sm", "part.tractor-projector.sm"],
      },
      { section: "Lamps", ids: ["part.front-light.sm", "part.spot-light.sm"] },
      { section: "Ship ammunition", goods: ["ship-ammo"] },
    ],
    markup: 1,
  },
  {
    // The showroom: the parts that the three shops beside it have no room for.
    id: "ship-hall",
    planId,
    name: "Ship Hall",
    neon: { icon: "engine", color: "white" },
    kind: "full",
    fitout: "clean",
    place: { room: "hall" },
    sells: [
      { section: "Engines", goods: ["engine"], parts: "showroom" },
      {
        section: "Power and cooling",
        goods: ["ship-power"],
        parts: "showroom",
      },
      { section: "Guns", goods: ["ship-gun"], parts: "showroom" },
      { section: "Shields", goods: ["shield"], parts: "showroom" },
      { section: "Sensors", ids: ["part.sensor-dish.md"] },
      {
        section: "Mining",
        ids: ["part.mining-laser.md", "part.tractor-projector.md"],
      },
      { section: "Lamps", ids: ["part.front-light.md", "part.spot-light.md"] },
      // Small, but the counter where a ship is changed stands here too (#985).
      {
        section: "Cabin and bridge",
        ids: [
          "part.crew-bunk.sm",
          "part.hydroponics.sm",
          "part.console.navigation.sm",
          "part.airlock.exterior.md",
        ],
      },
    ],
    markup: 1,
  },
  {
    id: "hull-and-paint",
    planId,
    name: "Hull and paint",
    neon: { icon: "paint", color: "magenta" },
    kind: "full",
    fitout: "workshop",
    place: { room: "paint" },
    sells: [
      { section: "Armour plate", goods: ["plate"] },
      { section: "Ship building", ids: SHIP_GOODS },
      { section: "Repair stock", goods: ["repair"] },
    ],
    wants: WORKS_GOODS,
    markup: 1,
  },
  {
    id: "gunsmith",
    planId,
    name: "Gunsmith",
    neon: { icon: "weapon", color: "amber" },
    kind: "open-front",
    fitout: "workshop",
    place: { room: "gunsmith" },
    sells: [
      {
        section: "Weapons",
        goods: ["sidearm", "rifle", "close", "heavy"],
      },
      { section: "Ammunition", goods: ["ammo"] },
      { section: "Gun parts", goods: ["gun-part"] },
    ],
    markup: 1.1,
  },
  {
    id: "noodle-bar",
    planId,
    name: "Noodle bar",
    neon: { icon: "bowl", color: "magenta" },
    kind: "open-front",
    fitout: "warm",
    place: { room: "food" },
    sells: [
      { section: "Food", goods: ["food"] },
      { section: "Drinks", goods: ["drink"] },
    ],
    markup: 1,
  },
  {
    id: "food-terrace",
    planId,
    name: "Food terrace",
    neon: { icon: "bowl", color: "green" },
    kind: "open-front",
    fitout: "warm",
    place: { room: "canteen" },
    sells: [
      { section: "Food", goods: ["food"] },
      { section: "Drinks", goods: ["drink"] },
    ],
    markup: 1,
  },
  {
    id: "zenith-bar",
    planId,
    name: "Zenith bar",
    neon: { icon: "glass", color: "white" },
    kind: "open-front",
    fitout: "dark",
    place: { room: "zenith" },
    sells: [
      { section: "Drinks", goods: ["drink"] },
      { section: "Food", ids: ["food-dumplings", "food-garden-wrap"] },
    ],
    markup: 1.3,
  },
  {
    id: FREIGHT_SHOP_ID,
    planId,
    name: "Freight exchange",
    neon: { icon: "cargo", color: "amber" },
    kind: "open-front",
    fitout: "workshop",
    place: { room: "exchange" },
    sells: [],
    markup: 1,
    service: "freight",
  },
  {
    id: "orion-quartermaster",
    planId,
    name: "Orion Crest stores",
    neon: { icon: "weapon", color: "cyan" },
    kind: "full",
    fitout: "clean",
    place: { room: "guild" },
    faction: "federation",
    sells: quartermaster(ORION_CREST),
    markup: 1,
  },
  // Where one may stand: `kioskFaults` in station-kiosk-rule.ts. 7 and 8 are gone (#923).
  kiosk(1, "Wharf brew", "cup", "amber", "warm", BREW),
  kiosk(2, "Wharf supplies", "medkit", "green", "bright", TRAVEL),
  kiosk(3, "East wharf snacks", "bowl", "magenta", "warm", SNACK),
  kiosk(4, "Arrivals supplies", "medkit", "cyan", "bright", TRAVEL),
  kiosk(5, "Atrium brew", "cup", "amber", "warm", BREW),
  kiosk(6, "Atrium snacks", "bowl", "magenta", "warm", SNACK),
  kiosk(9, "Range supplies", "ammo", "amber", "dark", RANGE),
  kiosk(10, "Ship Hall brew", "cup", "amber", "warm", BREW),
  kiosk(11, "Mess snacks", "bowl", "magenta", "warm", SNACK),
  // The outpost at the wild gate: one trader with a little of what a ship needs far from home,
  // at a higher price, and the counter in the workshop where heavy goods wait.
  {
    id: "outpost-trader",
    planId: "tumbe",
    name: "Fuel and stores",
    neon: { icon: "cargo", color: "amber" },
    kind: "open-front",
    fitout: "workshop",
    place: { room: "store" },
    sells: [
      { section: "Ship fuel", goods: ["ship-fuel"], full: 6 },
      { section: "Repair stock", goods: ["repair"], full: 20 },
      // What the station mends ships with (#1626). One reactor takes 600 iron and 750 copper.
      // Over the counter iron and glass are dear, as they have to come from far away (#1441). For a
      // repair they keep the price of every other shelf here (`repairPrice`).
      { section: "Repair metal", ids: ["iron-ingot"], full: 2_400, price: 7 },
      { section: "Repair metal", ids: ["copper-cathode"], full: 800 },
      { section: "Repair metal", ids: ["alloy-sheet"], full: 100 },
      { section: "Repair metal", ids: ["glass"], full: 250, price: 14 },
      { section: "From the ice", ids: ["water-ice"], full: 1_200, price: 2 },
      { section: "From the ice", ids: ["polymer-resin"], full: 480, price: 4 },
      { section: "Ship rounds", goods: ["ship-ammo"] },
      { section: "Supplies", ids: [...TRAVEL, "ammo-mag-carbine"] },
      { section: "Food and drink", ids: ["food-bean-stew", "drink-coffee"] },
    ],
    // The rest of what repairs take. The ships bring some, players may sell more.
    wants: ["nickel-ingot"],
    markup: 1.15,
  },
  {
    id: FREIGHT_SHOP_ID,
    planId: "tumbe",
    name: "Workshop counter",
    neon: { icon: "cargo", color: "amber" },
    kind: "open-front",
    fitout: "workshop",
    place: { room: "workshop" },
    sells: [],
    markup: 1,
    service: "freight",
  },
];
export const STATION_SHOPS: readonly StationShop[] = [
  ...SHOPS,
  ...SHOPS.filter((s) => s.planId === "tumbe").map((s) => ({
    ...s,
    planId: "nelcynda",
    // Called after the room it stands in there.
    ...(s.id === "outpost-trader" && { name: "Tool store" }),
  })),
  // Behind torn curtains, where the old works washed the dust off its people. No questions, and dear.
  {
    id: "port-clinic",
    planId: "nelcynda",
    name: "Clinic",
    neon: { icon: "medkit", color: "green" },
    kind: "full",
    fitout: "clean",
    place: { room: "clinic" },
    sells: [{ section: "Medical", goods: ["medical"], full: 8 }],
    markup: 1.3,
  },
];
export const stationShop = (id: string, plan = planId) =>
  STATION_SHOPS.find((shop) => shop.id === id && shop.planId === plan);

/** What a station calls its counter for heavy goods, for texts that send somebody there. */
export const freightShopName = (plan: string) =>
  stationShop(FREIGHT_SHOP_ID, plan)?.name ?? "freight counter";

/** What a pilot looks for on a station, the most needed first, and which goods stand for it. */
const SERVICE_WORDS: readonly (readonly [string, readonly ShopGoods[]])[] = [
  ["ship fuel", ["ship-fuel"]],
  ["ship parts", ["engine", "ship-power", "ship-gun", "shield"]],
  ["ship rounds", ["ship-ammo"]],
  ["repair stock", ["repair"]],
  ["weapons", ["sidearm", "rifle", "close", "heavy"]],
  ["armour", ["armour"]],
  ["medicine", ["medical"]],
  ["food", ["food"]],
];
/** What the counters of a station trade in, for its card in space and on the map. */
export function stationTrades(plan: string): readonly string[] {
  const goods = new Set(
    STATION_SHOPS.filter((s) => s.planId === plan && !s.closed)
      .flatMap((s) => s.sells)
      .flatMap((rule) => rule.goods ?? []),
  );
  return [
    ...SERVICE_WORDS.flatMap(([word, stands]) =>
      stands.some((g) => goods.has(g)) ? [word] : [],
    ),
    ...(materialBuyers(plan, "iron-ore").length ? ["buys ore"] : []),
  ];
}
/** The shops of a station that take this ore or metal by the kilogram. */
export const materialBuyers = (plan: string, definitionId: string) =>
  STATION_SHOPS.filter(
    (s) =>
      s.planId === plan &&
      !s.closed &&
      (s.wants?.includes(definitionId) ||
        s.sells.some((rule) => rule.ids?.includes(definitionId))),
  );

/** What weighs more goes to the Freight exchange instead of into the bag. */
export const SHOP_CARRY_MAX_KG = 20;

/** One shelf holds one model in one quality. */
export const wareKey = (ware: { definitionId: string; quality: string }) =>
  JSON.stringify([ware.definitionId, ware.quality]);

function rightSize({ parts }: ShopRule, definitionId: string) {
  const part = parts && shipPart(definitionId);
  return !part || needsShowroom(part.id) === (parts === "showroom");
}
interface CatalogueItem {
  definition: InventoryDefinition;
  goods: ShopGoods | undefined;
  order: number;
}
interface Catalogue {
  named: Map<string, CatalogueItem[]>;
  kinds: Map<ShopGoods, CatalogueItem[]>;
}
/** What may be sold at all depends on settings (better technology), so the list lives as long as they do. */
const standardNow = perEconomy((): { list?: Catalogue } => ({}));
/** Classification is independent of price, faction and stock. An explicit list
 * can include models that are not sold by kind. Preserve catalogue order in both. */
function* catalogue(
  definitions: readonly InventoryDefinition[],
): Generator<void, Catalogue> {
  const standard =
    definitions === INVENTORY_DEFINITIONS ? standardNow() : undefined;
  if (standard?.list) return standard.list;
  const named = new Map<string, CatalogueItem[]>(),
    kinds = new Map<ShopGoods, CatalogueItem[]>();
  const newer = new Set(
    definitions.filter((d) => !d.legacy && d.crewItemId).map((d) => d.id),
  );
  const add = <K>(
    map: Map<K, CatalogueItem[]>,
    key: K,
    item: CatalogueItem,
  ) => {
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  };
  for (const [order, d] of definitions.entries()) {
    if (order % 64 === 0) yield;
    const goods = shopGoods(d),
      item = { definition: d, goods, order };
    add(named, d.id, item);
    // An exact part id also asks for its better technology.
    const base = shipPart(d.id) && plainPartId(d.id);
    if (base && base !== d.id && !isMadeOnly(d.id)) add(named, base, item);
    if (!goods || !isShopModel(d)) continue;
    if (
      d.legacy &&
      d.crewItemId &&
      d.crewItemId !== d.id &&
      newer.has(d.crewItemId)
    )
      continue;
    add(kinds, goods, item);
  }
  const result = { named, kinds };
  if (standard) standard.list ??= result;
  return result;
}
function* offerSteps(
  shop: StationShop,
  definitions: readonly InventoryDefinition[],
  levelOf: ItemLevelSource,
): Generator<void, ShopOffer[]> {
  const seen = new Set<string>(),
    out: ShopOffer[] = [];
  const { named, kinds } = yield* catalogue(definitions);
  for (const rule of shop.sells) {
    yield;
    const wanted = rule.ids
      ? rule.ids.flatMap((id) => named.get(id) ?? [])
      : [...new Set(rule.goods)]
          .flatMap((kind) => kinds.get(kind) ?? [])
          .sort((a, b) => a.order - b.order);
    for (const [i, { definition: d, goods }] of wanted.entries()) {
      if (i && i % 16 === 0) yield;
      const level = levelOf(d.id);
      if (
        !goods ||
        !rightSize(rule, d.id) ||
        (rule.maxLevel !== undefined && (level ?? 1) > rule.maxLevel)
      )
        continue;
      const price = writtenPrice(d, levelOf) * shop.markup;
      // Goods that cannot have a quality are sold as common, and nothing else.
      out.push(
        ...(rule.qualities ?? SHOP_QUALITIES)
          .filter((q) => {
            const ware = wareKey({ definitionId: d.id, quality: q });
            if (
              seen.has(ware) ||
              (q !== "common" && !rollModel(d.id) && !isDroneItemId(d.id))
            )
              return false;
            seen.add(ware);
            return true;
          })
          .map((quality) => {
            const full = Math.ceil(
              ((rule.full ?? FULL_STOCK_OF[d.id] ?? FULL_STOCK[goods]) *
                factorOf(d.id, "stock")) /
                (quality === "common" ? 1 : 2) /
                // Of a ship part of technology 2 there are only a few.
                (shipPart(d.id) && technologyOf(d.id) > 1 ? 4 : 1) -
                1e-6,
            );
            return {
              definitionId: d.id,
              quality,
              section: rule.section,
              goods,
              // Chits are another money: what somebody changes in credits does not touch them.
              price: shop.faction
                ? (rule.price ?? chitPrice(price * QUALITY_PRICE[quality]))
                : priceNow(
                    d.id,
                    goods,
                    rule.price ?? round(price * QUALITY_PRICE[quality]),
                  ),
              ...swingOf(d.id),
              ...(rule.opensAt ? { opensAt: rule.opensAt } : {}),
              full,
              ...(level === undefined ? {} : { level }),
              ...(d.massKg > SHOP_CARRY_MAX_KG
                ? { freight: true as const }
                : {}),
            };
          }),
      );
    }
  }
  return out;
}

/** Everything a shop carries, in shelf order. Pure: same catalogue, same list. */
export function buildShopOffers(
  shop: StationShop,
  definitions: readonly InventoryDefinition[] = INVENTORY_DEFINITIONS,
  levelOf: ItemLevelSource = itemLevelOf,
): ShopOffer[] {
  const work = offerSteps(shop, definitions, levelOf);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}
/** For one off a full shelf when the drones of the station mend a ship with it. A broken ship pays the
 * ordinary price also where the counter asks more because the goods come from far away (#1441). */
export const repairPrice = (
  { planId, markup }: Pick<StationShop, "planId" | "markup">,
  { definitionId, price }: Pick<ShopOffer, "definitionId" | "price">,
) => {
  const d =
    lackAt(planId, definitionId) &&
    price &&
    INVENTORY_DEFINITIONS.find((d) => d.id === definitionId);
  return d ? priceNow(d.id, "metal", round(writtenPrice(d) * markup)) : price;
};
/** Only written down when it is not the usual one. */
const swingOf = (definitionId: string) => {
  const swing = factorOf(definitionId, "swing");
  return swing === 1 ? {} : { swing };
};
const builtNow = perEconomy(() => new Map<string, readonly ShopOffer[]>());
/** Only publish a complete shop. A synchronous reader can finish first.
 * A change of economy between frames must never mix two sets of prices. */
export function* prepareShopOffers(shop: StationShop): Generator<void> {
  const key = `${shop.planId}/${shop.id}`;
  for (;;) {
    const built = builtNow();
    const work = offerSteps(shop, INVENTORY_DEFINITIONS, itemLevelOf);
    while (built === builtNow()) {
      if (built.has(key)) return;
      const step = work.next();
      if (step.done) {
        built.set(key, step.value);
        return;
      }
      yield;
    }
  }
}
export function shopOffers(shop: StationShop): readonly ShopOffer[] {
  const built = builtNow(),
    key = `${shop.planId}/${shop.id}`;
  let offers = built.get(key);
  if (!offers) built.set(key, (offers = buildShopOffers(shop)));
  return offers;
}
const wantedNow = perEconomy(() => new Map<string, readonly ShopOffer[]>());
/** The shelves of what a shop only buys. Nobody can buy from them, so `shopOffers` leaves them out;
 * they have no price to ask. */
export function wantedOffers(shop: StationShop): readonly ShopOffer[] {
  if (!shop.wants) return [];
  const wanted = wantedNow(),
    key = `${shop.planId}/${shop.id}`;
  let offers = wanted.get(key);
  if (!offers)
    wanted.set(
      key,
      (offers = shop.wants.map((definitionId) => ({
        definitionId,
        quality: "common",
        section: "Ore and metal",
        goods: "metal",
        price: 0,
        full:
          lackAt(shop.planId, definitionId)?.full ??
          Math.ceil(
            WORKS_SHELF[definitionId]! * factorOf(definitionId, "stock") - 1e-6,
          ),
        ...swingOf(definitionId),
      }))),
    );
  return offers;
}
/** One offer for each model, in its plainest quality: what stands on the shelves. */
export function shopModels(shop: StationShop) {
  const seen = new Set<string>();
  return shopOffers(shop).filter(({ definitionId }) => {
    if (seen.has(definitionId)) return false;
    seen.add(definitionId);
    return true;
  });
}
/** The parts of a small shop's own kind that only the showroom has. Its screen
 * lists them and says where to go. */
export function showroomOffers(shop: StationShop) {
  const kinds = new Set(
    shop.sells.flatMap((r) => (r.parts === "small" ? (r.goods ?? []) : [])),
  );
  const hall =
    kinds.size &&
    STATION_SHOPS.find(
      (s) =>
        s.planId === shop.planId && s.sells.some((r) => r.parts === "showroom"),
    );
  return hall
    ? {
        shop: hall,
        offers: shopModels(hall).filter((o) => kinds.has(o.goods)),
      }
    : undefined;
}
/**
 * Shelves that went to another shop with their goods (#917): from where, by the
 * shop that sells them now. What was sold from the old shelf stays sold.
 */
const MOVED_SHELVES: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  "ship-hall": {
    "part.point-defense.md": "guns-and-shields",
    "part.shield-emitter.md": "guns-and-shields",
  },
};
export const shelfMovedFrom = (
  shopId: string,
  definitionId: string,
): string | undefined => MOVED_SHELVES[shopId]?.[definitionId];
let handmade: ReadonlySet<string> | undefined;
/** Guns, tools, ammunition and clothes that anybody may make by hand (#1436): every ordinary model,
 * also the shapes no shop sells new. Not what is won or given, what a faction hands out, a shape of
 * the armour its quartermaster keeps back, and the first models, which newer ones replaced. */
export function isHandmade(definitionId: string) {
  // Made at a heavy fabricator and collected as freight, with no shop category.
  if (definitionId === "station-core") return true;
  if (!handmade) {
    const ordinary = STATION_SHOPS.filter((shop) => !shop.faction),
      issued = new Set(
        STATION_SHOPS.filter((shop) => shop.faction)
          .flatMap(shopOffers)
          .map((o) => o.definitionId),
      );
    const sold = new Set(
        ordinary.flatMap(shopOffers).map((o) => o.definitionId),
      ),
      family = (d: InventoryDefinition) => arsenalPart(d)?.family,
      kept = new Set(
        INVENTORY_DEFINITIONS.filter((d) => issued.has(d.id)).map(family),
      );
    kept.delete(undefined);
    handmade = new Set(
      INVENTORY_DEFINITIONS.filter(
        (d) =>
          !isFound(d.id) &&
          !isContraband(d.id) &&
          (sold.has(d.id) || !(issued.has(d.id) || kept.has(family(d)))) &&
          !isReplaced(d) &&
          shopGoods(d),
      ).map((d) => d.id),
    );
  }
  return handmade.has(definitionId);
}
/** The first clothes and guns, which newer ones replaced. Who has one keeps it; nobody gets another. */
export const isReplaced = (d: InventoryDefinition) =>
  RETIRED(d) ||
  OUTDATED.has(d.wardrobeId ?? "") ||
  !!(d.legacy && d.crewItemId && d.crewItemId !== d.id);
let loot: ReadonlySet<string> | undefined;
/** Mk 3 Scrapjack is the mark lost by raiding crews. */
export const isFleetDrop = (id: string) =>
  /^wardrobe-(?:armor-)?\w+-scrapjack-rare$/.test(id);
/** What a crate in space may hold (#1045): all gear that is for players, also the shapes no shop
 * sells. Not a model that newer ones replaced, nor what the people of a faction wear on duty. */
export function isLoot(definitionId: string) {
  loot ??= new Set(
    INVENTORY_DEFINITIONS.filter(
      (d) =>
        rollModel(d.id) && !isReplaced(d) && !isFleetDrop(d.id) && shopGoods(d),
    ).map((d) => d.id),
  );
  return loot.has(definitionId);
}
/** What a shop takes for its goods. */
export const shopCurrency = (shop: StationShop) =>
  shop.faction ? chitsOf(shop.faction) : CREDITS;
