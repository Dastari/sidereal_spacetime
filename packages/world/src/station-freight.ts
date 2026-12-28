import { crateDeposit } from "./clear-grid-crate";
import { spendItemUnit } from "./medkit-use";
import { workshopGrids } from "./workshop-grid";
import { stockId, stockGrade } from "@sidereal/content/material-stock";
/**
 * Goods too heavy to carry (#490). A bought ship part goes into a crate of the
 * buyer's own ship when that ship is docked here and has room; otherwise it is
 * written down as waiting at the Freight exchange, and becomes an item only
 * when it is loaded. Room and weight follow the cargo container rules.
 */
import {
  SenderError,
  type Infer,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import type { stationFreight } from "./station-shops-tables";
import { madeLevel } from "@sidereal/content/research";
import {
  validateCargoTransfer,
  type CargoTransferContainerState,
} from "@sidereal/sim/cargo-containers";
import { activeCharacterFor } from "./active-character";
import {
  buildContainerState,
  bumpContainerRevision,
  canAccessShipCargo,
  connectedActor,
  resolveContainerAccess,
} from "./cargo-containers";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { gridStorageOf } from "./grid-storage";
import { commitPin, itemDefinitions } from "./item-definitions";
import { characterLevel } from "./item-gear";
import { createRoll } from "./item-rolls";
import { deliveryMark } from "./stack-marks";
import { storageOf } from "./station-shops";
import { recordLifecycleEvent } from "./lifecycle";
import {
  CRAFTED_ITEM_SOURCE,
  SHOP_ITEM_SOURCE,
} from "@sidereal/sim/station-shops";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Character = ReturnType<typeof connectedActor>;
type Definitions = ReturnType<typeof itemDefinitions>;
type Freight = Infer<typeof stationFreight.rowType>;

/** Different goods one person may leave waiting, over all stations. */
export const FREIGHT_ROWS_MAX = 40;
export const FREIGHT_QUANTITY_MAX = 1000;
function fail(message: string): never {
  throw new SenderError(message);
}

/** Ships the station holds at a berth, with the collar out or in a bay. */
export const dockedShips = (ctx: Pick<ReadContext, "db">, stationId: string) =>
  [...ctx.db.stationBerthClaim.by_station.filter(stationId)]
    .filter((claim) => claim.phase === "docked")
    .map((claim) => claim.shipId)
    .sort();

/** How many units of a row at the Freight exchange were crafted (#1081, #2287). Other units may be mined or bought. */
export function craftedFreight(
  db: Pick<ReadContext["db"], "stationFreightOrigin">,
  { id, quantity }: Pick<Freight, "id" | "quantity">,
): number {
  const origin = db.stationFreightOrigin?.freightId.find(id);
  return origin?.source === CRAFTED_ITEM_SOURCE
    ? Math.min(origin.crafted || quantity, quantity)
    : 0;
}
const salvagedFreight = (db: ReadContext["db"], id: string) =>
  db.stationFreightOrigin?.freightId.find(id)?.salvaged ?? 0;
function noteFreightOrigins(
  { db }: Pick<Context, "db">,
  freightId: string,
  crafted: number,
  salvaged: number,
) {
  if (!db.stationFreightOrigin) return;
  const row = {
      freightId,
      source: crafted ? CRAFTED_ITEM_SOURCE : "salvage",
      crafted,
      salvaged,
    },
    old = db.stationFreightOrigin.freightId.find(freightId);
  if (!crafted && !salvaged) {
    if (old) db.stationFreightOrigin.freightId.delete(freightId);
  } else if (old) db.stationFreightOrigin.freightId.update(row);
  else db.stationFreightOrigin.insert(row);
}
/** Load crafted, salvaged and bought units with their own pins. */
const freightLots = (db: ReadContext["db"], row: Freight) => {
  const crafted = craftedFreight(db, row),
    salvaged = salvagedFreight(db, row.id);
  return [
    { source: CRAFTED_ITEM_SOURCE, quantity: crafted },
    { source: "salvage", quantity: salvaged },
    { source: SHOP_ITEM_SOURCE, quantity: row.quantity - crafted - salvaged },
  ].filter((lot) => lot.quantity > 0);
};

/** Put up to `quantity` units into the crates on the cargo grid of a ship (#1241). Returns how many
 * found room; each unit or stack goes whole into one crate. */
function loadShip(
  ctx: Context,
  actor: Character,
  defs: Definitions,
  shipId: string,
  definitionId: string,
  quantity: number,
  causationId: string,
  itemSource: string = SHOP_ITEM_SOURCE,
  grade = 1,
  preview = false,
  workshop?: readonly ReturnType<typeof resolveContainerAccess>[],
): number {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const d = defs.preview(definitionId);
  const maxStack = d.maxStack ?? 1;
  const crates = (workshop ?? gridStorageOf(ctx.db, shipId))
    .map(({ container }) => container)
    .filter(
      (c) =>
        c.maxMassKg >= d.massKg &&
        c.width * c.height >= d.width * d.height &&
        !ctx.db.inventoryContainerSlotPolicy.containerId.find(c.id),
    )
    // The smallest that takes it, so the big one stays free.
    .sort((a, b) => a.maxMassKg - b.maxMassKg || (a.id < b.id ? -1 : 1))
    .map((c) => {
      const access =
        workshop?.find((a) => a.container.id === c.id) ??
        resolveContainerAccess(ctx, actor, c.id, now);
      const state = buildContainerState(ctx, defs, access);
      // At the exchange even ordinary materials go back under their own
      // pin. Joining a partial stack with a different origin loses that fact.
      const items =
        workshop || maxStack === 1
          ? state.items
          : state.items.map((item) =>
              item.definitionId === definitionId &&
              ctx.db.inventoryItemPin.itemId.find(item.id)?.source !==
                itemSource
                ? { ...item, mark: "different freight origin" }
                : item,
            );
      return { access, state: { ...state, items }, used: false };
    });
  let left = quantity;
  while (left > 0) {
    const id = preview ? "preview:" + left : ctx.newUuidV4().toString();
    if (ctx.db.inventoryItem.id.find(id)) fail("Item identity conflict");
    const units = Math.min(left, maxStack);
    const dock: CargoTransferContainerState = {
      id: "freight",
      kind: "grid",
      width: d.width,
      height: d.height,
      maxMassKg: Infinity,
      items: [
        {
          id,
          definitionId,
          x: 0,
          y: 0,
          rotated: false,
          quantity: units,
          grade,
          width: d.width,
          height: d.height,
          unitMassKg: d.massKg,
          nestedMassKg: 0,
          mark: deliveryMark(definitionId, itemSource),
          maxStack,
        },
      ],
    };
    let plan: ReturnType<typeof validateCargoTransfer> | undefined;
    const crate = crates.find(({ state }) => {
      plan = validateCargoTransfer({
        itemId: id,
        quantity: units,
        source: dock,
        destination: state,
      });
      return plan.ok;
    });
    if (!crate || !plan?.ok) break;
    const containerId = crate.access.container.id;
    const cause = { causationId, actorId: actor.id };
    const mentioned = (objectId: string) => ({
      objectId,
      objectKind: "item" as const,
      definitionRef: definitionId,
      frameId: containerId,
    });
    if (plan.mode === "move") {
      if (!preview) {
        defs.stage(id, definitionId);
        ctx.db.inventoryItem.insert({
          id,
          characterId: "",
          definitionId,
          containerId,
          equipmentSlot: "",
          ...plan.placement!,
          quantity: units,
          grade,
        });
        commitPin(ctx, defs, id, itemSource);
        // What a machine made and its owner left lying (#1436): it gets here what the bag would have given.
        if (itemSource === CRAFTED_ITEM_SOURCE) {
          const inside = storageOf(d, { id, characterId: "" }, () =>
            ctx.newUuidV4().toString(),
          );
          if (inside) ctx.db.inventoryContainer.insert({ ...inside, shipId });
          createRoll(ctx, {
            itemId: id,
            definitionId,
            level: madeLevel(characterLevel(ctx, actor.id)),
            source: "crafted",
            event: `made:${id}`,
            characterId: actor.id,
            makerId: actor.id,
          });
        }
        ctx.db.inventoryItemMembership.insert({
          itemId: id,
          revision: 1n,
          containerId,
          rootContainerId: containerId,
          rootCharacterId: "",
        });
        recordLifecycleEvent(ctx, mentioned(id), "object.created", cause, {
          reason: workshop
            ? "workshop"
            : itemSource === SHOP_ITEM_SOURCE
              ? "bought"
              : "freight-load",
          quantity: units,
          grade,
        });
      }
      crate.state = {
        ...crate.state,
        items: [
          ...crate.state.items,
          { ...dock.items[0]!, ...plan.placement! },
        ],
      };
    } else {
      // Onto a stack of the same that has room for all of these.
      const targetId = plan.mergeTargetItemId!;
      const total = plan.destinationQuantity!;
      if (!preview) {
        const target = ctx.db.inventoryItem.id.find(targetId)!;
        ctx.db.inventoryItem.id.update({ ...target, quantity: total });
        if (itemSource === CRAFTED_ITEM_SOURCE) {
          const pin = ctx.db.inventoryItemPin.itemId.find(target.id);
          if (pin && pin.source !== CRAFTED_ITEM_SOURCE) {
            ctx.db.inventoryItemPin.itemId.update({
              ...pin,
              source: CRAFTED_ITEM_SOURCE,
            });
          }
        }
        recordLifecycleEvent(
          ctx,
          mentioned(target.id),
          "object.updated",
          cause,
          {
            quantity: total,
            ...(workshop
              ? { made: units }
              : itemSource === SHOP_ITEM_SOURCE
                ? { bought: units }
                : { loaded: units }),
          },
        );
      }
      crate.state = {
        ...crate.state,
        items: crate.state.items.map((item) =>
          item.id === targetId ? { ...item, quantity: total } : item,
        ),
      };
    }
    crate.used = true;
    left -= units;
  }
  if (preview) return quantity - left;
  const bumped = new Set<string>();
  for (const crate of crates)
    if (crate.used) bumpContainerRevision(ctx, crate.access, now, bumped);
  if (left < quantity && !workshop) markShipFlightDirty(ctx, shipId);
  return quantity - left;
}

/** The workshop uses the same packing, provenance and capacity checks as the
 * Freight exchange. Only the owner's validated grids may be destinations. */
export function packWorkshopOutput(
  ctx: Context,
  actor: Character,
  stationId: string,
  goods: string,
  quantity: number,
  causationId: string,
) {
  const defs = itemDefinitions(ctx);
  let left = quantity;
  for (const [shipId, crates] of workshopGrids(ctx, actor, stationId)) {
    if (!left) break;
    const loaded = loadShip(
      ctx,
      actor,
      defs,
      shipId,
      stockId(goods),
      left,
      causationId,
      CRAFTED_ITEM_SOURCE,
      stockGrade(goods),
      false,
      crates,
    );
    if (
      loaded &&
      (shipId !== stationId || ctx.db.gameShipAccess.shipId.find(stationId))
    )
      markShipFlightDirty(ctx, shipId);
    left -= loaded;
  }
  return quantity - left;
}

/** A berth claim alone (including a queue position) gives no right to the hold. */
export function stationShips(
  ctx: Context,
  actor: Character,
  stationId: string,
) {
  const ships = dockedShips(ctx, stationId).flatMap((id) => {
    const ship = ctx.db.ship.id.find(id);
    const access = ctx.db.gameShipAccess.shipId.find(id);
    return ship?.owner.isEqual(actor.owner) &&
      access?.characterId === actor.id &&
      access.lifecycle === "active"
      ? [{ id, name: ship.name }]
      : [];
  });
  const id = JSON.stringify([actor.id, stationId]);
  const saved = ctx.db.stationDeliveryChoice.id.find(id);
  const came = ctx.db.stationVisit.characterId.find(actor.id)?.returnShipId;
  const selectedShipId =
    ships.find((s) => s.id === saved?.shipId)?.id ??
    ships.find((s) => s.id === came)?.id ??
    ships[0]?.id ??
    "";
  return { id, saved, ships, selectedShipId };
}

export function deliveryOptions(
  ctx: Context,
  actor: Character,
  stationId: string,
  definitionId: string,
  quantity: number,
) {
  const { ships, selectedShipId } = stationShips(ctx, actor, stationId);
  const defs = itemDefinitions(ctx);
  if (!definitionId) {
    // At the exchange the loader may stop after one stack. Ask the same
    // planner about the first stack of each of this actor's waiting rows.
    const waiting = [
      ...ctx.db.stationFreight.by_character.filter(actor.id),
    ].filter((row) => row.stationId === stationId);
    const options = ships.map((ship) => ({
      ...ship,
      crates: gridStorageOf(ctx.db, ship.id).flatMap((entry, i) => {
        const deposit = crateDeposit(ctx, entry, defs, i);
        return deposit ? [deposit.quote] : [];
      }),
      loadable: waiting
        .filter((row) =>
          freightLots(ctx.db, row).some(
            ({ source, quantity }) =>
              loadShip(
                ctx,
                actor,
                defs,
                ship.id,
                row.definitionId,
                Math.min(
                  quantity,
                  defs.preview(row.definitionId).maxStack ?? 1,
                ),
                "",
                source,
                row.grade ?? 1,
                true,
              ) > 0,
          ),
        )
        .map((row) => row.id),
    }));
    return deliveryList(stationId, options, selectedShipId, (id) =>
      waiting.length
        ? !!options.find((ship) => ship.id === id)?.loadable.length
        : gridStorageOf(ctx.db, id).length > 0,
    );
  }
  return deliveryList(
    stationId,
    ships,
    selectedShipId,
    (id) =>
      loadShip(
        ctx,
        actor,
        defs,
        id,
        definitionId,
        quantity,
        "",
        SHOP_ITEM_SOURCE,
        1,
        true,
      ) === quantity,
  );
}

/** The marked ship can be full. Keep it in the list, and quote freight separately. */
export function deliveryList(
  stationId: string,
  ships: { id: string; name: string }[],
  chosenShipId: string,
  fits: (id: string) => boolean,
) {
  const options = ships.map((ship) => ({ ...ship, full: !fits(ship.id) }));
  return {
    stationId,
    ships: options,
    chosenShipId,
    selectedShipId: options.some((s) => s.id === chosenShipId && !s.full)
      ? chosenShipId
      : "",
  };
}

export function deliverFreight(
  ctx: Context,
  actor: Character,
  stationId: string,
  { definitionId, quality }: { definitionId: string; quality: string },
  quantity: number,
  causationId: string,
  expectedShipId: string | undefined,
): string {
  const { selectedShipId } = deliveryOptions(
    ctx,
    actor,
    stationId,
    definitionId,
    quantity,
  );
  if (expectedShipId !== selectedShipId)
    fail("Delivery changed. Check the destination before buying.");
  if (!selectedShipId) {
    keepFreight(ctx, actor, stationId, definitionId, quality, quantity);
    return "freight";
  }
  if (
    loadShip(
      ctx,
      actor,
      itemDefinitions(ctx),
      selectedShipId,
      definitionId,
      quantity,
      causationId,
    ) !== quantity
  )
    fail("No room for the whole order");
  return selectedShipId;
}

/** Write goods down as waiting at the Freight exchange. */
export function keepFreight(
  ctx: Context,
  actor: Character,
  stationId: string,
  definitionId: string,
  quality: string,
  left: number,
  /** What is taken out of a ship always finds a place: it is no reason to refuse the work. */
  most = FREIGHT_QUANTITY_MAX,
  /** Units of these that were crafted. They stay so, and the others do not become it (#1081, #2287). */
  crafted = 0,
  grade = 1,
  salvaged = 0,
) {
  const mine = [...ctx.db.stationFreight.by_character.filter(actor.id)];
  const same = mine.find(
    (row) =>
      row.stationId === stationId &&
      row.definitionId === definitionId &&
      row.quality === quality &&
      (row.grade ?? 1) === grade,
  );
  if ((same?.quantity ?? 0) + left > most)
    fail("Collect what waits at the Freight exchange first");
  const id =
    same?.id ??
    JSON.stringify([
      actor.id,
      stationId,
      definitionId,
      quality,
      ...(grade === 1 ? [] : [grade]),
    ]);
  const made = same ? craftedFreight(ctx.db, same) : 0;
  if (same)
    ctx.db.stationFreight.id.update({
      ...same,
      quantity: same.quantity + left,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  else {
    if (mine.length >= FREIGHT_ROWS_MAX && most !== Infinity)
      fail("Collect what waits at the Freight exchange first");
    ctx.db.stationFreight.insert({
      id,
      characterId: actor.id,
      stationId,
      definitionId,
      quality,
      quantity: left,
      grade,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  }
  noteFreightOrigins(
    ctx,
    id,
    made + Math.min(crafted, left),
    salvagedFreight(ctx.db, id) + salvaged,
  );
}
/** Use up goods that wait there, as the caller has counted them in `freightRow`. Returns how many of
 * them were crafted. */
export function takeFreight(
  ctx: Context,
  row: Freight,
  quantity: number,
  /** Bought units go first, unless the caller wants others. */
  crafted?: number,
  salvaged?: number,
): number {
  if (quantity > row.quantity) fail("There are not that many waiting");
  const made = craftedFreight(ctx.db, row),
    taken = crafted ?? Math.max(0, quantity - (row.quantity - made));
  const found = salvagedFreight(ctx.db, row.id),
    bought = row.quantity - made - found,
    recovered = salvaged ?? Math.max(0, quantity - taken - bought);
  if (
    taken > made ||
    recovered > found ||
    taken + recovered > quantity ||
    quantity - taken - recovered > bought
  )
    fail("There are not that many waiting");
  if (quantity === row.quantity) ctx.db.stationFreight.id.delete(row.id);
  else
    ctx.db.stationFreight.id.update({
      ...row,
      quantity: row.quantity - quantity,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  noteFreightOrigins(ctx, row.id, made - taken, found - recovered);
  return taken;
}
export const freightRow = (
  ctx: Pick<ReadContext, "db">,
  characterId: string,
  stationId: string,
  definitionId: string,
  quality: string,
) =>
  ctx.db.stationFreight.id.find(
    JSON.stringify([
      characterId,
      stationId,
      stockId(definitionId),
      quality,
      ...(stockGrade(definitionId) === 1 ? [] : [stockGrade(definitionId)]),
    ]),
  );

/** Exchange the entire selected crate's contents for waiting quantities. Check
 * every lot and both Freight limits before touching any item. */
export function storeFreight(
  ctx: Context,
  actor: Character,
  args: {
    stationId: string;
    shipId: string;
    crateId: string;
    expectedRevision: bigint;
  },
  causationId: string,
) {
  const { db } = ctx,
    { stationId, shipId, crateId, expectedRevision } = args;
  if (!stationShips(ctx, actor, stationId).ships.some((s) => s.id === shipId))
    fail("Dock your ship at this station first");
  const entry = gridStorageOf(db, shipId).find((g) => g.crate.id === crateId);
  if (!entry) fail("Check the crate on your cargo grid");
  const access = resolveContainerAccess(
    ctx,
    actor,
    crateId,
    ctx.timestamp.microsSinceUnixEpoch,
  );
  const deposit = crateDeposit(ctx, entry, itemDefinitions(ctx), 0);
  if (!deposit || access.revision !== expectedRevision)
    fail("The crate changed. Check its contents again.");
  if (deposit.quote.blocked) fail(deposit.quote.blocked);
  let count = [...db.stationFreight.by_character.filter(actor.id)].length;
  for (const lot of deposit.quote.goods) {
    const row = freightRow(ctx, actor.id, stationId, lot.key, "common");
    if (
      (row?.quantity ?? 0) + lot.quantity > FREIGHT_QUANTITY_MAX ||
      (!row && ++count > FREIGHT_ROWS_MAX)
    )
      fail("Collect what waits at the Freight exchange first");
  }
  for (const lot of deposit.quote.goods)
    keepFreight(
      ctx,
      actor,
      stationId,
      stockId(lot.key),
      "common",
      lot.quantity,
      FREIGHT_QUANTITY_MAX,
      lot.crafted,
      stockGrade(lot.key),
      lot.salvaged,
    );
  for (const item of deposit.items) {
    db.inventoryItemMembership.itemId.delete(item.id);
    spendItemUnit(
      ctx,
      item,
      { actorId: actor.id, causationId },
      "freight-store",
      item.quantity,
    );
  }
  markShipFlightDirty(ctx, shipId);
  return bumpContainerRevision(
    ctx,
    access,
    ctx.timestamp.microsSinceUnixEpoch,
    new Set(),
  );
}

/** Load waiting goods into a docked ship: as many as find room, at least one.
 * The caller has checked that the actor stands at the Freight exchange. */
export function loadFreight(
  ctx: Context,
  actor: Character,
  stationId: string,
  args: { freightId: string; shipId: string },
  causationId: string,
): { row: Freight; loaded: number } {
  const row = ctx.db.stationFreight.id.find(args.freightId);
  if (!row || row.characterId !== actor.id || row.stationId !== stationId)
    fail("Nothing of yours waits here under that number");
  if (
    !dockedShips(ctx, stationId).includes(args.shipId) ||
    !canAccessShipCargo(
      ctx,
      args.shipId,
      actor,
      ctx.timestamp.microsSinceUnixEpoch,
    )
  )
    fail("Dock your ship at this station first");
  let loaded = 0,
    crafted = 0,
    salvaged = 0;
  for (const { source, quantity } of freightLots(ctx.db, row)) {
    const units = loadShip(
      ctx,
      actor,
      itemDefinitions(ctx),
      args.shipId,
      row.definitionId,
      quantity,
      causationId,
      source,
      row.grade ?? 1,
    );
    loaded += units;
    if (source === CRAFTED_ITEM_SOURCE) crafted += units;
    if (source === "salvage") salvaged += units;
  }
  if (!loaded)
    fail("No container on the cargo grid of that ship has room for this");
  takeFreight(ctx, row, loaded, crafted, salvaged);
  return { row, loaded };
}

export function ownStationFreight(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  return [...ctx.db.stationFreight.by_character.filter(actor.id)].map(
    ({ id, stationId, definitionId, quality, quantity, grade }) => ({
      grade: grade ?? 1,
      id,
      stationId,
      definitionId,
      quality,
      quantity,
    }),
  );
}
