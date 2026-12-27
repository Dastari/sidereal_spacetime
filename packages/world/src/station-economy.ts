import { factionAccount, totals } from "./captain-accounts";
import { OPENING_STOCK } from "@sidereal/content/economy-private";
/**
 * Server side of the shop economy (#924, #997). `moveStock` is the one place that changes a shelf
 * or the purse of the shops, and it leaves a record in the same transaction. Time only passes in
 * `stepStationEconomy`, which looks once a minute; nothing here runs on every step.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  SHOP_TERMS,
  CAPTAIN_RULES,
  ROUTE_SAFETY,
  DELIVERY_ROUTES,
  type DeliveryRoute,
  SHOP_STOCK,
  SUPPLY_ORIGINS,
} from "@sidereal/content/shop-economy";
import { DEPOT_IDS, DEPOT_PLAN } from "@sidereal/content/service-depots";
import {
  shelfMovedFrom,
  type ShopOffer,
  STATION_SHOPS,
  type StationShop,
  wareKey,
} from "@sidereal/content/station-shops";
import { STATION_TRADE } from "@sidereal/content/station-trade";
import { bulkOffers } from "@sidereal/sim/station-shops";
import {
  type Cargo,
  goodsKey,
  loadDelivery,
  drawSupply,
  loadedAt,
  nextVisit,
  openingAmount,
  openingPurse,
  parseCargo,
  tradedShelves,
  purseAfterSale,
  purseNow,
  purseRoom,
  residentsBuy,
  shelfNow,
  type Shelf,
  type ShelfRow,
  worksRound,
  workshopRound,
} from "@sidereal/sim/station-economy";
import { robbed } from "./pirate-loot";
import { stepYard } from "./station-yard";
import { SHOP_TEST_PLAN_ENV_KEY } from "./station-shop-place";
import { periodStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db">;
type Ware = { definitionId: string; quality: string };

export const shopKeyOf = (stationId: string, shopId: string) =>
  JSON.stringify([stationId, shopId]);
const stockIdOf = (stationId: string, shopId: string, ware: Ware) =>
  JSON.stringify([stationId, shopId, ware.definitionId, ware.quality]);
const MINUTE = 60_000_000n;
const HOUR = 60n * MINUTE;
const micros = (ctx: Context) => ctx.timestamp.microsSinceUnixEpoch;
const ROUTES = Object.keys(DELIVERY_ROUTES) as DeliveryRoute[];
/** Where a place gets its shops from: the plan of a station, or the list for depots in open space. */
export const tradingPlanOf = ({ db }: ReadContext, stationId: string) =>
  db.stationPlanHost?.stationId.find(stationId)?.planId ??
  (DEPOT_IDS.has(stationId) ? DEPOT_PLAN : undefined);
const goodsMassKg = (id: string) => inventoryDefinition(id)?.massKg ?? 0;
const hasShops = (planId: string) =>
  STATION_SHOPS.some((shop) => shop.planId === planId);

export const shelfRow = (
  ctx: ReadContext,
  stationId: string,
  shopId: string,
  ware: Ware,
): ShelfRow | undefined =>
  ctx.db.stationShopStock.id.find(stockIdOf(stationId, shopId, ware)) ??
  undefined;

function putShelf(
  ctx: Context,
  stationId: string,
  shopId: string,
  { definitionId, quality }: Ware,
  { quantity, sinceMicros }: ShelfRow,
) {
  const id = stockIdOf(stationId, shopId, { definitionId, quality });
  const row = {
    id,
    shopKey: shopKeyOf(stationId, shopId),
    definitionId,
    quality,
    quantity,
    sinceMicros,
  };
  if (ctx.db.stationShopStock.id.find(id))
    ctx.db.stationShopStock.id.update(row);
  else ctx.db.stationShopStock.insert(row);
}

/** What the shops of this station can pay now. */
export function shopPurse(
  ctx: ReadContext,
  stationId: string,
  nowMicros: bigint,
): bigint {
  const row = ctx.db.stationEconomy.stationId.find(stationId);
  return row
    ? purseNow(
        { credits: row.purse, sinceMicros: row.purseMicros },
        nowMicros,
        SHOP_TERMS,
      ).credits
    : 0n;
}

export interface StockMove {
  shop: StationShop;
  /** Undefined for goods this shop has no shelf for: they are only written down. */
  offer?: ShopOffer;
  ware: Ware;
  /** Taken off the shelf is less than zero. */
  change: number;
}
export interface StockEvent {
  kind: string;
  actorId?: string;
  ref: string;
  moves: readonly StockMove[];
  /** Credits that a player paid to a shop, or got from it. */
  spent?: bigint;
  paid?: bigint;
  /** Money that was set aside for an order and was not needed (#1438). */
  back?: bigint;
}
type Line = (string | number | null)[];

function record(
  ctx: Context,
  stationId: string,
  event: Omit<StockEvent, "moves">,
  goods: readonly Line[],
) {
  const now = micros(ctx);
  const old = ctx.db.stationEconomy.stationId.find(stationId);
  const purse = old
    ? purseNow(
        { credits: old.purse, sinceMicros: old.purseMicros },
        now,
        SHOP_TERMS,
      )
    : openingPurse(now, SHOP_TERMS);
  const paid = event.paid ?? 0n;
  if (paid > purse.credits)
    throw new SenderError("The shops here have no money left for that");
  const sold = purseAfterSale(purse, event.spent ?? 0n, SHOP_TERMS) - paid;
  const after =
    sold + (event.back ? purseRoom(sold, event.back, SHOP_TERMS) : 0n);
  let captainTotals = old?.captainTotals ?? "";
  if (event.kind === "captain-buy" || event.kind === "captain-sell") {
    const ledger = totals(captainTotals, now);
    for (const [, id, , change, , made] of goods)
      if (!made && typeof id === "string")
        ledger.used[id] = (ledger.used[id] ?? 0) + Math.abs(Number(change));
    captainTotals = JSON.stringify(ledger);
  }
  if (event.spent)
    factionAccount(
      ctx,
      stationId,
      Number(event.spent) *
        Math.min(CAPTAIN_RULES.levy, 1 - SHOP_TERMS.purse.spentShare),
    );
  if (event.kind === "freighter-lost")
    factionAccount(ctx, stationId, -CAPTAIN_RULES.raid);
  const movements = (old?.movements ?? 0n) + 1n;
  const row = {
    stationId,
    purse: after,
    purseMicros: purse.sinceMicros,
    movements,
    goodsKey: old?.goodsKey ?? "",
    captainTotals,
  };
  if (old) ctx.db.stationEconomy.stationId.update(row);
  else ctx.db.stationEconomy.insert(row);
  ctx.db.stationStockChange.insert({
    id: JSON.stringify([stationId, movements.toString()]),
    stationId,
    kind: event.kind,
    actorId: event.actorId ?? "",
    ref: event.ref,
    goods: JSON.stringify(goods),
    purseDelta: after - purse.credits,
    purse: after,
    createdMicros: now,
  });
}

/** Put goods on shelves, take them off, and settle the purse. One event, one record. */
export function moveStock(ctx: Context, stationId: string, event: StockEvent) {
  const lines: Line[] = [];
  for (const { shop, offer, ware, change } of event.moves) {
    const name = [shop.id, ware.definitionId, ware.quality];
    if (!offer) {
      lines.push([...name, change, null]);
      continue;
    }
    const before = shelfRow(ctx, stationId, shop.id, offer);
    const shelf = shelfNow(before, { shop, offer }, micros(ctx), SHOP_TERMS);
    const made = before ? shelf.quantity - before.quantity : 0;
    if (made) lines.push([...name, made, shelf.quantity, "made"]);
    const quantity = shelf.quantity + change;
    if (quantity < 0) throw new SenderError("There are not that many left");
    putShelf(ctx, stationId, shop.id, offer, { ...shelf, quantity });
    lines.push([...name, change, quantity]);
  }
  record(ctx, stationId, event, lines);
}

/** The old rule, for the one time a station goes over to this one: a quarter of a full shelf came
 * back every ten minutes. */
function byOldRule(row: ShelfRow, full: number, now: bigint): number {
  const passed = now - row.sinceMicros;
  const times = passed > 0n ? Number(passed / (10n * MINUTE)) : 0;
  return Math.min(
    full * SHOP_STOCK.most,
    Math.max(
      row.quantity,
      Math.min(full, row.quantity + times * Math.ceil(full / 4)),
    ),
  );
}
/** Give every shelf that has no row its goods: all of them on the first day of a station, later
 * only those of new goods. A shelf that went to another shop keeps what it had (#917). */
export function setUpShelves(ctx: Context, stationId: string, planId: string) {
  const now = micros(ctx);
  const first = !ctx.db.stationEconomy.stationId.find(stationId);
  const lines: Line[] = [];
  const put = ({ shop, offer }: Shelf, quantity: number) => {
    putShelf(ctx, stationId, shop.id, offer, { quantity, sinceMicros: now });
    lines.push([
      shop.id,
      offer.definitionId,
      offer.quality,
      quantity,
      quantity,
    ]);
  };
  for (const shelf of tradedShelves(planId)) {
    const { shop, offer } = shelf;
    const own = shelfRow(ctx, stationId, shop.id, offer);
    if (own && !first) continue;
    const from = shelfMovedFrom(shop.id, offer.definitionId);
    const kept = own ?? (from && shelfRow(ctx, stationId, from, offer));
    if (from)
      ctx.db.stationShopStock.id.delete(stockIdOf(stationId, from, offer));
    put(
      shelf,
      !kept
        ? openingAmount(stationId, shelf, OPENING_STOCK)
        : first
          ? byOldRule(kept, offer.full, now)
          : kept.quantity,
    );
  }
  if (first || lines.length)
    record(
      ctx,
      stationId,
      { kind: first ? "opening" : "new-goods", ref: planId },
      lines,
    );
  const row = ctx.db.stationEconomy.stationId.find(stationId);
  if (row)
    ctx.db.stationEconomy.stationId.update({
      ...row,
      goodsKey: goodsKey(planId),
    });
}

type Delivery = NonNullable<
  ReturnType<Context["db"]["stationDelivery"]["id"]["find"]>
>;
export const deliveryId = (stationId: string, route: DeliveryRoute) =>
  JSON.stringify([stationId, route]);
/** Names one visit of one ship. */
const visitOf = ({ id, arrivesMicros }: Delivery) => `${id}@${arrivesMicros}`;
export const deliveriesOf = (ctx: ReadContext, stationId: string) =>
  ROUTES.flatMap(
    (route) =>
      ctx.db.stationDelivery.id.find(deliveryId(stationId, route)) ?? [],
  );

export const stockedShelves = (
  ctx: Context,
  stationId: string,
  planId: string,
) =>
  tradedShelves(planId).map((shelf) => ({
    ...shelf,
    quantity: shelfNow(
      shelfRow(ctx, stationId, shelf.shop.id, shelf.offer),
      shelf,
      micros(ctx),
      SHOP_TERMS,
    ).quantity,
  }));
function load(ctx: Context, delivery: Delivery, planId: string): Delivery {
  let lines = loadDelivery(
    delivery.route as DeliveryRoute,
    stockedShelves(ctx, delivery.stationId, planId),
    visitOf(delivery),
    goodsMassKg,
  );
  let short = "";
  if (SUPPLY_ORIGINS.enabled) {
    const table = ctx.db.supplyStock;
    const id = "suppliers";
    const old = table.id.find(id);
    const shipment = drawSupply(lines, old?.stockJson ?? "{}", micros(ctx));
    lines = shipment.loaded;
    short = JSON.stringify(shipment.short);
    if (lines.length) {
      const row = { id, stockJson: shipment.stockJson };
      if (old) table.id.update(row);
      else table.insert(row);
    }
  }
  const goods: Cargo = lines.map(({ shelf: { shop, offer }, count }) => [
    shop.id,
    offer.definitionId,
    offer.quality,
    count,
  ]);
  return { ...delivery, loaded: true, short, goods: JSON.stringify(goods) };
}

/** On a loss skip at most one sailing. The next normal arrival restores the timetable. */
function afterLoss(row: Delivery, now: bigint) {
  const route = row.route as DeliveryRoute;
  const next = nextVisit(
    route,
    row.arrivesMicros > now ? row.arrivesMicros : now,
  );
  if (!ROUTE_SAFETY.enabled) return { arrivesMicros: next };
  return {
    lastRaid: now,
    previousRaid: row.lastRaid ?? 0n,
    funded: false,
    arrivesMicros: ROUTE_SAFETY.skip ? nextVisit(route, next) : next,
  };
}
function recordLoss(ctx: Context, row: Delivery) {
  const goods = parseCargo(row.goods);
  record(
    ctx,
    row.stationId,
    { kind: "freighter-lost", ref: visitOf(row) },
    goods.map((line) => [...line, null]),
  );
  return goods;
}
export function loseDelivery(ctx: Context, id: string): Cargo {
  const row = ctx.db.stationDelivery.id.find(id);
  if (!row?.loaded || row.arrivesMicros <= micros(ctx)) return [];
  const goods = recordLoss(ctx, row);
  ctx.db.stationDelivery.id.update({
    ...row,
    ...afterLoss(row, micros(ctx)),
    loaded: false,
    goods: "[]",
    short: "",
    flown: false,
    safeTrips: 0,
    robbedLast: true,
  });
  // Without its row nobody sees it fly in, and its berth is free.
  ctx.db.stationDeliveryShip.id.delete(id);
  return goods;
}
/** The ship with these goods comes later, but before the next one of its route. */
export function delayDelivery(ctx: Context, id: string, arrivesMicros: bigint) {
  const row = ctx.db.stationDelivery.id.find(id);
  if (!row?.loaded) return;
  const latest =
      nextVisit(row.route as DeliveryRoute, row.arrivesMicros) - MINUTE,
    arrives = arrivesMicros < latest ? arrivesMicros : latest;
  if (arrives <= row.arrivesMicros) return;
  record(ctx, row.stationId, { kind: "freighter-late", ref: visitOf(row) }, []);
  ctx.db.stationDelivery.id.update({ ...row, arrivesMicros: arrives });
  ctx.db.stationDeliveryShip.id.delete(id);
}
function unload(ctx: Context, delivery: Delivery, planId: string) {
  const { stationId } = delivery;
  const shelves = new Map(
    tradedShelves(planId).map((s) => [`${s.shop.id} ${wareKey(s.offer)}`, s]),
  );
  const moves = parseCargo(delivery.goods).flatMap(
    ([shopId, definitionId, quality, count]): StockMove[] => {
      const ware = { definitionId, quality };
      const shelf = shelves.get(`${shopId} ${wareKey(ware)}`);
      if (!shelf) return [];
      const { shop, offer } = shelf;
      const has = shelfNow(
        shelfRow(ctx, stationId, shopId, ware),
        shelf,
        micros(ctx),
        SHOP_TERMS,
      ).quantity;
      // Players may have sold here since. What finds no room goes back with the ship.
      const change = Math.min(count, offer.full - has);
      return change > 0 ? [{ shop, offer, ware, change }] : [];
    },
  );
  moveStock(ctx, stationId, {
    kind: delivery.route,
    ref: visitOf(delivery),
    moves,
  });
}

/** The supply ship takes the news along to the shops of the other stations (#1441). */
function takeNews(ctx: Context, stationId: string, planId: string) {
  const trade = STATION_TRADE[planId];
  if (!trade) return;
  const row = {
    stationId,
    seenMicros: micros(ctx),
    stockJson: JSON.stringify(
      Object.fromEntries(
        stockedShelves(ctx, stationId, planId)
          .filter(
            ({ offer: { definitionId: id }, shop }) =>
              (id in trade.has || id in trade.lacks) &&
              bulkOffers(shop).some((o) => o.definitionId === id),
          )
          .map(({ offer, quantity }) => [offer.definitionId, quantity]),
      ),
    ),
  };
  const { stationId: byStation } = ctx.db.stationTradeNews;
  if (byStation.find(stationId)) byStation.update(row);
  else ctx.db.stationTradeNews.insert(row);
}
/** The people of the station go shopping (#1000). A round that was missed is not made up for. */
function residents(ctx: Context, stationId: string, planId: string) {
  const ref = `${stationId}@${micros(ctx) / HOUR}`;
  const moves = residentsBuy(stockedShelves(ctx, stationId, planId), ref).map(
    ({ shelf: { shop, offer }, count }): StockMove => ({
      shop,
      offer,
      ware: offer,
      change: -count,
    }),
  );
  if (moves.length)
    moveStock(ctx, stationId, { kind: "residents", ref, moves });
}

/** An hour of work: first the kitchen, the press and the workshop (#1440), then the smelter with the ore
 * that players sold (#924). */
function works(ctx: Context, stationId: string, planId: string) {
  for (const [kind, round] of [
    ["workshops", workshopRound],
    ["works", worksRound],
  ] as const) {
    const moves = round(stockedShelves(ctx, stationId, planId)).map(
      ({ shelf: { shop, offer }, change }): StockMove => ({
        ...{ shop, offer, change },
        ware: offer,
      }),
    );
    if (moves.length)
      moveStock(ctx, stationId, {
        kind,
        ref: `${stationId}@${micros(ctx) / HOUR}`,
        moves,
      });
  }
}

/** Places with shelves: the hosted stations, which all have pumps, the test place of a private database,
 * and the depots in open space. */
export function* tradingStations(ctx: Context) {
  for (const { stationId, planId } of ctx.db.stationPlanHost.iter())
    yield { stationId, planId };
  const planId = ctx.env?.[SHOP_TEST_PLAN_ENV_KEY];
  if (planId && hasShops(planId)) yield { stationId: `test:${planId}`, planId };
  for (const stationId of DEPOT_IDS) yield { stationId, planId: DEPOT_PLAN };
}
/** A new copy of the program looks at once, not at the next minute: it may have new goods. */
let looked = false;
/** The shops' own time. With nobody online it goes on just the same. */
export function stepStationEconomy(ctx: Context, previous: bigint | undefined) {
  const now = micros(ctx);
  if (looked && !periodStarts(previous, now, MINUTE)) return;
  for (const { stationId, planId } of tradingStations(ctx)) {
    if (
      ctx.db.stationEconomy.stationId.find(stationId)?.goodsKey !==
      goodsKey(planId)
    )
      setUpShelves(ctx, stationId, planId);
    // Nobody lives or works where there are no shops, and nothing there needs metal or parts.
    if (!hasShops(planId)) {
      visit(ctx, stationId, planId, "supply");
      continue;
    }
    for (const route of ROUTES) visit(ctx, stationId, planId, route);
    if (periodStarts(previous, now, HOUR)) {
      residents(ctx, stationId, planId);
      works(ctx, stationId, planId);
      stepYard(ctx, stationId, planId);
    }
  }
  looked = true;
}
function visit(
  ctx: Context,
  stationId: string,
  planId: string,
  route: DeliveryRoute,
) {
  const now = micros(ctx);
  const id = deliveryId(stationId, route);
  const old = ctx.db.stationDelivery.id.find(id);
  const next = (safeTrips = 0, robbedLast = false): Delivery => ({
    id,
    stationId,
    route,
    arrivesMicros: nextVisit(route, now),
    flown: false,
    safeTrips,
    robbedLast,
    lastRaid: old?.lastRaid ?? 0n,
    previousRaid: old?.previousRaid ?? 0n,
    funded: old?.funded ?? false,
    loaded: false,
    goods: "[]",
    short: "",
  });
  let row = old ?? next();
  if (row.arrivesMicros <= now) {
    // A station settles the risk before its berth animation. Depots and
    // visits missed during downtime settle here, once, instead.
    const sent =
      ctx.db.stationDeliveryShip?.id.find(id)?.arrivesMicros ===
      row.arrivesMicros;
    if (!sent && robbed(ctx, row, planId)) {
      recordLoss(ctx, row);
      row = { ...next(0, true), ...afterLoss(row, now) };
    } else {
      const shipment = row.loaded ? row : load(ctx, row, planId);
      unload(ctx, shipment, planId);
      if (route === "supply") takeNews(ctx, stationId, planId);
      row = next(Math.min(9, row.safeTrips + Number(shipment.goods !== "[]")));
    }
  }
  if (!row.loaded && loadedAt(row.arrivesMicros) <= now)
    row = load(ctx, row, planId);
  if (!old) ctx.db.stationDelivery.insert(row);
  else if (row !== old) ctx.db.stationDelivery.id.update(row);
}

/** For a test: the next ship of a route comes within two minutes. */
export function callDelivery(
  ctx: Context,
  stationId: string,
  route: string,
  actorId: string,
) {
  const row = ctx.db.stationDelivery.id.find(
    deliveryId(stationId, route as DeliveryRoute),
  );
  if (!row) throw new SenderError("No such ship");
  const soon = micros(ctx) + 2n * MINUTE;
  if (row.arrivesMicros <= soon) return;
  const called = { ...row, arrivesMicros: soon };
  ctx.db.stationDelivery.id.update(called);
  record(
    ctx,
    stationId,
    { kind: "ship-called", actorId, ref: visitOf(called) },
    [],
  );
}
