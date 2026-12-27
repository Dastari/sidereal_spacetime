/**
 * The whole economy as one graph (#1045, #924): what every thing comes from, what it is good for, and
 * whether any chain of buying, making, taking apart and selling earns credits out of nothing. Worked
 * out from the recipes, shops and item tables, so a new thing is in it by itself. The test beside it
 * is part of the checks; `npm run economy:map` prints the same for people.
 */
import { AMMO_ITEM_IDS } from "@sidereal/content/weapon-ammunition";
import { isContraband } from "@sidereal/content/contraband";
import { FACTORY_PROFILES } from "@sidereal/content/factory";
import {
  PLASMA_STORM,
  besideProduct,
  type Bill,
} from "@sidereal/content/industry-core";
import {
  INVENTORY_DEFINITIONS,
  type InventoryDefinition,
} from "@sidereal/content/inventory";
import {
  itemSources,
  isOrigin,
  materialWorth,
} from "@sidereal/content/item-sources";
import {
  manufacturingCatalog,
  type Product,
} from "@sidereal/content/manufacturing";
import { provision } from "@sidereal/content/provisions";
import { SHIP_AMMO_DEFINITIONS } from "@sidereal/content/ship-ammunition";
import { shipCoverItem } from "@sidereal/content/ship-covers";
import {
  partMaterials,
  SHIP_MATERIAL_PRICE,
  shipMaterialPrice,
} from "@sidereal/content/ship-materials";
import { shipPart, shipPartItemId } from "@sidereal/content/ship-part-items";
import { SCRAP, scrapOf, scrapShare } from "@sidereal/content/recycling";
import { SHOP_TERMS, SHOP_PRICES } from "@sidereal/content/shop-economy";
import { silencerItem } from "@sidereal/content/silencers";
import { strippedParts } from "@sidereal/content/taking-apart";
import {
  isHandmade,
  itemLevelOf,
  shopOffers,
  STATION_SHOPS,
  type StationShop,
} from "@sidereal/content/station-shops";
import { BUILD_MACHINES } from "./factory-build";
import type { CharacterEffects } from "./progression";
import { SHIP_BUILD_SHOP_ID } from "./ship-build-quote";
import { askPrice, askTimes, payPrice } from "./station-economy";
import { orderWorth } from "./station-orders";
import {
  bulkOffers,
  bulkWorth,
  CRAFTED_ITEM_SOURCE,
  resaleWorth,
  shopTakesBack,
} from "./station-shops";

/** Things that can be had but do nothing yet, each with the reason. Whatever is not on this list and
 * has no use fails the test. A line goes when its rule is built. */
export const NO_USE_YET: Readonly<Record<string, string>> = {
  slag: "Left over from smelting, thrown away",
};
/** Eating and drinking have no rule yet, but the people of the station buy both. */
const FOOD = "Food and drink, bought by the people of the station";

const SHIP_AMMO = new Set(SHIP_AMMO_DEFINITIONS.map((d) => d.id));
const USED: Readonly<Record<string, string>> = {
  "power-cell": "Charges guns and tools",
  "resource-canister": "Carries fuel",
  "patch-kit": "Mends hulls",
  "repair-drone": "Builds and mends in a drone bay",
  "quantum-canister": "Fuels a jump drive",
  "liquid-oxygen": "Fills the oxygen of a suit",
  "station-core": "Placed in space to start a station of one's own",
  // Nobody can wear one yet.
  "shield-pack": "Bought and sold by shops",
};
/** What a thing does by itself, without becoming part of another. */
function endUse(id: string, d: InventoryDefinition | undefined) {
  if (/^(ship|plant):/.test(id)) return "Flown or worked with";
  if (USED[id]) return USED[id];
  if (SHIP_AMMO.has(id) || AMMO_ITEM_IDS.includes(id)) return "Fired";
  if (id.startsWith("part.")) return "Mounted in a ship";
  if (provision(id)) return FOOD;
  if (isContraband(id)) return "Sold on or used";
  if (silencerItem(id)) return "Put on a gun";
  if (shipCoverItem(id)) return "Put on a ship";
  if (d?.equipSlot) return "Worn or held";
  return undefined;
}

export interface EconomyThing {
  readonly id: string;
  readonly name: string;
  /** False: only a name in a recipe, nobody can hold it. */
  readonly item: boolean;
  /** Where it comes from. Empty: from nowhere. */
  readonly sources: readonly string[];
  /** What it does, and what it becomes a part of. */
  readonly uses: readonly string[];
  /** Every step back to rock, wrecks or a gift exists. */
  readonly reached: boolean;
  /** It, or something made of it, is used in the end. */
  readonly needed: boolean;
}
/** One name for a thing: a ship part is its crate, an item its own id. */
const nameOf = (id: string) =>
  id.startsWith("component:")
    ? shipPartItemId(id.slice("component:".length))
    : id.replace(/^item:/, "");

let kept: Map<string, Product> | undefined;
/** Every product that is not set aside, by its one name. */
export const keptProducts = (): ReadonlyMap<string, Product> =>
  (kept ??= new Map(
    [...manufacturingCatalog()]
      .filter(([, p]) => !p.setAside)
      .map(([id, p]) => [nameOf(id), p]),
  ));

export function economyThings(): readonly EconomyThing[] {
  const products = keptProducts(),
    items = new Map(INVENTORY_DEFINITIONS.map((d) => [d.id, d])),
    ids = [...new Set([...products.keys(), ...items.keys()])];
  const parts = new Map<string, string[]>();
  for (const [id, p] of products)
    for (const input of Object.keys({
      ...p.recipe?.inputs,
      ...p.recycled?.inputs,
      ...p.charged?.inputs,
    })) {
      const part = nameOf(input);
      parts.set(part, [...(parts.get(part) ?? []), id]);
    }
  const sources = new Map(
    ids.map((id) => [
      id,
      // Built in place, by its recipe and nothing else.
      /^(ship|plant):/.test(id)
        ? ["made"]
        : itemSources({ id })
            .filter(isOrigin)
            .map((s) => s.kind),
    ]),
  );
  // From rock upwards, and from what is used downwards, until nothing is added.
  const reached = new Set(
      ids.filter((id) => sources.get(id)!.some((kind) => kind !== "made")),
    ),
    needed = new Set(ids.filter((id) => endUse(id, items.get(id))));
  // What is left over is there as soon as its machine runs.
  const made = [...products].flatMap(([id, { recipe, recycled, charged }]) =>
    [recipe, recycled, charged].flatMap((way) =>
      way
        ? {
            outputs: [id, ...Object.keys(way.waste ?? {})],
            inputs: Object.keys(way.inputs).map(nameOf),
          }
        : [],
    ),
  );
  for (let before = -1; before !== reached.size + needed.size;) {
    before = reached.size + needed.size;
    for (const { outputs, inputs } of made) {
      if (inputs.every((id) => reached.has(id)))
        for (const id of outputs) reached.add(id);
      if (needed.has(outputs[0]!)) for (const id of inputs) needed.add(id);
    }
  }
  return ids.map((id) => {
    const does = endUse(id, items.get(id));
    return {
      id,
      name: items.get(id)?.name ?? products.get(id)?.name ?? id,
      item: items.has(id),
      sources: sources.get(id)!,
      uses: [...(does ? [does] : []), ...(parts.get(id) ?? [])],
      reached: reached.has(id),
      needed: needed.has(id),
    };
  });
}

/** What a player can make today in a storm or with the machines they can put up, from things they can hold. */
export function madeByPlayers(): readonly string[] {
  const facilities = new Set(
    Object.values(BUILD_MACHINES).map(({ facility }) => facility),
  );
  const held = new Set(INVENTORY_DEFINITIONS.map((d) => d.id));
  return [...keptProducts()].flatMap(
    ([id, { id: product, recipe, source, charged }]) => {
      if (!held.has(id)) return [];
      // On a cargo grid the storm supplies the energy, with no machine or input buffer.
      if (
        charged &&
        source === PLASMA_STORM &&
        charged.output > 0 &&
        Object.keys(charged.inputs).every((part) => held.has(nameOf(part)))
      )
        return [id];
      if (!recipe || !facilities.has(recipe.facility)) return [];
      // Guns and clothes by hand, but not what is given or belongs to somebody (#1436).
      if (product.startsWith("item:") && !isHandmade(id)) return [];
      const { bufferUnits } = FACTORY_PROFILES[recipe.facility];
      return Object.keys(recipe.inputs).every((part) =>
        held.has(nameOf(part)),
      ) &&
        recipe.output <= bufferUnits &&
        Object.values(recipe.inputs).reduce((sum, n) => sum + n, 0) <=
          bufferUnits
        ? [id]
        : [];
    },
  );
}

/** How far a skill or a talent can change amounts or prices, as a share. Every effect is here, so a new
 * one does not build until somebody has said what it does to the economy. Today none of them gives
 * more goods or a better price; they save time, air, fuel and heat, or make a ship handle and shoot better. */
export const GOODS_BONUS: Readonly<
  Record<keyof CharacterEffects, { more?: number; cheaper?: number }>
> = {
  medkitHealth: {},
  oxygenUse: {},
  suitUse: {},
  breathMs: {},
  jetUse: {},
  jetPush: {},
  gunHeat: {},
  gunRange: {},
  carryKg: {},
  craftTime: {},
};

export interface EconomyRules {
  /** Credits for one, at the best moment for whoever buys it. */
  readonly buy: ReadonlyMap<string, number>;
  /** What becomes of what. */
  readonly make: readonly {
    readonly id: string;
    readonly output: number;
    readonly inputs: Readonly<Bill>;
    /** Comes out beside it in a larger machine. */
    readonly beside?: Readonly<Bill>;
  }[];
  /** One thing taken to pieces. */
  readonly apart: readonly { readonly id: string; readonly gives: Bill }[];
  /** Credits for one, at the best moment for whoever sells it, made by hand. */
  readonly sell: ReadonlyMap<string, number>;
  /** Bought and sold again: what was paid and what comes back. */
  readonly resell: readonly { id: string; paid: number; gets: number }[];
}
/** The rules of the running game, each at its best moment for the player: they buy from shelves that are
 * twice full and sell to empty ones, with a legendary roll of the highest level on what they made.
 * With a plan: only what the shops of that station sell and pay, also for what it lacks (#1441). Without:
 * all stations as one, by the ordinary prices. */
export function economyRules(planId?: string): EconomyRules {
  const shops = STATION_SHOPS.filter((s) => !planId || s.planId === planId);
  const more = 1 + sum(({ more }) => more),
    cheaper = 1 - sum(({ cheaper }) => cheaper);
  const buy = new Map<string, number>(),
    resell: { id: string; paid: number; gets: number }[] = [];
  const cheapest = (id: string, credits: number) =>
    buy.set(id, Math.min(buy.get(id) ?? Infinity, credits * cheaper));
  const items = new Map(INVENTORY_DEFINITIONS.map((d) => [d.id, d]));
  const best = (worth: bigint | undefined) =>
    worth ? Number(payPrice(worth, { quantity: 0, full: 1 }, SHOP_TERMS)) : 0;
  const taken = (d: InventoryDefinition) =>
    shops.some((shop) => shopTakesBack(shop, d));
  // The yard weighs material out without rounding, and orders what no shop has.
  if (shops.some(({ id }) => id === SHIP_BUILD_SHOP_ID))
    for (const id of Object.keys(SHIP_MATERIAL_PRICE))
      cheapest(id, shipMaterialPrice(id)! * SHOP_PRICES.ask.least);
  const bulk = new Map<string, StationShop>();
  for (const shop of shops) {
    for (const { definitionId, price, swing } of bulkOffers(shop)) {
      bulk.set(definitionId, shop);
      // By the kilogram nothing is rounded.
      if (price) cheapest(definitionId, price * askTimes(2, swing, SHOP_TERMS));
    }
    // A quartermaster sells for Chits, which nobody can buy, and binds what is sold.
    if (shop.faction) continue;
    for (const offer of shopOffers(shop)) {
      const paid = askPrice({ shop, offer }, 2 * offer.full, SHOP_TERMS);
      cheapest(offer.definitionId, paid);
      const d = items.get(offer.definitionId)!;
      const gets = taken(d)
        ? best(
            resaleWorth(d, "shop", {
              quality: offer.quality,
              itemLevel: itemLevelOf(d.id) ?? 1,
            }),
          )
        : 0;
      resell.push({ id: d.id, paid: paid * cheaper, gets });
    }
  }
  const make: EconomyRules["make"][number][] = [...keptProducts()].flatMap(
    ([id, { recipe, recycled, charged }]) =>
      [recipe, recycled, charged].flatMap((way) =>
        way
          ? {
              id,
              output: way.output * more,
              inputs: Object.fromEntries(
                Object.entries(way.inputs).map(([i, n]) => [nameOf(i), n]),
              ),
              beside: Object.fromEntries(besideProduct(way, "md")),
            }
          : [],
      ),
  );
  // Whatever goes into a recycler by hand becomes scrap, which becomes metal, and so on around.
  for (const { id, maxStack } of items.values()) {
    const output = (maxStack ?? 1) > 1 ? scrapShare(id) : scrapOf(id);
    if (output) make.push({ id: SCRAP, output, inputs: { [id]: 1 } });
  }
  const apart: { id: string; gives: Bill }[] = [],
    sell = new Map<string, number>();
  for (const d of items.values()) {
    const part = shipPart(d.id);
    if (part)
      apart.push({ id: d.id, gives: partMaterials(part.id, part.massKg) });
    for (const { id, units } of strippedParts(d))
      apart.push({ id: d.id, gives: { [id]: units } });
    const material = materialWorth(d);
    const gets =
      taken(d) && material !== undefined
        ? best(
            resaleWorth(
              d,
              CRAFTED_ITEM_SOURCE,
              { quality: "legendary", itemLevel: 60 },
              material,
            ),
          )
        : 0;
    if (gets) sell.set(d.id, gets);
    // Ore and metal by the kilogram, without rounding: over the counter, or for an order (#1438).
    else if (bulk.has(d.id)) {
      const shop = planId ? bulk.get(d.id) : undefined;
      sell.set(
        d.id,
        Math.max(
          bulkWorth(d, shop)! * SHOP_PRICES.pay.empty,
          orderWorth(d, shop),
        ),
      );
    }
  }
  return { buy, make, apart, sell, resell };
}
const sum = (
  of: (bonus: { more?: number; cheaper?: number }) => number | undefined,
) =>
  Object.values(GOODS_BONUS).reduce(
    (total, bonus) => total + (of(bonus) ?? 0),
    0,
  );

/**
 * Every way to earn from nothing but credits, in words; empty when there is none.
 *
 * `cost` is the least that one of each thing can cost, bought or made. If no sale pays more than that,
 * and no thing falls into pieces that cost more than itself, then no chain of steps can earn, however
 * long it is and whatever it goes through: each step hands on at most the value it was given. What
 * needs something that no shop sells has no cost here. It takes mining or finding, which is work.
 */
export function freeMoney(rules: EconomyRules): string[] {
  const cost = new Map(rules.buy);
  const tell = (n: number) => n.toFixed(2);
  // Each round goes one step further up the chains. If it never settles, a recipe feeds itself.
  for (let round = 0; ; round++) {
    let changed = "";
    for (const { id, output, inputs } of rules.make) {
      let each = 0;
      for (const [part, n] of Object.entries(inputs))
        each += (n * (cost.get(part) ?? Infinity)) / output;
      if (each < (cost.get(id) ?? Infinity) * (1 - 1e-9)) {
        cost.set(id, each);
        changed = id;
      }
    }
    if (!changed) break;
    if (round > rules.make.length)
      return [`${changed} makes more of itself without end`];
  }
  const found: string[] = [];
  // Two goods out of one batch: together worth no more than what went in, or the second one is a gift.
  const wanted = new Set([
    ...rules.sell.keys(),
    ...rules.make.flatMap(({ inputs }) => Object.keys(inputs)),
  ]);
  const worth = (id: string, n: number) =>
    wanted.has(id) ? n * (cost.get(id) ?? 0) : 0;
  for (const { id, output, inputs, beside } of rules.make) {
    const others = Object.entries(beside ?? {});
    if (!others.length) continue;
    const least = Object.entries(inputs).reduce(
      (sum, [part, n]) => sum + n * (cost.get(part) ?? Infinity),
      0,
    );
    const both = others.reduce(
      (sum, [other, n]) => sum + worth(other, n),
      worth(id, output),
    );
    if (both > least * (1 + 1e-9))
      found.push(
        `${id} and ${others.map(([other]) => other).join(", ")}: made for ${tell(least)}, worth ${tell(both)}`,
      );
  }
  for (const { id, paid, gets } of rules.resell)
    if (gets >= paid)
      found.push(`${id}: bought for ${tell(paid)}, sold for ${tell(gets)}`);
  for (const [id, gets] of rules.sell) {
    const least = cost.get(id) ?? Infinity;
    if (gets >= least)
      found.push(`${id}: made for ${tell(least)}, sold for ${tell(gets)}`);
  }
  for (const { id, gives } of rules.apart) {
    const pieces = Object.entries(gives).reduce(
      (total, [part, n]) => total + n * (cost.get(part) ?? 0),
      0,
    );
    const least = cost.get(id) ?? Infinity;
    if (pieces >= least)
      found.push(
        `${id}: had for ${tell(least)}, falls into ${tell(pieces)} of material`,
      );
  }
  return found;
}
