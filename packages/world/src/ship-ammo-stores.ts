/**
 * The rounds of a player's ship as ordinary goods (#1241). Every weapon that needs them has places of its
 * own and fires from those alone; they fill up by themselves from the cargo grid. The magazines that
 * ships came with before are storage like a crate on the grid. A shot only adds to `shipAmmoSpent`:
 * shells leave their stack every few seconds, a missile at once. The ships of the computer have the same
 * (`crew-ship-rounds.ts`), and the guns of a station follow the same rules, with the magazine of their
 * arm for a cargo grid (`station-gun-stores.ts`). Only gun platforms have no goods and keep the ledger
 * alone (`shipReserve`).
 */
import {
  shipAmmoItemId,
  shipAmmoPrice,
} from "@sidereal/content/ship-ammunition";
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import type { ScopedItem } from "@sidereal/sim/scoped-inventory";
import {
  ammoCapacity,
  ammoLook,
  ammoStore,
  ammoStoreMount,
  gunsOfStation,
  missingRounds,
  OUTSIDE_DECK,
  reloadMs,
  roundsDue,
  roundsPerPlace,
  takeRounds,
  type AmmoStore,
  type RoundsIn,
} from "@sidereal/sim/ship-ammo-store";
import { ammoSockets, type AmmoSocket } from "@sidereal/sim/ship-ammo-places";
import { weaponCycle } from "@sidereal/sim/ship-defense";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { isTestCopy, refuseMixedStacks } from "./armoury";
import { keepStackMarks, stackMark } from "./stack-marks";
import { constructionCollision } from "./construction-doors";
import type world from "./index";
import { visitedDeck } from "./interior-visibility";
import { itemDefinitions } from "./item-definitions";
import { recordLifecycleEvent } from "./lifecycle";
import {
  STOCKED_CARGO_DEFINITION_REVISION,
  insertShipStock,
} from "./ship-cargo-operator";
import { layOutOldOrdnance } from "./old-ordnance";
import { readShipArmament } from "./ship-mount-activation";
import { mountDisabled } from "./ship-shields";
import { consumeShipStores, looseRounds } from "./ship-manifest";
import { qualifyCargoAccessPoint } from "./scoped-inventory";
import { stationGunBroken, stationGunParts } from "./station-gun-parts";
import { periodStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db">;
type Db = Reader["db"];
type Layout = NonNullable<ReturnType<typeof readShipArmament>>;
type Ammo = Layout["definitions"]["ammoTypes"][number];
export type Parts = Pick<Layout, "shipId" | "definitions" | "installed"> & {
  mounts: readonly { id: string }[];
};
/** A ship, or on a station the battery that the mount belongs to. */
const partsOf = (
  ctx: Reader,
  shipId: string,
  mountId: string,
): Parts | undefined =>
  gunsOfStation(shipId)
    ? stationGunParts(ctx.db, shipId, mountId)
    : readShipArmament(ctx, shipId);
const STANDING_M = 6 / 32;
export const gramsOf = (ammo: Ammo) =>
  Math.max(1, Math.round(1000 * ammo.massKgPerRound));
const pendingKey = (slot: string, ammoType: string) =>
  JSON.stringify([slot, ammoType]);

/** By mount: the container of its rounds, for weapons and for magazines. None on a ship that keeps
 * the ledger. */
export function ammoBoxes(db: Db, shipId: string) {
  const out = new Map<string, string>();
  for (const b of db.instanceInventoryBinding?.by_instance.filter(shipId) ??
    []) {
    const mountId = ammoStoreMount(b.placedObjectId);
    if (mountId) out.set(mountId, b.containerId);
  }
  return new Map([...out].sort(([a], [b]) => (a < b ? -1 : 1)));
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
/** The rounds that a weapon fires, and its places for them. */
function weaponRounds(rig: Parts, mountId: string) {
  const part = rig.installed(mountId),
    ammo =
      part?.weapon?.ammoType &&
      rig.definitions.ammoTypes.find((a) => a.id === part.weapon!.ammoType),
    store = part && ammoStore(part);
  if (!ammo || !store || part.magazine) return undefined;
  return { part, ammo, store, itemId: shipAmmoItemId(ammo.id) };
}
/** What a magazine is for: the rounds that the guns of this ship fire. One that feeds no gun holds the
 * plainest it takes, so that nobody gains by it. */
function kindsIn(rig: Parts, mountId: string): Ammo[] {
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
/** The items that belong into the part on a mount. */
const itemsFor = (rig: Parts, mountId: string) => {
  const weapon = weaponRounds(rig, mountId);
  return weapon
    ? [weapon.itemId]
    : kindsIn(rig, mountId).map((k) => shipAmmoItemId(k.id));
};
/** Rounds that were fired and still lie in their stack. */
const firedRounds = (db: Db, slot: string, ammo: Ammo) =>
  Math.floor(
    Number(db.shipAmmoSpent.key.find(pendingKey(slot, ammo.id))?.grams ?? 0n) /
      gramsOf(ammo),
  );

/** How many rounds are in a weapon, and how many it takes. Undefined for one without places. */
export function weaponLoad(
  db: Db,
  rig: Parts,
  boxes: ReturnType<typeof ammoBoxes>,
  mountId: string,
) {
  const weapon = weaponRounds(rig, mountId),
    box = weapon && boxes.get(mountId);
  if (!box) return undefined;
  const { itemId, ammo, store } = weapon;
  return {
    itemId,
    left: Math.max(
      0,
      countOf(itemsIn(db, box), itemId) -
        firedRounds(db, mountSlotKey(rig.shipId, mountId), ammo),
    ),
    capacity: ammoCapacity(store, itemId),
  };
}

/** Weapons with room for more, and when to look for rounds again. The module forgets them with
 * itself, and `looked` finds them again. */
export const hungry = new Map<string, bigint>();
/** Magazines of stations that somebody or a gun took rounds from. */
export const drawn = new Set<string>();
const AGAIN_MICROS = 5_000_000n;

/** Rounds left the weapon. */
export function fireRounds(
  ctx: Context,
  rig: Parts,
  mountId: string,
  containerId: string,
  rounds: number,
) {
  const { db } = ctx,
    { ammo, store, itemId } = weaponRounds(rig, mountId)!,
    slot = mountSlotKey(rig.shipId, mountId),
    key = pendingKey(slot, ammo.id),
    grams = BigInt(rounds * gramsOf(ammo)),
    old = db.shipAmmoSpent.key.find(key);
  if (old) db.shipAmmoSpent.key.update({ ...old, grams: old.grams + grams });
  else db.shipAmmoSpent.insert({ key, slot, ammoType: ammo.id, grams });
  if (roundsPerPlace(store, itemId) === 1)
    settleBox(ctx, rig, mountId, containerId);
  if (!hungry.has(slot)) hungry.set(slot, 0n);
}

/** Take the rounds that were fired out of the goods. */
function settleBox(
  ctx: Context,
  rig: Parts,
  mountId: string,
  containerId: string,
) {
  const { db } = ctx;
  for (const row of [
    ...db.shipAmmoSpent.by_slot.filter(mountSlotKey(rig.shipId, mountId)),
  ]) {
    db.shipAmmoSpent.key.delete(row.key);
    const ammo = rig.definitions.ammoTypes.find((a) => a.id === row.ammoType);
    if (!ammo) continue;
    const id = shipAmmoItemId(ammo.id),
      items = itemsIn(db, containerId),
      rounds = Math.min(
        Math.floor(Number(row.grams) / gramsOf(ammo)),
        countOf(items, id),
      );
    for (const { item, left } of takeRounds(items, id, rounds) ?? []) {
      if (left) db.inventoryItem.id.update({ ...item, quantity: left });
      else removeItem(ctx, item.id);
    }
  }
  showLoaded(ctx, rig, mountId, containerId);
}
/** Before and after somebody reaches into a container, and before a ship is taken apart. */
export function settleAmmoStore(ctx: Context, containerId: string) {
  const scope = ctx.db.inventoryContainerScope.containerId.find(containerId),
    mountId = scope?.instanceId && ammoStoreMount(scope.placedObjectId),
    rig = mountId && partsOf(ctx, scope.instanceId, mountId);
  if (!rig) return;
  if (gunsOfStation(rig.shipId) && rig.installed(mountId)?.magazine)
    drawn.add(mountSlotKey(rig.shipId, mountId));
  if (!weaponRounds(rig, mountId)) return;
  settleBox(ctx, rig, mountId, containerId);
  hungry.set(mountSlotKey(rig.shipId, mountId), 0n);
}
export function removeItem({ db }: Context, id: string) {
  db.inventoryItemMembership.itemId.delete(id);
  db.inventoryItemPin.itemId.delete(id);
  db.armouryCopy?.itemId.delete(id);
  db.inventoryItem.id.delete(id);
}

/** Which tubes of a launcher are loaded, for everybody who sees the ship. Only while one is empty. */
function showLoaded(
  { db }: Context,
  rig: Parts,
  mountId: string,
  containerId: string,
) {
  const weapon = weaponRounds(rig, mountId);
  if (!weapon || roundsPerPlace(weapon.store, weapon.itemId) > 1) return;
  const { slots } = weapon.store.policy,
    items = itemsIn(db, containerId),
    key = mountSlotKey(rig.shipId, mountId),
    old = db.shipLoadedTubes.key.find(key);
  let mask = 0;
  slots.forEach(({ x, y }, i) => {
    if (items.some((item) => item.x === x && item.y === y)) mask |= 1 << i;
  });
  if (mask === 2 ** slots.length - 1) {
    if (old) db.shipLoadedTubes.key.delete(key);
  } else if (!old)
    db.shipLoadedTubes.insert({ key, shipId: rig.shipId, mountId, mask });
  else if (old.mask !== mask) db.shipLoadedTubes.key.update({ ...old, mask });
}

/** The rounds of a magazine that has only its ledger: full but for what was fired. */
export function ledgerRounds(
  db: Db,
  rig: Parts,
  mountId: string,
  store: AmmoStore,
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
    store,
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

/** The rounds in each part of the ship now. */
export function roundsIn(ctx: Reader, shipId: string) {
  const { db } = ctx,
    rig = readShipArmament(ctx, shipId),
    boxes = ammoBoxes(db, shipId);
  return (rig?.mounts ?? []).flatMap(({ id: mountId }) => {
    const part = rig!.installed(mountId),
      store = part && ammoStore(part),
      box = boxes.get(mountId);
    if (!store) return [];
    const held = box
      ? itemsIn(db, box).filter((i) => !isTestCopy(ctx, i.id))
      : part.magazine
        ? ledgerRounds(db, rig!, mountId, store)
        : [];
    return store.items.flatMap((definitionId) => {
      const ammo = weaponRounds(rig!, mountId)?.ammo,
        fired =
          box && ammo
            ? firedRounds(db, mountSlotKey(shipId, mountId), ammo)
            : 0,
        quantity = countOf(held, definitionId) - fired;
      return quantity > 0 ? [{ mountId, definitionId, quantity }] : [];
    });
  });
}

type Scope = NonNullable<
  ReturnType<Db["inventoryContainerScope"]["containerId"]["find"]>
>;
/** Where the parts with rounds stand now, and from where one reaches into them. Undefined without the
 * plan of the ship. */
function ammoSpots(ctx: Context, shipId: string) {
  const { db } = ctx,
    instance = db.constructionInstance.id.find(shipId),
    rig = instance && readShipArmament(ctx, shipId),
    [deck] = db.constructionDeck.by_instance.filter(shipId);
  if (!rig || !deck) return undefined;
  const floorZ = deck.elevation + STANDING_M;
  let frame: ReturnType<typeof constructionCollision> | undefined;
  return ammoSockets(rig.doc, rig.catalog, rig.installed).map((socket) => {
    const deckId = socket.outside ? OUTSIDE_DECK : deck.id,
      placedObjectId = `${shipId}:${deckId}:${socket.key}`;
    // One that nobody can stand in front of still holds its rounds for the guns.
    const reach = () =>
      socket.approachesM.find(([x, y]) =>
        qualifyCargoAccessPoint(
          {
            kind: "instance",
            instanceId: shipId,
            deckId,
            placedObjectId,
            instanceRevision: instance!.revision,
            accessPointM: [x, y, floorZ],
          },
          {
            instanceRevision: instance!.revision,
            frame: (frame ??= constructionCollision(ctx, instance!, deckId)),
            supportHeightAt: () => floorZ,
          },
        ),
      ) ?? socket.centreM;
    return {
      ...{ socket, placedObjectId, deckId },
      scope: () => {
        const [accessX, accessY] = reach();
        return {
          rootKind: "instance",
          rootCharacterId: "",
          instanceId: shipId,
          deckId,
          placedObjectId,
          instanceRevision: instance!.revision,
          definitionRevision: STOCKED_CARGO_DEFINITION_REVISION,
          ...{ accessX, accessY, accessZ: socket.outside ? 0 : floorZ },
          lifecycle: "active",
        };
      },
    };
  });
}

/** Give every weapon and magazine that has none its container. A magazine holds what its ledger says,
 * and the weapons are filled from there. A ship without magazines comes with loaded weapons, and one
 * that was built in comes empty (`settleGuns` marks it as fired). */
export function fitAmmoStores(ctx: Context, shipId: string) {
  const { db } = ctx,
    boxes = ammoBoxes(db, shipId),
    rig = readShipArmament(ctx, shipId),
    spots = (ammoSpots(ctx, shipId) ?? []).filter(
      ({ socket }) => !boxes.has(socket.mountId),
    );
  if (!rig) return;
  const magazinesFirst = [...spots].sort(
    (a, b) =>
      Number(a.socket.outside) - Number(b.socket.outside) ||
      (a.socket.mountId < b.socket.mountId ? -1 : 1),
  );
  for (const {
    socket,
    placedObjectId,
    deckId,
    scope: scopeOf,
  } of magazinesFirst) {
    const { mountId, store, part } = socket,
      slot = mountSlotKey(shipId, mountId),
      weapon = weaponRounds(rig, mountId),
      feeds =
        weapon &&
        rig.mounts.some((m) =>
          rig.installed(m.id)?.magazine?.ammoTypes.includes(weapon.ammo.id),
        ),
      rounds = part.magazine
        ? ledgerRounds(db, rig, mountId, store)
        : weapon && !feeds && !db.shipReserve.key.find(slot)
          ? missingRounds(store, [weapon.itemId], [])
          : [],
      id = insertAmmoStore(
        ctx,
        { name: part.name, store, centreM: socket.centreM },
        { ...scopeOf(), placedObjectId, deckId },
        rounds,
      );
    const built = !!db.shipReserve.key.find(slot);
    dropLedger(db, slot);
    if (weapon && feeds && !built)
      refill(ctx, rig, mountId, id, looseRounds(db, shipId), Infinity);
    if (weapon) {
      showLoaded(ctx, rig, mountId, id);
      hungry.set(slot, 0n);
    }
  }
}
/** The container of a gun or a magazine, with its places and what is in it from the start. */
export function insertAmmoStore(
  ctx: Context,
  {
    name,
    store,
    centreM: [localX, localY],
  }: Pick<AmmoSocket, "store" | "centreM"> & { name: string },
  scope: Omit<Scope, "containerId" | "rootContainerId" | "revision">,
  rounds: Parameters<typeof insertShipStock>[4],
) {
  const { db } = ctx,
    { instanceId, placedObjectId, deckId, definitionRevision } = scope,
    id = ctx.newUuidV4().toString(),
    box = {
      ...{ id, characterId: "", parentItemId: "", kind: "grid", name },
      ...{ width: store.width, height: store.height },
      ...{ maxMassKg: store.maxMassKg, capacityLitres: 0, amountLitres: 0 },
      ...{ liquidType: "", shipId: instanceId, carried: false, localX, localY },
    };
  db.inventoryContainer.insert(box);
  db.inventoryContainerScope.insert({
    ...{ ...scope, containerId: id, rootContainerId: id, revision: 1n },
  });
  db.instanceInventoryBinding.insert({
    ...{ placedObjectId, containerId: id, instanceId, deckId },
    definitionRevision,
  });
  db.inventoryContainerSlotPolicy.insert({
    containerId: id,
    instanceId,
    fixtureKind: store.policy.fixtureKind,
    policyJson: JSON.stringify(store.policy),
    revision: 1n,
  });
  insertShipStock(ctx, itemDefinitions(ctx), box, scope, rounds);
  return id;
}
export function dropLedger(db: Context["db"], slot: string) {
  db.shipReserve.key.delete(slot);
  for (const { key } of [...db.shipAmmoSpent.by_slot.filter(slot)])
    db.shipAmmoSpent.key.delete(key);
}

/** The ship was changed: rounds go along with their parts, and what is new gets places. What was in a
 * part that is `gone` goes with it; whoever took it out has given the rounds back. */
export function settleAmmoStores(
  ctx: Context,
  shipId: string,
  {
    renamed = [],
    gone = [],
  }: {
    renamed?: readonly { from: string; to: string }[];
    gone?: readonly string[];
  } = {},
) {
  const { db } = ctx,
    spots = ammoSpots(ctx, shipId);
  if (!spots) return;
  const bindings = [
    ...db.instanceInventoryBinding.by_instance.filter(shipId),
  ].flatMap((row) => {
    const mountId = ammoStoreMount(row.placedObjectId);
    return mountId ? [{ row, mountId }] : [];
  });
  for (const { row } of bindings)
    db.instanceInventoryBinding.placedObjectId.delete(row.placedObjectId);
  for (const { row, mountId } of bindings) {
    const { containerId } = row,
      now = renamed.find((r) => r.from === mountId)?.to ?? mountId,
      places = db.inventoryContainerSlotPolicy.containerId.find(containerId),
      spot = gone.includes(mountId)
        ? undefined
        : spots.find(
            ({ socket }) =>
              socket.mountId === now &&
              JSON.stringify(socket.store.policy) === places?.policyJson,
          );
    db.shipLoadedTubes.key.delete(mountSlotKey(shipId, mountId));
    if (!spot) {
      for (const { id } of itemsIn(db, containerId)) removeItem(ctx, id);
      db.inventoryContainerSlotPolicy.containerId.delete(containerId);
      db.inventoryContainerScope.containerId.delete(containerId);
      db.inventoryContainer.id.delete(containerId);
      continue;
    }
    const { socket, placedObjectId, deckId } = spot,
      scope: Scope = db.inventoryContainerScope.containerId.find(containerId)!;
    db.instanceInventoryBinding.insert({ ...row, placedObjectId, deckId });
    db.inventoryContainer.id.update({
      ...db.inventoryContainer.id.find(containerId)!,
      name: socket.part.name,
      localX: socket.centreM[0],
      localY: socket.centreM[1],
    });
    db.inventoryContainerScope.containerId.update({
      ...scope,
      ...spot.scope(),
      revision: scope.revision + 1n,
    });
    if (socket.outside)
      settleBox(ctx, readShipArmament(ctx, shipId)!, now, containerId);
  }
  fitAmmoStores(ctx, shipId);
}

/** The same rounds in a ship that was made anew from its rows, first in the weapons. */
export function restoreRounds(
  ctx: Context,
  shipId: string,
  rounds: ReturnType<typeof roundsIn>,
) {
  const { db } = ctx,
    rig = readShipArmament(ctx, shipId);
  if (!rig) return;
  for (const { id } of rig.mounts) markEmpty(db, mountSlotKey(shipId, id));
  fitAmmoStores(ctx, shipId);
  const left = new Map<string, number>();
  for (const { definitionId, quantity } of rounds)
    left.set(definitionId, (left.get(definitionId) ?? 0) + quantity);
  const boxes = [...ammoBoxes(db, shipId)].sort(
    ([a], [b]) =>
      Number(!!rig.installed(a)?.magazine) -
      Number(!!rig.installed(b)?.magazine),
  );
  for (const [mountId, box] of boxes)
    for (const [id, n] of Object.entries(
      loadRounds(ctx, rig, mountId, box, (item) => left.get(item) ?? 0),
    ))
      left.set(id, left.get(id)! - n);
  for (const { id } of rig.mounts) dropLedger(db, mountSlotKey(shipId, id));
}
/** What is built in has no round in it: `fitAmmoStores` takes it as fired. */
export function markEmpty(db: Context["db"], key: string) {
  const row = { key, spentGrams: 10n ** 12n };
  if (db.shipReserve.key.find(key)) db.shipReserve.key.update(row);
  else db.shipReserve.insert(row);
}

/** Ships that have been looked at, by their revision. The module forgets it with itself. */
const looked = new Map<string, bigint>();
let laidOut = false;
/** What a restart of the server does, for a test that goes through two worlds. */
export function forgetShips() {
  looked.clear();
  hungry.clear();
  drawn.clear();
  laidOut = false;
}
const SHELLS_MICROS = 5_000_000n;
const PIECES_MICROS = 1_000_000n;
/** Shells leave their stacks, weapons take more from the cargo grid, and a ship that has no places
 * for its rounds yet gets them. */
export function stepAmmoStores(ctx: Context, previous: bigint | undefined) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (!periodStarts(previous, now, PIECES_MICROS)) return;
  if (!laidOut) {
    laidOut = true;
    layOutOldOrdnance(ctx);
  }
  const shells = periodStarts(previous, now, SHELLS_MICROS);
  // Ships that somebody owns, and those of the computer that fight.
  for (const { shipId } of [
    ...db.gameShipAccess.iter(),
    ...(db.pirateShip?.iter() ?? []),
    ...(db.patrolShip?.iter() ?? []),
  ]) {
    const revision = (
      db.constructionInstanceHead ?? db.constructionInstance
    ).id.find(shipId)?.revision;
    if (revision === undefined || looked.get(shipId) === revision) continue;
    looked.set(shipId, revision);
    fitAmmoStores(ctx, shipId);
    for (const mountId of ammoBoxes(db, shipId).keys())
      hungry.set(mountSlotKey(shipId, mountId), 0n);
    break;
  }
  const loose = new Map<string, Map<string, number>>();
  for (const [slot, next] of [...hungry]) {
    if (now < next) continue;
    const cut = slot.lastIndexOf("/"),
      [shipId, mountId] = [slot.slice(0, cut), slot.slice(cut + 1)],
      rig = partsOf(ctx, shipId, mountId),
      boxes = ammoBoxes(db, shipId),
      box = boxes.get(mountId),
      weapon = rig && box && weaponRounds(rig, mountId);
    if (!rig || !box || !weapon) {
      hungry.delete(slot);
      continue;
    }
    const single = roundsPerPlace(weapon.store, weapon.itemId) === 1;
    if (!single && !shells) continue;
    settleBox(ctx, rig, mountId, box);
    const missing =
      ammoCapacity(weapon.store, weapon.itemId) -
      countOf(itemsIn(db, box), weapon.itemId);
    if (missing <= 0) {
      hungry.delete(slot);
      continue;
    }
    if (mountDisabled(ctx, shipId, mountId)) continue;
    const due = roundsDue(
      reloadMs(weaponCycle(weapon.part), single),
      now - (single ? PIECES_MICROS : SHELLS_MICROS),
      now,
    );
    if (!due) continue;
    let loaded: number;
    if (gunsOfStation(shipId)) {
      if (stationGunBroken(db, shipId, mountId)) continue;
      loaded = loadFromArm(ctx, rig, mountId, boxes, due);
    } else {
      let stock = loose.get(shipId);
      if (!stock) loose.set(shipId, (stock = looseRounds(db, shipId)));
      loaded = refill(ctx, rig, mountId, box, stock, due);
    }
    // Nothing aboard: somebody has to bring some.
    if (!loaded) hungry.set(slot, now + AGAIN_MICROS);
  }
}

/** A gun of a station takes rounds from the magazines of its own arm. */
function loadFromArm(
  ctx: Context,
  rig: Parts,
  mountId: string,
  boxes: ReturnType<typeof ammoBoxes>,
  most: number,
) {
  const { db } = ctx,
    { itemId } = weaponRounds(rig, mountId)!;
  let all = 0;
  for (const { id } of rig.mounts) {
    const from = rig.installed(id)?.magazine && boxes.get(id);
    if (!from || stationGunBroken(db, rig.shipId, id)) continue;
    const items = itemsIn(db, from),
      has = Math.min(most - all, countOf(items, itemId)),
      n =
        has &&
        (loadRounds(ctx, rig, mountId, boxes.get(mountId)!, () => has)[
          itemId
        ] ??
          0);
    if (!n) continue;
    for (const { item, left } of takeRounds(items, itemId, n)!) {
      if (left) db.inventoryItem.id.update({ ...item, quantity: left });
      else removeItem(ctx, item.id);
    }
    drawn.add(mountSlotKey(rig.shipId, id));
    all += n;
  }
  return all;
}
/** Fill a weapon from the goods aboard, up to a number of rounds. */
function refill(
  ctx: Context,
  rig: Parts,
  mountId: string,
  containerId: string,
  stock: Map<string, number>,
  most: number,
) {
  const { itemId } = weaponRounds(rig, mountId)!,
    has = Math.min(most, stock.get(itemId) ?? 0),
    n =
      has &&
      (loadRounds(ctx, rig, mountId, containerId, () => has)[itemId] ?? 0);
  if (n) {
    consumeShipStores(ctx, rig.shipId, itemId, n);
    stock.set(itemId, stock.get(itemId)! - n);
  }
  return n;
}

/** By item: how many rounds are missing until the part on a mount is full. */
export function missingIn(
  db: Db,
  rig: Parts,
  mountId: string,
  containerId: string,
) {
  const store = ammoStore(rig.installed(mountId)!)!,
    needs = new Map<string, number>(),
    add = (id: string, n: number) => needs.set(id, (needs.get(id) ?? 0) + n);
  for (const { definitionId, quantity } of missingRounds(
    store,
    itemsFor(rig, mountId),
    itemsIn(db, containerId),
  ))
    add(definitionId, quantity);
  const weapon = weaponRounds(rig, mountId);
  if (weapon) {
    const fired = firedRounds(
      db,
      mountSlotKey(rig.shipId, mountId),
      weapon.ammo,
    );
    if (fired) add(weapon.itemId, fired);
  }
  return needs;
}

/** Put new rounds into a weapon or a magazine, as many as there are and fit. Returns what went in. */
export function loadRounds(
  ctx: Context,
  rig: Parts,
  mountId: string,
  containerId: string,
  has: (definitionId: string) => number,
) {
  const { db } = ctx,
    loaded: Record<string, number> = {},
    fresh: RoundsIn[] = [],
    store = ammoStore(rig.installed(mountId)!)!;
  settleBox(ctx, rig, mountId, containerId);
  for (const gap of missingRounds(
    store,
    itemsFor(rig, mountId),
    itemsIn(db, containerId),
  )) {
    const { definitionId } = gap,
      quantity = Math.min(
        gap.quantity,
        has(definitionId) - (loaded[definitionId] ?? 0),
      );
    if (quantity <= 0) continue;
    loaded[definitionId] = (loaded[definitionId] ?? 0) + quantity;
    const old = gap.itemId && db.inventoryItem.id.find(gap.itemId);
    if (old)
      db.inventoryItem.id.update({ ...old, quantity: old.quantity + quantity });
    else fresh.push({ ...gap, quantity });
  }
  if (fresh.length)
    insertShipStock(
      ctx,
      itemDefinitions(ctx),
      db.inventoryContainer.id.find(containerId)!,
      db.inventoryContainerScope.containerId.find(containerId)!,
      fresh,
    );
  showLoaded(ctx, rig, mountId, containerId);
  return loaded;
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
    if (stackMark(ctx, fromId) !== stackMark(ctx, mergedInto))
      throw new SenderError("These rounds cannot lie in one stack");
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
    const root = db.inventoryContainerScope.containerId.find(item.containerId)!;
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
    keepStackMarks(ctx, fromId, item.id);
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

/** The magazines in the rooms that the caller sees aboard: one row each, with what lies in every place
 * of it (`ammoLook`). No item and no number. */
export function visibleMagazines(ctx: Parameters<typeof visitedDeck>[0]) {
  const visit = visitedDeck(ctx);
  if (!visit) return [];
  const { db } = ctx,
    shipId = visit.instance.id,
    rig = readShipArmament(ctx, shipId);
  if (!rig) return [];
  const boxes = ammoBoxes(db, shipId);
  let sight: ReturnType<typeof visit.visibility> | undefined;
  return ammoSockets(rig.doc, rig.catalog, rig.installed).flatMap((socket) => {
    const { mountId, store, outside } = socket;
    if (outside) return [];
    const box = boxes.get(mountId),
      scope = box && db.inventoryContainerScope.containerId.find(box),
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
        definitionId: ammoLook(
          store,
          box
            ? itemsIn(db, box)
            : ledgerRounds(db, rig, mountId, store).map((r, i) => ({
                ...r,
                id: `${i}`,
              })),
        ),
      },
    ];
  });
}
