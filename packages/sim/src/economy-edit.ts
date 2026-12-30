import "@sidereal/content/battle-marks";
import "./stellar-radiation";
import "@sidereal/content/part-plans";
import { QUALITY_PRICE, ITEM_QUALITIES } from "@sidereal/content/item-rolls";
import { haulCrate } from "./station-hauls";
import { yardShip } from "./station-yard";
import "@sidereal/content/arena-prizes";
import "@sidereal/content/research";
import "@sidereal/content/drone-rules";
import "@sidereal/content/station-workshops";
import "@sidereal/content/shop-works";
import "@sidereal/content/own-station";
import { STATION_ORDERS } from "@sidereal/content/station-orders";
import { STATION_HAULS } from "@sidereal/content/station-hauls";
import { YARD, YARD_SHIPS } from "@sidereal/content/yard-ships";
import { MINING } from "@sidereal/content/asteroid-fields";
import "@sidereal/content/hull-plans";
import { machineNumbers } from "@sidereal/content/machine-numbers";
import {
  SHOP_TERMS,
  BUY_BACK,
  SHOP_PRICES,
  DELIVERY_ROUTES,
  SHOP_PURSE,
  SUPPLY,
  SUPPLY_LINES,
} from "@sidereal/content/shop-economy";
import { STATION_JOBS, jobWages } from "@sidereal/content/station-jobs";
/**
 * Changing the economy in developer mode (#876): what an edit is, what it does to the factors of
 * `@sidereal/content/economy-factors`, and what must not come of it. Pure: the page shows the new
 * numbers with the same rules by which the server checks and writes them.
 */
import {
  ECONOMY_FIELD_IDS,
  ECONOMY_FIELDS,
  economySettings,
  factorOf,
  hundredths,
  perEconomy,
  withEconomyFactors,
  type SettingDefinition,
  type EconomyFactors,
  type EconomyField,
  type GoodsFactors,
} from "@sidereal/content/economy-factors";
import { ECONOMY_SUMS, economySum } from "@sidereal/content/economy-sums";
import { MATERIAL_MARKUP } from "@sidereal/content/goods-prices";
import {
  INVENTORY_DEFINITIONS,
  type InventoryDefinition,
} from "@sidereal/content/inventory";
import {
  costNow,
  materialWorth,
  rawWorth,
} from "@sidereal/content/item-sources";
import { DEPOT_PLAN } from "@sidereal/content/service-depots";
import { fuelCreditsPerL, SHIP_FUEL_ID } from "@sidereal/content/ship-fuel";
import {
  materialCredits,
  shipMaterialPrice,
} from "@sidereal/content/ship-materials";
import {
  basePrice,
  isReplaced,
  itemLevelOf,
  shopGoods,
  type ShopGoods,
} from "@sidereal/content/station-shops";
import { lackAt, STATION_TRADE } from "@sidereal/content/station-trade";
import type { Quest } from "@sidereal/scripting/rules";
import { economyRules, freeMoney, keptProducts } from "./economy-graph";
import { questEconomyIssues } from "./rule-definitions";
import {
  askPrice,
  askSum,
  askTimes,
  payMany,
  payPrice,
  tradedShelves,
  type Shelf,
} from "./station-economy";
import {
  bulkWorth,
  CRAFTED_SHARE,
  resaleWorth,
  SHOP_ITEM_SOURCE,
  shopTakesBack,
} from "./station-shops";

/** A kind of goods, or the sums that hang on no good. */
export type EconomyClass = ShopGoods | "sums" | `settings:${string}`;
export type EconomyScope =
  | { readonly good: string }
  | { readonly class: EconomyClass }
  | { readonly all: true };
/** One number of one good, of a class or of everything. */
export interface EconomyEdit {
  readonly of: EconomyScope;
  readonly field: EconomyField;
  /** The factor from now on. */
  readonly to?: number;
  /** Or so many times what it is now. */
  readonly times?: number;
}
export const GOODS_CLASSES: Readonly<Record<EconomyClass, string>> = {
  sums: "Pay and fees",
  metal: "Ore, metal and material",
  "ship-fuel": "Ship fuel",
  "ship-ammo": "Ship ammunition",
  engine: "Engines",
  "ship-power": "Ship power and cooling",
  "ship-gun": "Ship guns",
  shield: "Shields",
  plate: "Armour plates",
  "ship-fitting": "Ship fittings",
  "ship-cover": "Ship covers",
  repair: "Repair parts and drones",
  food: "Food",
  drink: "Drinks",
  medical: "Medical",
  ammo: "Gun ammunition",
  "gun-part": "Gun parts",
  sidearm: "Sidearms",
  rifle: "Rifles",
  close: "Close range guns",
  heavy: "Heavy guns",
  melee: "Blades",
  thrown: "Thrown weapons",
  armour: "Armour",
  clothing: "Clothes",
  eva: "Space suits",
  bag: "Bags",
  tool: "Tools",
  utility: "Utility",
  canister: "Canisters",
};
export const ECONOMY_FIELD_NAMES: Readonly<Record<EconomyField, string>> = {
  price: "base price",
  stock: "full shelf",
  swing: "reaction to scarcity",
  comes: "supply",
  goes: "use by residents",
};

/** The places whose shelves this page is about. A depot has fuel and rounds only. */
export const ECONOMY_PLANS: readonly string[] = [
  ...Object.keys(STATION_TRADE),
  DEPOT_PLAN,
];
export interface EconomyGood {
  readonly id: string;
  readonly name: string;
  readonly class: EconomyClass;
  /** No shop has it. */
  readonly halfMade?: boolean;
}
let items: ReadonlyMap<string, InventoryDefinition> | undefined;
/** Undefined for what is no item, such as the fuel in ship tanks. */
const itemOf = (id: string) =>
  (items ??= new Map(INVENTORY_DEFINITIONS.map((d) => [d.id, d]))).get(id);
let listed: ReadonlyMap<string, EconomyGood> | undefined;
/** Everything that has a price: what lies on a shelf, and what a shop would buy. */
export function economyGoods(): ReadonlyMap<string, EconomyGood> {
  if (!listed) {
    const goods = new Map<string, EconomyGood>();
    for (const d of INVENTORY_DEFINITIONS) {
      const kind = shopGoods(d);
      if (kind && !isReplaced(d))
        goods.set(d.id, { id: d.id, name: d.name, class: kind });
    }
    for (const planId of ECONOMY_PLANS)
      for (const { offer } of tradedShelves(planId))
        if (!goods.has(offer.definitionId))
          goods.set(offer.definitionId, {
            id: offer.definitionId,
            name:
              offer.definitionId === SHIP_FUEL_ID
                ? "Fuel for ship tanks"
                : (itemOf(offer.definitionId)?.name ?? offer.definitionId),
            class: offer.goods,
          });
    // Half-made things that no shop has, such as coils: their price is in everything made of them.
    const kept = keptProducts();
    for (const { recipe, recycled } of kept.values())
      for (const id of Object.keys({
        ...recipe?.inputs,
        ...recycled?.inputs,
      })) {
        const product = kept.get(id);
        if (product && !id.startsWith("component:") && !goods.has(id))
          goods.set(id, {
            ...{ id, name: product.name, class: "metal", halfMade: true },
          });
      }
    for (const { id, name } of ECONOMY_SUMS)
      goods.set(id, { id, name, class: "sums" });
    listed = goods;
  }
  return listed;
}
let groupCount = -1;
let groups: Record<string, string> = {};
export function settingGroups() {
  economyGoods();
  if (groupCount === economySettings.size) return groups;
  groupCount = economySettings.size;
  return (groups = Object.fromEntries(
    [...economySettings.values()].map(({ group }) => [
      `settings:${group}`,
      group,
    ]),
  ));
}
const nameOf = (id: string) =>
  economySettings.get(id)?.name ?? economyGoods().get(id)?.name ?? id;

/** The base price of one now. Ore has none in a shop: there it is what the recipe list counts. */
export function goodPrice(id: string): number {
  const sum = economySum(id);
  if (sum) return sum.now();
  if (id === SHIP_FUEL_ID) return fuelCreditsPerL();
  const d = economyGoods().get(id)?.halfMade ? undefined : itemOf(id);
  if (!d) return shipMaterialPrice(id) ?? hundredths(costNow(id));
  return rawWorth(d) !== undefined && !shipMaterialPrice(id)
    ? hundredths(rawWorth(d)!)
    : basePrice(d);
}
const byWeight = ({ kind }: Shelf) => kind === "metal" || kind === "works";
/** What the next one costs at this shelf. By the kilogram with parts of a credit, as in the sum that a
 * player pays. */
export const shelfAsks = (shelf: Shelf, quantity: number): number =>
  shelf.offer.definitionId === SHIP_FUEL_ID
    ? fuelCreditsPerL()
    : byWeight(shelf)
      ? hundredths(askSum(shelf, quantity, 1, SHOP_TERMS))
      : askPrice(shelf, quantity, SHOP_TERMS);
/** What the shop pays for one, or undefined when it does not buy it. */
export function shelfPays(shelf: Shelf, quantity: number): number | undefined {
  const { shop, offer } = shelf,
    d = itemOf(offer.definitionId),
    stock = { quantity, full: offer.full, swing: offer.swing };
  if (!d) return undefined;
  if (byWeight(shelf)) {
    const worth = bulkWorth(d, shop);
    // A hundred times as much, because the sum is rounded down to whole credits.
    return worth && Number(payMany(worth * 100, stock, 1, SHOP_TERMS)) / 100;
  }
  const worth =
    shopTakesBack(shop, d) &&
    resaleWorth(d, SHOP_ITEM_SOURCE, {
      quality: "common",
      itemLevel: itemLevelOf(d.id) ?? 1,
    });
  return worth ? Number(payPrice(worth, stock, SHOP_TERMS)) : undefined;
}
/** Its largest ordinary shelf in any place, or undefined when none has one. */
export function goodShelf(id: string): Shelf | undefined {
  let best: Shelf | undefined;
  for (const planId of ECONOMY_PLANS)
    for (const shelf of shelvesOf(planId, id))
      if (!best || shelf.offer.full > best.offer.full) best = shelf;
  return best;
}
const shelvesNow = perEconomy(() => new Map<string, Map<string, Shelf[]>>());
/** The ordinary shelves of a good in one place, not those of a quartermaster. */
export function shelvesOf(planId: string, id: string): readonly Shelf[] {
  const known = shelvesNow();
  let place = known.get(planId);
  if (!place) {
    place = new Map();
    for (const shelf of tradedShelves(planId)) {
      const { shop, offer } = shelf,
        { definitionId } = offer;
      if (offer.quality !== "common" || shop.faction) continue;
      const of = place.get(definitionId);
      if (of) of.push(shelf);
      else place.set(definitionId, [shelf]);
    }
    known.set(planId, place);
  }
  return place.get(id) ?? [];
}

const clamp = (field: EconomyField, value: number) => {
  const { least, most } = ECONOMY_FIELDS[field];
  return Math.round(Math.min(most, Math.max(least, value)) * 1e4) / 1e4;
};
/** Pay and fees do not follow when all goods get dearer: they are changed on their own. */
export const inScope = (of: EconomyScope): readonly EconomyGood[] => {
  if ("good" in of || ("class" in of && of.class.startsWith("settings:"))) {
    const settings =
      "good" in of
        ? [economySettings.get(of.good)]
        : [...economySettings.values()].filter(
            (s) => `settings:${s.group}` === of.class,
          );
    if (settings[0])
      return settings.flatMap((s) =>
        s
          ? [{ id: s.id, name: s.name, class: `settings:${s.group}` as const }]
          : [],
      );
  }
  const all = [...economyGoods().values()];
  return "all" in of
    ? all.filter((g) => g.class !== "sums")
    : "class" in of
      ? all.filter((g) => g.class === of.class)
      : all.filter((g) => g.id === of.good);
};
/** The factors after these edits, one after the other. */
export function applyEconomyEdits(
  factors: EconomyFactors,
  edits: readonly EconomyEdit[],
): EconomyFactors {
  const out: Record<string, GoodsFactors> = { ...factors };
  for (const { of, field, to, times } of edits)
    for (const { id, class: kind } of inScope(of)) {
      const setting = economySettings.get(id);
      if (setting) {
        if (field !== "price") throw Error("Only the value can change");
        const value =
          to === undefined
            ? setting.read(out) * (times ?? 1)
            : to === 1
              ? setting.base
              : setting.base
                ? setting.base * to
                : to - 1;
        const factor = setting.factor(value);
        if (factor === 1) delete out[id];
        else out[id] = { price: factor };
        continue;
      }
      if (kind === "sums" && field !== "price") continue;
      const now = out[id]?.[field] ?? 1,
        next = clamp(field, to ?? now * (times ?? 1)),
        { [field]: _, ...others } = out[id] ?? {},
        left: GoodsFactors = next === 1 ? others : { ...others, [field]: next };
      if (Object.keys(left).length) out[id] = left;
      else delete out[id];
    }
  return out;
}
/** What a change did, good by good, so that it can be taken back exactly. */
export type EconomyMoves = Readonly<
  Record<
    string,
    Readonly<Partial<Record<EconomyField, readonly [number, number]>>>
  >
>;
export function economyMoves(
  before: EconomyFactors,
  after: EconomyFactors,
): EconomyMoves {
  const out: Record<
    string,
    Partial<Record<EconomyField, [number, number]>>
  > = {};
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)]))
    for (const field of ECONOMY_FIELD_IDS) {
      const from = before[id]?.[field] ?? 1,
        to = after[id]?.[field] ?? 1;
      if (from !== to) (out[id] ??= {})[field] = [from, to];
    }
  return out;
}

const plain = (n: number) => String(Math.round(n * 100) / 100);
const NAMED = 8;
/** What the change does, in words: each good with its old and its new numbers. */
export function economyLines(
  before: EconomyFactors,
  after: EconomyFactors,
): string[] {
  const moves = Object.entries(economyMoves(before, after));
  const numbers = (factors: EconomyFactors) =>
    withEconomyFactors(
      factors,
      () =>
        new Map(
          moves.map(([id]) => [
            id,
            {
              price: plain(
                economySettings.get(id)?.read(factors) ?? goodPrice(id),
              ),
              stock: economySettings.has(id)
                ? undefined
                : goodShelf(id)?.offer.full,
            },
          ]),
        ),
    );
  const [was, is] = [numbers(before), numbers(after)];
  const lines: string[] = [];
  let kept = 0;
  for (const [id, fields] of moves) {
    const setting = economySettings.get(id);
    if (setting) {
      lines.push(
        `${setting.name}: ${setting.read(before)} → ${setting.read(after)} ${setting.unit}`,
      );
      continue;
    }
    const [a, b] = [was.get(id)!, is.get(id)!];
    const words = Object.entries(fields).flatMap(([field, [from, to]]) =>
      field === "price"
        ? a.price === b.price
          ? []
          : [`price ${a.price} → ${b.price}`]
        : field === "stock" && a.stock && b.stock
          ? [`full shelf ${a.stock} → ${b.stock}`]
          : [
              `${ECONOMY_FIELD_NAMES[field as EconomyField]} ${Math.round(from * 100)}% → ${Math.round(to * 100)}%`,
            ],
    );
    if (words.length) lines.push(`${nameOf(id)}: ${words.join(", ")}`);
    else kept++;
  }
  return [
    ...(lines.length > NAMED ? [`${lines.length} goods change`] : []),
    ...lines.slice(0, NAMED),
    ...(lines.length > NAMED ? [`And ${lines.length - NAMED} more`] : []),
    // A price of 2 stays 2 with a tenth more, because shops count in whole credits.
    ...(kept
      ? [
          kept === 1
            ? "The price of one stays the same in whole credits"
            : `The prices of ${kept} stay the same in whole credits`,
        ]
      : []),
  ];
}

/** The most that all traders together can earn in a day by carrying what one station has to the other. */
export function tradeADay(): number {
  let sum = 0;
  for (const [planId, { lacks }] of Object.entries(STATION_TRADE))
    for (const id of Object.keys(lacks)) {
      const { pays, usesADay } = lackAt(planId, id)!,
        asks = Object.keys(STATION_TRADE)
          .filter((other) => other !== planId)
          .flatMap((other) => shelvesOf(other, id))
          .filter(({ offer }) => offer.price > 0)
          .map(
            ({ offer }) => offer.price * askTimes(1, offer.swing, SHOP_TERMS),
          );
      if (asks.length) sum += Math.max(0, pays - Math.min(...asks)) * usesADay;
    }
  return Math.round(sum);
}
const material = (id: string) => {
  const d = itemOf(id);
  return d && materialWorth(d);
};
/** So many times what was written, before somebody has to agree. */
const PAID_MOST = 2;
/** Every way that the numbers of now go wrong, by what it is about. */
function findings(quests: readonly Quest[]) {
  const leaks = new Map<string, string>();
  for (const planId of [undefined, ...Object.keys(STATION_TRADE)])
    for (const line of freeMoney(economyRules(planId))) {
      const [id = ""] = line.split(":", 1);
      if (!leaks.has(id)) leaks.set(id, nameOf(id) + line.slice(id.length));
    }
  const { resell } = economyRules(),
    dear = new Map<string, string>(),
    cheap = new Map<string, string>(),
    jobs = new Map<string, string>();
  for (const { id, paid, gets } of resell)
    if (gets < paid && gets / paid >= CRAFTED_SHARE)
      dear.set(
        id,
        `${nameOf(id)}: bought for ${plain(paid)}, and shops pay ${plain(gets)} for it again`,
      );
  for (const planId of ECONOMY_PLANS)
    for (const { shop, offer } of tradedShelves(planId)) {
      const least = material(offer.definitionId);
      if (
        least &&
        !shop.faction &&
        offer.price &&
        offer.price < least * MATERIAL_MARKUP
      )
        cheap.set(
          offer.definitionId,
          `${nameOf(offer.definitionId)}: sold for ${plain(offer.price)}, and the material in it is worth ${plain(least)}`,
        );
    }
  for (const quest of quests)
    for (const { message } of questEconomyIssues(quest))
      jobs.set(`${quest.name} ${message}`, `${quest.name}: ${message}`);
  const high = new Map(
    ECONOMY_SUMS.filter(
      ({ id, paid }) => paid && factorOf(id, "price") > PAID_MOST,
    ).map(({ id, name, unit, now }) => [id, `${name}: ${now()} ${unit}`]),
  );
  return { leaks, dear, cheap, jobs, high, trade: tradeADay() };
}
const LISTED = 5;
const some = (title: string, lines: readonly string[]) =>
  lines.length
    ? [
        `${title} ${lines.slice(0, LISTED).join(". ")}${lines.length > LISTED ? `. And ${lines.length - LISTED} more` : ""}`,
      ]
    : [];
/** Run against the same candidate snapshot as the trade graph. */
function invalidSettings(
  before: EconomyFactors,
  after: EconomyFactors,
): string[] {
  const workshop = (id: string) =>
    economySettings.get("setting:workshop:" + id)!.read(after);
  if (workshop("yield") >= workshop("input"))
    return ["Refining must leave at least one kilogram of waste per pass."];
  if (
    workshop("industry2") > workshop("industry3") ||
    workshop("plant2") > workshop("plant3")
  )
    return [
      "Grade 3 needs at least the Industry rank and machine technology of grade 2.",
    ];
  if ([2, 3].some((n) => workshop("weapon" + n) < workshop("weapon" + (n - 1))))
    return ["A higher grade cannot lower the weapon level limit."];
  if (
    [3, 4, 5].some((n) => workshop("factor" + n) < workshop("factor" + (n - 1)))
  )
    return ["A higher technology cannot cost less than the one before it."];

  if (
    ITEM_QUALITIES.some(
      (q, i) =>
        i > 0 && QUALITY_PRICE[q] < QUALITY_PRICE[ITEM_QUALITIES[i - 1]!],
    )
  )
    return [
      "Higher quality must be worth at least as much as the quality before it.",
    ];
  if (STATION_ORDERS.stepKg > STATION_ORDERS.mostKg)
    return ["The order increment cannot exceed the largest order."];
  if (STATION_HAULS.giverShare <= STATION_HAULS.takerShare)
    return [
      "Dispatch goods above the receiving threshold to prevent repeated haul fees.",
    ];
  for (const [id, sizes] of Object.entries(STATION_HAULS.crates)) {
    if (sizes.some((kg) => !haulCrate(itemOf(id)!, kg)))
      return [nameOf(id) + " will not fit in a haul crate."];
    if (sizes.length > 1 && sizes[0]! <= sizes[1]!)
      return [nameOf(id) + " needs a smaller second crate."];
  }
  for (const id of YARD_SHIPS) {
    const ship = yardShip(id)!;
    if (Math.floor(BUY_BACK.ship * materialCredits(ship.bill)) >= ship.price)
      return [
        "The yard would buy a ship back for at least its sale price. Reduce the used ship share or raise part prices.",
      ];
  }
  if (YARD.leaves === 1)
    return ["The yard needs some material to build ships."];
  const { pay } = SHOP_PRICES;
  if (pay.least > pay.full || pay.full > pay.empty)
    return ["A fuller shelf cannot pay more than an emptier one."];
  if (SUPPLY_LINES.least > SUPPLY_LINES.most)
    return ["The fewest shelves filled cannot exceed the most."];
  if (SHOP_PURSE.aDay > SHOP_PURSE.most)
    return ["Daily shop funds cannot exceed the purse limit."];
  for (const route of Object.values(DELIVERY_ROUTES))
    if (route.everyHours < SUPPLY.lead)
      return [`${route.name} must have time to load between visits.`];
  if (MINING.minChunkSeconds > MINING.maxChunkSeconds)
    return ["The shortest cut cannot take longer than the longest cut."];
  const products = keptProducts();
  for (const product of products.values())
    for (const batch of [product.recipe, product.recycled]) {
      if (!batch || batch.facility === "drydock") continue;
      let input = 0,
        units = 0;
      for (const [id, n] of Object.entries(batch.inputs)) {
        input += n * (products.get(id)?.massKg ?? 1);
        units += n;
      }
      const output =
        product.massKg * batch.output +
        Object.values(batch.waste ?? {}).reduce((n, m) => n + m, 0);
      if (output > input + 1e-6)
        return [
          `${product.name} needs ${plain(output)} kg for the product and waste, but only ${plain(input)} kg goes in.`,
        ];
      const buffer = machineNumbers(batch.facility).bufferUnits;
      if (
        Math.max(units, batch.output) > buffer &&
        withEconomyFactors(before, () => {
          const prior =
            batch.facility === "recycler" ? product.recycled! : product.recipe!;
          return (
            Math.max(
              Object.values(prior.inputs).reduce((sum, n) => sum + n, 0),
              prior.output,
            ) <= buffer
          );
        })
      )
        return [
          `${product.name} needs more than the ${buffer} units its machine can hold.`,
        ];
    }
  return [];
}

/** Cost of a batch at catalogue prices, expressed per finished small reactor.
 * Patrol time is a comparison at the posted pay and minimum repeat interval. */
export function reactorPreview(factors: EconomyFactors) {
  return withEconomyFactors(factors, () => {
    const product = keptProducts().get("part.reactor.sm")!,
      recipe = product.recipe!;
    const kg =
      Object.entries(recipe.inputs).reduce(
        (sum, [id, n]) => sum + n * (keptProducts().get(id)?.massKg ?? 1),
        0,
      ) / recipe.output;
    const credits = materialWorth({ id: "part.reactor.sm" })!;
    const job = STATION_JOBS[0]!;
    return {
      kg: hundredths(kg),
      credits: hundredths(credits),
      hours: hundredths(
        ((credits / jobWages(job).credits) * job.waitMs) / 3600000,
      ),
    };
  });
}

/**
 * What must not come of a change, and what somebody has to agree to. Only what is new: numbers that are
 * wrong already must not stand in the way of putting them right.
 */
export function economyFaults(
  before: EconomyFactors,
  after: EconomyFactors,
  quests: readonly Quest[],
): { readonly refused: readonly string[]; readonly warnings: string[] } {
  const invalid = withEconomyFactors(after, () =>
    invalidSettings(before, after),
  );
  if (invalid.length) return { refused: invalid, warnings: [] };
  const now = withEconomyFactors(after, () => findings(quests)),
    was = [now.leaks, now.dear, now.cheap, now.jobs, now.high].some(
      (m) => m.size,
    )
      ? withEconomyFactors(before, () => findings(quests))
      : undefined;
  const fresh = (key: "leaks" | "dear" | "cheap" | "jobs" | "high") =>
    [...now[key]].filter(([id]) => !was?.[key].has(id)).map(([, line]) => line);
  const trade = was?.trade ?? withEconomyFactors(before, tradeADay);
  return {
    refused: [
      ...some("This makes money out of nothing.", fresh("leaks")),
      ...some("A quest would pay too much.", fresh("jobs")),
    ],
    warnings: [
      ...some(
        `More than ${PAID_MOST} times what the game was written for.`,
        fresh("high"),
      ),
      ...some(
        "Shops pay back more than three quarters of what they ask.",
        fresh("dear"),
      ),
      ...some(
        `Sold for less than ${MATERIAL_MARKUP} times its material, so players may buy it only to recycle it.`,
        fresh("cheap"),
      ),
      ...(now.trade > trade * 1.1 + 1
        ? [
            `Carrying goods between the stations can earn all traders together about ${now.trade} a day, not ${trade} as now`,
          ]
        : []),
    ],
  };
}

// ------------------------------------------------------------------ what the server answers

/** Public numbers only, from the enabled revision. The editor does not need story text, actors or locations. */
export function questTerms(quests: readonly { id: string; rule: Quest }[]) {
  return Object.fromEntries(
    quests.flatMap(({ id, rule }) =>
      rule.off || !("reward" in rule)
        ? []
        : [
            [
              id,
              {
                name: rule.name,
                level: rule.level,
                repeatMinutes: rule.repeatMinutes,
                minutes: rule.minutes ?? Math.max(1, rule.steps.length),
                credits: rule.reward.credits ?? 0,
                xp: rule.reward.experience ?? 0,
              },
            ] as const,
          ],
    ),
  );
}
export interface EconomyAnswer {
  readonly quests?: ReturnType<typeof questTerms>;
  /** Open contracts already reflect route danger and other freight under way. */
  readonly hauls?: readonly {
    definitionId: string;
    quantity: number;
    credits: number;
    deposit: number;
  }[];
  readonly privateSettings?: readonly SettingDefinition[];
  /** Names the state that the answer is about. */
  readonly key: string;
  readonly factors: EconomyFactors;
  readonly stations: readonly {
    readonly id: string;
    readonly name: string;
    readonly planId: string;
    readonly purse?: number;
    /** [shop, good, units on the shelf now], ordinary quality only. */
    readonly shelves: readonly (readonly [string, string, number])[];
    /** Good → [came, went] in an hour, from the record of the last day. */
    readonly flow: Readonly<Record<string, readonly [number, number]>>;
    /** So many hours of the record were counted. */
    readonly hours: number;
  }[];
}

const isClass = (v: unknown): v is EconomyClass =>
  typeof v === "string" &&
  (Object.hasOwn(GOODS_CLASSES, v) || Object.hasOwn(settingGroups(), v));
export const EDITS_MOST = 60;
/** The edits, with nothing in them that was not asked for. Throws what is wrong. */
export function readEconomyEdits(value: unknown): EconomyEdit[] {
  if (!Array.isArray(value) || !value.length || value.length > EDITS_MOST)
    throw Error(`Change 1 to ${EDITS_MOST} numbers at a time`);
  // Register generated recipes before validating a first edit on a cold module.
  keptProducts();
  return value.map((one: unknown): EconomyEdit => {
    const v = (one ?? {}) as Record<string, unknown>,
      of = (v.of ?? {}) as Record<string, unknown>,
      field = String(v.field) as EconomyField;
    if (!Object.hasOwn(ECONOMY_FIELDS, field)) throw Error("Unknown number");
    const scope: EconomyScope | undefined =
      of.all === true
        ? { all: true }
        : isClass(of.class)
          ? { class: of.class }
          : typeof of.good === "string" &&
              (economyGoods().has(of.good) || economySettings.has(of.good))
            ? { good: of.good }
            : undefined;
    if (!scope) throw Error("There is no such good");
    const by = v.to === undefined ? v.times : v.to;
    if (
      typeof by !== "number" ||
      !Number.isFinite(by) ||
      by < 0 ||
      by >
        (v.to !== undefined &&
        "good" in scope &&
        economySettings.has(scope.good)
          ? Number.MAX_SAFE_INTEGER
          : 1000)
    )
      throw Error("Invalid amount");
    return v.to === undefined
      ? { of: scope, field, times: by }
      : { of: scope, field, to: by };
  });
}
