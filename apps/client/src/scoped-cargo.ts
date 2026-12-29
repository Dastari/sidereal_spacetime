import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { DbConnection } from "@sidereal/net";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import { planCompartment, slotErrors } from "./cargo-slot-policy";
import { fitDefinitionInSlot } from "@sidereal/sim/inventory-slot-policy";
import {
  firstInventoryPlacement,
  placeInventoryItem,
} from "@sidereal/sim/inventory";
import { firstStackPlace, planStackMove } from "@sidereal/sim/stack-move";
import type { StationRack } from "@sidereal/sim/station-racks";
import {
  storageShortcuts,
  type StorageShortcut,
} from "@sidereal/sim/storage-shortcuts";
import type { InventoryState } from "@sidereal/canvas-ui";
import { canisterView } from "@sidereal/canvas-ui/ship-refuel";
import { inventoryView } from "./inventory";
import { createOperationId } from "./operation-id";
import { runFillQuantumTank } from "./quantum-tank";
import {
  runFillCanisterFromShip,
  runRefuelShipFromCanister,
} from "./ship-refuel";
import { ammoStoreMount, OUTSIDE_DECK } from "@sidereal/sim/ship-ammo-store";
import { gameAudio } from "./game-audio";
import { openPiles } from "./salvage";

type Move = {
  itemId: string;
  containerId: string;
  x: number;
  y: number;
  rotated: boolean;
};
/** Nothing changed, and other items may still fit. */
class NoRoom extends Error {}
type Revision = { id: string; revision: bigint };
export interface CargoRead {
  inventory: InventoryState;
  pocketsId: string;
  containers: (Revision & { parentItemId: string })[];
  items: Revision[];
  carried: (Revision & { kind: string })[];
  /** Piles in space, by the container they hold their things in. */
  salvage?: ReadonlyMap<string, string>;
}
/** Only translate known scoped inventory rejections. Never retry a stale
 * move automatically or discard how many transfers already succeeded. */
export function cargoFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const code = /^(?:SenderError: )?([a-z-]+): /.exec(message)?.[1];
  // The rule itself, for whoever may look and not take.
  const only = /grant-denied: (Only .+)$/.exec(message)?.[1];
  if (only) return only;
  switch (code) {
    case "slot-incompatible":
    case "slot-capacity":
    case "slot-policy-invalid":
      return slotErrors[code];
    case "revision-conflict":
    case "missing-item":
      return "Inventory changed. Check the current items before trying again.";
    case "grant-denied":
    case "wrong-deck":
    case "removed-container":
    case "missing-container":
      return "Storage is no longer available. Reopen the container to continue.";
    case "out-of-reach":
    case "line-of-sight":
    case "geometry-stale":
      return "Move closer to the container and keep it in view.";
    case "inventory-invalid":
      return message.replace(/^.*?inventory-invalid: /, "");
    default: {
      const clean = message.replace(/^(?:Uncaught )?\w*Error: /, "");
      if (/^UnknownCallResultError\b/.test(message))
        return "The connection was lost. Check whether it worked before trying again.";
      if (/Salvage container revision conflict/i.test(clean))
        return "Salvage changed. Check what is left before trying again.";
      if (/Salvage container has expired/i.test(clean))
        return "This salvage has run out.";
      if (/Salvage container not found/i.test(clean))
        return "This salvage is no longer there.";
      if (/Item not found in salvage container/i.test(clean))
        return "That item was already taken.";
      return clean;
    }
  }
}

export function readCargo(c: DbConnection): CargoRead {
  const inventory = inventoryView(c, true),
    piles = openPiles(c.db),
    salvage = new Map(piles.map((pile) => [pile.containerId, pile.id]));
  return {
    inventory,
    salvage,
    pocketsId: [...c.db.ownInventoryState.iter()][0]?.pocketsId ?? "",
    containers: [
      ...c.db.ownReachableCargoContainers.iter(),
      ...piles.map(({ containerId, revision }) => ({
        id: containerId,
        parentItemId: "",
        revision,
      })),
    ],
    items: [
      ...c.db.ownReachableCargoItems.iter(),
      // A pile counts its changes as a whole.
      ...inventory.items
        .filter((item) => salvage.has(item.containerId))
        .map(({ id }) => ({ id, revision: 0n })),
    ],
    carried: [...c.db.ownCarriedInventoryRevisions.iter()],
  };
}
/** The server chooses the slot and the displaced item's destination together.
 * The client supplies only the instance and revisions of the visible source. */
export function planCargoEquip(s: CargoRead, itemId: string) {
  const item = s.items.find((i) => i.id === itemId);
  if (!item) return;
  const projected = s.inventory.items.find((i) => i.id === itemId);
  const source = s.containers.find((c) => c.id === projected?.containerId);
  if (!source || !projected || projected.equipmentSlot || !s.pocketsId)
    throw Error("Storage changed. Reopen the locker to equip this item.");
  if (s.salvage?.has(source.id))
    throw Error("Take it out first, then put it on.");
  return {
    itemId,
    expectedItemRevision: item.revision,
    sourceContainerId: source.id,
    expectedSourceRevision: source.revision,
    expectedCharacterRevision: BigInt(s.inventory.revision),
  };
}
/** Everything worn against everything on a stand, in one step. */
export function planOutfitSwap(s: CargoRead, containerId: string) {
  const source = s.containers.find((c) => c.id === containerId);
  if (!source) throw Error("Step up to the stand again, then change with it.");
  return {
    sourceContainerId: source.id,
    expectedSourceRevision: source.revision,
    expectedCharacterRevision: BigInt(s.inventory.revision),
  };
}
export function usesScopedContainers(s: CargoRead, ...ids: string[]) {
  for (const id of ids) {
    if (id && !s.inventory.containers.some((c) => c.id === id))
      throw Error(
        "Storage access changed. Reopen the container and try again.",
      );
  }
  return s.containers.some((c) => ids.includes(c.id));
}
export function usesScopedCargo(
  s: CargoRead,
  itemId: string,
  destinationId: string,
) {
  // The last rendered grid may be older than the actor's current access.
  // A vanished destination must not be mistaken for personal storage.
  if (!s.inventory.items.some((i) => i.id === itemId))
    throw Error("Storage access changed. Reopen the container and try again.");
  return (
    usesScopedContainers(s, destinationId) ||
    s.items.some((i) => i.id === itemId)
  );
}
/** Coordinates are a placement proposal only. The reducer independently checks
 * current access, containment, capacity and every expected revision. */
export function planCargoMove(
  s: CargoRead,
  itemId: string,
  destinationId: string,
  exact?: Move,
) {
  const item = s.inventory.items.find((i) => i.id === itemId);
  if (!item) throw Error("Item is no longer available.");
  // What is worn or in the hands counts as lying in the pockets, as it does on
  // the server. A worn pack holds things, so it only changes places by a swap.
  const from = item.containerId || (item.equipmentSlot && s.pocketsId);
  if (!from || item.equipmentSlot === "back")
    throw Error("Stow the equipped item before moving it to cargo.");
  const revision = (kind: string, id: string) => {
    const row =
      (kind === "item" ? s.items : s.containers).find((r) => r.id === id) ??
      s.carried.find((r) => r.kind === kind && r.id === id);
    if (!row)
      throw Error(
        "Storage access changed. Reopen the container and try again.",
      );
    return row.revision;
  };
  const containers = new Map(s.inventory.containers.map((c) => [c.id, c]));
  const items = new Map(s.inventory.items.map((i) => [i.id, i]));
  const root = (id: string) => {
    const seen = new Set<string>();
    while (id) {
      if (seen.has(id)) throw Error("Invalid container tree.");
      seen.add(id);
      const c = containers.get(id);
      if (!c) throw Error("Container is no longer available.");
      if (!c.parentItemId) return id;
      const parent = items.get(c.parentItemId);
      if (!parent) throw Error("Parent item is no longer available.");
      if (parent.equipmentSlot) return id;
      id = parent.containerId;
    }
    throw Error("Invalid container root.");
  };
  const candidates = destinationId
    ? [destinationId]
    : s.inventory.containers
        .filter((c) => c.carried && c.kind === "grid")
        .sort((a, b) => Number(!a.parentItemId) - Number(!b.parentItemId))
        .map((c) => c.id);
  const selectedRoots = new Set([root(from), ...candidates.map(root)]);
  const subset = s.inventory.containers.filter(
    (c) => c.carried || selectedRoots.has(root(c.id)),
  );
  const included = new Set(subset.map((c) => c.id));
  const snapshot = {
    containers: subset,
    items: s.inventory.items.filter(
      (i) => i.equipmentSlot || included.has(i.containerId),
    ),
  };
  if (exact && (exact.itemId !== itemId || exact.containerId !== destinationId))
    throw Error("Storage selection changed. Try the move again.");
  const destination = containers.get(destinationId);
  const constraints = [
    snapshot,
    itemDefinitionOf,
    LIQUID_DENSITY_KG_PER_LITRE,
    s.pocketsId,
    s.inventory.carryLimitKg,
    itemId,
  ] as const;
  let location;
  // Part of a crate of rounds goes into a weapon, or out of it: the server cuts it the same way.
  const rules = {
    definitions: itemDefinitionOf,
    liquidDensity: LIQUID_DENSITY_KG_PER_LITRE,
    pocketsId: s.pocketsId,
    carryLimitKg: s.inventory.carryLimitKg,
  };
  if (exact) {
    if (planStackMove(snapshot, item, exact, rules)?.quantity) location = exact;
  } else
    for (const id of candidates) {
      location = firstStackPlace(snapshot, item, id, rules);
      if (location) break;
    }
  if (location) {
    // Found.
  } else if (destination?.slotPolicy !== undefined) {
    try {
      location = planCompartment(
        snapshot,
        item,
        destination,
        destination.slotPolicy,
        exact,
      );
    } catch (error) {
      if (!destination.slotPolicy) throw error;
      throw new NoRoom((error as Error).message);
    }
    placeInventoryItem(...constraints, location);
  } else if (exact) {
    location = exact;
  } else {
    for (const id of candidates) {
      location = firstInventoryPlacement(...constraints, id);
      if (location) break;
    }
  }
  if (!location)
    throw new NoRoom(
      destinationId
        ? "No room for this item there, or it is too heavy."
        : "No room for this item in your backpack or pockets, or it is too heavy to carry.",
    );
  return {
    itemId,
    expectedItemRevision: revision("item", itemId),
    sourceContainerId: from,
    expectedSourceRevision: revision("container", from),
    destinationContainerId: location.containerId,
    expectedDestinationRevision: revision("container", location.containerId),
    expectedCharacterRevision: BigInt(s.inventory.revision),
    x: location.x,
    y: location.y,
    rotated: location.rotated,
  };
}
/** Direct handling by the player, never a remote change in a visible store. */
export function ammoHandling(
  inventory: InventoryState,
  itemId: string,
  destination: string,
) {
  const item = inventory.items.find((i) => i.id === itemId);
  if (
    !item?.definitionId.startsWith("ship-ammo-") ||
    item.containerId === destination
  )
    return;
  const place = (id: string) =>
    inventory.containers.find((c) => c.id === id)?.placementId ?? "";
  const from = place(item.containerId),
    to = place(destination);
  if (/^ship-ammo-(missile|torpedo)-/.test(item.definitionId)) {
    if (ammoStoreMount(to) && to.includes(`:${OUTSIDE_DECK}:`))
      return "missile-load";
    return "missile-take";
  }
  if (ammoStoreMount(to)) return "box-in";
  if (ammoStoreMount(from)) return "box-out";
  return inventory.containers.find((c) => c.id === destination)?.carried
    ? "box-out"
    : "box-in";
}
export async function moveScopedCargo(
  c: DbConnection,
  itemId: string,
  destinationId: string,
  exact?: Move,
  batchSourceId?: string,
) {
  const before = readCargo(c);
  // Do not follow a batch item into a different container if another
  // player moved it while the previous transfer was being acknowledged.
  if (
    batchSourceId &&
    before.inventory.items.find((i) => i.id === itemId)?.containerId !==
      batchSourceId
  )
    throw Error(
      "Item left the selected container. Reopen storage and try again.",
    );
  if (before.salvage?.has(destinationId))
    throw Error("Things can only be taken out of here.");
  const plan = planCargoMove(before, itemId, destinationId, exact);
  const pileId = before.salvage?.get(plan.sourceContainerId);
  if (pileId) return takeSalvage(c, pileId, plan);
  const stowing = before.containers.some(
    (row) => row.id === plan.destinationContainerId,
  );
  const handling =
    !batchSourceId && ammoHandling(before.inventory, itemId, destinationId);
  if (handling) gameAudio.prepare(handling);
  await c.reducers.transferScopedCargoItem({
    ...plan,
    operationId: createOperationId(),
  });
  if (handling && c.isActive)
    gameAudio.play(handling, handling.startsWith("missile") ? 0.6 : 0.59);
  // Bulk operations must use the next accepted cache revision, never optimistic
  // local balances. Stop cleanly if authority/connection disappears mid-batch.
  const until = Date.now() + 5000;
  while (Date.now() < until) {
    if (!c.isActive)
      throw Error(
        "Connection lost; some transfers may already have completed.",
      );
    const state = readCargo(c),
      row =
        state.items.find((r) => r.id === itemId) ??
        state.carried.find((r) => r.kind === "item" && r.id === itemId);
    if (row && row.revision > plan.expectedItemRevision) return;
    // The whole crate went onto another one.
    if (
      !row &&
      state.containers.some(
        ({ id, revision }) =>
          id === plan.sourceContainerId &&
          revision > plan.expectedSourceRevision,
      )
    )
      return;
    // The reducer already acknowledged this move. A locker which has since
    // left the filtered view cannot expose the new item revision. Any next
    // batch step must plan afresh and re-check access to both containers.
    if (
      stowing &&
      !state.containers.some((row) => row.id === plan.destinationContainerId)
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw Error(
    "Transfer accepted; waiting for refreshed inventory. Reopen storage before continuing.",
  );
}
/** The server looks for the place in the pack. Its own step for each thing: the
 * next one needs the revision that this one leaves behind. */
async function takeSalvage(
  c: DbConnection,
  salvageId: string,
  plan: ReturnType<typeof planCargoMove>,
) {
  await c.reducers.lootSalvageItem({
    salvageId,
    itemId: plan.itemId,
    targetContainerId: plan.destinationContainerId,
    expectedRevision: plan.expectedSourceRevision,
    operationId: createOperationId(),
  });
  const until = Date.now() + 5000;
  while (Date.now() < until) {
    const state = readCargo(c);
    const moved = state.inventory.items.find(({ id }) => id === plan.itemId);
    if (moved && moved.containerId === plan.destinationContainerId) return;
    if (
      !state.inventory.items.some(
        ({ id, containerId }) =>
          id === plan.itemId && state.salvage?.has(containerId),
      ) &&
      !state.containers.some(({ id }) => id === plan.destinationContainerId)
    )
      return;
    if (!c.isActive) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw Error("Taken. The inventory has not caught up yet.");
}
/** Move everything that fits and leave the rest, as the server does for other
 * storage. A refusal or a change by someone else still ends the batch. */
export async function moveCargoBatch(
  c: DbConnection,
  sourceId: string,
  destinationId: string,
) {
  const ids = readCargo(c)
    .inventory.items.filter((i) => i.containerId === sourceId)
    .map((i) => i.id);
  let completed = 0;
  for (const id of ids)
    try {
      await moveScopedCargo(c, id, destinationId, undefined, sourceId);
      completed++;
    } catch (error) {
      if (error instanceof NoRoom) continue;
      throw Error(
        `${completed} of ${ids.length} items transferred. ${cargoFailure(error)}`,
      );
    }
  const left = ids.length - completed;
  if (left)
    throw Error(
      completed
        ? `${completed} of ${ids.length} items transferred. No room for the other ${left}, or too heavy.`
        : destinationId
          ? "None of these items fit there."
          : "None of these items fit in your backpack or pockets, or they are too heavy to carry.",
    );
}

/** What a locker, rack or stand offers in one press, from what this client may see. */
export function shortcutsOf(
  inventory: CargoRead["inventory"],
  containerId: string,
  slotId?: string,
) {
  const storage = inventory.containers.find((c) => c.id === containerId);
  return storage
    ? storageShortcuts({
        ...canisterView(inventory),
        storage,
        items: inventory.items.filter((i) => i.containerId === containerId),
        gear: inventory.items.filter((i) => i.equipmentSlot),
        definitionOf: itemDefinitionOf,
        slotId,
        roomKg: inventory.carryLimitKg - inventory.carriedMassKg,
      })
    : [];
}
/** The same for a rack of a station, which has no rows of its own until somebody opens it:
 * what the station keeps there, with what the room shows to be different. */
export function rackShortcutsOf(
  rack: StationRack,
  changes: Iterable<{ rackId: string; slotId: string; definitionId: string }>,
  inventory: CargoRead["inventory"],
  slotId?: string,
) {
  const changed = new Map(
    [...changes].flatMap((row) =>
      row.rackId === rack.id ? [[row.slotId, row.definitionId] as const] : [],
    ),
  );
  return storageShortcuts({
    storage: { ...rack, slotPolicy: rack.policy },
    items: rack.slots.flatMap(({ spec, stock }) => {
      const definitionId = changed.get(spec.slotId) ?? stock?.definitionId,
        d = definitionId ? itemDefinitionOf({ definitionId }) : undefined,
        fit = d && fitDefinitionInSlot(spec, d);
      return fit
        ? [
            {
              id: spec.slotId,
              definitionId: d.id,
              x: spec.x,
              y: spec.y,
              ...fit,
            },
          ]
        : [];
    }),
    gear: inventory.items.filter((i) => i.equipmentSlot),
    definitionOf: itemDefinitionOf,
    slotId,
    roomKg: inventory.carryLimitKg - inventory.carriedMassKg,
  });
}
/** The canister that a press at a tank is about: into the ship, or out of it. */
async function useCanister(
  c: DbConnection,
  inventory: CargoRead["inventory"],
  { id, itemId }: StorageShortcut,
) {
  const inside = inventory.containers.find((b) => b.parentItemId === itemId);
  // A sealed one of quantum fuel is used up as a whole.
  if (!inside) return runFillQuantumTank(c, itemId!);
  return id === "fill-tank"
    ? runRefuelShipFromCanister(c, inside.id, inside.amountLitres)
    : runFillCanisterFromShip(c, inside.id);
}
/** Do it. Each is one step on the server, so nothing changes when it refuses. */
export async function runStorageShortcut(
  c: DbConnection,
  containerId: string,
  { id, slotId }: Pick<StorageShortcut, "id" | "slotId">,
) {
  const state = readCargo(c),
    { inventory } = state,
    now = shortcutsOf(inventory, containerId, slotId).find((s) => s.id === id);
  if (!now) throw Error("It has changed. Look again at what is in it.");
  if (id === "fill-tank" || id === "fill-canister")
    return useCanister(c, inventory, now);
  if (id === "store-weapon" || id === "hang-extinguisher")
    return moveScopedCargo(
      c,
      inventory.items.find((i) => i.equipmentSlot === "hand")!.id,
      containerId,
    );
  if (id === "equip-weapon" || id === "take-extinguisher")
    return c.reducers.equipScopedCargoItem({
      ...planCargoEquip(state, now.itemId!)!,
      operationId: createOperationId(),
    });
  return c.reducers.exchangeSuitLocker({
    ...planOutfitSwap(state, containerId),
    operationId: createOperationId(),
  });
}
