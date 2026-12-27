import { seenAtLock } from "./port-house";
import { stationStaff } from "./station-staff";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { investigate, report, witnesses, type Report } from "./station-witness";
import type world from "./index";
import { stationPieceRows } from "@sidereal/content/station-things";
import { lockRules } from "@sidereal/content/station-panels";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { tradedShelves } from "@sidereal/sim/station-economy";
import { wingToStation, stationDeckId } from "@sidereal/sim/station-structure";
import { FIXTURE_REACH_M } from "@sidereal/sim/station-armoury";
import { stationPlace, type StationPlace } from "./station-visit";
import { stationPower } from "./station-power";
import { areaRight, lockKey, validPass } from "./station-lock-rights";
import type { Lock } from "./station-locks";
import { moveStock, shelfRow, setUpShelves } from "./station-economy";
import { insertShipStock } from "./ship-cargo-operator";
import { markCharacterFlightDirty } from "./construction-flight-dirty";
import { settleWornHealth } from "./item-gear";
import { itemDefinitions } from "./item-definitions";
type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Actor = NonNullable<ReturnType<Read["db"]["character"]["id"]["find"]>>;

export function lockerAt(ctx: Read, place: StationPlace, selected?: string) {
  const { station, stationId } = place,
    room = place.room && station.rooms.get(place.room);
  if (
    !room ||
    room.secret ||
    !room.lockers ||
    place.hangarId ||
    place.visit.linkId
  )
    return;
  const wing = station.plan.wings.find((w) => w.id === room.wing)!;
  let best: (Lock & { x: number; y: number; stock: string }) | undefined,
    distance = FIXTURE_REACH_M;
  for (const { id, row } of stationPieceRows(station.furnish, room.id)) {
    if (selected && id !== selected) continue;
    const spec = room.lockers[id];
    if (!spec || !row[0].startsWith("locker.")) continue;
    const [x, y] = wingToStation(wing, [row[1], row[2]]),
      gap = Math.hypot(x - place.x, y - place.y);
    if (gap > distance) continue;
    distance = gap;
    const grade = spec.grade,
      kind = grade === 5 ? "vault" : "locker";
    best = {
      x,
      y,
      methods: grade === 5 ? "All" : room.entries?.[id]?.method,
      stock: spec.stock,
      kind,
      localId: id,
      target: "secure:" + lockKey(stationId, "storage", id),
      room: room.id,
      label: grade === 5 ? "Vault" : "Locker",
      grade,
      property: false,
      powered: stationPower(ctx, stationId).room(room.id).level === "mains",
      mode: grade === 5 ? "Card + bypass" : "Locked",
    };
  }
  return best;
}
export function mayInspect(ctx: Read, actorId: string, containerId: string) {
  const session = ctx.db.lockSession.characterId.find(actorId);
  if (session?.target !== containerId) return false;
  const actor = ctx.db.character.id.find(actorId);
  const place = actor?.connected && stationPlace(ctx, actor);
  const lock =
    place &&
    lockerAt(ctx, place, ctx.db.lockFocus.characterId.find(actor.id)?.localId);
  return !!lock && lock.target === containerId && lock.powered;
}
export function openLocker(ctx: Context, actor: Actor, target: string) {
  const place = stationPlace(ctx, actor),
    lock =
      place &&
      lockerAt(
        ctx,
        place,
        ctx.db.lockFocus.characterId.find(actor.id)?.localId,
      );
  if (!place || !lock || lock.target !== target || !lock.powered)
    throw new SenderError("Step up to a powered lock");
  const { stationId, station } = place;
  const permission = validPass(ctx, actor.id, target);
  const staff =
    stationStaff(ctx.db, actor.owner) ||
    areaRight(ctx, stationId, station.rooms.get(lock.room)!, actor.id);
  if (lock.grade === 5 ? permission !== "paired" : !staff && !permission)
    throw new SenderError("Unlock it first");
  const rows = ctx.db.lockSession,
    characterId = actor.id;
  const row = {
    stationId,
    characterId,
    target,
    until:
      ctx.timestamp.microsSinceUnixEpoch +
      BigInt(lockRules.controlSeconds) * 1000000n,
    message: "",
  };
  if (rows.characterId.find(characterId)) rows.characterId.update(row);
  else rows.insert(row);
  if (!staff && permission === "bypass") seenAtLock(ctx, characterId);
  if (ctx.db.inventoryContainer.id.find(target)) {
    queueRefill(ctx, stationId, target, lock.stock);
    return;
  }
  ctx.db.inventoryContainer.insert({
    id: target,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: lock.label,
    width: 10,
    height: 8,
    maxMassKg: 100,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: stationId,
    localX: lock.x,
    localY: lock.y,
    carried: false,
  });
  ctx.db.inventoryContainerScope.insert({
    containerId: target,
    rootContainerId: target,
    revision: 1n,
    rootKind: "instance",
    rootCharacterId: "",
    instanceId: stationId,
    deckId: stationDeckId(stationId, place.deck),
    placedObjectId: target,
    instanceRevision: 1n,
    definitionRevision: "secure",
    accessX: lock.x,
    accessY: lock.y,
    accessZ: place.elevationM,
    lifecycle: "active",
  });

  if (!ctx.db.stationEconomy.stationId.find(stationId))
    setUpShelves(ctx, stationId, station.plan.id);
  if (!fillLocker(ctx, stationId, target, lock.stock, station.plan.id))
    queueRefill(ctx, stationId, target, lock.stock);
}

function queueRefill(
  ctx: Context,
  stationId: string,
  containerId: string,
  stock: string,
) {
  if (
    ctx.db.lockRestock.containerId.find(containerId) ||
    [...ctx.db.inventoryItem.by_container.filter(containerId)].length
  )
    return;
  ctx.db.lockRestock.insert({
    containerId,
    stationId,
    stock,
    sinceMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

// False means wait for a delivery. A return or a removed locker cancels the order.
export function fillLocker(
  ctx: Context,
  stationId: string,
  target: string,
  stock: string,
  planId: string,
) {
  const container = ctx.db.inventoryContainer.id.find(target),
    scope = ctx.db.inventoryContainerScope.containerId.find(target);
  if (
    !container ||
    scope?.instanceId !== stationId ||
    scope.definitionRevision !== "secure" ||
    [...ctx.db.inventoryItem.by_container.filter(target)].length
  )
    return true;
  const source = tradedShelves(planId)
    .filter(
      ({ offer }) =>
        offer.goods === stock &&
        !offer.freight &&
        offer.full > 0 &&
        !inventoryDefinition(offer.definitionId)?.storage,
    )
    .sort((a, b) => b.offer.price - a.offer.price)
    .find(
      ({ shop, offer }) =>
        (shelfRow(ctx, stationId, shop.id, offer)?.quantity ?? 0) > 0,
    );
  if (!source) return false;
  const { shop, offer } = source;
  moveStock(ctx, stationId, {
    kind: "secure",
    ref: target,
    moves: [{ shop, offer, ware: offer, change: -1 }],
  });
  insertShipStock(
    ctx,
    itemDefinitions(ctx),
    container,
    scope,
    [
      {
        id: "",
        definitionId: offer.definitionId,
        quantity: 1,
        x: 0,
        y: 0,
        rotated: false,
      },
    ],
    "station",
  );
  ctx.db.inventoryContainerScope.containerId.update({
    ...scope,
    revision: scope.revision + 1n,
  });
  return true;
}

export function rememberTaking(
  ctx: Context,
  characterId: string,
  itemId: string,
  containerId: string,
) {
  if (!containerId.startsWith("secure:")) return;
  const actor = ctx.db.character.id.find(characterId),
    place = actor && stationPlace(ctx, actor),
    lock =
      place &&
      lockerAt(
        ctx,
        place,
        ctx.db.lockFocus.characterId.find(characterId)?.localId,
      );
  if (!place || lock?.target !== containerId) return;
  queueRefill(ctx, place.stationId, containerId, lock.stock);
  investigate(ctx, place.stationId, place.station, place, "trace");
  const room = place.room && place.station.rooms.get(place.room);
  if (
    stationStaff(ctx.db, actor!.owner) ||
    (room && areaRight(ctx, place.stationId, room, characterId)) ||
    ["card", "code"].includes(validPass(ctx, characterId, containerId) ?? "")
  )
    return;
  if (place.station.plan.id === "nelcynda") return seenAtLock(ctx, characterId);
  const eyes = witnesses(ctx, characterId);
  if (!eyes.length) return;
  report(ctx, place, characterId, "take:" + itemId, eyes, containerId);
}
export function recordTaking(
  ctx: Context,
  { kind, stationId, characterId, detail: containerId }: Report,
) {
  const itemId = kind.slice(5);
  const row = {
    itemId,
    characterId,
    containerId,
    stationId,
    until:
      ctx.timestamp.microsSinceUnixEpoch +
      BigInt(lockRules.controlSeconds) * 1000000n,
  };
  if (ctx.db.lockTaking.itemId.find(itemId))
    ctx.db.lockTaking.itemId.update(row);
  else ctx.db.lockTaking.insert(row);
}
/** Only the exact physical goods taken here and still carried can be returned. Never debit equivalents. */
export function returnTaking(
  ctx: Context,
  characterId: string,
  stationId: string,
) {
  const { db } = ctx;
  for (const row of [...db.lockTaking.by_character.filter(characterId)]) {
    if (row.stationId !== stationId) continue;
    const { itemId, containerId } = row;
    db.lockTaking.itemId.delete(itemId);
    const item = db.inventoryItem.id.find(itemId),
      member = db.inventoryItemMembership.itemId.find(itemId);
    const root = db.inventoryContainerScope.containerId.find(containerId);
    if (
      !item ||
      item.characterId !== characterId ||
      member?.rootCharacterId !== characterId ||
      !root ||
      root.instanceId !== stationId ||
      row.until < ctx.timestamp.microsSinceUnixEpoch ||
      [...db.inventoryItem.by_container.filter(containerId)].length
    )
      continue;
    db.lockRestock.containerId.delete(containerId);
    const before = db.inventoryContainerScope.containerId.find(
      member.rootContainerId,
    );
    if (before)
      db.inventoryContainerScope.containerId.update({
        ...before,
        revision: before.revision + 1n,
      });
    db.inventoryItem.id.update({
      ...item,
      characterId: "",
      containerId,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
    });
    db.inventoryItemMembership.itemId.update({
      ...member,
      rootCharacterId: "",
      rootContainerId: containerId,
      containerId,
      revision: member.revision + 1n,
    });
    db.inventoryContainerScope.containerId.update({
      ...root,
      revision: root.revision + 1n,
    });
    const state = db.inventoryState.characterId.find(characterId);
    if (state)
      db.inventoryState.characterId.update({
        ...state,
        revision: state.revision + 1n,
      });
    markCharacterFlightDirty(ctx, characterId);
    settleWornHealth(ctx, characterId);
  }
}
