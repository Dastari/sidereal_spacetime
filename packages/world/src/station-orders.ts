/**
 * Orders of a station (#1438): it asks for ore and metal that its shelves lack, one player takes an
 * order, brings the goods in a container on the cargo grid of their ship and is paid out of the purse
 * of the shops. The money is set aside when the order is taken, so nobody hauls for nothing. The
 * board, the quest log and the people all read the one row here.
 */
import { Range, SenderError } from "spacetimedb/server";
import { CREDITS } from "@sidereal/content/currencies";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { npcId, npcProfile } from "@sidereal/content/npcs";
import {
  ORDER_QUEST,
  STATION_ORDERS as RULES,
} from "@sidereal/content/station-orders";
import { stationShop } from "@sidereal/content/station-shops";
import { RULE_LIMITS } from "@sidereal/scripting/rules";
import { newOrders, stillShort } from "@sidereal/sim/station-orders";
import { bulkOffers } from "@sidereal/sim/station-shops";
import { knowsStation } from "./rules/work-visibility";
import { activeCharacterFor } from "./active-character";
import { goodsOnGrid, handOver, unitsIn } from "./bulk-sale";
import { connectedActor } from "./cargo-containers";
import { goodsNotOnGrid } from "./grid-storage";
import { openWork } from "./open-work";
import { paySale } from "./progression";
import { refreshWorkAt } from "./rules/work";
import { ownShipsHere } from "./ship-cargo-sale";
import {
  moveStock,
  shopPurse,
  stockedShelves,
  tradingStations,
} from "./station-economy";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import {
  requireOpen,
  servedAt,
  shopsInView,
  type Context,
  type ReadContext,
} from "./station-shops";
import { changeMoney } from "./wallet";
import { periodStarts } from "./world-clock";

type Order = NonNullable<
  ReturnType<Context["db"]["stationOrder"]["id"]["find"]>
>;
type Db = Pick<ReadContext, "db">;
type Actor = ReturnType<typeof connectedActor>;
const SECOND = 1_000_000n,
  HOUR = 3_600n * SECOND;

function fail(message: string): never {
  throw new SenderError(message);
}
const nowOf = (ctx: Context) => ctx.timestamp.microsSinceUnixEpoch;
const goodsName = ({ definitionId }: Pick<Order, "definitionId">) =>
  inventoryDefinition(definitionId).name.toLowerCase();
const planOf = (ctx: Db, stationId: string) =>
  ctx.db.stationPlanHost.stationId.find(stationId)?.planId ??
  stationId.replace(/^test:/, "");
/** Who asked for it: whoever stands behind the counter of that shop. */
const keeperOf = (ctx: Db, { stationId, shopId }: Order) =>
  npcId(planOf(ctx, stationId), shopId);
const ordersOf = (ctx: Db, characterId: string) => [
  ...(ctx.db.stationOrder?.by_character.filter(characterId) ?? []),
];

/** What stands on the cargo grids of these ships, no more than was asked for. */
const haveOf = (
  ctx: Db,
  { definitionId, quantity }: Order,
  ships: readonly string[],
) =>
  Math.min(
    quantity,
    ships.reduce(
      (sum, id) =>
        sum +
        unitsIn(
          goodsOnGrid(ctx, id).filter(
            ({ item }) =>
              (item.grade ?? 1) === 1 && item.definitionId === definitionId,
          ),
        ),
      0,
    ),
  );
const elsewhereAboard = (
  ctx: Db,
  { definitionId }: Order,
  ships: readonly string[],
) =>
  ships
    .map((id) => goodsNotOnGrid(ctx.db, id, (other) => other === definitionId))
    .find((text) => text) ?? "";

/** The money goes back to the shops, and the order to the board or away. */
function letGo(ctx: Context, order: Order, state: "open" | "late") {
  // A station that is gone has no purse to give it back to.
  if (ctx.db.stationEconomy.stationId.find(order.stationId))
    moveStock(ctx, order.stationId, {
      kind: `order-${state === "late" ? "late" : "dropped"}`,
      actorId: order.characterId,
      ref: order.id,
      moves: [],
      back: order.credits,
    });
  ctx.db.stationOrder.id.update(
    state === "open"
      ? { ...order, state, characterId: "", takenMicros: 0n, endsMicros: 0n }
      : { ...order, state, takenMicros: nowOf(ctx), endsMicros: 0n },
  );
  refreshWorkAt(ctx, order.stationId);
}

/** Once a second what is too late, once a minute what nobody needs any more, once an hour what to ask
 * for next. `looked`: a new copy of the program fills an empty board at once. */
let looked = false;
export function stepStationOrders(ctx: Context, previous: bigint | undefined) {
  const now = nowOf(ctx),
    { stationOrder } = ctx.db;
  if (!stationOrder || !periodStarts(previous, now, SECOND)) return;
  const due = stationOrder.by_ends.filter(
    new Range<bigint>(
      { tag: "excluded", value: 0n },
      { tag: "included", value: now },
    ),
  );
  for (const order of [...due]) letGo(ctx, order, "late");
  if (looked && !periodStarts(previous, now, 60n * SECOND)) return;
  for (const { stationId, planId } of tradingStations(ctx)) {
    if (!ctx.db.stationEconomy.stationId.find(stationId)) continue;
    // Without anybody at the counter, as at a depot, nobody could take an order there.
    const shelves = stockedShelves(ctx, stationId, planId).filter(({ shop }) =>
      npcProfile(npcId(planId, shop.id)),
    );
    let changed = false;
    for (const order of [...stationOrder.by_station.filter(stationId)]) {
      const shelf = shelves.find(
        ({ shop, offer }) =>
          shop.id === order.shopId && offer.definitionId === order.definitionId,
      );
      if (
        order.state === "open"
          ? !shelf || !stillShort(shelf)
          : order.state === "late" &&
            (now - order.takenMicros > BigInt(RULES.lateHours) * HOUR ||
              !ctx.db.character.id.find(order.characterId))
      ) {
        stationOrder.id.delete(order.id);
        changed = true;
      }
    }
    const orders = [...stationOrder.by_station.filter(stationId)].filter(
      (o) => o.state !== "late",
    );
    const round = `${stationId}@${now / HOUR}`,
      asks = periodStarts(previous, now, HOUR) || (!looked && !orders.length);
    for (const { shelf, quantity, credits } of newOrders(
      asks ? shelves : [],
      orders.map((o) => ({
        definitionId: o.definitionId,
        credits: Number(o.credits),
        open: o.state === "open",
      })),
      Number(shopPurse(ctx, stationId, now)),
      round,
      inventoryDefinition,
    )) {
      changed = true;
      stationOrder.insert({
        id: ctx.newUuidV4().toString(),
        stationId,
        shopId: shelf.shop.id,
        definitionId: shelf.offer.definitionId,
        quantity,
        credits: BigInt(credits),
        state: "open",
        characterId: "",
        createdMicros: now,
        takenMicros: 0n,
        endsMicros: 0n,
      });
    }
    if (changed) refreshWorkAt(ctx, stationId);
  }
  looked = true;
}

/** The customer at the counter that asked for it, checked anew for every request. */
function atCounter(ctx: Context, actor: Actor, order: Order) {
  const { place, shop } = servedAt(ctx, actor, order.shopId);
  if (place.stationId !== order.stationId)
    fail("The station that asked for it takes it");
  requireOpen(ctx, place, shop);
  return shop;
}
interface Request {
  orderId: string;
  operationId: string;
}
export function takeStationOrder(
  ctx: Context,
  { orderId, operationId: request }: Request,
) {
  const actor = connectedActor(ctx),
    operationId = `order-take:${request}`,
    receipt = checkStationReceipt(ctx, actor.id, operationId, orderId);
  if (receipt.replay) return;
  const order = ctx.db.stationOrder.id.find(orderId);
  if (!order) return fail("This order is not on the board any more");
  if (order.state !== "open")
    return fail(
      order.characterId === actor.id
        ? "You have this order already"
        : "Somebody else took this order a moment ago",
    );
  atCounter(ctx, actor, order);
  const own = ordersOf(ctx, actor.id);
  if (own.some((o) => o.state === "taken"))
    fail("Bring what you were asked for first, or give that order up");
  const open = openWork(ctx, actor.id);
  if (open >= RULE_LIMITS.quests)
    fail(`You have ${open} quests. Finish one, or give one up first`);
  for (const { id } of own) ctx.db.stationOrder.id.delete(id);
  const now = nowOf(ctx);
  // Refuses when the shops have paid out so much since that nothing is left for this.
  moveStock(ctx, order.stationId, {
    kind: "order-held",
    actorId: actor.id,
    ref: order.id,
    moves: [],
    paid: order.credits,
  });
  ctx.db.stationOrder.id.update({
    ...order,
    state: "taken",
    characterId: actor.id,
    takenMicros: now,
    endsMicros: now + BigInt(RULES.hours) * HOUR,
  });
  refreshWorkAt(ctx, order.stationId);
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId: order.stationId,
    operationId,
    kind: "order-take",
    request: orderId,
    targetId: orderId,
    creditsDelta: 0n,
    resultingRevision: 0n,
  });
}
export function deliverStationOrder(
  ctx: Context,
  { orderId, operationId: request }: Request,
) {
  const actor = connectedActor(ctx),
    operationId = `order-deliver:${request}`,
    receipt = checkStationReceipt(ctx, actor.id, operationId, orderId);
  if (receipt.replay) return;
  const order = ctx.db.stationOrder.id.find(orderId);
  if (order?.characterId !== actor.id || order.state !== "taken")
    return fail("You have no such order");
  if (order.endsMicros <= nowOf(ctx)) fail("It is too late for this order");
  const shop = atCounter(ctx, actor, order),
    ships = ownShipsHere(ctx, actor, order.stationId),
    held = ships.flatMap((id) =>
      goodsOnGrid(ctx, id).filter(
        ({ item }) =>
          (item.grade ?? 1) === 1 && item.definitionId === order.definitionId,
      ),
    ),
    { quantity, credits, definitionId, stationId } = order;
  if (unitsIn(held) < quantity)
    fail(
      elsewhereAboard(ctx, order, ships) ||
        `${unitsIn(held)} of ${quantity} kg are on the cargo grid of your docked ship`,
    );
  // First the goods and the order, then the money: together or not at all. There is always room for
  // what was ordered, also when others have filled the shelf since.
  const { bought } = handOver(ctx, actor, held, quantity, receipt.id);
  ctx.db.stationOrder.id.delete(order.id);
  refreshWorkAt(ctx, stationId);
  moveStock(ctx, stationId, {
    kind: "order-delivered",
    actorId: actor.id,
    ref: order.id,
    moves: [
      {
        shop,
        offer: bulkOffers(shop).find((o) => o.definitionId === definitionId),
        ware: { definitionId, quality: "common" },
        change: quantity,
      },
    ],
  });
  if (bought < quantity)
    paySale(
      ctx,
      actor.id,
      inventoryDefinition(definitionId).name,
      (credits * BigInt(quantity - bought)) / BigInt(quantity),
    );
  const paid = changeMoney(ctx, actor, {
    currency: CREDITS,
    delta: credits,
    reason: "order",
    operationId,
    ref: definitionId,
  });
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId,
    operationId,
    kind: "order-deliver",
    request: orderId,
    targetId: orderId,
    creditsDelta: credits,
    resultingRevision: paid.revision,
  });
}
/** Give it up, from anywhere, or put one away that came too late. */
export function dropStationOrder(
  ctx: Context,
  characterId: string,
  orderId: string,
) {
  const order = ctx.db.stationOrder.id.find(orderId);
  if (!order || order.characterId !== characterId)
    return fail("You have no such order");
  if (order.state === "taken") letGo(ctx, order, "open");
  else ctx.db.stationOrder.id.delete(orderId);
}

/** Who on this station waits for goods: for those of this player, or for anybody's. */
export function orderPeople(
  ctx: Context,
  characterId: string,
  stationId: string,
  offers?: Map<string, { npcId: string; name: string; ready: boolean }[]>,
) {
  if (!ctx.db.stationOrder) return [];
  const own = ordersOf(ctx, characterId).find((o) => o.state === "taken");
  if (own) {
    const actor = ctx.db.character.id.find(characterId);
    return actor &&
      own.stationId === stationId &&
      haveOf(ctx, own, ownShipsHere(ctx, actor, stationId)) >= own.quantity
      ? [{ npcId: keeperOf(ctx, own), name: orderName(own), ready: true }]
      : [];
  }
  const cached = offers?.get(stationId);
  if (cached) return cached;
  const people = new Map<string, { npcId: string; name: string }>();
  for (const order of [...ctx.db.stationOrder.by_station.filter(stationId)]
    .filter((o) => o.state === "open")
    .sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const keeper = keeperOf(ctx, order);
    if (!people.has(keeper))
      people.set(keeper, { npcId: keeper, name: orderName(order) });
  }
  const open = [...people.values()].map((one) => ({ ...one, ready: false }));
  offers?.set(stationId, open);
  return open;
}
const orderName = (order: Order) =>
  `Bring ${order.quantity} kg of ${goodsName(order)}`;

// ----------------------------------------------------------------------- views

export function visibleStationOrders(ctx: ReadContext) {
  const seen = shopsInView(ctx),
    actor = seen && activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const { stationId } = seen.place,
    shops = new Set(seen.shops.map((shop) => shop.id));
  return [...ctx.db.stationOrder.by_station.filter(stationId)]
    .filter((o) => shops.has(o.shopId) && o.state !== "late")
    .map((order) => {
      const mine = order.characterId === actor.id,
        ships = mine ? ownShipsHere(ctx, actor, stationId) : [],
        have = mine ? haveOf(ctx, order, ships) : 0;
      return {
        id: order.id,
        shopId: order.shopId,
        definitionId: order.definitionId,
        quantity: order.quantity,
        credits: order.credits,
        state: mine ? "mine" : order.state,
        have,
        refusal:
          mine && have < order.quantity
            ? elsewhereAboard(ctx, order, ships)
            : "",
      };
    });
}
/** The orders of a player as rows of the quest log. */
export function orderQuests(ctx: Pick<ReadContext, "db" | "sender">) {
  const own = activeCharacterFor(ctx.db, ctx.sender);
  if (!own) return [];
  const visible = ordersOf(ctx, own.id).filter((order) =>
    knowsStation(ctx, own.owner, order.stationId),
  );
  return visible.map((order) => {
    const { quantity } = order,
      keeper = keeperOf(ctx, order),
      shop = stationShop(order.shopId, planOf(ctx, order.stationId)),
      late = order.state === "late",
      docked = late ? [] : ownShipsHere(ctx, own, order.stationId),
      // On the way, what they fly counts as well.
      flown = ctx.db.ship.id.find(own.shipId)?.owner.isEqual(own.owner)
        ? [own.shipId]
        : [],
      have = late ? 0 : haveOf(ctx, order, [...new Set([...docked, ...flown])]),
      all = have >= quantity,
      ready = all && haveOf(ctx, order, docked) >= quantity;
    return {
      questId: ORDER_QUEST + order.id,
      name: orderName(order),
      summary: `The shelves are short of {item:${order.definitionId}|${goodsName(order)}}. Bring it in a container on the cargo grid of your ship, dock at this station and hand it over at the counter${shop ? ` of ${shop.name}` : ""}.`,
      giver: keeper,
      level: 1,
      reward: {
        credits: Number(order.credits),
        chitsOf: "",
        chits: 0,
        experience: 0,
        items: [],
      },
      state: late ? "failed" : ready ? "ready" : "active",
      steps: [
        {
          text: `Have ${quantity} kg of ${goodsName(order)} on your cargo grid`,
          done: all,
          have,
          of: quantity,
        },
        ...(all
          ? [
              {
                text: ready
                  ? "Hand it over at the counter"
                  : "Dock at the station that asked for it",
                done: false,
                have: 0,
                of: 0,
              },
            ]
          : []),
      ],
      leadsTo: all ? `person:${keeper}` : "",
      music: "",
      startedMicros: late ? order.createdMicros : order.takenMicros,
      endsMicros: order.endsMicros,
      failed: late ? "time" : "",
    };
  });
}
