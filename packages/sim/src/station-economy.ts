/**
 * The shop economy of a station (#924): what is on a shelf, what the shops can pay, and what the
 * ships bring. Pure, for server and browser alike; the numbers are `@sidereal/content/shop-economy`.
 * Nothing here refills by itself except the basics, up to their reserve.
 */
import { hash01 } from "@sidereal/content/construction-grammar";
import {
  SUPPLY,
  supplierOf,
  SUPPLIERS,
  DELIVERY_ROUTES,
  type DeliveryRoute,
  PARTS_PIECES,
  RESIDENTS,
  SHOP_DEFAULTS,
  type StockKind,
  stockKind,
  SUPPLY_LINES,
} from "@sidereal/content/shop-economy";
import { METAL_A_DAY } from "@sidereal/content/shop-metal";
import { STATION_WORKS, WORKS } from "@sidereal/content/shop-works";
import { factorOf, perEconomy } from "@sidereal/content/economy-factors";
import { itemSources } from "@sidereal/content/item-sources";
import {
  STATION_WORKSHOPS,
  WORKSHOP,
  WORKSHOP_MATERIAL,
} from "@sidereal/content/station-workshops";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import {
  DEPOT_PLAN,
  DEPOT_SHOP,
  depotOffers,
  PUMP_ID,
  pumpOffers,
  stationPump,
} from "@sidereal/content/service-depots";
import { FUEL_DELIVERY, SHIP_FUEL_ID } from "@sidereal/content/ship-fuel";
import {
  LACK_SHARE,
  lackAt,
  STATION_TRADE,
} from "@sidereal/content/station-trade";
import {
  shopOffers,
  STATION_SHOPS,
  type ShopOffer,
  type StationShop,
  wantedOffers,
  wareKey,
} from "@sidereal/content/station-shops";

/** What the database remembers about one kind of goods in one shop. */
export interface ShelfRow {
  quantity: number;
  /** Basics: since when the reserve is being filled up, microseconds. */
  sinceMicros: bigint;
}
/** One shelf of a plan: a model in one quality, in one shop. */
export interface Shelf {
  shop: StationShop;
  offer: ShopOffer;
  kind: StockKind;
}
const MINUTE = 60_000_000n;
const HOUR = 60n * MINUTE;

/** The shops of a place: those of a station's plan and the pumps at its berths, or the one of a depot in
 * open space. */
const shopsOf = (planId: string): readonly StationShop[] =>
  planId === DEPOT_PLAN
    ? [DEPOT_SHOP]
    : [
        ...STATION_SHOPS.filter((s) => s.planId === planId),
        stationPump(planId),
      ];
const offersOf = (shop: StationShop) =>
  shop === DEPOT_SHOP
    ? depotOffers()
    : shop.id === PUMP_ID
      ? pumpOffers()
      : shopOffers(shop);
const plansNow = perEconomy(() => new Map<string, readonly Shelf[]>());
/** Every shelf of the shops of a plan that sells something. */
export function planShelves(planId: string): readonly Shelf[] {
  const plans = plansNow();
  let shelves = plans.get(planId);
  if (!shelves) {
    shelves = shopsOf(planId).flatMap((shop) =>
      offersOf(shop).map((offer) => ({
        shop,
        offer,
        kind: stockKind(shop, offer),
      })),
    );
    plans.set(planId, shelves);
  }
  return shelves;
}
const tradedNow = perEconomy(() => new Map<string, readonly Shelf[]>());
/** Those, and the shelves for what the shops only buy (`StationShop.wants`). */
export function tradedShelves(planId: string): readonly Shelf[] {
  const traded = tradedNow();
  let shelves = traded.get(planId);
  if (!shelves) {
    shelves = [
      ...planShelves(planId),
      ...shopsOf(planId).flatMap((shop) =>
        wantedOffers(shop).map((offer) => ({
          ...{ shop, offer },
          kind: stockKind(shop, offer),
        })),
      ),
    ];
    traded.set(planId, shelves);
  }
  return shelves;
}
const keys = new Map<string, string>();
/** Names the goods of all shelves of a plan. */
export function goodsKey(planId: string): string {
  let key = keys.get(planId);
  if (key === undefined) {
    const names = tradedShelves(planId).map(
      ({ shop, offer }) => `${shop.id} ${wareKey(offer)}`,
    );
    key = `${names.length}/${hash01(...names)}`;
    keys.set(planId, key);
  }
  return key;
}

/** What a ship can take at such a place from the helm: rounds and fuel. */
export const shipSupplies = (planId: string): readonly Shelf[] =>
  planShelves(planId).filter(
    ({ offer }) =>
      offer.definitionId === SHIP_FUEL_ID ||
      (offer.goods === "ship-ammo" && offer.quality === "common"),
  );
/** A shelf as the pilot is told about it: goods, units, and since when a basic one fills up. */
export type SupplyRow = [
  definitionId: string,
  quantity: number,
  sinceMicros: string,
];
/** How much of each a ship can get there now. */
export function suppliesNow(
  planId: string,
  rows: readonly SupplyRow[],
  nowMicros: bigint,
  terms = SHOP_DEFAULTS,
): ReadonlyMap<string, number> {
  return new Map(
    shipSupplies(planId).map((shelf) => {
      const id = shelf.offer.definitionId,
        row = rows.find(([of]) => of === id);
      return [
        id,
        shelfNow(
          row && { quantity: row[1], sinceMicros: BigInt(row[2]) },
          shelf,
          nowMicros,
          terms,
        ).quantity,
      ];
    }),
  );
}

/** The station keeps this much of its basics by itself. */
export const reserveOf = (full: number, terms = SHOP_DEFAULTS) =>
  Math.ceil(full * terms.stock.reserveShare);
/** What is on a shelf now. A basic one fills up again, but only to its reserve. */
export function shelfNow(
  row: ShelfRow | undefined,
  { shop, offer }: Pick<Shelf, "shop" | "offer">,
  nowMicros: bigint,
  terms = SHOP_DEFAULTS,
): ShelfRow {
  // The browser may know a shop before its shelves.
  if (!row) return { quantity: offer.full, sinceMicros: nowMicros };
  const reserve = reserveOf(offer.full, terms);
  if (stockKind(shop, offer) !== "basic" || row.quantity >= reserve)
    return { quantity: row.quantity, sinceMicros: nowMicros };
  const reserveMicros = BigInt(terms.stock.reserveMinutes) * MINUTE;
  const passed = nowMicros - row.sinceMicros;
  const made =
    passed > 0n ? Number((passed * BigInt(reserve)) / reserveMicros) : 0;
  return row.quantity + made >= reserve
    ? { quantity: reserve, sinceMicros: nowMicros }
    : {
        quantity: row.quantity + made,
        // What is half made stays half made.
        sinceMicros:
          row.sinceMicros + (BigInt(made) * reserveMicros) / BigInt(reserve),
      };
}

/** Times the price, by how full the shelf is, and how strongly this good reacts to that. */
export function askTimes(filled: number, swing = 1, terms = SHOP_DEFAULTS) {
  const { empty, full, least } = terms.ask,
    times =
      filled <= 1
        ? empty - (empty - full) * filled
        : Math.max(least, full - (full - least) * (filled - 1));
  return full + (times - full) * swing;
}
/** What one costs now. Basics and the goods of a faction keep their price. */
export function askPrice(
  { shop, offer }: Pick<Shelf, "shop" | "offer">,
  quantity: number,
  terms = SHOP_DEFAULTS,
): number {
  const kind = stockKind(shop, offer);
  if (kind === "basic" || kind === "issue") return offer.price;
  // Rounded up, or cheap goods would fall below the least a shop may ask.
  return Math.ceil(
    offer.price * askTimes(quantity / offer.full, offer.swing, terms) - 1e-9,
  );
}
/** What `payPrice` and its like need to know of a shelf. */
export interface PayShelf {
  readonly quantity: number;
  readonly full: number;
  readonly swing?: number;
}
/** The share of the worth that a shop pays, by how full its shelf is. Never more than on an empty one,
 * however strongly the good reacts, so nothing can break the rule of three quarters. */
function payShare(
  { quantity, full: whole, swing = 1 }: PayShelf,
  terms = SHOP_DEFAULTS,
) {
  const { empty, full, least } = terms.pay,
    filled = quantity / whole,
    share =
      filled <= 1
        ? empty - (empty - full) * filled
        : Math.max(least, full - (full - least) * (filled - 1));
  return Math.max(least, empty - (empty - share) * swing);
}
/** Goods by the kilogram out of a shop: each unit costs what the shelf says once the ones before it are
 * gone, and only the sum is rounded. Buying in one go or in ten is the same. */
export function askSum(
  { shop, offer }: Pick<Shelf, "shop" | "offer">,
  quantity: number,
  units: number,
  terms = SHOP_DEFAULTS,
): number {
  const kind = stockKind(shop, offer),
    fixed = kind === "basic" || kind === "issue";
  let sum = 0;
  for (let i = 0; i < units; i++)
    sum += fixed
      ? 1
      : askTimes((quantity - i) / offer.full, offer.swing, terms);
  return offer.price * sum;
}
export const askMany = (...of: Parameters<typeof askSum>) =>
  Math.ceil(askSum(...of) - 1e-6);
/** How many kilograms of so many this money buys. */
export function mostBought(
  shelf: Pick<Shelf, "shop" | "offer">,
  quantity: number,
  units: number,
  credits: number,
  terms = SHOP_DEFAULTS,
): number {
  let most = Math.max(0, Math.min(units, quantity)),
    least = 0;
  if (askMany(shelf, quantity, most, terms) <= credits) return most;
  while (most - least > 1) {
    const middle = Math.floor((least + most) / 2);
    if (askMany(shelf, quantity, middle, terms) <= credits) least = middle;
    else most = middle;
  }
  return least;
}
/** What a shop pays for something of this worth. Without a shelf for it: as for a full one. */
export function payPrice(
  worth: bigint,
  shelf: PayShelf = { quantity: 1, full: 1 },
  terms = SHOP_DEFAULTS,
): bigint {
  const share = payShare(shelf, terms);
  return BigInt(Math.floor(Number(worth) * share + 1e-9));
}
/** Goods by the kilogram, such as ore: each unit pays what the shelf says once the ones before it lie
 * there, and only the sum is rounded. Selling in one go or in ten is the same. */
export function payMany(
  worth: number,
  shelf: PayShelf,
  units: number,
  terms = SHOP_DEFAULTS,
): bigint {
  let sum = 0;
  for (let i = 0; i < units; i++)
    sum += worth * payShare({ ...shelf, quantity: shelf.quantity + i }, terms);
  return BigInt(Math.floor(sum + 1e-6));
}
/** How many of so many the shop takes: what the shelf has room for and the purse can pay. */
export function mostTaken(
  worth: number,
  shelf: PayShelf,
  units: number,
  purse: bigint,
  terms = SHOP_DEFAULTS,
): number {
  let most = Math.max(
      0,
      Math.min(units, shelf.full * terms.stock.most - shelf.quantity),
    ),
    least = 0;
  if (payMany(worth, shelf, most, terms) <= purse) return most;
  while (most - least > 1) {
    const middle = Math.floor((least + most) / 2);
    if (payMany(worth, shelf, middle, terms) <= purse) least = middle;
    else most = middle;
  }
  return least;
}

/** A shelf on the first day, always the same for the same station and goods. */
export function openingAmount(
  stationId: string,
  shelf: Shelf,
  stock: { readonly emptyShare: number; readonly leastShare: number },
): number {
  const { full } = shelf.offer;
  const chance = (what: string) =>
    hash01(
      stationId,
      shelf.shop.id,
      shelf.offer.definitionId,
      shelf.offer.quality,
      what,
    );
  if (shelf.kind === "basic" || shelf.kind === "fuel") return full;
  if (lackAt(shelf.shop.planId, shelf.offer.definitionId))
    return Math.ceil(full * LACK_SHARE);
  // Only what players bring, if the shop does not sell it itself.
  if (shelf.kind === "works" && !shelf.offer.price) return 0;
  // At least one of each, or a ship builder could be stuck on the first day.
  if (shelf.kind === "scarce")
    return Math.max(1, Math.round(chance("fill") * full));
  if (shelf.kind === "ordinary" && chance("empty") < stock.emptyShare) return 0;
  const { leastShare } = stock;
  return Math.max(
    1,
    Math.round((leastShare + chance("fill") * (1 - leastShare)) * full),
  );
}

export interface PurseRow {
  credits: bigint;
  /** Up to when the daily money has been counted. */
  sinceMicros: bigint;
}

/** What the shops can pay now. Money comes in evenly over the day. */
export function purseNow(
  row: PurseRow,
  nowMicros: bigint,
  terms = SHOP_DEFAULTS,
): PurseRow {
  const purseMost = BigInt(terms.purse.most),
    microsPerCredit = (24n * HOUR) / BigInt(terms.purse.aDay);
  if (row.credits >= purseMost)
    return { credits: row.credits, sinceMicros: nowMicros };
  const passed = nowMicros - row.sinceMicros;
  const came = passed > 0n ? passed / microsPerCredit : 0n;
  return row.credits + came >= purseMost
    ? { credits: purseMost, sinceMicros: nowMicros }
    : {
        credits: row.credits + came,
        sinceMicros: row.sinceMicros + came * microsPerCredit,
      };
}
export const openingPurse = (
  nowMicros: bigint,
  terms = SHOP_DEFAULTS,
): PurseRow => ({
  credits: BigInt(terms.purse.aDay),
  sinceMicros: nowMicros,
});
/** The purse after a sale. What it holds never goes over the limit by it. */
export function purseAfterSale(
  { credits }: PurseRow,
  spent: bigint,
  terms = SHOP_DEFAULTS,
): bigint {
  const purseMost = BigInt(terms.purse.most);
  const share = BigInt(Math.floor(Number(spent) * terms.purse.spentShare));
  return credits >= purseMost
    ? credits
    : credits + share > purseMost
      ? purseMost
      : credits + share;
}
/** As much of this money as the purse still holds. */
export const purseRoom = (
  credits: bigint,
  more: bigint,
  terms = SHOP_DEFAULTS,
): bigint => {
  const room = BigInt(terms.purse.most) - credits;
  return room <= 0n ? 0n : more < room ? more : room;
};
/** Whether a shop still takes one more of something it has a shelf for. */
export const takesMore = (
  quantity: number,
  full: number,
  terms = SHOP_DEFAULTS,
) => quantity < full * terms.stock.most;

/** The first visit of a route after this moment. A visit that was missed is not made up for. */
export function nextVisit(route: DeliveryRoute, afterMicros: bigint): bigint {
  const { everyHours, offsetHours } = DELIVERY_ROUTES[route],
    every = BigInt(everyHours) * HOUR,
    offset = BigInt(offsetHours) * HOUR;
  return ((afterMicros - offset) / every + 1n) * every + offset;
}
export const loadedAt = (arrivesMicros: bigint) =>
  arrivesMicros - BigInt(SUPPLY.lead) * HOUR;

/** Goods aboard a ship as they are written down: shop, model, quality, count. */
export type Cargo = [string, string, string, number][];
export const parseCargo = (goods: string) => JSON.parse(goods) as Cargo;
/** The name of the shelf for each of the goods, by the list of shelves it belongs to. */
const sections = new WeakMap<readonly Shelf[], Map<string, string>>();
function sectionsOf(planId: string): ReadonlyMap<string, string> {
  const shelves = tradedShelves(planId);
  let named = sections.get(shelves);
  if (!named) {
    named = new Map();
    for (const { shop, offer } of shelves) {
      const key = shop.id + " " + wareKey(offer);
      if (offer.section && !named.has(key)) named.set(key, offer.section);
    }
    sections.set(shelves, named);
  }
  return named;
}
/** The kinds of goods in it, by the names of the shelves they go to, most shelves first. */
export function cargoKinds(planId: string, goods: string): string[] {
  const kinds = new Map<string, number>(),
    named = sectionsOf(planId);
  for (const [shopId, definitionId, quality] of parseCargo(goods)) {
    const section = named.get(
      shopId + " " + wareKey({ definitionId, quality }),
    );
    if (section) kinds.set(section, (kinds.get(section) ?? 0) + 1);
  }
  return [...kinds].sort((a, b) => b[1] - a[1]).map(([kind]) => kind);
}
/** The ship that brings the goods of this shelf. */
export function routeOf(
  shop: Pick<StationShop, "faction">,
  offer: Pick<ShopOffer, "definitionId">,
): DeliveryRoute {
  const kind = stockKind(shop, offer);
  return kind === "metal"
    ? "metal"
    : kind === "scarce" || kind === "issue"
      ? "parts"
      : "supply";
}

export interface StockedShelf extends Shelf {
  quantity: number;
}
export interface DeliveryLine {
  shelf: Shelf;
  count: number;
}
/** How much more or less of it comes, and is used, than the game was written with. */
const comes = (id: string) => factorOf(id, "comes");
/** So many of a good, by that. A little of it stays at least one. */
export const deliveryAmount = (id: string, units: number) =>
  units > 0 && comes(id) > 0 ? Math.max(1, Math.round(units * comes(id))) : 0;
const goes = ({ offer }: Shelf) => factorOf(offer.definitionId, "goes");
/** What a room of the station works into one of these goods. */
export interface Making {
  room: (typeof STATION_WORKSHOPS)[number]["id"];
  /** Units off the shelves for one, in parts of a unit. */
  bill: Readonly<Record<string, number>>;
  seconds: number;
}
const isMaterial = ({ kind }: Pick<Shelf, "kind">) =>
  kind === "metal" || kind === "works";
let materials: ReadonlySet<string> | undefined;
/** What some station keeps on its shelves to work with. */
const materialIds = () =>
  (materials ??= new Set(
    STATION_SHOPS.flatMap((shop) =>
      [...shopOffers(shop), ...wantedOffers(shop)].flatMap((offer) =>
        isMaterial({ kind: stockKind(shop, offer) }) ? offer.definitionId : [],
      ),
    ),
  ));
const makingsNow = perEconomy(() => new Map<string, Making | undefined>());
/** How the station makes the goods of a shelf (#1440): each step by the recipe of players, down to
 * material that lies on its shelves. Undefined: they come by ship. */
export function makingOf({ shop, offer, kind }: Shelf): Making | undefined {
  if (
    shop === DEPOT_SHOP ||
    offer.quality !== "common" ||
    (kind !== "ordinary" && kind !== "basic")
  )
    return undefined;
  const { definitionId } = offer;
  const makings = makingsNow();
  if (makings.has(definitionId)) return makings.get(definitionId);
  const room = STATION_WORKSHOPS.find(({ goods }) =>
      goods.includes(offer.goods),
    )?.id,
    bill: Record<string, number> = {};
  let seconds = 0;
  const take = (id: string, units: number): boolean => {
    if (materialIds().has(id)) {
      bill[id] = (bill[id] ?? 0) + units;
      return true;
    }
    const made = itemSources({ id }).find((s) => s.kind === "made");
    if (!made) return false;
    seconds += (made.seconds * units) / made.output;
    return Object.entries(made.inputs).every(([input, n]) =>
      take(input, (n * units) / made.output),
    );
  };
  const making =
    room &&
    take(definitionId, 1) &&
    seconds > 0 &&
    seconds <= WORKSHOP.secondsAnHour
      ? { room, bill, seconds }
      : undefined;
  makings.set(definitionId, making);
  return making;
}
/** Only a station that buys ore has a kitchen, a press and a workshop. An outpost keeps its little metal
 * for repairs (#1626). */
const makesGoods = (shelves: readonly Shelf[]) =>
  shelves.some(({ offer }) => offer.definitionId === "iron-ore");
/** One hour in the kitchen, the ammunition press and the workshop (#1440): the emptiest shelves first,
 * as long as there is material and time. */
export function workshopRound(
  shelves: readonly StockedShelf[],
): { shelf: Shelf; change: number }[] {
  if (!makesGoods(shelves)) return [];
  const stock = new Map(
      shelves.filter(isMaterial).map((shelf) => {
        const keep = shelf.kind === "metal" ? WORKSHOP.keepMetal : 0,
          left = shelf.quantity - Math.ceil(shelf.offer.full * keep);
        return [shelf.offer.definitionId, { shelf, left, used: 0 }];
      }),
    ),
    time = new Map<Making["room"], number>(
      STATION_WORKSHOPS.map(({ id }) => [id, WORKSHOP.secondsAnHour]),
    ),
    made = shelves
      .flatMap((shelf) => {
        const making = makingOf(shelf);
        return making && shelf.quantity < shelf.offer.full * WORKSHOP.fill
          ? { shelf, making }
          : [];
      })
      .sort(
        (a, b) =>
          a.shelf.quantity / a.shelf.offer.full -
          b.shelf.quantity / b.shelf.offer.full,
      )
      .flatMap(({ shelf, making: { room, bill, seconds } }) => {
        const { full } = shelf.offer,
          parts = Object.entries(bill),
          change = Math.floor(
            Math.min(
              deliveryAmount(
                shelf.offer.definitionId,
                Math.ceil(full * WORKSHOP.batch),
              ),
              Math.ceil(full * WORKSHOP.fill) - shelf.quantity,
              time.get(room)! / seconds,
              ...parts.map(([id, units]) => {
                const { left = 0, used = 0 } = stock.get(id) ?? {};
                return (left - used) / units;
              }),
            ) + 1e-9,
          );
        if (change < 1) return [];
        time.set(room, time.get(room)! - change * seconds);
        for (const [id, units] of parts) stock.get(id)!.used += change * units;
        return [{ shelf: shelf as Shelf, change }];
      });
  return [
    ...[...stock.values()].flatMap(({ shelf, used }) =>
      used > 0
        ? [{ shelf: shelf as Shelf, change: -Math.ceil(used - 1e-6) }]
        : [],
    ),
    ...made,
  ];
}

/** A bin starts full. Preserve fractions across short visits, including two
 * ships leaving at once. Rates have two decimals, so a hundredth per hour
 * earns one tick per microsecond. No production credit beyond a full bin. */
const UNIT = HOUR * 100n;
type Bins = Record<string, [supplier: keyof typeof SUPPLIERS, ticks: string]>;
export function drawSupply(
  requests: readonly DeliveryLine[],
  stockJson: string,
  now: bigint,
) {
  // Only depleted bins need space. Bring them to the same instant once per
  // loading, so a quiet month costs no more than the last few departures.
  const { since, bins = {} }: { since?: string; bins?: Bins } =
    JSON.parse(stockJson);
  const elapsed = since ? now - BigInt(since) : 0n;
  for (const [key, [id, ticks]] of Object.entries(bins)) {
    const { hourly, capacity } = SUPPLIERS[id];
    const total = BigInt(ticks) + elapsed * BigInt(Math.round(hourly * 100));
    if (total >= BigInt(capacity) * UNIT) delete bins[key];
    else bins[key] = [id, String(total)];
  }
  const loaded: DeliveryLine[] = [];
  const short: Cargo = [];
  for (const { shelf, count } of requests) {
    const { shop, offer } = shelf;
    const { id, capacity } = supplierOf(offer);
    const key = wareKey(offer);
    const available = bins[key]
      ? BigInt(bins[key][1])
      : BigInt(capacity) * UNIT;
    const take = Math.min(count, Number(available / UNIT));
    if (take < count)
      short.push([shop.id, offer.definitionId, offer.quality, count - take]);
    if (take <= 0) continue;
    loaded.push({ shelf, count: take });
    bins[key] = [id, String(available - BigInt(take) * UNIT)];
  }
  return {
    loaded,
    short,
    stockJson: loaded.length
      ? JSON.stringify({ since: String(now), bins })
      : stockJson,
  };
}

/** What a ship takes aboard, by what is short when it leaves. The emptiest shelves come first,
 * with some luck in it, so that no shelf waits for ever. */
export function loadDelivery(
  route: DeliveryRoute,
  shelves: readonly StockedShelf[],
  /** Names the visit: the same visit is always loaded the same way. */
  visit: string,
  massOf: (definitionId: string) => InventoryDefinition["massKg"],
): DeliveryLine[] {
  let massLeft: number = DELIVERY_ROUTES[route].massKg;
  const lines: DeliveryLine[] = [];
  const luck = ({ shop, offer }: Shelf) =>
    hash01(visit, shop.id, offer.definitionId, offer.quality);
  const take = (
    from: readonly StockedShelf[],
    most: number,
    luckShare: number,
    batchOf: (shelf: StockedShelf) => number,
  ) => {
    const order = from
      .map((shelf) => ({
        shelf,
        turn: shelf.quantity / shelf.offer.full + luck(shelf) * luckShare,
      }))
      .sort((a, b) => a.turn - b.turn);
    let taken = 0;
    for (const { shelf } of order) {
      if (taken >= most) break;
      const mass = Math.max(massOf(shelf.offer.definitionId), 0.01);
      const count = Math.min(
        batchOf(shelf),
        shelf.offer.full - shelf.quantity,
        Math.floor(massLeft / mass),
      );
      if (count <= 0) continue;
      lines.push({ shelf, count });
      massLeft -= count * mass;
      taken++;
    }
  };
  const below = (share: number, ...kinds: StockKind[]) =>
    shelves.filter(
      ({ kind, quantity, offer }) =>
        kinds.includes(kind) && quantity < Math.max(1, offer.full * share),
    );
  if (route === "parts") {
    const one = ({ offer }: Shelf) => deliveryAmount(offer.definitionId, 1);
    const isFuel = ({ kind, offer }: Shelf) =>
      kind === "scarce" && offer.goods === "ship-fuel";
    take(shelves.filter(isFuel), Infinity, 0, ({ offer }) =>
      deliveryAmount(offer.definitionId, SUPPLY.quantum),
    );
    take(
      below(0.5, "scarce").filter((shelf) => !isFuel(shelf)),
      PARTS_PIECES.scarce,
      0.6,
      one,
    );
    take(below(0.5, "issue"), PARTS_PIECES.issue, 0.6, one);
    return lines;
  }
  /** Ships leave it to traders to fill the shelf of what a place lacks (#1441). */
  const ownRoom = ({ shop, quantity, offer }: StockedShelf) =>
    lackAt(shop.planId, offer.definitionId)
      ? Math.max(0, Math.ceil(offer.full * LACK_SHARE) - quantity)
      : Infinity;
  if (route === "metal") {
    take(
      // Of what the station only buys, the ship brings what the yard needs.
      shelves.filter(({ kind }) => kind === "metal" || kind === "works"),
      Infinity,
      0,
      (shelf) => {
        const { definitionId } = shelf.offer;
        return Math.min(
          deliveryAmount(
            definitionId,
            STATION_TRADE[shelf.shop.planId]?.has[definitionId] ??
              METAL_A_DAY[definitionId] ??
              0,
          ),
          ownRoom(shelf),
        );
      },
    );
    return lines;
  }
  // In tanks, not in the hold, and always the same: much may be sold after the ship was loaded.
  for (const shelf of shelves)
    if (shelf.kind === "fuel")
      lines.push({
        shelf,
        count: deliveryAmount(SHIP_FUEL_ID, FUEL_DELIVERY.litres),
      });
  // For the rooms where the station makes its own goods.
  take(shelves.filter(isMaterial), Infinity, 0, (shelf) => {
    const {
      kind,
      quantity,
      offer: { definitionId, full },
    } = shelf;
    return Math.min(
      deliveryAmount(definitionId, WORKSHOP_MATERIAL[definitionId] ?? 0),
      ownRoom(shelf),
      kind === "works" && !METAL_A_DAY[definitionId]
        ? Math.ceil(full * WORKSHOP.keepRock) - quantity
        : Infinity,
    );
  });
  const makes = makesGoods(shelves),
    ordinary = shelves.filter(({ kind }) => kind === "ordinary");
  const filled =
    ordinary.reduce(
      (sum, s) => sum + Math.min(1, s.quantity / s.offer.full),
      0,
    ) / Math.max(1, ordinary.length);
  // At 35% it brings the most, at the share it fills up to the least.
  const short = Math.min(1, Math.max(0, (SUPPLY.fill - filled) / 0.4));
  take(
    below(SUPPLY.fill, "ordinary", "basic").filter(
      (shelf) =>
        !makes ||
        !makingOf(shelf) ||
        shelf.quantity < shelf.offer.full * WORKSHOP.shipFill,
    ),
    Math.round(
      SUPPLY_LINES.least + (SUPPLY_LINES.most - SUPPLY_LINES.least) * short,
    ),
    4,
    ({ offer }) =>
      deliveryAmount(offer.definitionId, Math.ceil(offer.full / 4)),
  );
  return lines;
}

/** What the people of the station buy in one round: of ordinary goods one of each. They pay the
 * station, not the purse for players, whose daily money already counts them. */
export function residentsBuy(
  shelves: readonly StockedShelf[],
  /** Names the round: the same round always buys the same. */
  round: string,
): DeliveryLine[] {
  const chance = ({ shop, offer }: Shelf, what: string) =>
    hash01(round, shop.id, offer.definitionId, offer.quality, what);
  const bought = shelves
    .filter(
      (shelf) =>
        shelf.kind === "ordinary" &&
        shelf.quantity > 0 &&
        chance(shelf, "look") <
          (shelf.quantity / shelf.offer.full + RESIDENTS.leastChance) *
            goes(shelf) &&
        (shelf.quantity > 1 || chance(shelf, "last") >= RESIDENTS.leaveLast),
    )
    .map((shelf) => ({ shelf, turn: chance(shelf, "turn") / goes(shelf) }))
    .sort((a, b) => a.turn - b.turn)
    .slice(0, RESIDENTS.piecesARound)
    .map(({ shelf }) => ({ shelf, count: 1 }));
  // What the place lacks is used up all day, down to what is kept for repairs (#1441).
  const used = shelves.flatMap((shelf) => {
    const { shop, offer, quantity } = shelf,
      { usesADay = 0 } = lackAt(shop.planId, offer.definitionId) ?? {},
      count = Math.min(
        Math.round(usesADay / 24),
        quantity - Math.ceil(offer.full * LACK_SHARE),
      );
    return count > 0 ? [{ shelf, count }] : [];
  });
  return [...bought, ...used];
}

/** One hour of the smelter (#924): it turns ore that players sold into goods for the shelves, as long
 * as those have room. Without ore nothing comes out. */
export function worksRound(
  shelves: readonly StockedShelf[],
): { shelf: Shelf; change: number }[] {
  return STATION_WORKS.flatMap(({ from, to, gives }) => {
    const ore = shelves.find((s) => s.offer.definitionId === from),
      made = shelves.find((s) => s.offer.definitionId === to);
    if (!ore || !made) return [];
    // Rock that the kitchen and the press need as well is not all melted down.
    const left = WORKSHOP_MATERIAL[from]
      ? ore.quantity - Math.ceil(ore.offer.full * WORKSHOP.keepRock)
      : ore.quantity;
    const batches = Math.floor(
      Math.min(
        Math.min(left, WORKS.rate * comes(to)) / 10,
        (made.offer.full - made.quantity) / gives,
      ),
    );
    return batches > 0
      ? [
          { shelf: ore, change: -batches * 10 },
          { shelf: made, change: batches * gives },
        ]
      : [];
  });
}

/** What somebody behind a counter says about it (#1438): what is sold out in every quality, and when the
 * ship with more comes. Empty when nothing is. */
export function shelvesTold(
  shop: StationShop,
  shelves: readonly StockedShelf[],
  ships: readonly { route: string; arrivesMicros: bigint }[],
  now: bigint,
): string {
  const sold = shopOffers(shop),
    left = new Set(
      shelves.filter((s) => s.quantity).map((s) => s.offer.definitionId),
    ),
    out = sold.filter(
      ({ definitionId }, i) =>
        !left.has(definitionId) &&
        sold.findIndex((o) => o.definitionId === definitionId) === i,
    );
  if (!out.length) return "";
  const [a, b, ...rest] = out.map((o) => `{item:${o.definitionId}}`),
    what =
      a +
      (rest.length
        ? `, ${b} and ${rest.length} more ${rest.length > 1 ? "things" : "thing"}`
        : b
          ? ` and ${b}`
          : ""),
    routes = new Set(out.map((o) => routeOf(shop, o) as string)),
    next = ships
      .filter((s) => routes.has(s.route))
      .map((s) => Number((s.arrivesMicros - now) / 60_000_000n))
      .sort((x, y) => x - y)[0],
    hours = Math.round((next ?? 0) / 60);
  return `Just now I am out of ${what}.${
    next === undefined
      ? ""
      : ` The next ship comes ${next < 50 ? "within the hour" : `in about ${hours} ${hours > 1 ? "hours" : "hour"}`}.`
  }`;
}
