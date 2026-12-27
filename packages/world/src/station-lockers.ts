import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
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
import { itemDefinitions } from "./item-definitions";
type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Actor = NonNullable<ReturnType<Read["db"]["character"]["id"]["find"]>>;

export function lockerAt(ctx: Read, place: StationPlace) {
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
  const lock = place && lockerAt(ctx, place);
  return !!lock && lock.target === containerId && lock.powered;
}
export function openLocker(ctx: Context, actor: Actor, target: string) {
  const place = stationPlace(ctx, actor),
    lock = place && lockerAt(ctx, place);
  if (!place || !lock || lock.target !== target || !lock.powered)
    throw new SenderError("Step up to a powered lock");
  const { stationId, station } = place;
  const permission = validPass(ctx, actor.id, target);
  const staff =
    ctx.db.stationTester.owner.find(actor.owner) ||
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
  if (ctx.db.inventoryContainer.id.find(target)) return;
  const container = ctx.db.inventoryContainer.insert({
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
  const scope = ctx.db.inventoryContainerScope.insert({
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
  // One physical item, moved once. An empty container remains empty.
  if (!ctx.db.stationEconomy.stationId.find(stationId))
    setUpShelves(ctx, stationId, station.plan.id);
  const source = tradedShelves(station.plan.id)
    .filter(
      ({ offer }) =>
        offer.goods === lock.stock &&
        !offer.freight &&
        offer.full > 0 &&
        !inventoryDefinition(offer.definitionId)?.storage,
    )
    .sort((a, b) => b.offer.price - a.offer.price)
    .find(
      ({ shop, offer }) =>
        (shelfRow(ctx, stationId, shop.id, offer)?.quantity ?? 0) > 0,
    );
  if (!source) return;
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
}
