/**
 * The rounds of a plan station's guns as ordinary goods, like those of a player's ship
 * (`ship-ammo-stores.ts`): every gun fires from places of its own and is loaded again from the magazine of
 * its own arm. In peace the magazines are filled with ship ammunition from the shelves of the station, so
 * a station that has none left waits for its next delivery. Whoever works there opens them on a
 * spacewalk; everybody else may look (`scoped-inventory-authority.ts`).
 */
import {
  gunsOfStation,
  missingRounds,
  OUTSIDE_DECK,
  stationGunsId,
} from "@sidereal/sim/ship-ammo-store";
import { shipAmmoItemId } from "@sidereal/content/ship-ammunition";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import {
  ammoBoxes,
  drawn,
  dropLedger,
  hungry,
  insertAmmoStore,
  ledgerRounds,
  loadRounds,
  missingIn,
  removeItem,
} from "./ship-ammo-stores";
import { STOCKED_CARGO_DEFINITION_REVISION } from "./ship-cargo-operator";
import { ammoShelves } from "./ship-rearm";
import {
  stationGunBroken,
  stationGunParts,
  stationGunSockets,
} from "./station-gun-parts";
import { periodStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Host = Parameters<typeof stationGunSockets>[1];

/** Stations that have been looked at, by their plan. The module forgets it with itself. */
const looked = new Map<string, string>();
/** When a station asks its shelves again. */
const again = new Map<string, bigint>();
const SECOND = 1_000_000n,
  AGAIN_MICROS = 60_000_000n;
export function forgetStationGuns() {
  looked.clear();
  again.clear();
}

/** Every gun and magazine gets its container. A station comes with loaded guns, and with what the old
 * ledger says is in its magazines. */
function fit(ctx: Context, host: Host) {
  const { db } = ctx,
    shipId = stationGunsId(host.stationId),
    sockets = stationGunSockets(db, host),
    boxes = ammoBoxes(db, shipId);
  // Another plan has other guns.
  for (const [mountId, id] of [...boxes]) {
    const places = db.inventoryContainerSlotPolicy.containerId.find(id);
    if (
      sockets.some(
        (s) =>
          s.mountId === mountId &&
          JSON.stringify(s.store.policy) === places?.policyJson,
      )
    )
      continue;
    dropStore(ctx, id);
    boxes.delete(mountId);
  }
  for (const { mountId, key, part, name, store, centreM } of sockets) {
    const slot = mountSlotKey(shipId, mountId);
    if (!boxes.has(mountId)) {
      insertAmmoStore(
        ctx,
        { name, store, centreM },
        {
          rootKind: "instance",
          rootCharacterId: "",
          instanceId: shipId,
          deckId: OUTSIDE_DECK,
          placedObjectId: `${shipId}:${OUTSIDE_DECK}:${key}`,
          instanceRevision: 1n,
          definitionRevision: STOCKED_CARGO_DEFINITION_REVISION,
          ...{ accessX: centreM[0], accessY: centreM[1], accessZ: 0 },
          lifecycle: "active",
        },
        part.magazine
          ? ledgerRounds(
              db,
              stationGunParts(db, shipId, mountId)!,
              mountId,
              store,
            )
          : missingRounds(store, [shipAmmoItemId(part.weapon!.ammoType!)], []),
      );
      dropLedger(db, slot);
    }
    if (part.magazine) drawn.add(slot);
    else hungry.set(slot, 0n);
  }
}
function dropStore(ctx: Context, containerId: string) {
  const { db } = ctx;
  for (const { id } of [...db.inventoryItem.by_container.filter(containerId)])
    removeItem(ctx, id);
  const scope = db.inventoryContainerScope.containerId.find(containerId);
  if (scope)
    db.instanceInventoryBinding.placedObjectId.delete(scope.placedObjectId);
  db.inventoryContainerSlotPolicy.containerId.delete(containerId);
  db.inventoryContainerScope.containerId.delete(containerId);
  db.inventoryContainer.id.delete(containerId);
}
/** The station goes away. If it comes back, its guns are fitted anew. */
export function dropStationGunStores(ctx: Context, stationId: string) {
  for (const id of ammoBoxes(ctx.db, stationGunsId(stationId)).values())
    dropStore(ctx, id);
  looked.delete(stationId);
}

/** Once a second: new stations get their containers, and magazines are filled in peace. */
export function stepStationGunStores(
  ctx: Context,
  previous: bigint | undefined,
) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (!periodStarts(previous, now, SECOND)) return;
  for (const host of db.stationPlanHost.iter()) {
    if (host.stage === "off") continue;
    const plan = `${host.planId}@${host.planRevision}`;
    // The step that fitted them may have been undone.
    if (
      looked.get(host.stationId) === plan &&
      ammoBoxes(db, stationGunsId(host.stationId)).size
    )
      continue;
    looked.set(host.stationId, plan);
    fit(ctx, host);
  }
  const short = new Map<string, string[]>();
  for (const slot of drawn) {
    const cut = slot.lastIndexOf("/"),
      stationId = gunsOfStation(slot)!,
      of = short.get(stationId) ?? [];
    short.set(stationId, [...of, slot.slice(cut + 1)]);
  }
  for (const [stationId, mountIds] of short)
    if (
      (again.get(stationId) ?? 0n) <= now &&
      ![...db.stationAttacker.by_station.filter(stationId)].length
    )
      fill(ctx, stationId, mountIds);
}

/** What the magazines lack comes off the shelves, and is written down there like a sale. */
function fill(ctx: Context, stationId: string, mountIds: readonly string[]) {
  const { db } = ctx,
    shipId = stationGunsId(stationId),
    boxes = ammoBoxes(db, shipId),
    shelves = ammoShelves(ctx, stationId),
    taken = new Map<string, number>();
  let waits = false;
  for (const mountId of mountIds) {
    const slot = mountSlotKey(shipId, mountId),
      box = boxes.get(mountId),
      rig = box && stationGunParts(db, shipId, mountId);
    if (!box || !rig) {
      drawn.delete(slot);
      continue;
    }
    if (stationGunBroken(db, shipId, mountId)) {
      waits = true;
      continue;
    }
    if (missingIn(db, rig, mountId, box).size)
      for (const [id, n] of Object.entries(
        loadRounds(
          ctx,
          rig,
          mountId,
          box,
          (item) => (shelves?.spare.get(item) ?? 0) - (taken.get(item) ?? 0),
        ),
      ))
        taken.set(id, (taken.get(id) ?? 0) + n);
    if (missingIn(db, rig, mountId, box).size) waits = true;
    else drawn.delete(slot);
  }
  if (taken.size) shelves!.sell(taken, "", "guns", 0n, "station-guns");
  if (waits)
    again.set(stationId, ctx.timestamp.microsSinceUnixEpoch + AGAIN_MICROS);
  else again.delete(stationId);
}
