import { isDroneItemId } from "@sidereal/content/drone-rules";
import { droneSlotStatus } from "./repair-bay";
import { currentShipPower } from "./ship-power";
import { devicesOf } from "./ship-running";
import { barred } from "./port-house";
import { captainNews } from "./captains";
import { stationStaff } from "./station-staff";
import { SHOP_TERMS, SUPPLY_ORIGINS } from "@sidereal/content/shop-economy";
/**
 * Server side of station shops (#490, #244). The client sends what it wants and
 * the price it saw; price, stock, place, credits and room in the bag are all
 * decided here, in one transaction with the item and the wallet. The inventory
 * receipt makes a repeated operation id a no-op.
 */
import { materialWorth } from "@sidereal/content/item-sources";
import {
  SenderError,
  type Infer,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { stationKnownTo } from "./station-near";
import type { inventoryContainer, inventoryItem } from "./inventory-tables";
import {
  LIQUID_DENSITY_KG_PER_LITRE,
  type InventoryDefinition,
} from "@sidereal/content/inventory";
import {
  FREIGHT_SHOP_ID,
  SHOP_BUY_LIMIT,
  shopCurrency,
  type ShopOffer,
  shopOffers,
  wantedOffers,
  STATION_SHOPS,
  stationShop,
  type StationShop,
  wareKey,
} from "@sidereal/content/station-shops";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import {
  firstInventoryPlacement,
  inventoryMass,
  validateInventory,
} from "@sidereal/sim/inventory";
import {
  canHaveResaleWorth,
  canReachShop,
  quotePurchase,
  CRAFTED_ITEM_SOURCE,
  resaleWorth,
  SHOP_ITEM_SOURCE,
  SHOP_REFUSAL_TEXT,
  shopRefusalText,
  shopTakesBack,
  TEST_ALLOWANCE_CREDITS,
} from "@sidereal/sim/station-shops";
import {
  cargoKinds,
  parseCargo,
  payPrice,
  shelfNow,
  takesMore,
} from "@sidereal/sim/station-economy";
import { CREDITS } from "@sidereal/content/currencies";
import { activeCharacterFor } from "./active-character";
import { factionDeals } from "./faction-relations";
import { bindBought, bindPickedUp } from "./item-binding";
import { changeMoney, moneyOf } from "./wallet";
import type { ItemStat, RollSource } from "@sidereal/content/item-rolls";
import { isTestCopy } from "./armoury";
import { showPassing } from "./crew-work";
import { access, transaction } from "./inventory";
import { freighterNews } from "./freighters";
import { commitPin, itemDefinitions } from "./item-definitions";
import { rowHasSilencer } from "./gun-looks";
import { rollFromRow, rollOf } from "./item-gear";
import { createRoll } from "./item-rolls";
import { recordLifecycleEvent } from "./lifecycle";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { isShipOperator } from "./ship-operator";
import { connectedActor } from "./cargo-containers";
import {
  deliverFreight,
  loadFreight,
  deliveryOptions,
  stationShips,
} from "./station-freight";
import { requireNoCase } from "./law-case";
import {
  callDelivery,
  deliveriesOf,
  moveStock,
  setUpShelves,
  shelfRow,
  shopKeyOf,
  shopPurse,
} from "./station-economy";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import { reachNow } from "./seat-reach";
import { stationPower } from "./station-power";
import { noteStationClosed, stationEvacuated } from "./station-state";
import { takeSold } from "./second-hand";
import { stationRoomInView } from "./station-ways";
import { shopPlace, type ShopPlace } from "./station-shop-place";
import { questEvent } from "./rules/quests";
import { stackMark, deliveryMark } from "./stack-marks";
import { legacyInventorySnapshot } from "./scoped-inventory-authority";
import { paySale } from "./progression";

export type Context = ReducerCtx<InferSchema<typeof world>>;
export type ReadContext = Pick<
  ViewCtx<InferSchema<typeof world>>,
  "db" | "sender" | "env"
>;
type Item = Infer<typeof inventoryItem.rowType>;
type Container = Infer<typeof inventoryContainer.rowType>;
export type Access = Parameters<Parameters<typeof transaction>[4]>[0];
type Mutation = { expectedRevision: bigint; operationId: string };

function fail(message: string): never {
  throw new SenderError(message);
}

function reachableShops(
  place: ShopPlace,
  definitionId: string | undefined,
  mostM: number,
) {
  return STATION_SHOPS.filter((shop) => {
    if (shop.planId !== place.plan.id) return false;
    if (!place.visitor) return true;
    const layout = shopLayout(place, shop);
    return !!layout && canReachShop(layout, place.visitor, definitionId, mostM);
  });
}
type Customer = Parameters<typeof shopPlace>[1];
export function servedAt(
  ctx: Context,
  actor: Customer,
  shopId: string,
  definitionId?: string,
  /** Another place of this shop where the customer may stand. */
  elsewhere?: (place: ShopPlace) => boolean,
) {
  const place = shopPlace(ctx, actor);
  if (!place) fail("There is no shop here");
  const mostM = reachNow(ctx, actor.id, "screen", Infinity) ?? -1,
    shop =
      reachableShops(place, definitionId, mostM).find((s) => s.id === shopId) ??
      (mostM === Infinity && elsewhere?.(place)
        ? stationShop(shopId, place.plan.id)
        : undefined);
  if (!shop) fail("Go to the counter first");
  if (place.plan.id === "nelcynda" && barred(ctx.db, actor.id, place.stationId))
    fail("The house refuses service. Leave the port first.");
  requireNoCase(ctx.db, actor.id, place.stationId);
  return { place, shop };
}
/** Why a shop serves nobody now. Shops are the first to go without when a
 * section of the station has too little power. */
export function shutReason(
  ctx: ReadContext,
  place: ShopPlace,
  shop: StationShop,
): "closed" | "no-power" | "evacuation" | undefined {
  if (stationEvacuated(ctx, place.stationId)) return "evacuation";
  const row = ctx.db.stationShopState.shopKey.find(
    shopKeyOf(place.stationId, shop.id),
  );
  if (shop.closed || row?.open === false) return "closed";
  const [room] = shopLayout(place, shop)?.rooms ?? [];
  return room && stationPower(ctx, place.stationId).room(room).level !== "mains"
    ? "no-power"
    : undefined;
}
export function requireOpen(ctx: Context, place: ShopPlace, shop: StationShop) {
  const shut = shutReason(ctx, place, shop);
  if (shut) fail(SHOP_REFUSAL_TEXT[shut]);
}

/** The world step sets the shelves up; this is for an order that comes before it. */
export function requireShelves(ctx: Context, { stationId, plan }: ShopPlace) {
  if (!ctx.db.stationEconomy.stationId.find(stationId))
    setUpShelves(ctx, stationId, plan.id);
}

/** Put bought units into the bag, then the pockets: first onto matching stacks,
 * then as new items. All or nothing. `sale` names the sale, so no unit is made twice.
 * `bound`: the goods belong to the buyer for good. */
export function deliver(
  ctx: Context,
  a: Access,
  {
    definitionId,
    quality,
    level,
  }: Pick<ShopOffer, "definitionId" | "level"> & {
    /** Drawn when it is left out. */
    quality?: ShopOffer["quality"];
  },
  quantity: number,
  sale: string,
  bound = false,
  provenance?: {
    itemSource?: string;
    rollSource?: RollSource;
    reason?: string;
    /** This is the source of a Unique, and the character has not had it yet. */
    unique?: boolean;
    /** Who made it: their name stays on the item. */
    makerId?: string;
    /** The stats they chose for it. */
    ordered?: readonly ItemStat[];
    /** The id of one item that is not new: its pin and its bonuses are there already. */
    again?: string;
  },
) {
  const itemSource = provenance?.itemSource ?? SHOP_ITEM_SOURCE;
  const rollSource = provenance?.rollSource ?? "shop";
  const reason = provenance?.reason ?? "bought";
  const preview = a.defs.preview(definitionId);
  const maxStack = preview.maxStack ?? 1;
  const cause = {
    causationId: a.causationId ?? `shop:${a.actor.id}`,
    actorId: a.actor.id,
  };
  const pack = a.data.items.find((i) => i.equipmentSlot === "back");
  const packGrid = a.data.containers.find(
    (c) => !!pack && c.parentItemId === pack.id && c.kind === "grid",
  );
  const targets = [packGrid, a.pockets!].filter((c) => !!c).map((c) => c.id);
  const again = provenance?.again;
  const uuid = () => {
    const id = ctx.newUuidV4().toString();
    if (
      ctx.db.inventoryItem.id.find(id) ||
      ctx.db.inventoryContainer.id.find(id)
    )
      fail("Item identity conflict");
    return id;
  };
  let items: Item[] = [...a.data.items];
  let containers: Container[] = [...a.data.containers];
  const grown = new Map<string, Item>();
  const created: Item[] = [];
  const inside: Container[] = [];
  let left = quantity;

  // A test copy must have its own identity and cannot grow an ordinary stack.
  if (maxStack > 1 && rollSource !== "test") {
    const probe = uuid();
    a.defs.stage(probe, definitionId);
    const newest = a.defs.pin({ id: probe, definitionId });
    items = items.map((item) => {
      const has = item.quantity ?? 1;
      if (
        !left ||
        item.definitionId !== definitionId ||
        (item.grade ?? 1) !== 1 ||
        item.equipmentSlot ||
        !targets.includes(item.containerId) ||
        has >= maxStack ||
        stackMark(ctx, item.id) !== deliveryMark(definitionId, itemSource)
      )
        return item;
      const pin = a.defs.pin(item);
      if (
        pin.itemRevision !== newest.itemRevision ||
        pin.weaponRevision !== newest.weaponRevision
      )
        return item;
      const add = Math.min(left, maxStack - has);
      left -= add;
      const next = { ...item, quantity: has + add };
      grown.set(item.id, next);
      return next;
    });
  }
  while (left > 0) {
    const id = again ?? uuid();
    if (!again) a.defs.stage(id, definitionId);
    const candidate: Item = {
      grade: 1,
      id,
      characterId: a.actor.id,
      definitionId,
      containerId: "",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: Math.min(left, maxStack),
    };
    const own = storageOf(preview, candidate, uuid);
    const snapshot = {
      items: [...items, candidate],
      containers: own ? [...containers, own] : containers,
    };
    let spot: ReturnType<typeof firstInventoryPlacement>;
    for (const containerId of targets) {
      spot = firstInventoryPlacement(
        snapshot,
        a.defs.grid,
        LIQUID_DENSITY_KG_PER_LITRE,
        a.pockets!.id,
        a.carryLimitKg,
        id,
        containerId,
      );
      if (spot) break;
    }
    if (!spot) fail(noRoomReason(a, items, containers, preview));
    const placed = { ...candidate, ...spot };
    items = [...items, placed];
    if (own) {
      containers = [...containers, own];
      inside.push(own);
    }
    created.push(placed);
    left -= candidate.quantity!;
  }
  try {
    validateInventory(
      { items, containers },
      a.defs.grid,
      LIQUID_DENSITY_KG_PER_LITRE,
      a.pockets!.id,
      a.carryLimitKg,
    );
  } catch {
    // Every new item has its place, so only a stack that grew can be too much.
    fail("Too heavy to carry");
  }
  for (const row of grown.values()) {
    const before = a.data.items.find((i) => i.id === row.id)!.quantity ?? 1;
    ctx.db.inventoryItem.id.update(row);
    recordLifecycleEvent(ctx, itemRef(row), "object.updated", cause, {
      quantity: row.quantity ?? 1,
      [reason]: (row.quantity ?? 1) - before,
    });
  }
  for (const container of inside) ctx.db.inventoryContainer.insert(container);
  created.forEach((row, n) => {
    ctx.db.inventoryItem.insert(row);
    if (again) {
      const pin = ctx.db.inventoryItemPin.itemId.find(row.id);
      if (pin)
        ctx.db.inventoryItemPin.itemId.update({ ...pin, source: itemSource });
      recordLifecycleEvent(ctx, itemRef(row), "object.updated", cause, {
        reason,
      });
      return;
    }
    commitPin(ctx, a.defs, row.id, itemSource);
    createRoll(ctx, {
      itemId: row.id,
      definitionId,
      level: level ?? 1,
      source: rollSource,
      event: `${sale}:${n}`,
      characterId: a.actor.id,
      quality,
      unique: provenance?.unique,
      makerId: provenance?.makerId,
      ordered: provenance?.ordered,
    });
    if (provenance?.unique) bindPickedUp(ctx, a.actor.id, row.id);
    else if (bound) bindBought(ctx, a.actor.id, row.id);
    recordLifecycleEvent(ctx, itemRef(row), "object.created", cause, {
      reason,
      quantity: row.quantity ?? 1,
    });
  });
  markShipFlightDirty(ctx, a.actor.shipId);
  return created[0]?.id ?? [...grown.keys()][0] ?? "";
}
const itemRef = (row: Item) => ({
  objectId: row.id,
  objectKind: "item" as const,
  definitionRef: row.definitionId,
  frameId: row.containerId,
});
/** A new pack is empty, and so is a new canister. */
export function storageOf(
  d: InventoryDefinition,
  item: Pick<Item, "id" | "characterId">,
  uuid: () => string,
): Container | undefined {
  if (!d.storage && !d.reservoir) return undefined;
  return {
    id: uuid(),
    characterId: item.characterId,
    parentItemId: item.id,
    kind: d.storage ? "grid" : "liquid",
    name: d.name,
    width: d.storage?.width ?? 0,
    height: d.storage?.height ?? 0,
    maxMassKg:
      d.storage?.maxMassKg ??
      d.reservoir!.capacityLitres *
        (LIQUID_DENSITY_KG_PER_LITRE[d.reservoir!.liquidType] ?? 1),
    carried: false,
    capacityLitres: d.reservoir?.capacityLitres ?? 0,
    amountLitres: 0,
    liquidType: d.reservoir?.liquidType ?? "",
    shipId: "",
    localX: 0,
    localY: 0,
  };
}
function noRoomReason(
  a: Access,
  items: Item[],
  containers: Container[],
  d: InventoryDefinition,
) {
  const mass = inventoryMass(
    { items, containers },
    a.defs.grid,
    LIQUID_DENSITY_KG_PER_LITRE,
  );
  const carried =
    mass.containerMass(a.pockets!.id) +
    items
      .filter((i) => i.equipmentSlot)
      .reduce((sum, i) => sum + mass.itemMass(i.id), 0);
  return carried + d.massKg > a.carryLimitKg
    ? "Too heavy to carry"
    : "No room in your bag";
}

export function chooseStationShip(
  ctx: Context,
  { stationId, shipId }: { stationId: string; shipId: string },
) {
  const actor = connectedActor(ctx);
  if (!stationId || shopPlace(ctx, actor)?.stationId !== stationId)
    fail("Visit this station first");
  const { id, saved, ships } = stationShips(ctx, actor, stationId);
  if (!ships.some((s) => s.id === shipId))
    fail("Choose one of your ships docked here");
  if (saved) ctx.db.stationDeliveryChoice.id.update({ id, shipId });
  else ctx.db.stationDeliveryChoice.insert({ id, shipId });
}
/** One answer per ship, restricted to this character's active, owned fleet.
 * A free powered bay takes precedence over a second full or idle one. */
export function droneBayAdvice(
  { db, sender }: Pick<ReadContext, "db" | "sender">,
  characterId: string,
) {
  return [...db.ship.by_owner.filter(sender)].flatMap(({ id }) => {
    const grant = db.gameShipAccess.shipId.find(id);
    if (grant?.characterId !== characterId || grant.lifecycle !== "active")
      return [];
    const states = new Set<string>();
    for (const device of devicesOf(db, id)) {
      const slot = droneSlotStatus(db, device);
      if (!slot) continue;
      if (slot !== "free") {
        states.add(slot);
        continue;
      }
      const grid = currentShipPower({ db }, id);
      if (!grid) states.add("check power");
      else if (
        !grid.corePowered ||
        (JSON.parse(grid.supplyJson)[device.mountId] ?? 0) < 1
      )
        states.add("needs power");
      else return [{ shipId: id, status: "powered" }];
    }
    const status = [
      "check power",
      "needs power",
      "switched off",
      "paused",
      "full",
    ].find((k) => states.has(k));
    return status ? [{ shipId: id, status }] : [];
  });
}

export function shopDelivery(
  ctx: Context,
  {
    shopId,
    definitionId,
    quantity,
  }: { shopId: string; definitionId: string; quantity: number },
) {
  const actor = connectedActor(ctx);
  const { place, shop } = servedAt(
    ctx,
    actor,
    shopId,
    definitionId || undefined,
  );
  if (
    isDroneItemId(definitionId) &&
    quantity === 1 &&
    shopOffers(shop).some((o) => o.definitionId === definitionId)
  ) {
    return JSON.stringify({ bays: droneBayAdvice(ctx, actor.id) });
  }
  if (
    quantity < 1 ||
    quantity > SHOP_BUY_LIMIT ||
    (definitionId
      ? !shopOffers(shop).some(
          (o) => o.definitionId === definitionId && o.freight,
        )
      : shopId !== FREIGHT_SHOP_ID)
  )
    fail("Choose goods for delivery");
  return JSON.stringify(
    deliveryOptions(ctx, actor, place.stationId, definitionId, quantity),
  );
}
export function buyShopItem(
  ctx: Context,
  args: Mutation & {
    shopId: string;
    definitionId: string;
    quality: string;
    quantity: number;
    expectedUnitPrice: bigint;
    expectedShipId?: string;
  },
) {
  const request = [
    args.shopId,
    args.definitionId,
    args.quality,
    args.quantity,
    args.expectedUnitPrice.toString(),
    ...(args.expectedShipId === undefined ? [] : [args.expectedShipId]),
  ];
  transaction(ctx, args, "shop-buy", request, (a) => {
    const operationId = `shop-buy:${args.operationId}`;
    const receipt = checkStationReceipt(
      ctx,
      a.actor.id,
      operationId,
      JSON.stringify(request),
    );
    if (receipt.replay) return;
    const { place, shop } = servedAt(
      ctx,
      a.actor,
      args.shopId,
      args.definitionId,
    );
    requireOpen(ctx, place, shop);
    if (shop.faction && !factionDeals(ctx, a.actor.id, shop.faction))
      fail(SHOP_REFUSAL_TEXT["at-war"]);
    requireShelves(ctx, place);
    const now = ctx.timestamp.microsSinceUnixEpoch;
    const currency = shopCurrency(shop);
    const { balance, earned } = moneyOf(ctx.db, a.actor.id, currency);
    const quote = quotePurchase({
      shop,
      definitionId: args.definitionId,
      quality: args.quality,
      quantity: args.quantity,
      expectedUnitPrice: args.expectedUnitPrice,
      shelf: shelfRow(ctx, place.stationId, shop.id, args),
      balance,
      earned,
      nowMicros: now,
    });
    if (!quote.ok) fail(shopRefusalText(shop, quote.reason));
    // Freight can be sold again, so it is never paid for in the money of a faction.
    if (shop.faction && quote.offer.freight) fail("This is not for sale yet");
    const cause = a.causationId ?? receipt.id;
    // Nothing that goes as freight can have a quality, so only `deliver` rolls.
    const itemId = quote.offer.freight
      ? deliverFreight(
          ctx,
          a.actor,
          place.stationId,
          quote.offer,
          args.quantity,
          cause,
          args.expectedShipId,
        )
      : deliver(
          ctx,
          a,
          quote.offer,
          args.quantity,
          `shop:${receipt.id}`,
          !!shop.faction,
        );
    // What goes to the freight counter does not come over this one.
    if (!quote.offer.freight)
      showPassing(ctx, a.actor, "take", args.definitionId);
    const paid = changeMoney(ctx, a.actor, {
      currency,
      delta: -quote.total,
      reason: "shop-buy",
      operationId,
      ref: itemId,
    });
    moveStock(ctx, place.stationId, {
      kind: "player-buy",
      actorId: a.actor.id,
      ref: receipt.id,
      moves: [
        {
          shop,
          offer: quote.offer,
          ware: quote.offer,
          change: -args.quantity,
        },
      ],
      // Chits go to the faction, not into the purse of the shops.
      spent: shop.faction ? 0n : quote.total,
    });
    writeStationReceipt(ctx, {
      id: receipt.id,
      actorId: a.actor.id,
      stationId: place.stationId,
      operationId,
      kind: "shop-buy",
      request: JSON.stringify(request),
      targetId: itemId,
      creditsDelta: shop.faction ? 0n : -quote.total,
      resultingRevision: paid.revision,
    });
    questEvent(ctx, a.actor.id, {
      kind: "buy",
      item: args.definitionId,
      count: args.quantity,
    });
  });
}

/** Worth of an item, or why it cannot be sold. */
export function resaleOf(
  ctx: Pick<ReadContext, "db">,
  a: {
    defs: Pick<Access["defs"], "find" | "pinSource">;
    data: Pick<Access["data"], "containers" | "items">;
  },
  item: Item,
):
  | { worth: bigint; source: string | undefined; quality: string }
  | { refusal: string } {
  if ((item.grade ?? 1) > 1)
    return {
      refusal: "Choose Use as G1 in your bag before selling better stock",
    };
  if (isTestCopy(ctx, item.id))
    return { refusal: "Free test items cannot be sold" };
  if (ctx.db.itemBinding?.itemId.find(item.id))
    return { refusal: "This item is bound to you, so no shop can buy it" };
  if (item.equipmentSlot) return { refusal: "Take it off first" };
  for (const own of a.data.containers.filter((c) => c.parentItemId === item.id))
    if (
      own.amountLitres > 0 ||
      a.data.items.some((i) => i.containerId === own.id)
    )
      return { refusal: "Empty it first" };
  const rollRow = ctx.db.itemRoll?.itemId.find(item.id);
  if (rowHasSilencer(rollRow, item))
    return { refusal: "Take the silencer off first" };
  const d = a.defs.find(item);
  const pinSource = a.defs.pinSource(item);
  const rollSource = rollRow?.source;
  const source =
    pinSource === CRAFTED_ITEM_SOURCE || rollSource === CRAFTED_ITEM_SOURCE
      ? CRAFTED_ITEM_SOURCE
      : pinSource;
  const roll = rollFromRow(rollRow, item);
  const worth =
    d &&
    resaleWorth(
      d,
      source,
      roll,
      source === CRAFTED_ITEM_SOURCE ? materialWorth(d) : undefined,
    );
  return worth === undefined
    ? { refusal: "Shops do not buy this" }
    : { worth, source, quality: roll?.quality ?? "common" };
}
export function sellShopItem(
  ctx: Context,
  args: Mutation & { shopId: string; itemId: string; expectedCredits: bigint },
) {
  const request = [args.shopId, args.itemId, args.expectedCredits.toString()];
  transaction(ctx, args, "shop-sell", request, (a) => {
    const operationId = `shop-sell:${args.operationId}`;
    const receipt = checkStationReceipt(
      ctx,
      a.actor.id,
      operationId,
      JSON.stringify(request),
    );
    if (receipt.replay) return;
    const { place, shop } = servedAt(ctx, a.actor, args.shopId);
    requireOpen(ctx, place, shop);
    const item = a.data.items.find((i) => i.id === args.itemId);
    if (!item || !a.carriedContainer(item.containerId))
      fail("You are not carrying that");
    const d = a.defs.item(item);
    if (!shopTakesBack(shop, d)) fail("This shop does not deal in that");
    const resale = resaleOf(ctx, a, item);
    if ("refusal" in resale) fail(resale.refusal);
    const quality = rollOf(ctx.db, item)?.quality ?? "common";
    const offer = shopOffers(shop).find(
      (o) => o.definitionId === d.id && o.quality === quality,
    );
    requireShelves(ctx, place);
    const now = ctx.timestamp.microsSinceUnixEpoch;
    const shelf = offer && {
      full: offer.full,
      swing: offer.swing,
      quantity: shelfNow(
        shelfRow(ctx, place.stationId, shop.id, offer),
        { shop, offer },
        now,
        SHOP_TERMS,
      ).quantity,
    };
    if (shelf && !takesMore(shelf.quantity, shelf.full, SHOP_TERMS))
      fail(SHOP_REFUSAL_TEXT.enough);
    const credits = payPrice(resale.worth, shelf, SHOP_TERMS);
    if (credits < args.expectedCredits || credits <= 0n)
      fail(SHOP_REFUSAL_TEXT["price-changed"]);
    if (shopPurse(ctx, place.stationId, now) < credits)
      fail(SHOP_REFUSAL_TEXT["no-purse"]);
    if (resale.source !== SHOP_ITEM_SOURCE)
      paySale(ctx, a.actor.id, d.name, credits);
    for (const own of a.data.containers.filter(
      (c) => c.parentItemId === item.id,
    ))
      ctx.db.inventoryContainer.id.delete(own.id);
    takeSold(
      ctx,
      item,
      { causationId: a.causationId ?? receipt.id, actorId: a.actor.id },
      { stationId: place.stationId, shop, shelf: !!offer },
    );
    markShipFlightDirty(ctx, a.actor.shipId);
    showPassing(ctx, a.actor, "give", d.id);

    moveStock(ctx, place.stationId, {
      kind: "player-sell",
      actorId: a.actor.id,
      ref: receipt.id,
      moves: [
        { shop, offer, ware: { definitionId: d.id, quality }, change: 1 },
      ],
      paid: credits,
    });
    const paid = changeMoney(ctx, a.actor, {
      currency: CREDITS,
      delta: credits,
      reason: "shop-sell",
      operationId,
      ref: item.id,
    });
    writeStationReceipt(ctx, {
      id: receipt.id,
      actorId: a.actor.id,
      stationId: place.stationId,
      operationId,
      kind: "shop-sell",
      request: JSON.stringify(request),
      targetId: item.id,
      creditsDelta: credits,
      resultingRevision: paid.revision,
    });
  });
}

/** Load goods that wait at the Freight exchange into a ship docked here. */
export function loadStationFreight(
  ctx: Context,
  args: { freightId: string; shipId: string; operationId: string },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender))
    fail("Enter the world first");
  const operationId = `freight-load:${args.operationId}`;
  const request = JSON.stringify([args.freightId, args.shipId]);
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  const { place, shop } = servedAt(ctx, actor, FREIGHT_SHOP_ID);
  requireOpen(ctx, place, shop);
  loadFreight(ctx, actor, place.stationId, args, receipt.id);
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId: place.stationId,
    operationId,
    kind: "freight-load",
    request,
    targetId: args.shipId,
    creditsDelta: 0n,
    resultingRevision: 0n,
  });
}

/** The operator, or a tester of the plan stations, who counts as staff. */
const isStaff = (ctx: Context) =>
  stationStaff(ctx.db, ctx.sender) ||
  (isShipOperator(ctx) && !ctx.db.stationTester.owner.find(ctx.sender));
/** The test place exists only on a private database, where everyone tests. */
const hasTestCredits = (
  ctx: Pick<ReadContext, "db" | "sender">,
  p: ShopPlace,
) => !p.visitor || stationStaff(ctx.db, ctx.sender);
/** Test money for a tester: fills the wallet up to a fixed amount, so asking
 * twice gives nothing more. Never open to ordinary players. */
export function claimTestAllowance(
  ctx: Context,
  args: { operationId: string },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender))
    fail("Enter the world first");
  const place = shopPlace(ctx, actor);
  if (!place) fail("There is no shop here");
  if (!hasTestCredits(ctx, place)) fail("Test credits are for testers");
  const operationId = `allowance:${args.operationId}`;
  const receipt = checkStationReceipt(ctx, actor.id, operationId, "allowance");
  if (receipt.replay) return;
  const has = moneyOf(ctx.db, actor.id, CREDITS).balance;
  if (has >= TEST_ALLOWANCE_CREDITS) fail("Your wallet is already full");
  const delta = TEST_ALLOWANCE_CREDITS - has;
  const wallet = changeMoney(ctx, actor, {
    currency: CREDITS,
    delta,
    reason: "test-allowance",
    operationId,
  });
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId: place.stationId,
    operationId,
    kind: "test-allowance",
    request: "allowance",
    targetId: actor.id,
    creditsDelta: delta,
    resultingRevision: wallet.revision,
  });
}
/** Shut a shop or open it again. */
export function setStationShopOpen(
  ctx: Context,
  args: { stationId: string; shopId: string; open: boolean },
) {
  if (!isStaff(ctx)) fail("Only station staff can do that");
  const shop = STATION_SHOPS.find((s) => s.id === args.shopId);
  if (!shop || args.stationId.length > 200) fail("Unknown shop");
  const shopKey = shopKeyOf(args.stationId, shop.id);
  const row = {
    shopKey,
    open: args.open,
    changedBy: ctx.sender.toHexString(),
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (ctx.db.stationShopState.shopKey.find(shopKey))
    ctx.db.stationShopState.shopKey.update(row);
  else ctx.db.stationShopState.insert(row);
  noteStationClosed(ctx, args.stationId);
}

/** For a test: let the next ship come at once. */
export function callStationDelivery(
  ctx: Context,
  args: { stationId: string; route: string },
) {
  if (!isStaff(ctx)) fail("Only station staff can do that");
  callDelivery(ctx, args.stationId, args.route, ctx.sender.toHexString());
}

function shopPlaceInView(ctx: Pick<ReadContext, "db" | "sender">) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const place = actor?.connected
    ? shopPlace(ctx, actor, stationRoomInView)
    : undefined;
  return place && actor ? { actor, place } : undefined;
}
// A display is in reach on its own too, so its shop and shelf are sent then.
export function shopsInView(ctx: Pick<ReadContext, "db" | "sender">) {
  const here = shopPlaceInView(ctx);
  if (!here) return undefined;
  const { place } = here;
  return {
    place,
    shops: STATION_SHOPS.filter((shop) => {
      if (shop.planId !== place.plan.id) return false;
      return (
        !place.visitor ||
        !!shopLayout(place, shop)?.rooms.includes(place.visitor.room)
      );
    }),
  };
}
/** The station whose shop the caller stands in, so a view about that shop costs nothing elsewhere. */
export const stationOfShopInView = (ctx: ReadContext, shopId: string) => {
  const here = shopPlaceInView(ctx);
  if (!here) return undefined;
  const { place } = here;
  const shop = stationShop(shopId, place.plan.id);
  return shop &&
    (!place.visitor ||
      !!shopLayout(place, shop)?.rooms.includes(place.visitor.room))
    ? place.stationId
    : undefined;
};
export function visibleStationShops(ctx: ReadContext) {
  const seen = shopsInView(ctx);
  return (seen?.shops ?? []).map((shop) => ({
    id: shopKeyOf(seen!.place.stationId, shop.id),
    stationId: seen!.place.stationId,
    planId: shop.planId,
    shopId: shop.id,
    open: !shutReason(ctx, seen!.place, shop),
    testCredits: hasTestCredits(ctx, seen!.place),
  }));
}
/** The shelves of a shop. A row for goods it no longer sells says nothing. */
function shelvesOf(ctx: ReadContext, stationId: string, shop: StationShop) {
  const sold = new Set(
    [...shopOffers(shop), ...wantedOffers(shop)].map(wareKey),
  );
  return [
    ...ctx.db.stationShopStock.by_shop.filter(shopKeyOf(stationId, shop.id)),
  ].filter((row) => sold.has(wareKey(row)));
}
export function visibleShopShelves(ctx: ReadContext) {
  const seen = shopsInView(ctx);
  return (seen?.shops ?? []).flatMap((shop) =>
    shelvesOf(ctx, seen!.place.stationId, shop).map((row) => ({
      id: row.id,
      shopId: shop.id,
      definitionId: row.definitionId,
      quality: row.quality,
      quantity: row.quantity,
      sinceMicros: row.sinceMicros,
    })),
  );
}
/** What the shops here can pay, while the player is at one of them. */
export function visibleStationPurse(ctx: ReadContext) {
  const seen = shopsInView(ctx);
  const row = seen?.shops.length
    ? ctx.db.stationEconomy.stationId.find(seen.place.stationId)
    : undefined;
  return row
    ? [
        {
          stationId: row.stationId,
          credits: row.purse,
          sinceMicros: row.purseMicros,
        },
      ]
    : [];
}
export function visibleStationDeliveries(ctx: ReadContext) {
  const seen = shopsInView(ctx);
  if (!seen?.shops.length) return [];
  const here = new Set(seen.shops.map((s) => s.id));
  const localLines = (json: string) =>
    JSON.stringify(parseCargo(json).filter(([shopId]) => here.has(shopId)));
  const bulletin = captainNews(ctx, seen.place.stationId);
  return deliveriesOf(ctx, seen.place.stationId).map(
    ({
      id,
      stationId,
      route,
      arrivesMicros,
      loaded,
      goods,
      short,
      robbedLast,
      lastRaid,
      previousRaid,
      funded,
    }) => ({
      lastRaid,
      previousRaid,
      funded,
      captainNews: bulletin.text,
      captainDueMicros: bulletin.due,
      brings: JSON.stringify(cargoKinds(seen.place.plan.id, goods)),
      id,
      stationId,
      route,
      arrivesMicros,
      loaded,
      goods: localLines(goods),
      short: short
        ? localLines(short)
        : !loaded && SUPPLY_ORIGINS.enabled
          ? "[]"
          : "",
      news:
        freighterNews(ctx.db, id, arrivesMicros) || (robbedLast ? "lost" : ""),
    }),
  );
}
export function visibleTradeNews(ctx: ReadContext) {
  const seen = shopsInView(ctx);
  if (!seen?.shops.length) return [];
  return [...ctx.db.stationTradeNews.iter()].flatMap((news) => {
    const host =
      news.stationId === seen.place.stationId
        ? undefined
        : ctx.db.stationPlanHost.stationId.find(news.stationId);
    return host && stationKnownTo(ctx.db, host, ctx.sender)
      ? [{ ...news, planId: host.planId, name: host.name }]
      : [];
  });
}
const EMPTY_CONTAINERS: Container[] = [];
export function ownResaleOffers(ctx: ReadContext) {
  const here = shopPlaceInView(ctx);
  if (!here) return [];
  const { actor, place } = here;
  const hasShop = STATION_SHOPS.some(
    (shop) =>
      shop.planId === place.plan.id &&
      (!place.visitor ||
        !!shopLayout(place, shop)?.rooms.includes(place.visitor.room)),
  );
  if (!hasShop) return [];
  const data = legacyInventorySnapshot(ctx, actor.id);
  if (!data.items.length) return [];
  const containerById = new Map<string, Container>();
  const childrenByParent = new Map<string, Container[]>();
  for (const c of data.containers) {
    containerById.set(c.id, c);
    if (c.parentItemId) {
      let list = childrenByParent.get(c.parentItemId);
      if (!list) childrenByParent.set(c.parentItemId, (list = []));
      list.push(c);
    }
  }
  const itemById = new Map<string, Item>();
  for (const item of data.items) itemById.set(item.id, item);
  const carriedCache = new Map<string, boolean>();
  const carriedContainer = (id: string, path: string[] = []): boolean => {
    if (!path.length) {
      const known = carriedCache.get(id);
      if (known !== undefined) return known;
    }
    if (path.length > 6 || path.includes(id)) return false;
    const container = containerById.get(id);
    if (!container) return false;
    const result = !container.parentItemId
      ? container.carried
      : (() => {
          const parent = itemById.get(container.parentItemId);
          return (
            !!parent &&
            (!!parent.equipmentSlot ||
              carriedContainer(parent.containerId, [...path, id]))
          );
        })();
    if (!path.length) carriedCache.set(id, result);
    return result;
  };
  let defs: ReturnType<typeof itemDefinitions> | undefined;
  const out: { itemId: string; credits: bigint }[] = [];
  for (const item of data.items) {
    if (
      item.equipmentSlot ||
      (item.grade ?? 1) > 1 ||
      !carriedContainer(item.containerId)
    )
      continue;
    defs ??= itemDefinitions(ctx);
    const d = defs.find(item);
    if (!d || !canHaveResaleWorth(d, defs.pinSource(item))) continue;
    const resale = resaleOf(
      ctx,
      {
        defs,
        data: {
          containers: childrenByParent.get(item.id) ?? EMPTY_CONTAINERS,
          items: data.items,
        },
      },
      item,
    );
    if ("worth" in resale) out.push({ itemId: item.id, credits: resale.worth });
  }
  return out;
}

/** Only an open counter within reach which actually trades in these goods. */
export function counterTakes(
  ctx: Context,
  characterId: string,
  containerId: string,
) {
  const actor = ctx.db.character.id.find(characterId),
    place = actor && shopPlace(ctx, actor);
  if (!place?.visitor) return false;
  const goods = [...ctx.db.inventoryItem.by_container.filter(containerId)];
  if (!goods.length) return false;
  const defs = itemDefinitions(ctx);
  return reachableShops(
    place,
    undefined,
    reachNow(ctx, characterId, "screen", Infinity) ?? -1,
  ).some(
    (shop) =>
      !shutReason(ctx, place, shop) &&
      goods.every((item) => shopTakesBack(shop, defs.item(item))),
  );
}
