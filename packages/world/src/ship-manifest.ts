import {
  SenderError,
  t,
  type Infer,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { SHIP_AMMO_DEFINITIONS } from "@sidereal/content/ship-ammunition";
import { SCOPED_INVENTORY_LIMITS } from "@sidereal/sim/scoped-inventory";
import { ammoStoreMount, OUTSIDE_DECK } from "@sidereal/sim/ship-ammo-store";
import { crateInStationBeam, crateSealed } from "./cargo-in-beam";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { ownGameShipAccess } from "./game-ship-access-authority";
import { gridStorageOf } from "./grid-storage";
import type world from "./index";
import { itemDefinitions } from "./item-definitions";
import { recordLifecycleEvent } from "./lifecycle";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "sender" | "db">;
type Db = ReadContext["db"];
type Container = NonNullable<
  ReturnType<Db["inventoryContainer"]["id"]["find"]>
>;
type Scope = NonNullable<
  ReturnType<Db["inventoryContainerScope"]["containerId"]["find"]>
>;

export const shipManifestProjection = t.row("ShipManifestItem", {
  itemId: t.string().primaryKey(),
  shipId: t.string(),
  definitionId: t.string(),
  name: t.string(),
  quantity: t.u32(),
  containerId: t.string(),
  containerName: t.string(),
  parentItemId: t.string(),
  rootContainerId: t.string(),
  rootName: t.string(),
  deckId: t.string(),
  placedObjectId: t.string(),
  revision: t.u64(),
  containerRevision: t.u64(),
  rootRevision: t.u64(),
});

type StoredItem = {
  item: NonNullable<ReturnType<Db["inventoryItem"]["id"]["find"]>>;
  membership: NonNullable<
    ReturnType<Db["inventoryItemMembership"]["itemId"]["find"]>
  >;
  container: Container;
  root: Container;
  path: Scope[];
};

/** Only physical, instance-scoped storage. A legacy shipId alone can also mean
 * personal kit, a deck drop or a bag previously carried aboard another ship. */
function storedItems(db: Db, shipId: string) {
  const instanceRevision = db.constructionInstance.id.find(shipId)?.revision;
  const result: StoredItem[] = [];
  if (instanceRevision === undefined || !shipId) return result;
  const seen = new Set<string>();
  const visit = (
    id: string,
    deckId: string,
    placedObjectId: string,
    cargoRevision = 0n,
  ) => {
    if (seen.has(id)) return;
    const scope = db.inventoryContainerScope.containerId.find(id);
    if (
      scope?.rootKind !== "instance" ||
      scope.rootContainerId !== id ||
      scope.rootCharacterId ||
      scope.lifecycle !== "active" ||
      scope.instanceId !== shipId ||
      scope.instanceRevision !== instanceRevision ||
      scope.deckId !== deckId ||
      scope.placedObjectId !== placedObjectId ||
      db.constructionDeck.id.find(deckId)?.instanceId !== shipId
    )
      return;
    const root = db.inventoryContainer.id.find(id);
    if (
      !root ||
      root.characterId ||
      root.parentItemId ||
      root.carried ||
      root.shipId !== shipId
    )
      return;
    // Read all nested container links once per root. Empty crates and ordinary
    // items need no per-item child lookup. Bags follow actual parentage, even
    // if the root has since changed decks or the bag was previously carried.
    const children = new Map<
      string,
      { container: Container; scope: Scope }[]
    >();
    for (const nested of db.inventoryContainerScope.by_root.filter(id)) {
      if (
        nested.containerId === id ||
        nested.rootKind !== "instance" ||
        nested.instanceId !== shipId ||
        nested.rootCharacterId ||
        nested.lifecycle !== "active"
      )
        continue;
      const child = db.inventoryContainer.id.find(nested.containerId);
      if (!child?.parentItemId || child.characterId) continue;
      const group = children.get(child.parentItemId) ?? [];
      group.push({ container: child, scope: nested });
      children.set(child.parentItemId, group);
    }
    const walk = (container: Container, path: Scope[]) => {
      if (seen.has(container.id)) return;
      seen.add(container.id);
      for (const membership of db.inventoryItemMembership.by_container.filter(
        container.id,
      )) {
        if (
          membership.rootContainerId !== root.id ||
          membership.rootCharacterId
        )
          continue;
        const item = db.inventoryItem.id.find(membership.itemId);
        if (
          !item ||
          item.containerId !== container.id ||
          item.equipmentSlot ||
          item.characterId ||
          !item.quantity
        )
          continue;
        result.push({ item, membership, root, container, path });
        if (path.length > SCOPED_INVENTORY_LIMITS.depth) continue;
        for (const child of children.get(item.id) ?? [])
          walk(child.container, [...path, child.scope]);
      }
    };

    walk(root, [
      cargoRevision > scope.revision
        ? { ...scope, revision: cargoRevision }
        : scope,
    ]);
  };
  // Prefer the crate's effective revision if a placement is also bound.
  for (const crate of db.shipCargoContainer.by_ship.filter(shipId))
    if (!crateInStationBeam(db, crate.id) && !crateSealed(db, crate.id))
      visit(crate.id, crate.deckId, `cargo:${crate.id}`, crate.revision);
  for (const binding of db.instanceInventoryBinding.by_instance.filter(shipId))
    visit(binding.containerId, binding.deckId, binding.placedObjectId);
  return result.sort((a, b) =>
    a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0,
  );
}

/** Internal read, after the caller has resolved the ship and its access. */
export function shipStores(
  db: Db,
  shipId: string,
): Infer<typeof shipManifestProjection>[] {
  const definitions = itemDefinitions({ db });
  return storedItems(db, shipId).map(
    ({ item, membership, container, root, path }) => ({
      itemId: item.id,
      shipId,
      definitionId: item.definitionId,
      name: definitions.find(item)?.name ?? item.definitionId,
      quantity: item.quantity,
      containerId: container.id,
      containerName: container.name,
      parentItemId: container.parentItemId,
      rootContainerId: root.id,
      rootName: root.name,
      deckId: path[0].deckId,
      placedObjectId: path[0].placedObjectId,
      revision: membership.revision,
      containerRevision: path[path.length - 1].revision,
      rootRevision: path[0].revision,
    }),
  );
}

export function ownShipManifest(ctx: ReadContext) {
  const [access] = ownGameShipAccess(ctx);
  if (
    !access ||
    !ctx.db.character.id.find(access.characterId)?.connected ||
    ctx.db.evaBody.characterId.find(access.characterId)
  )
    return [];
  return shipStores(ctx.db, access.shipId);
}

/** Guns are loaded without anybody carrying the rounds, so only from the cargo grid (#1241), and from
 * the magazines that a ship came with. */
const roundsRoots = (db: Db, shipId: string) => {
  const roots = new Set(
    gridStorageOf(db, shipId).map(({ container }) => container.id),
  );
  for (const b of db.instanceInventoryBinding?.by_instance.filter(shipId) ?? [])
    if (ammoStoreMount(b.placedObjectId) && b.deckId !== OUTSIDE_DECK)
      roots.add(b.containerId);
  return roots;
};
/** By item: the rounds from which weapons are filled. */
export function looseRounds(db: Db, shipId: string) {
  const counts = new Map<string, number>(),
    roots = roundsRoots(db, shipId);
  for (const { item, root } of storedItems(db, shipId))
    if (roots.has(root.id))
      counts.set(
        item.definitionId,
        (counts.get(item.definitionId) ?? 0) + item.quantity,
      );
  return counts;
}

/** The caller validates the grant, compatible supply ID and capacity. Plan the complete debit before the first write. */
export function consumeShipStores(
  ctx: Context,
  shipId: string,
  definitionId: string,
  quantity: number,
): void {
  if (!SHIP_AMMO_DEFINITIONS.some((ammo) => ammo.id === definitionId))
    throw new SenderError("Invalid ammunition definition");
  if (!Number.isSafeInteger(quantity) || quantity <= 0)
    throw new SenderError("Invalid supply quantity");
  const { db } = ctx;
  const plan = [];
  const affected = new Map<string, Scope>();
  let remaining = quantity;
  const roots = roundsRoots(db, shipId);
  // What is begun is used up first, and the last places empty before the first.
  const stacks = [...storedItems(db, shipId)]
    .filter(
      ({ item, root }) =>
        item.definitionId === definitionId && roots.has(root.id),
    )
    .sort(
      ({ item: a }, { item: b }) =>
        a.quantity - b.quantity || b.y - a.y || b.x - a.x,
    );
  for (const { item, membership, path } of stacks) {
    const [child] = db.inventoryContainer.by_parent_item.filter(item.id);
    if (child || db.stationConveyorParcelItem.itemId.find(item.id))
      throw new SenderError("Supply is unavailable");
    const debit = Math.min(item.quantity, remaining);
    plan.push({ item, membership, debit });
    for (const scope of path) affected.set(scope.containerId, scope);
    remaining -= debit;
    if (!remaining) break;
  }
  if (remaining) throw new SenderError("Insufficient ship supplies");
  for (const { item, membership, debit } of plan) {
    const left = item.quantity - debit;
    if (left) {
      db.inventoryItem.id.update({ ...item, quantity: left });
      db.inventoryItemMembership.itemId.update({
        ...membership,
        revision: membership.revision + 1n,
      });
    } else {
      db.inventoryItemMembership.itemId.delete(item.id);
      db.inventoryItemPin.itemId.delete(item.id);
      db.weaponEnergy.itemId.delete(item.id);
      db.inventoryItem.id.delete(item.id);
    }
    // Weapons fill up every few seconds in a fight: only the end of a stack is written down.
    if (!left)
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
          causationId: `ship-rearm:${shipId}:${ctx.timestamp.microsSinceUnixEpoch}`,
        },
        { quantity: 0, consumed: debit },
      );
  }
  for (const scope of affected.values()) {
    const revision = scope.revision + 1n;
    db.inventoryContainerScope.containerId.update({ ...scope, revision });
    const crate = db.shipCargoContainer.id.find(scope.containerId);
    if (crate)
      db.shipCargoContainer.id.update({
        ...crate,
        revision,
        updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
  }
  markShipFlightDirty(ctx, shipId);
}
