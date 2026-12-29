import { fireLoan } from "./fire-loan";
import { gradedMaterial } from "@sidereal/content/material-stock";
import { inSomeonesArms } from "./cargo-in-beam";
import { isTestCopy, refuseMixedStacks } from "./armoury";
import { keepStackMarks, restrictedSource, stackMark } from "./stack-marks";
import { SenderError, t } from "spacetimedb/server";
import { showPassing } from "./crew-work";
import { access, transaction, commitItems, equip } from "./inventory";
import { prepareGroundDrop } from "./inventory-ground";
import {
  automaticStorage,
  firstInventoryPlacement,
  validateInventory,
  type InventoryLocation,
} from "@sidereal/sim/inventory";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import { strippedParts } from "@sidereal/content/taking-apart";
import { canReachOnDeck } from "@sidereal/sim/construction-collision";
import { readGroundPlacement } from "@sidereal/sim/ground-placement";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { acceptedStationVisitorAccess } from "./construction-passenger-views";
import { constructionCollision } from "./construction-doors";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { createConstructionStandingSupport } from "./construction-standing-support";
import { activeCharacterFor } from "./active-character";
import { readGameShipInstance } from "./game-ship-access-authority";
import { resolveInteriorVisibility } from "./interior-visibility";
import {
  ownLocationOnStation,
  sameStorey,
  stationFrame,
  stationPlace,
  stationSight,
} from "./station-visit";
import { commitPin } from "./item-definitions";
import { CRAFTED_ITEM_SOURCE, isLent } from "@sidereal/sim/station-shops";
import { missingItemLevel, rollOf } from "./item-gear";
import {
  bindPickedUp,
  bindWorn,
  requireBoundMove,
  requireUnbound,
  wouldBind,
} from "./item-binding";
import { hasSilencer } from "./gun-looks";
import { hasTalent } from "./ability-state";
import { nothingIsLost } from "./drones";
import { forgetRoll } from "./item-rolls";
import { spendItemUnit } from "./medkit-use";
import { changePack } from "./pack-goods";
import { recordItemMove, recordLifecycleEvent } from "./lifecycle";
import { resolveCargoAccess } from "./scoped-inventory";
import {
  legacyInventorySnapshot,
  readCargo,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";
type Context = Parameters<typeof transaction>[0];
type ReadContext = Parameters<typeof access>[0];
type Mutation = Parameters<typeof transaction>[1];
type Access = NonNullable<ReturnType<typeof access>> & { causationId?: string };
const standingSupport = createConstructionStandingSupport();
const ground = (a: Access, id: string) =>
  a.bindings.some(
    (b) => b.containerId === id && b.placementId.startsWith("ground:"),
  );
function destinations(a: Access, target: string) {
  if (target) {
    if (!a.canContainer(target) || ground(a, target))
      throw new SenderError("Destination is unavailable");
    return [target];
  }
  return automaticStorage(a.data, a.pockets?.id);
}
function transfer(
  a: Access,
  itemId: string,
  targets: string[],
  items = a.data.items,
) {
  for (const containerId of targets) {
    const item = items.find((i) => i.id === itemId);
    if (!item || item.containerId === containerId) continue;
    const location = firstInventoryPlacement(
      { ...a.data, items },
      a.defs.grid,
      LIQUID_DENSITY_KG_PER_LITRE,
      a.pockets!.id,
      a.carryLimitKg,
      itemId,
      containerId,
    );
    if (location)
      return items.map((i) => (i.id === itemId ? { ...i, ...location } : i));
  }
}
export function transferItem(
  ctx: Context,
  args: Mutation & { itemId: string; containerId: string },
) {
  transaction(
    ctx,
    args,
    "quick-transfer",
    [args.itemId, args.containerId],
    (a) => {
      if (!a.canItem(args.itemId))
        throw new SenderError("Item is out of reach");
      const item = a.data.items.find((i) => i.id === args.itemId)!;
      if (
        !args.containerId &&
        ground(a, item.containerId) &&
        a.defs.item(item).equipSlot === "back" &&
        !missingItemLevel(ctx, a.actor.id, item) &&
        !wouldBind(ctx, item) &&
        !a.data.items.some((i) => i.equipmentSlot === "back")
      ) {
        equip(ctx, a, item.id);
        return;
      }
      const items = transfer(a, args.itemId, destinations(a, args.containerId));
      if (!items)
        throw new SenderError("No room or payload capacity in the destination");
      commitItems(ctx, a, items);
    },
  );
}
/** One revision and one atomic receipt. Items which cannot fit stay in storage. */
export function takeAll(
  ctx: Context,
  args: Mutation & { containerId: string },
) {
  transaction(ctx, args, "take-all", [args.containerId], (a) => {
    if (
      !a.canContainer(args.containerId) ||
      a.carriedContainer(args.containerId)
    )
      throw new SenderError("Open nearby storage to take its contents");
    const targets = destinations(a, "");
    let items = a.data.items,
      moved = 0;
    for (const item of a.data.items.filter(
      (i) => i.containerId === args.containerId,
    )) {
      const next = transfer(a, item.id, targets, items);
      if (next) {
        items = next;
        moved++;
      }
    }
    if (!moved)
      throw new SenderError("No items fit in your backpack or pockets");
    commitItems(ctx, a, items);
  });
}
/** Move the selected carried inventory's fitting contents into an open world crate. */
export function storeAll(
  ctx: Context,
  args: Mutation & { containerId: string; destinationId: string },
) {
  transaction(
    ctx,
    args,
    "store-all",
    [args.containerId, args.destinationId],
    (a) => {
      if (
        !a.canContainer(args.containerId) ||
        !a.carriedContainer(args.containerId)
      )
        throw new SenderError("Choose a carried inventory to store");
      if (
        !a.canContainer(args.destinationId) ||
        a.carriedContainer(args.destinationId) ||
        ground(a, args.destinationId)
      )
        throw new SenderError("Open nearby storage to store items");
      let items = a.data.items,
        moved = 0;
      for (const item of a.data.items.filter(
        (i) => i.containerId === args.containerId,
      )) {
        const next = transfer(a, item.id, [args.destinationId], items);
        if (next) {
          items = next;
          moved++;
        }
      }
      if (!moved) throw new SenderError("No items fit in the destination");
      commitItems(ctx, a, items);
    },
  );
}
/** Position comes entirely from the actor; a client cannot author drop transforms. */
/** The middle of a thing on the floor, metres over it. */
const LIES_M = 0.08;
export function dropItem(ctx: Context, args: Mutation & { itemId: string }) {
  transaction(ctx, args, "drop-item", [args.itemId], (a) => {
    if (!a.canItem(args.itemId)) throw new SenderError("Item is out of reach");
    const item = a.data.items.find((i) => i.id === args.itemId)!;
    if (ground(a, item.containerId))
      throw new SenderError("Item is already on the ground");
    requireUnbound(ctx, item.id);
    const { container, binding } = prepareGroundDrop(ctx, a, item.id);
    const next = {
      ...a,
      data: { ...a.data, containers: [...a.data.containers, container] },
    };
    const items = a.data.items.map((i) =>
      i.id === item.id
        ? {
            ...i,
            containerId: container.id,
            equipmentSlot: "",
            x: 0,
            y: 0,
            rotated: false,
          }
        : i,
    );
    // commitItems validates the whole nested inventory before writing any item.
    commitItems(ctx, next, items);
    ctx.db.inventoryContainer.insert(container);
    ctx.db.storageBinding.insert(binding);
    showPassing(ctx, a.actor, "give", item.definitionId, {
      at: [container.localX, container.localY],
      heightM: LIES_M,
    });
  });
}
/** Get rid of an item that is bound to the character, because it cannot be dropped or given away. */
export function destroyItem(ctx: Context, args: Mutation & { itemId: string }) {
  transaction(ctx, args, "destroy-item", [args.itemId], (a) => {
    if (!a.canItem(args.itemId)) throw new SenderError("Item is out of reach");
    const item = ctx.db.inventoryItem.id.find(args.itemId)!;
    const binding = ctx.db.itemBinding.itemId.find(item.id);
    if (fireLoan(binding?.cause))
      throw new SenderError("Return the ship's extinguisher to its holder");
    if (binding?.characterId !== a.actor.id)
      throw new SenderError(
        "Only an item that is bound to you can be destroyed",
      );
    if (item.equipmentSlot)
      throw new SenderError("Take it off before you destroy it");
    const boxes = a.data.containers.filter((c) => c.parentItemId === item.id);
    if (a.data.items.some((i) => boxes.some((c) => c.id === i.containerId)))
      throw new SenderError("Empty it before you destroy it");
    if (hasSilencer(ctx.db, item))
      throw new SenderError("Take the silencer off before you destroy it");
    for (const box of boxes) ctx.db.inventoryContainer.id.delete(box.id);
    for (const h of ctx.db.inventoryHotbar.by_character.filter(a.actor.id))
      if (h.itemId === item.id)
        ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
    ctx.db.inventoryItem.id.delete(item.id);
    ctx.db.inventoryItemPin?.itemId.delete(item.id);
    ctx.db.weaponEnergy?.itemId.delete(item.id);
    forgetRoll(ctx, item.id);
    recordLifecycleEvent(
      ctx,
      {
        objectId: item.id,
        objectKind: "item",
        definitionRef: item.definitionId,
        frameId: item.containerId,
      },
      "object.destroyed",
      {
        causationId: a.causationId ?? `inventory:${a.actor.id}`,
        actorId: a.actor.id,
      },
      { reason: "destroyed-by-owner" },
    );
  });
}
/**
 * One piece of gear out of the bag, gone for good: taken apart by hand or put into a recycler. The
 * caller first asks `spare` what would be left of it. Returns what the person has without it.
 */
export function breakUp<T>(
  ctx: Context,
  a: Access,
  itemId: string,
  words: { done: string; reason: string },
  spare: (item: Access["data"]["items"][number]) => T,
): { a: Access; left: T } {
  const no = (message: string): never => {
    throw new SenderError(message);
  };
  const { done, reason } = words;
  const item = a.data.items.find((i) => i.id === itemId);
  if (!item || !a.carriedContainer(item.containerId) || item.equipmentSlot)
    return no(`Only things in your bag can be ${done}`);
  if (isTestCopy(ctx, item.id)) no(`Free test items cannot be ${done}`);
  if (nothingIsLost(ctx, a.actor.id)) no("Not inside an arena");
  if (isLent(ctx.db.inventoryItemPin.itemId.find(item.id)?.source))
    no("This is not yours");
  if (["legendary", "unique"].includes(rollOf(ctx.db, item)?.quality ?? ""))
    no(`This is too rare to be ${done}`);
  if (hasSilencer(ctx.db, item)) no("Take the silencer off first");
  const boxes = a.data.containers.filter((c) => c.parentItemId === item.id),
    inside = new Set(boxes.map((c) => c.id));
  if (
    boxes.some((c) => c.amountLitres > 0) ||
    a.data.items.some((i) => inside.has(i.containerId))
  )
    no("Empty it first");
  const left = spare(item);
  for (const { id } of boxes) ctx.db.inventoryContainer.id.delete(id);
  spendItemUnit(
    ctx,
    item,
    {
      causationId: a.causationId ?? `inventory:${a.actor.id}`,
      actorId: a.actor.id,
    },
    reason,
  );
  const data = {
    items: a.data.items.flatMap((i) =>
      i.id !== item.id
        ? i
        : (i.quantity ?? 1) > 1
          ? { ...i, quantity: i.quantity! - 1 }
          : [],
    ),
    containers: a.data.containers.filter((c) => !inside.has(c.id)),
  };
  return { a: { ...a, data }, left };
}
/**
 * Strip It (#471): one piece of gear out of the bag becomes some of the material it is made of.
 * `keep` names the material; only the mastery may name another one than the first.
 */
export function takeApartItem(
  ctx: Context,
  args: Mutation & { itemId: string; keep: string },
) {
  transaction(ctx, args, "take-apart", [args.itemId, args.keep], (a) => {
    const no = (message: string): never => {
      throw new SenderError(message);
    };
    if (!hasTalent(ctx.db, a.actor.id, "strip-it")) no("Learn Strip It first");
    const words = { done: "taken apart", reason: "taken-apart" };
    const { a: rest, left } = breakUp(ctx, a, args.itemId, words, (item) => {
      const parts = strippedParts(a.defs.item(item)),
        part = args.keep ? parts.find((p) => p.id === args.keep) : parts[0];
      if (!part) return no("Nothing useful would be left of this");
      if (part !== parts[0] && !hasTalent(ctx.db, a.actor.id, "strip-it+"))
        no("Master Strip It to choose the material");
      return part;
    });
    changePack(ctx, rest, { [left.id]: left.units }, "taken-apart");
  });
}
export const groundItemProjection = t.row("VisibleGroundItem", {
  id: t.string().primaryKey(),
  definitionId: t.string(),
  quantity: t.u32(),
  grade: t.u8(),
  localX: t.f64(),
  localY: t.f64(),
  reachable: t.bool(),
  instanceId: t.string(),
  deckId: t.string(),
  elevationM: t.f64(),
});
/** Private actor/lab ownership is retained; only discovered ground visuals are projected. */
export function groundItemsView(ctx: ReadContext) {
  const a = access(ctx);
  if (!a) return [];
  return a.bindings
    .filter((b) => b.placementId.startsWith("ground:"))
    .flatMap((b) => {
      const c = a.data.containers.find((c) => c.id === b.containerId);
      const placement = c && a.groundAccess.position(c, b, 12);
      if (!c || !placement) return [];
      return a.data.items
        .filter((i) => i.containerId === c.id)
        .map((i) => ({
          id: i.id,
          definitionId: i.definitionId,
          quantity: i.quantity ?? 1,
          grade: i.grade ?? 1,
          localX: c.localX,
          localY: c.localY,
          reachable: a.canContainer(c.id),
          ...placement,
        }));
    });
}

export const visibleSharedGroundItemProjection = t.row(
  "VisibleSharedGroundItem",
  {
    id: t.string().primaryKey(),
    definitionId: t.string(),
    quantity: t.u32(),
    grade: t.u8(),
    containerId: t.string(),
    containerRevision: t.u64(),
    localX: t.f64(),
    localY: t.f64(),
    reachable: t.bool(),
    instanceId: t.string(),
    deckId: t.string(),
    elevationM: t.f64(),
  },
);

/** Deck-visible ground items on an admitted ship interior (redacting owner/character/ship ids). */
export function visibleGroundItemsView(ctx: ReadContext) {
  return groundItemsInSight(ctx).map((item) => ({
    ...item,
    reachable: item.reachable(),
  }));
}
/** The same items. Only `reachable` reads the position: a view that does not ask for it does not
 * run at every step. */
export function groundItemsInSight(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.shipId) return [];
  const onStation = stationPlace(ctx, actor);
  const location = onStation
    ? { ...ownLocationOnStation(onStation), characterId: actor.id }
    : ctx.db.constructionLocation?.characterId.find(actor.id);
  if (!location || location.instanceId !== actor.shipId) return [];
  const shipInstance = onStation
    ? undefined
    : ctx.db.constructionInstance
      ? readGameShipInstance(ctx, actor.shipId)
      : undefined;
  const ownerInterior =
    !onStation && shipInstance?.access(location.deckId).readInterior === true;
  if (
    !onStation &&
    !ownerInterior &&
    !acceptedPassengerAccess(ctx, actor.id).readInterior &&
    !acceptedStationVisitorAccess(ctx, actor.id).readInterior
  )
    return [];
  const instance = shipInstance?.instance;
  const deck = onStation
    ? undefined
    : ctx.db.constructionDeck?.id.find(location.deckId);
  if (!onStation && (!instance || !deck || deck.instanceId !== instance.id))
    return [];
  const { instanceId, deckId } = location;
  // Empty decks still read the indexed containers, bindings and placements, so a new drop triggers
  // the normal update.
  let seen: ((x: number, y: number) => boolean) | undefined;
  let frame: ReturnType<typeof constructionCollision> | undefined;
  let seated: boolean | undefined;
  const isSeated = () =>
    (seated ??=
      Boolean(ctx.db.constructionPilotSeat?.characterId.find(actor.id)) ||
      Boolean(ctx.db.couchSeat?.characterId.find(actor.id)) ||
      ctx.db.station?.shipId.find(actor.shipId)?.occupantId === actor.id);
  let cargoAllowed: boolean | undefined;
  const out: {
    id: string;
    definitionId: string;
    quantity: number;
    grade: number;
    containerId: string;
    containerRevision: bigint;
    localX: number;
    localY: number;
    reachable: () => boolean;
    instanceId: string;
    deckId: string;
    elevationM: number;
  }[] = [];
  let scanned = 0;
  for (const c of ctx.db.inventoryContainer.by_ship.filter(actor.shipId)) {
    if (++scanned > 256) break;
    if (c.parentItemId || c.carried) continue;
    const binding = ctx.db.storageBinding.containerId.find(c.id);
    if (!binding || !binding.placementId.startsWith("ground:")) continue;
    if (inSomeonesArms(ctx.db, c.id)) continue;
    const placement = readGroundPlacement(binding.placementId);
    if (
      !placement ||
      placement.version !== 2 ||
      placement.instanceId !== instanceId ||
      placement.deckId !== deckId
    )
      continue;
    const item = ctx.db.inventoryItem.id.find(placement.itemId);
    if (!item || item.containerId !== c.id || item.equipmentSlot) continue;
    const to = {
      shipId: instanceId,
      deckId,
      position: [c.localX, c.localY] as [number, number],
    };
    if (!seen) {
      if (onStation) {
        const sight = stationSight(ctx, onStation);
        seen = (x, y) => sight.sees({ deck: onStation.deck, x, y });
      } else if (ownerInterior) {
        seen = () => true;
      } else
        seen = resolveInteriorVisibility(
          ctx,
          actor,
          instance!,
          deck!,
        ).isPointVisible;
    }
    if (!seen(c.localX, c.localY)) continue;
    let elevationM: number;
    try {
      elevationM = onStation
        ? onStation.floorM
        : standingSupport({
            actor: {
              id: actor.id,
              shipId: actor.shipId,
              localX: c.localX,
              localY: c.localY,
            },
            location,
            instance: instance!,
            deck: deck!,
          });
    } catch {
      continue;
    }
    const level = Math.abs(placement.elevationM - elevationM) <= 0.05;
    // From a gantry one sees what lies on the floor below, and the other way round.
    if (
      !Number.isFinite(elevationM) ||
      (!level && !(onStation && sameStorey(onStation, placement.elevationM)))
    )
      continue;
    const scope = ctx.db.inventoryContainerScope.containerId.find(c.id);
    const reachable = () =>
      level &&
      !isSeated() &&
      canReachOnDeck(
        (frame ??= onStation
          ? stationFrame(ctx, onStation, onStation)
          : constructionCollision(ctx, instance!, deckId)),
        {
          shipId: instanceId,
          deckId,
          position: [actor.localX, actor.localY],
        },
        to,
        1.8,
      ) &&
      (item.characterId === actor.id ||
        (cargoAllowed ??= !("ok" in resolveCargoAccess(readCargo(ctx)))));
    out.push({
      id: item.id,
      definitionId: item.definitionId,
      quantity: item.quantity ?? 1,
      grade: item.grade ?? 1,
      containerId: c.id,
      containerRevision: scope?.revision ?? 1n,
      localX: c.localX,
      localY: c.localY,
      reachable,
      instanceId,
      deckId,
      elevationM,
    });
  }
  return out;
}

/** Race-safe ground pickup supporting both own drops and cross-actor drops on an admitted deck. */
export function pickupGroundItem(
  ctx: Context,
  args: Mutation & {
    itemId: string;
    containerId: string;
    expectedContainerRevision: bigint;
    destinationContainerId: string;
  },
) {
  transaction(
    ctx,
    args,
    "pickup-ground",
    [
      args.itemId,
      args.containerId,
      args.expectedContainerRevision.toString(),
      args.destinationContainerId,
    ],
    (a) => {
      const container = ctx.db.inventoryContainer.id.find(args.containerId);
      const binding = ctx.db.storageBinding.containerId.find(args.containerId);
      const item = ctx.db.inventoryItem.id.find(args.itemId);
      const containerScope = ctx.db.inventoryContainerScope.containerId.find(
        args.containerId,
      );
      if (
        !container ||
        !binding ||
        !binding.placementId.startsWith("ground:") ||
        !item ||
        item.containerId !== container.id ||
        item.equipmentSlot ||
        container.parentItemId ||
        container.carried ||
        inSomeonesArms(ctx.db, container.id)
      )
        throw new SenderError("Ground item is no longer available");
      const currentContainerRevision = containerScope?.revision ?? 1n;
      if (currentContainerRevision !== args.expectedContainerRevision)
        throw new SenderError("Ground item is no longer available");
      const placement = readGroundPlacement(binding.placementId);
      if (!placement || placement.itemId !== item.id)
        throw new SenderError("Ground item is no longer available");

      requireBoundMove(ctx, a.actor.id, item.id, "");

      const now = ctx.timestamp.microsSinceUnixEpoch;
      const oldOwnerId = item.characterId;
      const crossActor = oldOwnerId !== a.actor.id;
      if (!crossActor) {
        if (!a.groundAccess.position(container, binding, 1.8))
          throw new SenderError("Item is out of reach");
      } else {
        if (placement.version !== 2)
          throw new SenderError(
            "Cross-actor ground pickup requires an admitted ship deck",
          );
        const reader = readCargo(ctx, now);
        const cargoAccess = resolveCargoAccess(reader);
        if ("ok" in cargoAccess)
          throw new SenderError(cargoAccess.error.message);
        if (
          ctx.db.constructionPilotSeat?.characterId.find(a.actor.id) ||
          ctx.db.couchSeat?.characterId.find(a.actor.id)
        )
          throw new SenderError("Stand up before picking up ground items");
        if (
          container.shipId !== cargoAccess.instanceId ||
          placement.instanceId !== cargoAccess.instanceId ||
          placement.deckId !== cargoAccess.deckId
        )
          throw new SenderError("Item is out of reach");
        const geometry = reader.geometry(
          cargoAccess.instanceId,
          cargoAccess.deckId,
        );
        if (!geometry?.supportHeightAt)
          throw new SenderError("Native ground support unavailable");
        const from = {
          shipId: cargoAccess.instanceId,
          deckId: cargoAccess.deckId,
          position: [a.actor.localX, a.actor.localY] as [number, number],
        };
        const to = {
          shipId: cargoAccess.instanceId,
          deckId: cargoAccess.deckId,
          position: [container.localX, container.localY] as [number, number],
        };
        if (!canReachOnDeck(geometry.frame, from, to, 1.8))
          throw new SenderError("Item is out of reach");
        const elevationM = geometry.supportHeightAt(
          container.localX,
          container.localY,
        );
        if (
          !Number.isFinite(elevationM) ||
          Math.abs(placement.elevationM - elevationM) > 0.05
        )
          throw new SenderError("Item is out of reach");
      }

      const ownerItems = crossActor
        ? [...ctx.db.inventoryItem.by_character.filter(oldOwnerId)]
        : a.data.items;
      const ownerContainers = crossActor
        ? [...ctx.db.inventoryContainer.by_character.filter(oldOwnerId)]
        : a.data.containers;
      const subtreeItems: typeof ownerItems = [];
      const subtreeContainers: typeof ownerContainers = [];
      const seenItems = new Set<string>();
      const seenContainers = new Set<string>();
      const collectSubtree = (id: string, depth: number) => {
        if (depth > 6 || seenItems.has(id))
          throw new SenderError("Container cycle or nesting limit");
        const found = ownerItems.find((i) => i.id === id);
        if (!found) throw new SenderError("Ground item is no longer available");
        seenItems.add(id);
        subtreeItems.push(found);
        for (const child of ownerContainers.filter(
          (c) => c.parentItemId === id,
        )) {
          if (seenContainers.has(child.id))
            throw new SenderError("Container cycle or nesting limit");
          seenContainers.add(child.id);
          subtreeContainers.push(child);
          for (const nested of ownerItems.filter(
            (i) => i.containerId === child.id,
          ))
            collectSubtree(nested.id, depth + 1);
        }
      };
      collectSubtree(item.id, 0);

      const oldOwnerBefore =
        crossActor && oldOwnerId
          ? legacyInventorySnapshot(ctx, oldOwnerId)
          : undefined;

      const baseItems = crossActor
        ? [
            ...a.data.items,
            ...subtreeItems.map((i) => ({ ...i, characterId: a.actor.id })),
          ]
        : a.data.items;
      const baseContainers = crossActor
        ? [
            ...a.data.containers,
            ...subtreeContainers.map((c) => ({
              ...c,
              characterId: a.actor.id,
            })),
          ]
        : a.data.containers.filter((c) => c.id !== container.id);

      let placed: InventoryLocation | undefined;
      if (
        !args.destinationContainerId &&
        a.defs.item(item).equipSlot === "back" &&
        (item.quantity ?? 1) === 1 &&
        !missingItemLevel(ctx, a.actor.id, item) &&
        !wouldBind(ctx, item) &&
        !a.data.items.some((i) => i.equipmentSlot === "back")
      ) {
        placed = {
          containerId: "",
          equipmentSlot: "back",
          x: 0,
          y: 0,
          rotated: false,
        };
      } else {
        const targets = destinations(a, args.destinationContainerId);
        // Temporarily give the root item a valid staging container only if needed for search;
        // firstInventoryPlacement replaces the root item's location during validation.
        const searchSnapshot = {
          items: baseItems,
          containers: crossActor
            ? [...baseContainers, container]
            : a.data.containers,
        };
        for (const targetId of targets) {
          const found = firstInventoryPlacement(
            searchSnapshot,
            a.defs.grid,
            LIQUID_DENSITY_KG_PER_LITRE,
            a.pockets!.id,
            a.carryLimitKg,
            item.id,
            targetId,
          );
          if (found) {
            placed = found;
            break;
          }
        }
      }
      if (!placed)
        throw new SenderError("No room or payload capacity in the destination");

      const finalItems = baseItems.map((i) =>
        i.id === item.id ? { ...i, ...placed! } : i,
      );
      validateInventory(
        { items: finalItems, containers: baseContainers },
        a.defs.grid,
        LIQUID_DENSITY_KG_PER_LITRE,
        a.pockets!.id,
        a.carryLimitKg,
      );

      const updatedRoot = {
        ...item,
        characterId: a.actor.id,
        ...placed,
      };
      ctx.db.inventoryItem.id.update(updatedRoot);
      if (crossActor) {
        for (const childItem of subtreeItems)
          if (childItem.id !== item.id)
            ctx.db.inventoryItem.id.update({
              ...childItem,
              characterId: a.actor.id,
            });
        for (const childContainer of subtreeContainers)
          ctx.db.inventoryContainer.id.update({
            ...childContainer,
            characterId: a.actor.id,
          });
        if (ctx.db.inventoryHotbar && oldOwnerId) {
          for (const h of ctx.db.inventoryHotbar.by_character.filter(
            oldOwnerId,
          ))
            if (seenItems.has(h.itemId))
              ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
        }
      }
      if (updatedRoot.equipmentSlot) bindWorn(ctx, a.actor.id, item.id);
      showPassing(ctx, a.actor, "take", item.definitionId, {
        at: [container.localX, container.localY],
        heightM: LIES_M,
      });
      bindPickedUp(ctx, a.actor.id, item.id);
      ctx.db.storageBinding.id.delete(binding.id);
      ctx.db.inventoryContainer.id.delete(container.id);
      recordItemMove(ctx, item, updatedRoot, {
        causationId: a.causationId ?? `pickup:${a.actor.id}`,
        actorId: a.actor.id,
      });
      if (crossActor && oldOwnerId && oldOwnerBefore) {
        synchronizeLegacyInventory(ctx, oldOwnerId, oldOwnerBefore);
        const oldState = ctx.db.inventoryState.characterId.find(oldOwnerId);
        if (oldState)
          ctx.db.inventoryState.characterId.update({
            ...oldState,
            revision: oldState.revision + 1n,
          });
      }
      markShipFlightDirty(ctx, container.shipId);
    },
  );
}

/** One explicit decision on a carried stack. Keep the item, pin, source, binding
 * and exact quantity. This works even after the technology ceiling falls. */
export function useOrdinaryStock(
  ctx: Context,
  args: Mutation & { itemId: string; fromGrade: number; grade: number },
) {
  const { itemId, fromGrade, grade } = args;
  transaction(
    ctx,
    args,
    "use-ordinary-stock",
    [itemId, fromGrade, grade],
    (a) => {
      const item = a.data.items.find((i) => i.id === itemId);
      if (
        !item ||
        !a.canItem(itemId) ||
        !a.carriedContainer(item.containerId) ||
        item.equipmentSlot
      )
        throw new SenderError("Carry the material first");
      if (
        !gradedMaterial(item.definitionId) ||
        item.grade !== fromGrade ||
        grade < 1 ||
        grade >= fromGrade
      )
        throw new SenderError("Choose a lower grade for this stack");
      ctx.db.inventoryItem.id.update({ ...item, grade });
    },
  );
}
/** Split an accessible non-equipped, non-ground stack into a new item UUID with the exact same pin. */
export function splitStack(
  ctx: Context,
  args: Mutation & {
    itemId: string;
    splitQuantity: number;
    destinationContainerId: string;
    x: number;
    y: number;
    rotated: boolean;
  },
) {
  transaction(
    ctx,
    args,
    "split-stack",
    [
      args.itemId,
      args.splitQuantity,
      args.destinationContainerId,
      args.x,
      args.y,
      args.rotated,
    ],
    (a) => {
      if (!a.canItem(args.itemId))
        throw new SenderError("Item is out of reach");
      const source = a.data.items.find((i) => i.id === args.itemId)!;
      if (source.equipmentSlot)
        throw new SenderError("Unequip item before splitting stack");
      if (ground(a, source.containerId))
        throw new SenderError("Pick up ground item before splitting stack");
      if (a.data.containers.some((c) => c.parentItemId === source.id))
        throw new SenderError("Container or reservoir items cannot stack");
      const def = a.defs.item(source);
      const maxStack = def.maxStack ?? 1;
      if (maxStack <= 1)
        throw new SenderError("Item cannot be stacked or split");
      const sourceQty = source.quantity ?? 1;
      if (
        !Number.isInteger(args.splitQuantity) ||
        args.splitQuantity < 1 ||
        args.splitQuantity >= sourceQty
      )
        throw new SenderError(
          "Split quantity must be between 1 and stack size minus 1",
        );
      if (
        !a.canContainer(args.destinationContainerId) ||
        ground(a, args.destinationContainerId)
      )
        throw new SenderError("Destination is out of reach");
      const childId = ctx.newUuidV4().toString();
      if (
        ctx.db.inventoryItem.id.find(childId) ||
        ctx.db.inventoryContainer.id.find(childId)
      )
        throw new SenderError("Item identity conflict");
      const sourcePin = a.defs.pin(source);
      a.defs.override(childId, source.definitionId, sourcePin);
      const updatedSource = {
        ...source,
        quantity: sourceQty - args.splitQuantity,
      };
      const child = {
        id: childId,
        characterId: a.actor.id,
        definitionId: source.definitionId,
        containerId: args.destinationContainerId,
        equipmentSlot: "",
        x: args.x,
        y: args.y,
        rotated: args.rotated,
        quantity: args.splitQuantity,
        grade: source.grade ?? 1,
      };
      const candidateItems = [
        ...a.data.items.map((i) => (i.id === source.id ? updatedSource : i)),
        child,
      ];
      validateInventory(
        { ...a.data, items: candidateItems },
        a.defs.grid,
        LIQUID_DENSITY_KG_PER_LITRE,
        a.pockets!.id,
        a.carryLimitKg,
      );
      ctx.db.inventoryItem.id.update(updatedSource);
      ctx.db.inventoryItem.insert(child);
      const sourceOrigin = ctx.db.inventoryItemPin?.itemId.find(
        source.id,
      )?.source;
      commitPin(
        ctx,
        a.defs,
        childId,
        sourceOrigin === CRAFTED_ITEM_SOURCE
          ? sourceOrigin
          : restrictedSource(ctx, source.id),
      );
      // Splitting a stack must not create a transferable copy of restricted goods.
      keepStackMarks(ctx, source.id, childId);
      const cause = {
        causationId: a.causationId ?? `split:${a.actor.id}`,
        actorId: a.actor.id,
      };
      recordLifecycleEvent(
        ctx,
        {
          objectId: source.id,
          objectKind: "item",
          definitionRef: source.definitionId,
          frameId: source.containerId,
        },
        "object.updated",
        cause,
        {
          quantity: updatedSource.quantity,
          splitTo: childId,
          splitQuantity: args.splitQuantity,
        },
      );
      recordLifecycleEvent(
        ctx,
        {
          objectId: childId,
          objectKind: "item",
          definitionRef: child.definitionId,
          frameId: child.containerId,
        },
        "object.created",
        cause,
        { quantity: child.quantity, splitFrom: source.id },
      );
    },
  );
}

/** Merge two accessible non-equipped, non-ground stacks sharing definitionId and exact ItemPin. */
export function mergeStacks(
  ctx: Context,
  args: Mutation & { sourceItemId: string; targetItemId: string },
) {
  transaction(
    ctx,
    args,
    "merge-stacks",
    [args.sourceItemId, args.targetItemId],
    (a) => {
      if (args.sourceItemId === args.targetItemId)
        throw new SenderError("Source and target items must be distinct");
      if (!a.canItem(args.sourceItemId) || !a.canItem(args.targetItemId))
        throw new SenderError("Items must be within reach");
      const source = a.data.items.find((i) => i.id === args.sourceItemId)!;
      const target = a.data.items.find((i) => i.id === args.targetItemId)!;
      if (source.equipmentSlot || target.equipmentSlot)
        throw new SenderError("Unequip items before merging stacks");
      if (ground(a, source.containerId) || ground(a, target.containerId))
        throw new SenderError("Pick up ground items before merging stacks");
      if (
        a.data.containers.some(
          (c) => c.parentItemId === source.id || c.parentItemId === target.id,
        )
      )
        throw new SenderError("Container or reservoir items cannot stack");
      if (source.definitionId !== target.definitionId)
        throw new SenderError("Only identical item definitions can merge");
      if ((source.grade ?? 1) !== (target.grade ?? 1))
        throw new SenderError("Material grades differ");
      refuseMixedStacks(ctx, source.id, target.id);
      const binding = ctx.db.itemBinding?.itemId.find(source.id);
      if (stackMark(ctx, source.id) !== stackMark(ctx, target.id))
        throw new SenderError(
          "Stacks with different trade restrictions cannot merge",
        );
      const sourcePin = a.defs.pin(source);
      const targetPin = a.defs.pin(target);
      if (
        sourcePin.itemRevision !== targetPin.itemRevision ||
        sourcePin.weaponRevision !== targetPin.weaponRevision
      )
        throw new SenderError(
          "Items with different definition revisions cannot merge",
        );
      const def = a.defs.item(target);
      const maxStack = def.maxStack ?? 1;
      if (maxStack <= 1) throw new SenderError("Item cannot be stacked");
      const sourceQty = source.quantity ?? 1;
      const targetQty = target.quantity ?? 1;
      if (targetQty >= maxStack)
        throw new SenderError("Target stack is already full");
      const moved = Math.min(sourceQty, maxStack - targetQty);
      const nextTargetQty = targetQty + moved;
      const nextSourceQty = sourceQty - moved;
      const updatedTarget = { ...target, quantity: nextTargetQty };
      const candidateItems = a.data.items.flatMap((i) => {
        if (i.id === target.id) return [updatedTarget];
        if (i.id === source.id)
          return nextSourceQty > 0
            ? [{ ...source, quantity: nextSourceQty }]
            : [];
        return [i];
      });
      validateInventory(
        { ...a.data, items: candidateItems },
        a.defs.grid,
        LIQUID_DENSITY_KG_PER_LITRE,
        a.pockets!.id,
        a.carryLimitKg,
      );
      const cause = {
        causationId: a.causationId ?? `merge:${a.actor.id}`,
        actorId: a.actor.id,
      };
      ctx.db.inventoryItem.id.update(updatedTarget);
      if (
        ctx.db.inventoryItemPin?.itemId.find(source.id)?.source ===
        CRAFTED_ITEM_SOURCE
      ) {
        const targetPin = ctx.db.inventoryItemPin.itemId.find(target.id);
        if (targetPin && targetPin.source !== CRAFTED_ITEM_SOURCE)
          ctx.db.inventoryItemPin.itemId.update({
            ...targetPin,
            source: CRAFTED_ITEM_SOURCE,
          });
      }
      recordLifecycleEvent(
        ctx,
        {
          objectId: target.id,
          objectKind: "item",
          definitionRef: target.definitionId,
          frameId: target.containerId,
        },
        "object.updated",
        cause,
        { quantity: nextTargetQty, mergedFrom: source.id, added: moved },
      );
      if (nextSourceQty > 0) {
        ctx.db.inventoryItem.id.update({ ...source, quantity: nextSourceQty });
        recordLifecycleEvent(
          ctx,
          {
            objectId: source.id,
            objectKind: "item",
            definitionRef: source.definitionId,
            frameId: source.containerId,
          },
          "object.updated",
          cause,
          { quantity: nextSourceQty, mergedInto: target.id, removed: moved },
        );
      } else {
        ctx.db.inventoryItem.id.delete(source.id);
        if (binding) ctx.db.itemBinding.itemId.delete(source.id);
        if (ctx.db.inventoryItemPin?.itemId.find(source.id))
          ctx.db.inventoryItemPin.itemId.delete(source.id);
        if (ctx.db.weaponEnergy?.itemId.find(source.id))
          ctx.db.weaponEnergy.itemId.delete(source.id);
        if (ctx.db.inventoryHotbar) {
          for (const h of ctx.db.inventoryHotbar.by_character.filter(
            a.actor.id,
          ))
            if (h.itemId === source.id)
              ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
        }
        recordLifecycleEvent(
          ctx,
          {
            objectId: source.id,
            objectKind: "item",
            definitionRef: source.definitionId,
            frameId: source.containerId,
          },
          "object.destroyed",
          cause,
          { reason: "merged", mergedInto: target.id },
        );
      }
    },
  );
}
