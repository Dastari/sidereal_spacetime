import { keepFreight } from "./station-freight";
import { deleteEmptySalvageContainer } from "./salvage";
import { BATTLE_MARKS } from "@sidereal/content/battle-marks";
import { fittedExtinguisher } from "@sidereal/sim/ship-fire";
import { noteShot } from "./ship-shots-told";
import { REPAIRS } from "@sidereal/content/industry-core";
/**
 * The yard buys small and large ships back (#1036). Its owner asks at the counter, with nobody and
 * nothing left aboard; the yard takes the ship apart, its metal and whole parts go on the shelves, and
 * the money comes out of the purse that all shops of the station share.
 */
import { SenderError } from "spacetimedb/server";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { CREDITS } from "@sidereal/content/currencies";
import { shipCover } from "@sidereal/content/ship-covers";
import { addBill } from "@sidereal/content/ship-materials";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import { shipLeftovers } from "@sidereal/sim/ship-build-contents";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import { vesselPieces } from "@sidereal/sim/vessel-edit";
import {
  CRAFTED_ITEM_SOURCE,
  SHOP_REFUSAL_TEXT,
} from "@sidereal/sim/station-shops";
import { usedShip, yardIntake } from "@sidereal/sim/station-yard";
import { activeCharacterFor } from "./active-character";
import { readOrigins } from "./goods-origin";
import { connectedActor } from "./cargo-containers";
import { forgetMoments, shipRows, takeRows } from "./developer-rows";
import { shipsDockedTo } from "./eva-docking";
import { LINE_ABOARD } from "./factory-floor-space";
import { isShipLockedInTransit } from "./gate-hold";
import { containerName, otherStorageOf, roomOfContainer } from "./grid-storage";
import type world from "./index";
import { ammoBoxes, removeItem } from "./ship-ammo-stores";
import { contentsOf, keepFromShip, madeAboard } from "./ship-build";
import { shipPrefabBinding } from "./ship-logic";
import { berthClaimOf } from "./station-berths";
import { giveUpHangar } from "./station-docking";
import { moveStock, shopPurse, stockedShelves } from "./station-economy";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import {
  requireOpen,
  requireShelves,
  servedAt,
  stationOfShopInView,
  type ReadContext,
} from "./station-shops";
import { ALL_HANGARS, stationPeople } from "./station-visit";
import { changeMoney } from "./wallet";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ReadContext, "db">;
type Actor = ReturnType<typeof connectedActor>;

function fail(message: string): never {
  throw new SenderError(message);
}

/** The ships of this character that lie at a berth of this station. */
function ownShipsAt({ db }: Reader, actor: Actor, stationId: string) {
  return [...db.gameShipAccess.by_owner.filter(actor.owner)]
    .filter(
      ({ shipId, characterId, lifecycle }) =>
        characterId === actor.id &&
        lifecycle === "active" &&
        !!db.ship.id.find(shipId)?.owner.isEqual(actor.owner) &&
        berthClaimOf(db, shipId)?.stationId === stationId &&
        berthClaimOf(db, shipId)?.phase === "docked",
    )
    .map(({ shipId }) => shipId)
    .sort();
}

/** What lies in the holds and lockers and on the floor: "3 things in Weapon locker (Armory)". */
function leftAboard({ db }: Reader, shipId: string): string[] {
  // Rounds in guns and magazines go to the Freight exchange.
  const rounds = new Set(ammoBoxes(db, shipId).values());
  const waiting = new Set(
    [...db.salvageContainer.by_ship.filter(shipId)]
      .filter((p) => p.id.startsWith("floor:"))
      .map((p) => p.containerId),
  );
  const boxes = new Map(
    [
      ...[...db.inventoryContainer.by_ship.filter(shipId)].filter(
        // What somebody wears or carries can still name the ship they were on before.
        ({ carried, parentItemId }) => !carried && !parentItemId,
      ),
      ...otherStorageOf(db, shipId),
    ].map((box) => [box.id, box]),
  );
  return [...boxes.values()]
    .flatMap((box) => {
      if (rounds.has(box.id) || waiting.has(box.id)) return [];
      const socket = db.inventoryContainerScope.containerId.find(
        box.id,
      )?.placedObjectId;
      const things = [...db.inventoryItem.by_container.filter(box.id)].reduce(
        (sum, item) =>
          fittedExtinguisher(socket, item.definitionId)
            ? sum
            : sum + (item.quantity ?? 1),
        0,
      );
      if (!things && !(box.amountLitres > 0)) return [];
      const room = roomOfContainer(db, shipId, box);
      return [
        `${things ? `${things.toLocaleString("en-US")} ${things === 1 ? "thing" : "things"}` : "liquid"} ${box.name ? `in ${containerName(db, box)}` : "on the floor"}${room ? ` (${room})` : ""}`,
      ];
    })
    .sort();
}

/** Why the yard does not take this ship of theirs now. Undefined: it does. */
function saleProblem(
  ctx: Reader,
  actor: Actor,
  stationId: string,
  shipId: string,
): string | undefined {
  const { db } = ctx,
    here = ownShipsAt(ctx, actor, stationId);
  if (!here.includes(shipId))
    return "Only your own ship at a berth of this station can be sold";
  if (db.shipIssue?.shipId.find(shipId))
    return "It was given to you for free, so the yard does not buy it";
  // Not the last one, and nobody is left on a station with no ship to leave in.
  if (here.length < 2)
    return "Another ship of yours has to lie at this station, or you could not leave";
  if (
    [...db.character.by_ship.filter(shipId)].length ||
    [...db.constructionLocation.by_instance.filter(shipId)].length ||
    db.station.shipId.find(shipId)?.occupantId ||
    [...db.evaBody.by_anchor.filter(shipId)].length ||
    [...db.evaAirlockCycle.by_ship.filter(shipId)].length ||
    [...db.constructionPassengerVisit.by_ship.filter(shipId)].length
  )
    return "Somebody is still aboard";
  for (const { visit } of stationPeople(
    ctx as ReadContext,
    stationId,
    ALL_HANGARS,
  ))
    if (visit.returnShipId === shipId && visit.characterId !== actor.id)
      return "Somebody who came with it is still on the station";
  if (db.shipBuildQueue?.shipId.find(shipId))
    return "Drones are at work on it. Wait, or stop them first";
  if ([...db.factoryLine.by_instance.filter(shipId)].length)
    return LINE_ABOARD[0]!.toUpperCase() + LINE_ABOARD.slice(1);
  if (
    shipsDockedTo(db, shipId) ||
    db.shipTow?.shipId.find(shipId) ||
    isShipLockedInTransit(db, shipId)
  )
    return "It is tied to something else. Free it first";
  const left = leftAboard(ctx, shipId);
  if (left.length)
    return `Take your things out first. Still aboard: ${left.slice(0, 4).join(", ")}${left.length > 4 ? ` and ${left.length - 4} more places` : ""}`;
  return undefined;
}

/** A vessel as the yard counts it: its design, and what its material and whole parts are worth. */
export function used({ db }: Reader, shipId: string) {
  const binding = shipPrefabBinding(db, shipId);
  if (!binding) return;
  const voxels = [...db.shipVoxelDamage.by_ship.filter(shipId)];
  const components = [...db.shipComponentDamage.by_ship.filter(shipId)];
  let paneGlass = 0;
  for (const row of db.surfaceDamage?.by_ship.filter(shipId) ?? [])
    paneGlass += row.panes.length * BATTLE_MARKS.glass;
  return {
    binding,
    damaged: !!(voxels.length || components.length || paneGlass),
    ship: usedShip(
      binding.doc,
      binding.catalog,
      { voxels, components, paneGlass },
      [...db.shipCargoContainer.by_ship.filter(shipId)].flatMap(
        ({ sizeClass }) => cargoContainerSpec(sizeClass)?.sizeClass ?? [],
      ),
      REPAIRS,
    ),
  };
}

/** The player's ships at this station, for the counter of the yard: what each is worth to it, or why
 * it does not take it. */
export function ownYardOffers(ctx: ReadContext) {
  const stationId = stationOfShopInView(ctx, SHIP_BUILD_SHOP_ID),
    actor = stationId && activeCharacterFor(ctx.db, ctx.sender);
  if (!stationId || !actor) return [];
  return ownShipsAt(ctx, actor, stationId).flatMap((shipId) => {
    const its = used(ctx, shipId);
    return its
      ? [
          {
            shipId,
            name: ctx.db.ship.id.find(shipId)!.name,
            berthId: berthClaimOf(ctx.db, shipId)!.berthId,
            // Nothing for a free one, however many others lie here.
            credits: ctx.db.shipIssue?.shipId.find(shipId)
              ? 0n
              : BigInt(its.ship.credits),
            damaged: its.damaged,
            crates: [...ctx.db.shipCargoContainer.by_ship.filter(shipId)]
              .length,
            refusal: saleProblem(ctx, actor, stationId, shipId) ?? "",
          },
        ]
      : [];
  });
}

export function sellShipToYard(
  ctx: Context,
  args: {
    shipId: string;
    /** What the player saw. */
    expectedCredits: bigint;
    operationId: string;
  },
) {
  const { db } = ctx,
    { shipId, expectedCredits } = args,
    actor = connectedActor(ctx);
  const operationId = `ship-sell:${args.operationId}`;
  const request = JSON.stringify([shipId, expectedCredits.toString()]);
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  const { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID),
    { stationId } = place;
  requireOpen(ctx, place, shop);
  requireShelves(ctx, place);
  const problem = saleProblem(ctx, actor, stationId, shipId);
  if (problem) fail(problem);
  const its = used(ctx, shipId);
  if (!its) fail("The yard cannot take this ship apart");
  const { binding, ship } = its;
  // As much as the shops have: the player saw the sum before they agreed.
  const worth = BigInt(ship.credits),
    purse = shopPurse(ctx, stationId, ctx.timestamp.microsSinceUnixEpoch),
    credits = worth < purse ? worth : purse;
  if (credits < expectedCredits) fail(SHOP_REFUSAL_TEXT["price-changed"]);
  if (credits < 1n) fail(SHOP_REFUSAL_TEXT["no-purse"]);

  // Only plain, unbound parcels can be staged. Like rounds, they
  // follow the seller to this station's exchange, exactly once.
  for (const pile of [...db.salvageContainer.by_ship.filter(shipId)]) {
    if (!pile.id.startsWith("floor:")) continue;
    for (const item of [
      ...db.inventoryItem.by_container.filter(pile.containerId),
    ]) {
      const quantity = item.quantity ?? 1;
      const made =
        db.inventoryItemPin.itemId.find(item.id)?.source ===
        CRAFTED_ITEM_SOURCE;
      keepFreight(
        ctx,
        actor,
        stationId,
        item.definitionId,
        "common",
        quantity,
        Infinity,
        made ? quantity : 0,
        item.grade ?? 1,
      );
      removeItem(ctx, item.id);
    }
    db.salvageIntake.salvageId.delete(pile.id);
    deleteEmptySalvageContainer(ctx, pile.id);
  }
  const { goods, crafted } = ownGoodsOn(ctx, shipId, binding);
  keepFromShip(ctx, actor, stationId, goods, crafted);

  leaveFor(
    ctx,
    actor,
    shipId,
    ownShipsAt(ctx, actor, stationId).find((id) => id !== shipId)!,
  );
  giveUpHangar(ctx, shipId);
  const { rows } = shipRows(ctx, shipId);
  forgetMoments(ctx, shipId);
  takeRows(ctx, `ship-sell:${shipId}`, rows);
  wipeMounts(ctx, shipId, binding);

  moveStock(ctx, stationId, {
    kind: "ship-sell",
    actorId: actor.id,
    ref: receipt.id,
    moves: yardIntake(ship, stockedShelves(ctx, stationId, place.plan.id)).map(
      ({ definitionId, units, shelf }) => ({
        ...{ shop: shelf?.shop ?? shop, offer: shelf?.offer, change: units },
        ware: { definitionId, quality: "common" },
      }),
    ),
    paid: credits,
  });
  const paid = changeMoney(ctx, actor, {
    currency: CREDITS,
    delta: credits,
    reason: "ship-sell",
    operationId,
    ref: shipId,
  });
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId,
    operationId,
    kind: "ship-sell",
    request,
    targetId: shipId,
    creditsDelta: credits,
    resultingRevision: paid.revision,
  });
}

/** What is kept about the guns of a vessel that is gone. */
export function wipeMounts(
  { db }: Context,
  shipId: string,
  { doc }: NonNullable<ReturnType<typeof used>>["binding"],
) {
  for (const { id } of doc.mounts) {
    const slot = mountSlotKey(shipId, id);
    db.shipReserve.key.delete(slot);
    db.shipWeaponCycle.key.delete(slot);
    noteShot(db, slot);
    db.shipWeaponCharge.key.delete(`${shipId}/${id}`);
    for (const { key } of [...db.shipAmmoSpent.by_slot.filter(slot)])
      db.shipAmmoSpent.key.delete(key);
  }
}

/** What the yard does not pay for because it is not of the ship: it waits at the Freight exchange. That
 * is what lies in the guns, magazines and drone bays, covers, the material of lines that the owner laid,
 * and parts they put on a mount frame. Only fuel and charge go along. */
export function ownGoodsOn(
  ctx: Context,
  shipId: string,
  { doc, catalog }: NonNullable<ReturnType<typeof used>>["binding"],
) {
  const { db } = ctx,
    { rounds: goods } = shipLeftovers(
      { comesOut: vesselPieces(doc, catalog), renamed: [] },
      { ...doc, mounts: [] },
      catalog,
      contentsOf(ctx, shipId),
    ),
    crafted = madeAboard(goods),
    add = (id: string, source?: string) => {
      addBill(goods, { [id]: 1 });
      if (source === CRAFTED_ITEM_SOURCE) addBill(crafted, { [id]: 1 });
    };
  for (const { kind, source } of db.shipCover.by_ship.filter(shipId))
    add(shipCover(kind)!.id, source);
  const lines = db.shipServiceGraphState.shipId.find(shipId);
  if (lines) {
    const paid = JSON.parse(lines.paidJson);
    addBill(goods, paid);
    addBill(crafted, readOrigins(lines.craftedJson, paid).crafted);
  }
  for (const { socketedItemId: id } of db.shipMountSlot.by_ship.filter(
    shipId,
  )) {
    const item = id && db.inventoryItem.id.find(id);
    if (!item) continue;
    add(item.definitionId, db.inventoryItemPin.itemId.find(id)?.source);
    removeItem(ctx, id);
  }
  return { goods, crafted };
}

/** Whoever came in the ship that is sold belongs to their other one from now on. */
function leaveFor(ctx: Context, actor: Actor, shipId: string, other: string) {
  const { db } = ctx,
    visit = db.stationVisit.characterId.find(actor.id),
    admission = db.worldAdmission.characterId.find(actor.id),
    home = db.constructionInstance.id.find(other)!;
  if (visit?.returnShipId === shipId)
    db.stationVisit.characterId.update({
      ...visit,
      ...{ returnShipId: other, returnX: home.spawnX, returnY: home.spawnY },
      revision: visit.revision + 1n,
    });
  if (admission?.shipId === shipId)
    db.worldAdmission.characterId.update({
      ...admission,
      shipId: other,
      revision: admission.revision + 1n,
    });
}
