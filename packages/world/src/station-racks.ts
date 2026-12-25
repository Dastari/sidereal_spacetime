/**
 * The racks, cases, lockers and suit stands of a station (#654). Each is an
 * ordinary container with typed places. Until somebody opens it, it has no rows:
 * it holds what the station's list says. A while after the last person has gone
 * it returns to that state, unless something of a player's own hangs there.
 */
import { Identity, ScheduleAt } from "spacetimedb";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  armouryOf,
  canReachStationFixture,
  FIXTURE_REACH_M,
  fixtureSide,
} from "@sidereal/sim/station-armoury";
import {
  isRackContainer,
  rackChanges,
  rackContainerId,
  rackIdOf,
  rackSlotOf,
  stationRacks,
  type StationRack,
} from "@sidereal/sim/station-racks";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import { itemDefinitions } from "./item-definitions";
import { characterLevel } from "./item-gear";
import { createRoll, forgetRoll } from "./item-rolls";
import { bodyPose, reachNow } from "./seat-reach";
import { insertShipStock } from "./ship-cargo-operator";
import {
  stationFrame,
  stationPeople,
  stationPlace,
  stationPlaceOf,
  stationSight,
  stationStructureOf,
  type StationPlace,
  type StationReadContext,
} from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Pick<ReadContext, "db">;

/** An empty place stays empty for about this long. */
export const RACK_REST_MICROS = 60_000_000n;
/** Somebody still stands there: look again after this. */
const AGAIN_MICROS = 20_000_000n;

function fail(message: string): never {
  throw new SenderError(message);
}

/** The person can reach the furniture behind this container. */
export function rackInReach(
  ctx: StationReadContext,
  place: StationPlace,
  containerId: string,
) {
  const crate = armouryOf(place.station).get(
    rackIdOf(place.stationId, containerId) ?? "",
  );
  if (!crate) return false;
  const { characterId } = place.visit,
    side = fixtureSide(crate, place.x, place.y);
  if (bodyPose(ctx, characterId) === "standing")
    return canReachStationFixture(
      stationFrame(ctx, place),
      place.stationId,
      place,
      crate,
      FIXTURE_REACH_M,
    );
  // From a seat an arm goes over a table, but not through the wall of the room.
  return (
    side.deck === place.deck &&
    crate.room === place.room &&
    Math.hypot(side.x - place.x, side.y - place.y) <=
      (reachNow(ctx, characterId, "rack", FIXTURE_REACH_M) ?? -1)
  );
}

// ------------------------------------------------------------------ contents

const hanging = (ctx: Db, containerId: string) => [
  ...ctx.db.inventoryItem.by_container.filter(containerId),
];
/** Everything inside a thing, without the thing itself. */
export function inside(ctx: Db, itemId: string) {
  const ids: string[] = [],
    boxes = [...ctx.db.inventoryContainer.by_parent_item.filter(itemId)];
  for (let i = 0; i < boxes.length && i < 64; i++)
    for (const item of hanging(ctx, boxes[i]!.id)) {
      ids.push(item.id);
      boxes.push(...ctx.db.inventoryContainer.by_parent_item.filter(item.id));
    }
  return { ids, boxes };
}
const isCopy = (ctx: Db, itemId: string) =>
  !!ctx.db.armouryCopy.itemId.find(itemId);

/** What hangs in the racks a move is about to touch, and whose it is. */
export function rackContents(
  ctx: Db,
  containerIds: readonly (string | undefined)[],
) {
  const racks = new Map<string, Map<string, string>>();
  for (const id of new Set(containerIds)) {
    if (!id || !isRackContainer(id)) continue;
    const held = new Map<string, string>();
    for (const { id: itemId } of hanging(ctx, id)) {
      const whose =
        ctx.db.stationRackGuest.itemId.find(itemId)?.characterId ?? "";
      for (const one of [itemId, ...inside(ctx, itemId).ids])
        held.set(one, whose);
    }
    racks.set(id, held);
  }
  return racks;
}
/**
 * After a move: a test copy belongs to whoever took it, or to the station again;
 * a player's own thing is noted as theirs, and nobody else gets it. Throws when
 * the move took what belongs to somebody else.
 */
export function settleRacks(
  ctx: Context,
  characterId: string,
  before: ReturnType<typeof rackContents>,
) {
  if (!before.size) return;
  const actor = ctx.db.character.id.find(characterId)!,
    now = rackContents(ctx, [...before.keys()]);
  for (const [containerId, held] of before) {
    const holds = now.get(containerId)!;
    for (const [itemId, whose] of held) {
      if (holds.has(itemId)) continue;
      if (whose && whose !== characterId)
        fail(
          `This belongs to ${ctx.db.character.id.find(whose)?.name ?? "somebody else"}`,
        );
      ctx.db.stationRackGuest.itemId.delete(itemId);
      const copy = ctx.db.armouryCopy.itemId.find(itemId);
      if (!copy) continue;
      ctx.db.armouryCopy.itemId.update({
        ...copy,
        characterId,
        owner: actor.owner,
      });
      // Rolled at the level of whoever tries it.
      forgetRoll(ctx, itemId);
      createRoll(ctx, {
        itemId,
        definitionId: ctx.db.inventoryItem.id.find(itemId)!.definitionId,
        level: characterLevel(ctx, characterId),
        source: "test",
        event: "",
      });
    }
    for (const itemId of holds.keys()) {
      const copy = !held.has(itemId) && ctx.db.armouryCopy.itemId.find(itemId);
      if (copy)
        ctx.db.armouryCopy.itemId.update({
          ...copy,
          characterId: "",
          owner: Identity.zero(),
        });
    }
    for (const { id: itemId } of hanging(ctx, containerId)) {
      const own =
          !isCopy(ctx, itemId) ||
          inside(ctx, itemId).ids.some((id) => !isCopy(ctx, id)),
        guest = ctx.db.stationRackGuest.itemId.find(itemId);
      if (own && !guest)
        ctx.db.stationRackGuest.insert({ itemId, characterId, containerId });
      else if (!own && guest) ctx.db.stationRackGuest.itemId.delete(itemId);
    }
    restLater(ctx, containerId);
  }
}

// ------------------------------------------------------------ rows come and go

function restLater(
  ctx: Context,
  containerId: string,
  micros = RACK_REST_MICROS,
) {
  const old = ctx.db.stationRackTimer.containerId.find(containerId);
  if (old) ctx.db.stationRackTimer.scheduledId.delete(old.scheduledId);
  ctx.db.stationRackTimer.insert({
    scheduledId: 0n,
    scheduledAt: ScheduleAt.time(ctx.timestamp.microsSinceUnixEpoch + micros),
    containerId,
  });
}
/** Hang the station's own things where nothing hangs now. */
function stock(
  ctx: Context,
  stationId: string,
  rack: StationRack,
  containerId: string,
  level: number,
) {
  const container = ctx.db.inventoryContainer.id.find(containerId)!,
    scope = ctx.db.inventoryContainerScope.containerId.find(containerId)!,
    taken = new Set(
      hanging(ctx, containerId).map((item) => rackSlotOf(rack, item)),
    ),
    items = rack.slots.flatMap((slot) =>
      slot.stock && !taken.has(slot) ? [{ id: "", ...slot.stock }] : [],
    );
  if (!items.length) return;
  insertShipStock(ctx, itemDefinitions(ctx), container, scope, items);
  for (const { id, definitionId } of items) {
    createRoll(ctx, {
      itemId: id,
      definitionId,
      level,
      source: "test",
      event: "",
    });
    ctx.db.armouryCopy.insert({
      itemId: id,
      characterId: "",
      owner: Identity.zero(),
      stationId,
    });
  }
}
/** Delete things of the station that hang here, with what is in them. */
function clear(ctx: Context, itemIds: readonly string[]) {
  for (const top of itemIds) {
    const { ids, boxes } = inside(ctx, top);
    for (const box of boxes) {
      ctx.db.inventoryContainer.id.delete(box.id);
      ctx.db.inventoryContainerScope.containerId.delete(box.id);
    }
    for (const id of [top, ...ids]) {
      ctx.db.inventoryItem.id.delete(id);
      ctx.db.inventoryItemMembership.itemId.delete(id);
      ctx.db.inventoryItemPin.itemId.delete(id);
      ctx.db.armouryCopy.itemId.delete(id);
      ctx.db.weaponEnergy.itemId.delete(id);
      forgetRoll(ctx, id);
    }
  }
}
function close(ctx: Context, containerId: string) {
  clear(
    ctx,
    hanging(ctx, containerId).map(({ id }) => id),
  );
  ctx.db.inventoryContainer.id.delete(containerId);
  ctx.db.inventoryContainerScope.containerId.delete(containerId);
  ctx.db.inventoryContainerSlotPolicy.containerId.delete(containerId);
}
const guestsOf = (ctx: Db, containerId: string) => [
  ...ctx.db.stationRackGuest.by_container.filter(containerId),
];

/** Somebody opens a rack they stand at. The first one gives it its rows. */
export function openStationRack(ctx: Context, { rackId }: { rackId: string }) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    place = actor && stationPlaceOf(ctx, actor.id),
    rack = place && stationRacks(place.station).get(rackId);
  if (!actor || !place || !rack) return fail("Step up to a rack");
  const containerId = rackContainerId(place.stationId, rackId);
  if (!rackInReach(ctx, place, containerId)) fail("Step up to it first");
  const policyJson = JSON.stringify(rack.policy),
    old = ctx.db.inventoryContainerSlotPolicy.containerId.find(containerId);
  if (old) {
    // The furniture may have changed since. A player's own things come first.
    if (old.policyJson === policyJson || guestsOf(ctx, containerId).length)
      return;
    close(ctx, containerId);
  }
  const { crate } = rack,
    at = fixtureSide(crate, place.x, place.y);
  ctx.db.inventoryContainer.insert({
    id: containerId,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: rack.name,
    width: rack.width,
    height: rack.height,
    maxMassKg: rack.maxMassKg,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: place.stationId,
    localX: at.x,
    localY: at.y,
    carried: false,
  });
  ctx.db.inventoryContainerScope.insert({
    containerId,
    rootContainerId: containerId,
    revision: 1n,
    rootKind: "instance",
    rootCharacterId: "",
    instanceId: place.stationId,
    deckId: stationDeckId(place.stationId, crate.deck),
    placedObjectId: containerId,
    instanceRevision: 1n,
    definitionRevision: "station-rack",
    accessX: at.x,
    accessY: at.y,
    accessZ: place.elevationM,
    lifecycle: "active",
  });
  ctx.db.inventoryContainerSlotPolicy.insert({
    containerId,
    instanceId: place.stationId,
    fixtureKind: rack.policy.fixtureKind,
    policyJson,
    revision: 1n,
  });
  stock(ctx, place.stationId, rack, containerId, characterLevel(ctx, actor.id));
  restLater(ctx, containerId);
}

/** The timer of a rack: back to the station's stock once nobody is at it. */
export function restStationRack(
  ctx: Context,
  { timer }: { timer: { containerId: string } },
) {
  const { containerId } = timer,
    scope = ctx.db.inventoryContainerScope.containerId.find(containerId);
  if (!scope) return;
  const stationId = scope.instanceId,
    station = stationStructureOf(ctx, stationId),
    rack =
      station &&
      stationRacks(station).get(rackIdOf(stationId, containerId) ?? "");
  for (const { body } of stationPeople(ctx, stationId)) {
    const place = body.connected && stationPlace(ctx, body);
    if (place && rackInReach(ctx, place, containerId))
      return restLater(ctx, containerId, AGAIN_MICROS);
  }
  const guests = new Map(
    guestsOf(ctx, containerId).map((g) => [g.itemId, g.characterId]),
  );
  if (!guests.size) return close(ctx, containerId);
  // A figure in a player's own clothes is left as they dressed it.
  if (!rack || rack.policy.swapSlots) return;
  const strange = hanging(ctx, containerId).filter(
    (item) =>
      !guests.has(item.id) &&
      rackSlotOf(rack, item)?.stock?.definitionId !== item.definitionId,
  );
  clear(
    ctx,
    strange.map(({ id }) => id),
  );
  stock(
    ctx,
    stationId,
    rack,
    containerId,
    characterLevel(ctx, [...guests.values()][0]!),
  );
  ctx.db.inventoryContainerScope.containerId.update({
    ...scope,
    revision: scope.revision + 1n,
  });
}

/** Clothes of their own that a character left on this station's stands. */
export function clothesOnStands(ctx: Context, characterId: string) {
  return [...ctx.db.stationRackGuest.by_character.filter(characterId)].flatMap(
    ({ itemId, containerId }) => {
      const item = ctx.db.inventoryItem.id.find(itemId),
        slot = item && inventoryDefinition(item.definitionId)?.equipSlot;
      return item && slot && slot !== "hand" && !isCopy(ctx, itemId)
        ? [{ item, slot: slot as string, containerId }]
        : [];
    },
  );
}
/** Hand a thing from a rack to a character: the rows of it and all in it. The
 * caller gives it its place. */
export function takeFromRack(
  ctx: Context,
  itemId: string,
  characterId: string,
  pocketsId: string,
) {
  const guest = ctx.db.stationRackGuest.itemId.find(itemId);
  const root = ctx.db.inventoryContainerScope.containerId.find(pocketsId);
  const { ids, boxes } = inside(ctx, itemId);
  for (const id of [itemId, ...ids]) {
    const item = ctx.db.inventoryItem.id.find(id)!,
      m = ctx.db.inventoryItemMembership.itemId.find(id);
    ctx.db.inventoryItem.id.update({ ...item, characterId });
    if (m)
      ctx.db.inventoryItemMembership.itemId.update({
        ...m,
        rootContainerId: pocketsId,
        rootCharacterId: characterId,
      });
  }
  for (const box of boxes) {
    ctx.db.inventoryContainer.id.update({ ...box, characterId });
    const m = ctx.db.inventoryContainerScope.containerId.find(box.id);
    if (m && root)
      ctx.db.inventoryContainerScope.containerId.update({
        ...root,
        containerId: box.id,
        rootContainerId: pocketsId,
        revision: m.revision,
      });
  }
  if (!guest) return;
  ctx.db.stationRackGuest.itemId.delete(itemId);
  const scope = ctx.db.inventoryContainerScope.containerId.find(
    guest.containerId,
  );
  if (scope)
    ctx.db.inventoryContainerScope.containerId.update({
      ...scope,
      revision: scope.revision + 1n,
    });
  restLater(ctx, guest.containerId);
}

// ---------------------------------------------------------------- in the room

/** Where a rack in view holds something else than the station keeps there. Only
 * the kind of thing: no item, no owner, and nothing of what is in a pack. */
export function visibleRackSlots(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    place = actor && stationPlaceOf(ctx, actor.id);
  if (!place) return [];
  const racks = stationRacks(place.station);
  if (!racks.size) return [];
  const { seesRoom } = stationSight(ctx, place),
    decks = new Set(
      [...racks.values()].flatMap(({ crate }) =>
        seesRoom(crate.room) ? [crate.deck] : [],
      ),
    );
  return [...decks].flatMap((deck) =>
    [
      ...ctx.db.inventoryContainerScope.by_instance_deck.filter([
        place.stationId,
        stationDeckId(place.stationId, deck),
      ]),
    ].flatMap(({ containerId }) => {
      const rackId = rackIdOf(place.stationId, containerId),
        rack = rackId ? racks.get(rackId) : undefined;
      return rack && seesRoom(rack.crate.room)
        ? rackChanges(rack, hanging(ctx, containerId)).map((change) => ({
            id: `${containerId}|${change.slotId}`,
            rackId: rack.id,
            ...change,
          }))
        : [];
    }),
  );
}
