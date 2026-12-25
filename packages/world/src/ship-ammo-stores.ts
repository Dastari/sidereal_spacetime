/**
 * The magazines and missile racks of a ship as ordinary containers: what lies in them is what the
 * guns fire. A shot only adds to `shipAmmoSpent`; the goods follow every few seconds, a missile at
 * once, so that a fight does not write whole stacks. The ships of other crews and the batteries of
 * stations have no containers and keep the ledger alone (`shipReserve`).
 */
import { CREDITS } from "@sidereal/content/currencies";
import {
  shipAmmoItemId,
  shipAmmoPrice,
} from "@sidereal/content/ship-ammunition";
import type { ScopedItem } from "@sidereal/sim/scoped-inventory";
import {
  magazineLook,
  magazinePlace,
  magazineRack,
  missingRounds,
  roundsPerPlace,
  sharePlaces,
  takeRounds,
  type RoundsIn,
} from "@sidereal/sim/ship-magazine";
import { magazineSockets } from "@sidereal/sim/ship-magazine-places";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { isTestCopy, keepTestMark, refuseMixedStacks } from "./armoury";
import { constructionCollision } from "./construction-doors";
import type world from "./index";
import { visitedDeck } from "./interior-visibility";
import { itemDefinitions } from "./item-definitions";
import { recordLifecycleEvent } from "./lifecycle";
import {
  STOCKED_CARGO_DEFINITION_REVISION,
  insertShipStock,
} from "./ship-cargo-operator";
import {
  readShipArmament,
  type WeaponRig,
} from "./ship-mount-activation";
import { qualifyCargoAccessPoint } from "./scoped-inventory";
import { changeMoney } from "./wallet";
import { periodStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db">;
type Db = Reader["db"];
type Layout = NonNullable<ReturnType<typeof readShipArmament>>;
type Ammo = Layout["definitions"]["ammoTypes"][number];
const STANDING_M = 6 / 32;
const gramsOf = (ammo: Ammo) =>
  Math.max(1, Math.round(1000 * ammo.massKgPerRound));
const pendingKey = (slot: string, ammoType: string) =>
  JSON.stringify([slot, ammoType]);

/** By mount: the container of every magazine aboard. */
export function magazineBoxes(db: Db, shipId: string) {
  const out = new Map<string, { containerId: string; component: string }>();
  for (const b of db.instanceInventoryBinding?.by_instance.filter(shipId) ??
    []) {
    const place = magazinePlace(b.placedObjectId);
    if (place)
      out.set(place.mountId, {
        containerId: b.containerId,
        component: place.component,
      });
  }
  return out;
}
/** What the guns of this ship fire from a magazine, in the order of its mounts. One that feeds no
 * gun holds the plainest rounds it takes, so that nobody gains by it. */
export function kindsIn(rig: WeaponRig, mountId: string): Ammo[] {
  const mag = rig.installed(mountId)?.magazine;
  if (!mag) return [];
  const takes = rig.definitions.ammoTypes.filter(
      (a) => a.ammoClass === mag.ammoClass && mag.ammoTypes.includes(a.id),
    ),
    fired = new Set(
      rig.mounts.map(({ id }) => rig.installed(id)?.weapon?.ammoType),
    ),
    used = takes.filter((a) => fired.has(a.id));
  if (used.length) return used;
  const perKg = (a: Ammo) => shipAmmoPrice(a.id) / a.massKgPerRound;
  return [...takes].sort((a, b) => perKg(a) - perKg(b)).slice(0, 1);
}
const itemsIn = (db: Db, containerId: string) => [
  ...db.inventoryItem.by_container.filter(containerId),
];
const countOf = (
  items: Iterable<{ definitionId: string; quantity?: number }>,
  definitionId: string,
) => {
  let n = 0;
  for (const i of items)
    if (i.definitionId === definitionId) n += i.quantity ?? 1;
  return n;
};

/** How much of one kind a magazine still feeds, in grams of the part's own list, and how much it can. */
export function magazineFeed(
  db: Db,
  rig: WeaponRig,
  boxes: ReturnType<typeof magazineBoxes>,
  mountId: string,
  ammo: Ammo,
) {
  const mag = rig.installed(mountId)!.magazine!,
    slot = mountSlotKey(rig.shipId, mountId),
    box = boxes.get(mountId),
    whole = Math.floor(1000 * mag.capacityKg);
  if (!box) {
    const spent = Number(db.shipReserve.key.find(slot)?.spentGrams ?? 0n);
    return { capacity: whole, available: Math.max(0, whole - spent) };
  }
  const id = shipAmmoItemId(ammo.id),
    grams = gramsOf(ammo),
    pending = Number(
      db.shipAmmoSpent.key.find(pendingKey(slot, ammo.id))?.grams ?? 0n,
    ),
    kinds = kindsIn(rig, mountId),
    places = sharePlaces(
      magazineRack(box.component)!.policy.slots.length,
      kinds.map((k) => k.id),
    )[kinds.findIndex((k) => k.id === ammo.id)],
    available = Math.max(
      0,
      countOf(itemsIn(db, box.containerId), id) * grams - pending,
    );
  return {
    capacity: Math.max(
      available,
      (places ?? 0) * roundsPerPlace(box.component, id) * grams,
    ),
    available,
  };
}

/** By item: how many rounds are missing until the magazine is full. */
export function magazineNeeds(
  db: Db,
  rig: WeaponRig,
  boxes: ReturnType<typeof magazineBoxes>,
  mountId: string,
) {
  const { component, containerId } = boxes.get(mountId)!,
    needs = new Map<string, number>(),
    kinds = kindsIn(rig, mountId),
    add = (id: string, n: number) => needs.set(id, (needs.get(id) ?? 0) + n);
  for (const { definitionId, quantity } of missingRounds(
    component,
    kinds.map((k) => shipAmmoItemId(k.id)),
    itemsIn(db, containerId),
  ))
    add(definitionId, quantity);
  for (const kind of kinds) {
    const row = db.shipAmmoSpent.key.find(
      pendingKey(mountSlotKey(rig.shipId, mountId), kind.id),
    );
    if (row)
      add(shipAmmoItemId(kind.id), Math.floor(Number(row.grams) / gramsOf(kind)));
  }
  return needs;
}

/** Rounds left the magazine. Goods with a place of their own go at once, loose ones wait. */
export function fireFromMagazine(
  ctx: Context,
  shipId: string,
  mountId: string,
  ammo: Ammo,
  grams: bigint,
) {
  const { db } = ctx,
    box = magazineBoxes(db, shipId).get(mountId);
  if (!box) return false;
  const slot = mountSlotKey(shipId, mountId),
    key = pendingKey(slot, ammo.id),
    old = db.shipAmmoSpent.key.find(key);
  if (old) db.shipAmmoSpent.key.update({ ...old, grams: old.grams + grams });
  else db.shipAmmoSpent.insert({ key, slot, ammoType: ammo.id, grams });
  if (roundsPerPlace(box.component, shipAmmoItemId(ammo.id)) === 1)
    settleMagazine(ctx, shipId, mountId, box.containerId);
  return true;
}

/** Take the rounds that were fired out of the goods. */
function settleMagazine(
  ctx: Context,
  shipId: string,
  mountId: string,
  containerId: string,
) {
  const { db } = ctx,
    rig = readShipArmament(ctx, shipId);
  for (const row of [
    ...db.shipAmmoSpent.by_slot.filter(mountSlotKey(shipId, mountId)),
  ]) {
    const ammo = rig?.definitions.ammoTypes.find((a) => a.id === row.ammoType);
    if (!ammo) continue;
    const grams = gramsOf(ammo),
      id = shipAmmoItemId(ammo.id),
      items = itemsIn(db, containerId),
      rounds = Math.min(
        Math.floor(Number(row.grams) / grams),
        countOf(items, id),
      );
    for (const { item, left } of takeRounds(items, id, rounds) ?? []) {
      if (left) db.inventoryItem.id.update({ ...item, quantity: left });
      else removeItem(ctx, item.id);
    }
    const rest = Number(row.grams) - rounds * grams;
    // Less than one round, or more than there was.
    if (rest > 0 && rest < grams)
      db.shipAmmoSpent.key.update({ ...row, grams: BigInt(rest) });
    else db.shipAmmoSpent.key.delete(row.key);
  }
}
/** Before somebody reaches into a container, or a ship is taken apart. */
export function settleMagazineOf(ctx: Context, containerId: string) {
  const scope = ctx.db.inventoryContainerScope.containerId.find(containerId),
    place = scope?.instanceId && magazinePlace(scope.placedObjectId);
  if (place)
    settleMagazine(ctx, scope.instanceId, place.mountId, containerId);
}
function removeItem({ db }: Context, id: string) {
  db.inventoryItemMembership.itemId.delete(id);
  db.inventoryItemPin.itemId.delete(id);
  db.armouryCopy?.itemId.delete(id);
  db.inventoryItem.id.delete(id);
}

/** The rounds of a magazine that has only its ledger: full but for what was fired. */
function ledgerRounds(
  db: Db,
  rig: Layout,
  mountId: string,
  component: string,
): RoundsIn[] {
  const slot = mountSlotKey(rig.shipId, mountId),
    kinds = kindsIn(rig, mountId),
    typed = new Map(
      [...db.shipAmmoSpent.by_slot.filter(slot)].map((r) => [
        r.ammoType,
        Number(r.grams),
      ]),
    );
  let owed = Number(db.shipReserve.key.find(slot)?.spentGrams ?? 0n);
  let stock = missingRounds(
    component,
    kinds.map((k) => shipAmmoItemId(k.id)),
    [],
  ).map((r, i) => ({ ...r, id: `${i}` }));
  const take = (kind: Ammo, grams: number) => {
    const id = shipAmmoItemId(kind.id),
      rounds = Math.min(
        countOf(stock, id),
        Math.ceil(Math.min(owed, grams) / gramsOf(kind)),
      );
    const left = new Map(
      (takeRounds(stock, id, rounds) ?? []).map((t) => [t.item.id, t.left]),
    );
    stock = stock.flatMap((r) => {
      const quantity = left.get(r.id) ?? r.quantity;
      return quantity ? [{ ...r, quantity }] : [];
    });
    owed = Math.max(0, owed - rounds * gramsOf(kind));
  };
  for (const kind of kinds) take(kind, typed.get(kind.id) ?? 0);
  // Fired before rounds were told apart, or more of one kind than has its places now.
  for (const kind of kinds) take(kind, owed);
  return stock.map(({ id: _, ...r }) => r);
}

/** What is in each magazine now, whole rounds only. */
export function roundsIn(ctx: Reader, shipId: string) {
  const { db } = ctx,
    rig = readShipArmament(ctx, shipId),
    boxes = magazineBoxes(db, shipId);
  return (rig?.doc.mounts ?? []).flatMap(({ id: mountId, component }) => {
    if (!rig!.installed(mountId)?.magazine) return [];
    const box = boxes.get(mountId),
      held = box
        ? itemsIn(db, box.containerId).filter((i) => !isTestCopy(ctx, i.id))
        : ledgerRounds(db, rig!, mountId, component);
    const pending = new Map(
      box &&
        [
          ...db.shipAmmoSpent.by_slot.filter(mountSlotKey(shipId, mountId)),
        ].map((r) => [shipAmmoItemId(r.ammoType), r]),
    );
    return [...new Set(held.map((r) => r.definitionId))].flatMap(
      (definitionId) => {
        const spent = pending.get(definitionId),
          ammo =
            spent &&
            rig!.definitions.ammoTypes.find((a) => a.id === spent.ammoType),
          quantity =
            countOf(held, definitionId) -
            (ammo ? Math.floor(Number(spent.grams) / gramsOf(ammo)) : 0);
        return quantity > 0 ? [{ mountId, definitionId, quantity }] : [];
      },
    );
  });
}

type Scope = NonNullable<
  ReturnType<Db["inventoryContainerScope"]["containerId"]["find"]>
>;
/** Where the magazines of the ship stand now, and where one reaches into them. Undefined without its
 * plan. */
function magazineSpots(ctx: Context, shipId: string) {
  const { db } = ctx,
    instance = db.constructionInstance.id.find(shipId),
    rig = instance && readShipArmament(ctx, shipId);
  if (!rig) return undefined;
  const [deck] = db.constructionDeck.by_instance.filter(shipId);
  if (!deck) return undefined;
  const z = deck.elevation + STANDING_M;
  let frame: ReturnType<typeof constructionCollision> | undefined;
  return magazineSockets(rig.doc, rig.catalog).map((socket) => {
    const placedObjectId = `${shipId}:${deck.id}:${socket.key}`;
    const reach = () =>
      socket.approachesM.find(([x, y]) =>
        qualifyCargoAccessPoint(
          {
            kind: "instance",
            instanceId: shipId,
            deckId: deck.id,
            placedObjectId,
            instanceRevision: instance!.revision,
            accessPointM: [x, y, z],
          },
          {
            instanceRevision: instance!.revision,
            frame: (frame ??= constructionCollision(ctx, instance!, deck.id)),
            supportHeightAt: () => z,
          },
        ),
      );
    return {
      ...{ socket, placedObjectId, deckId: deck.id, reach },
      scopeAt: ([x, y]: readonly [number, number]) => ({
        rootKind: "instance",
        rootCharacterId: "",
        instanceId: shipId,
        deckId: deck.id,
        placedObjectId,
        instanceRevision: instance!.revision,
        definitionRevision: STOCKED_CARGO_DEFINITION_REVISION,
        accessX: x,
        accessY: y,
        accessZ: z,
        lifecycle: "active",
      }),
    };
  });
}

/** Give every magazine that has none its container, with the rounds that its ledger says. */
export function fitMagazines(ctx: Context, shipId: string) {
  const { db } = ctx,
    boxes = magazineBoxes(db, shipId),
    rig = readShipArmament(ctx, shipId);
  if (!rig) return;
  for (const { socket, placedObjectId, deckId, reach, scopeAt } of magazineSpots(
    ctx,
    shipId,
  ) ?? []) {
    const { mountId, component } = socket,
      rack = magazineRack(component)!;
    if (boxes.has(mountId) || !rig.installed(mountId)?.magazine) continue;
    const at = reach();
    // Nobody can stand in front of it: it feeds the guns as before.
    if (!at) continue;
    const id = ctx.newUuidV4().toString(),
      scope = scopeAt(at),
      box = {
        ...{ id, characterId: "", parentItemId: "", kind: "grid" },
        ...{ name: socket.name, width: rack.width, height: rack.height },
        ...{ maxMassKg: rack.maxMassKg, capacityLitres: 0, amountLitres: 0 },
        ...{ liquidType: "", shipId, carried: false },
        localX: socket.centreM[0],
        localY: socket.centreM[1],
      },
      rounds = ledgerRounds(db, rig, mountId, component);
    db.inventoryContainer.insert(box);
    db.inventoryContainerScope.insert({
      ...scope,
      containerId: id,
      rootContainerId: id,
      revision: 1n,
    });
    db.instanceInventoryBinding.insert({
      placedObjectId,
      containerId: id,
      instanceId: shipId,
      deckId,
      definitionRevision: scope.definitionRevision,
    });
    db.inventoryContainerSlotPolicy.insert({
      containerId: id,
      instanceId: shipId,
      fixtureKind: rack.policy.fixtureKind,
      policyJson: JSON.stringify(rack.policy),
      revision: 1n,
    });
    insertShipStock(ctx, itemDefinitions(ctx), box, scope, rounds);
    dropLedger(db, mountSlotKey(shipId, mountId));
  }
}
function dropLedger(db: Context["db"], slot: string) {
  db.shipReserve.key.delete(slot);
  for (const { key } of [...db.shipAmmoSpent.by_slot.filter(slot)])
    db.shipAmmoSpent.key.delete(key);
}

/** The ship was changed: its magazines go along with their parts, and what is new gets places. One
 * whose part is gone is taken away with its rounds; whoever took it out has given them back. */
export function settleMagazines(
  ctx: Context,
  shipId: string,
  renamed: readonly { from: string; to: string }[] = [],
) {
  const { db } = ctx,
    spots = magazineSpots(ctx, shipId);
  if (!spots) return;
  const bindings = [
    ...db.instanceInventoryBinding.by_instance.filter(shipId),
  ].flatMap((row) => {
    const place = magazinePlace(row.placedObjectId);
    return place ? [{ row, ...place }] : [];
  });
  for (const { row } of bindings)
    db.instanceInventoryBinding.placedObjectId.delete(row.placedObjectId);
  for (const { row, mountId, component } of bindings) {
    const { containerId } = row,
      now = renamed.find((r) => r.from === mountId)?.to ?? mountId,
      spot = spots.find(
        ({ socket }) =>
          socket.mountId === now && socket.component === component,
      );
    if (!spot) {
      for (const { id } of itemsIn(db, containerId)) removeItem(ctx, id);
      db.inventoryContainerSlotPolicy.containerId.delete(containerId);
      db.inventoryContainerScope.containerId.delete(containerId);
      db.inventoryContainer.id.delete(containerId);
      dropLedger(db, mountSlotKey(shipId, mountId));
      continue;
    }
    const { socket, placedObjectId, deckId } = spot,
      scope: Scope =
        db.inventoryContainerScope.containerId.find(containerId)!;
    db.instanceInventoryBinding.insert({ ...row, placedObjectId, deckId });
    db.inventoryContainer.id.update({
      ...db.inventoryContainer.id.find(containerId)!,
      localX: socket.centreM[0],
      localY: socket.centreM[1],
    });
    db.inventoryContainerScope.containerId.update({
      ...scope,
      // Closed in for now: the guns still feed from it, and nobody reaches it from elsewhere.
      ...spot.scopeAt(spot.reach() ?? socket.centreM),
      revision: scope.revision + 1n,
    });
  }
  fitMagazines(ctx, shipId);
}

const SETTLE_MICROS = 5_000_000n;
/** Ships whose magazines have been looked at, by their revision. The module forgets it with itself. */
const looked = new Map<string, bigint>();
/** Every few seconds: the goods follow what was fired, and one ship that has no containers yet gets
 * them. */
export function stepMagazines(ctx: Context, previous: bigint | undefined) {
  const { db } = ctx;
  if (!periodStarts(previous, ctx.timestamp.microsSinceUnixEpoch, SETTLE_MICROS))
    return;
  const slots = new Set<string>();
  for (const row of db.shipAmmoSpent.iter()) if (row.grams) slots.add(row.slot);
  for (const slot of slots) {
    const cut = slot.lastIndexOf("/"),
      [shipId, mountId] = [slot.slice(0, cut), slot.slice(cut + 1)],
      box = magazineBoxes(db, shipId).get(mountId);
    if (box) settleMagazine(ctx, shipId, mountId, box.containerId);
  }
  // Only ships that somebody owns: other crews come and go with the ledger.
  for (const { shipId } of db.gameShipAccess.iter()) {
    const revision = db.constructionInstance.id.find(shipId)?.revision;
    if (revision === undefined || looked.get(shipId) === revision) continue;
    looked.set(shipId, revision);
    fitMagazines(ctx, shipId);
    return;
  }
}

/** Part of a stack got a place of its own, or was put to other rounds (`stack-move.ts`). */
export function writeStackMove(
  ctx: Context,
  {
    fromId,
    inserted,
    mergedInto,
    removed,
    cause,
  }: {
    fromId: string;
    inserted: readonly ScopedItem[];
    mergedInto?: string;
    removed: boolean;
    cause: { causationId: string; actorId?: string };
  },
) {
  const { db } = ctx,
    from = db.inventoryItem.id.find(fromId)!,
    log = (
      item: { id: string; definitionId: string; containerId: string },
      kind: "object.created" | "object.updated" | "object.destroyed",
      payload: Record<string, string | number>,
    ) =>
      recordLifecycleEvent(
        ctx,
        {
          objectId: item.id,
          objectKind: "item",
          definitionRef: item.definitionId,
          frameId: item.containerId,
        },
        kind,
        cause,
        payload,
      );
  const pin = db.inventoryItemPin.itemId.find(fromId);
  if (mergedInto) {
    refuseMixedStacks(ctx, fromId, mergedInto);
    const other = db.inventoryItemPin.itemId.find(mergedInto);
    if (
      pin?.itemRevision !== other?.itemRevision ||
      pin?.weaponRevision !== other?.weaponRevision
    )
      throw new SenderError("These rounds are of another make");
    if (pin?.source === CRAFTED_ITEM_SOURCE && other)
      db.inventoryItemPin.itemId.update({ ...other, source: pin.source });
    const onto = db.inventoryItem.id.find(mergedInto)!;
    log(onto, "object.updated", {
      quantity: onto.quantity,
      mergedFrom: fromId,
    });
  }
  for (const item of inserted) {
    const root = db.inventoryContainerScope.containerId.find(
      item.containerId,
    )!;
    db.inventoryItem.insert({
      ...from,
      id: item.id,
      characterId: root.rootCharacterId,
      containerId: item.containerId,
      equipmentSlot: "",
      x: item.x,
      y: item.y,
      rotated: item.rotated,
      quantity: item.quantity ?? 1,
    });
    db.inventoryItemMembership.insert({
      itemId: item.id,
      revision: 1n,
      containerId: item.containerId,
      rootContainerId: root.rootContainerId,
      rootCharacterId: root.rootCharacterId,
    });
    if (pin) db.inventoryItemPin.insert({ ...pin, itemId: item.id });
    keepTestMark(ctx, fromId, item.id);
    log(item, "object.created", {
      quantity: item.quantity ?? 1,
      splitFrom: fromId,
    });
  }
  if (removed) {
    log(from, "object.destroyed", {
      reason: "merged",
      mergedInto: mergedInto ?? "",
    });
    removeItem(ctx, fromId);
  }
}

/** Fill a magazine with new rounds, as many as there are. Returns what went in. */
export function loadMagazine(
  ctx: Context,
  shipId: string,
  mountId: string,
  has: (definitionId: string) => number,
) {
  const { db } = ctx,
    rig = readShipArmament(ctx, shipId),
    box = magazineBoxes(db, shipId).get(mountId),
    loaded: Record<string, number> = {};
  if (!rig || !box) return loaded;
  settleMagazine(ctx, shipId, mountId, box.containerId);
  const container = db.inventoryContainer.id.find(box.containerId)!,
    scope = db.inventoryContainerScope.containerId.find(box.containerId)!,
    fresh: RoundsIn[] = [];
  for (const gap of missingRounds(
    box.component,
    kindsIn(rig, mountId).map((k) => shipAmmoItemId(k.id)),
    itemsIn(db, box.containerId),
  )) {
    const quantity = Math.min(
      gap.quantity,
      has(gap.definitionId) - (loaded[gap.definitionId] ?? 0),
    );
    if (quantity <= 0) continue;
    loaded[gap.definitionId] = (loaded[gap.definitionId] ?? 0) + quantity;
    const old = gap.itemId && db.inventoryItem.id.find(gap.itemId);
    if (old)
      db.inventoryItem.id.update({ ...old, quantity: old.quantity + quantity });
    else fresh.push({ ...gap, quantity });
  }
  if (Object.keys(loaded).length) {
    insertShipStock(ctx, itemDefinitions(ctx), container, scope, fresh);
    db.inventoryContainerScope.containerId.update({
      ...scope,
      revision: scope.revision + 1n,
    });
  }
  return loaded;
}

/** The magazines in the rooms that the caller sees aboard: one row each, with what lies in every place
 * of it (`magazineLook`). No item and no number. */
export function visibleMagazines(ctx: Parameters<typeof visitedDeck>[0]) {
  const visit = visitedDeck(ctx);
  if (!visit) return [];
  const { db } = ctx,
    shipId = visit.instance.id,
    rig = readShipArmament(ctx, shipId);
  if (!rig) return [];
  const boxes = magazineBoxes(db, shipId);
  let sight: ReturnType<typeof visit.visibility> | undefined;
  return magazineSockets(rig.doc, rig.catalog).flatMap((socket) => {
    const { mountId, component } = socket;
    if (!rig.installed(mountId)?.magazine) return [];
    const box = boxes.get(mountId),
      scope = box && db.inventoryContainerScope.containerId.find(box.containerId),
      inside: readonly (readonly [number, number])[] = scope
        ? [[scope.accessX, scope.accessY]]
        : [...socket.approachesM.slice(0, 1), socket.centreM];
    if (
      !inside.some(([x, y]) =>
        (sight ??= visit.visibility()).isPointVisible(x, y),
      )
    )
      return [];
    const rackId = `${shipId}:${visit.deck.id}:${socket.key}`;
    return [
      {
        id: rackId,
        rackId,
        slotId: "",
        definitionId: magazineLook(
          component,
          box
            ? itemsIn(db, box.containerId)
            : ledgerRounds(db, rig, mountId, component).map((r, i) => ({
                ...r,
                id: `${i}`,
              })),
        ),
      },
    ];
  });
}
